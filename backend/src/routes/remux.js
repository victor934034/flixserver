const router = require('express').Router();
const { authMiddleware } = require('../middleware/auth');
const { spawn, execFile } = require('child_process');
const external = require('../services/iptvExternal');
const mediaProxy = require('../services/mediaProxy');

const CDN_BASE = (process.env.CDN_BASE_URL || '').replace(/\/+$/, '');

// Só arquivos do nosso CDN ou filmes/séries do nosso servidor IPTV
// (evita SSRF e leitura de arquivo local pelo ffmpeg)
function allowedUrl(url) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || url.includes('..')) return false;
  const iptv = (process.env.IPTV_SERVER_URL || '').split(',').map(u => u.trim().replace(/\/+$/, '')).filter(Boolean);
  if (iptv.some(s => url.startsWith(`${s}/movie/`) || url.startsWith(`${s}/series/`))) return true;
  return !CDN_BASE || url.startsWith(CDN_BASE + '/');
}
// filme ou série do fornecedor próprio desta conta
function isOwnProvider(url, ext) {
  if (!ext?.server_url || typeof url !== 'string' || url.includes('..') || !mediaProxy.formatOf(url)) return false;
  const account = `${encodeURIComponent(ext.username)}/${encodeURIComponent(ext.password)}/`;
  return ['movie', 'series'].some(type => url.startsWith(`${ext.server_url}/${type}/${account}`));
}
const direct = (url) => ({ input: url, args: [], release: () => {} });
// de onde o ffmpeg pode ler, ou null se o endereço não é permitido
async function sourceFor(userId, url) {
  if (isOwnProvider(url, await external.getExternal(userId))) return mediaProxy.open(url);
  return allowedUrl(url) ? direct(url) : null;
}
// mensagens do ffmpeg/ffprobe trazem o endereço, que no IPTV tem usuário e senha
const safeMessage = (e) => String(e?.message || '').replace(/https?:\/\/\S+/g, '[url]').slice(0, 200);
const startOf = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(n, 24 * 3600) : 0; };

function ffprobe(args) {
  return new Promise((resolve, reject) => {
    execFile('ffprobe', ['-v', 'error', ...args], { timeout: 20000, maxBuffer: 1024 * 1024 },
      (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
  });
}

// GET /api/remux/info?url=...&start=S
// Duração total e o ponto exato (quadro-chave anterior a S) onde a conversão vai começar.
// O player precisa dos dois: o vídeo convertido sai sem duração e sempre começando do zero.
router.get('/info', authMiddleware, async (req, res) => {
  const { url } = req.query;
  const wanted = startOf(req.query.start);
  let source = null;
  try {
    source = await sourceFor(req.user.id, url);
    if (!source) return res.status(403).json({ error: 'URL não autorizada' });
    const duration = Number((await ffprobe([...source.args, '-show_entries', 'format=duration', '-of', 'csv=p=0', source.input])).trim()) || 0;
    let start = 0;
    if (wanted) {
      start = wanted;
      try {
        const out = await ffprobe([...source.args, '-select_streams', 'v:0', '-read_intervals', `${wanted}%+#1`,
          '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', source.input]);
        const key = parseFloat(out);
        if (Number.isFinite(key) && key >= 0 && key <= wanted + 1) start = key;
      } catch (e) { console.warn('[remux] quadro-chave:', safeMessage(e)); }
    }
    res.json({ duration, start });
  } catch (e) {
    console.warn('[remux] info:', safeMessage(e));
    res.status(502).json({ error: 'Não foi possível ler o vídeo' });
  } finally { source?.release(); }
});

// GET /api/remux?url=...&start=S
// Lê o vídeo da CDN e re-encoda só o áudio para AAC (vídeo copiado sem re-encode).
// Usado como fallback quando o aparelho não suporta o codec de áudio original (E-AC3/AC3/DTS).
router.get('/', authMiddleware, async (req, res) => {
  const { url } = req.query;
  if (!url) return res.status(400).json({ error: 'url obrigatória' });
  let source;
  try { source = await sourceFor(req.user.id, url); }
  catch (e) { console.warn('[remux] origem:', safeMessage(e)); return res.status(502).json({ error: 'Não foi possível ler o vídeo' }); }
  if (!source) return res.status(403).json({ error: 'URL não autorizada' });
  if (res.destroyed) return source.release();
  const start = startOf(req.query.start);
  // video=1: aparelho sem decodificador do codec (ex.: HEVC 10 bits) -> converte o vídeo para H.264 8 bits
  const video = req.query.video === '1';

  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Accel-Buffering', 'no'); // desativa buffering no nginx

  const ffmpeg = spawn('ffmpeg', [
    '-hide_banner', '-loglevel', 'error',
    '-fflags', '+genpts',              // regenera timestamps limpos - sem isso o
                                        // audio reencodado ia acumulando dessincronia
                                        // (ficava cada vez mais atrasado com o tempo)
    // com a pessoa pausada o CDN derruba a conexão parada: reconecta em vez de encerrar o vídeo
    '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5',
    // -noaccurate_seek: áudio e vídeo começam juntos no quadro-chave. A folga de 0,2s
    // compensa o recuo que o ffmpeg faz na busca (sem ela caía no quadro-chave anterior)
    ...(start ? ['-noaccurate_seek', '-ss', String(start + 0.2)] : []),
    ...source.args,
    '-i', source.input,
    '-map', '0:v:0', '-map', '0:a?', // todas as faixas de áudio (mantém o dual áudio)
    ...(video
      ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-profile:v', 'high',
        '-vf', "scale='min(1280,iw)':-2", '-g', '48', '-sc_threshold', '0', '-threads', '0']
      : ['-c:v', 'copy']),   // copia vídeo sem re-encodar
    '-c:a', 'aac',           // converte áudio para AAC (suportado por todos os aparelhos)
    '-b:a', '192k',
    '-ac', '2',              // estéreo (downmix de 5.1 se necessário)
    '-af', 'aresample=async=1', // corrige drift entre audio/video durante o reencode
    '-avoid_negative_ts', 'make_zero',
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof', // MP4 fragmentado para streaming
    '-f', 'mp4',
    'pipe:1',
  ], { stdio: ['ignore', 'pipe', 'ignore'] });

  ffmpeg.stdout.pipe(res);

  ffmpeg.on('error', (e) => {
    source.release();
    console.error('[remux] ffmpeg error:', e.message);
    if (!res.headersSent) res.status(500).end();
    else res.end();
  });

  ffmpeg.on('close', (code) => {
    source.release();
    if (code) console.warn('[remux] ffmpeg exited with code', code);
    res.end();
  });

  res.on('close', () => {
    ffmpeg.kill('SIGKILL');
  });
});

module.exports = router;
module.exports.isOwnProvider = isOwnProvider;
