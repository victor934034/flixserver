// Painel "Áudio com defeito" (montado em /api/admin/audio-51, já protegido como admin).
// Procura e conserta, um arquivo por vez, as faixas AAC fora do padrão.
const router = require('express').Router();
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;
const ffprobePath = require('ffprobe-static').path;
const { supabase, fetchAll } = require('../services/supabase');
const { convert } = require('../services/aacRepair');
const { inspect } = require('../services/mediaInspect');
const { takeTurn, downloadFile, cleanLeftovers, httpStatus, isTemporaryHttpError, retryMediaRequest } = require('../services/mediaWork');
const { replaceMediaUrl } = require('../services/mediaLinks');

// "private" no nome: a rota pública /settings não expõe esta chave
const KEY = 'private_audio_repair';
// A Backblaze bloqueia a conta inteira com muitos pedidos: um arquivo de cada vez
// (o intervalo entre os pedidos fica no mediaInspect)
const PAUSE_MS = 300;
const FIELDS = {
  movies: ['file_dubbing', 'file_subtitled', 'file_cinema', 'file_4k', 'file_color', 'file_bw'],
  episodes: ['file_dubbing', 'file_subtitled', 'file_cinema', 'file_color', 'file_bw'],
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
// seen: arquivos já conferidos, para uma nova busca olhar só o que é novo
let report = null; // { cursor, total, finished, unreadable, found: [], seen: [] }
let activity = null; // null | 'scan' | 'fix'
let message = '';
let current = '';
let stop;
const queue = [];
let loadingReport;

async function loadReport() {
  if (report) return report;
  loadingReport ||= (async () => {
    const { data, error } = await supabase.from('system_settings').select('value').eq('key', KEY).maybeSingle();
    if (error) throw new Error('Não foi possível carregar o relatório: ' + error.message);
    const saved = data?.value ? JSON.parse(data.value) : {};
    const loaded = { cursor: 0, total: 0, finished: false, unreadable: 0, found: [], seen: [], ...saved };
    if (!loaded.unreadableIds) loaded.cursor = Math.max(0, loaded.cursor - loaded.unreadable);
    loaded.found.forEach(f => {
      if (f.status === 'converting' || f.status === 'queued') f.status = 'broken';
    });
    report = loaded;
    return report;
  })().finally(() => { loadingReport = null; });
  return loadingReport;
}

async function saveReport() {
  const { error } = await supabase.from('system_settings')
    .upsert({ key: KEY, value: JSON.stringify(report), updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) throw new Error('Não foi possível salvar o relatório: ' + error.message);
}

// Filmes primeiro, depois episódios; cada arquivo uma vez só
async function listFiles() {
  const out = new Map();
  for (const table of ['movies', 'episodes']) {
    const select = table === 'movies'
      ? `id, title, ${FIELDS.movies.join(', ')}`
      : `id, season_number, episode_number, series:series_id(title), ${FIELDS.episodes.join(', ')}`;
    const { data, error } = await fetchAll(() => supabase.from(table).select(select).order('id'));
    if (error) throw new Error(`${table}: ${error.message}`);
    for (const row of data || []) {
      const title = table === 'movies' ? row.title : `${row.series?.title || 'Série'} T${row.season_number}E${row.episode_number}`;
      for (const field of FIELDS[table]) {
        const url = row[field];
        if (url && /\.(mp4|m4v)$/i.test(url.split('?')[0]) && !out.has(url)) out.set(url, { url, title });
      }
    }
  }
  return [...out.values()];
}

const idOf = url => crypto.createHash('sha1').update(url).digest('hex').slice(0, 12);
const tracksOf = info => info.audio.map(({ language, channels, broken }) => ({ language, channels, broken }));
const errorText = e => httpStatus(e) ? `Serviço retornou HTTP ${httpStatus(e)}` : e.message;

async function scan() {
  const files = (await listFiles()).map(f => ({ ...f, id: idOf(f.url) }));
  const ids = new Set(files.map(f => f.id));
  const seen = new Set(report.seen.filter(id => ids.has(id)));
  const unreadable = new Set((report.unreadableIds || []).filter(id => ids.has(id) && !seen.has(id)));
  const pending = files.filter(f => !seen.has(f.id));
  pending.sort((a, b) => Number(unreadable.has(a.id)) - Number(unreadable.has(b.id)));
  report.total = files.length;
  report.cursor = files.length - pending.length;
  report.finished = false;
  report.seen = [...seen];
  report.unreadableIds = [...unreadable];
  report.unreadable = unreadable.size;
  let temporaryFailures = 0;
  let sinceSave = 0;
  for (const file of pending) {
    if (stop.signal.aborted) break;
    current = file.title;
    message = '';
    try {
      const info = await retryMediaRequest(() => inspect(file.url, ffprobePath), {
        signal: stop.signal,
        onRetry: e => { message = `${errorText(e)}. Aguardando para tentar este arquivo novamente.`; },
      });
      temporaryFailures = 0;
      message = '';
      if (info.audio.some(t => t.broken) && !report.found.some(f => f.url === file.url)) {
        report.found.push({ url: file.url, title: file.title, status: 'broken', tracks: tracksOf(info) });
      }
      report.seen.push(file.id);
      report.cursor += 1;
      unreadable.delete(file.id);
    } catch (e) {
      if (stop.signal.aborted && e.name === 'AbortError') { message = ''; break; }
      temporaryFailures = isTemporaryHttpError(e) ? temporaryFailures + 1 : 0;
      unreadable.add(file.id);
      report.unreadableIds = [...unreadable];
      report.unreadable = unreadable.size;
      if (httpStatus(e) === 429 || temporaryFailures >= 3) {
        message = `${errorText(e)}. A busca pausou para preservar o progresso. Continue quando o serviço estiver disponível.`;
        return;
      }
      message = '';
      console.warn('[audio-51] não leu', file.title, errorText(e).slice(0, 150));
    }
    report.unreadableIds = [...unreadable];
    report.unreadable = unreadable.size;
    if (++sinceSave >= 25) { sinceSave = 0; await saveReport(); }
    await sleep(PAUSE_MS);
  }
  report.finished = !stop.signal.aborted;
}

// O arquivo novo ganha outro nome (o cache do CDN guardaria o antigo) e o antigo NÃO é apagado
async function fixOne(item) {
  const { uploadFileFromPath } = require('../services/backblaze');
  const stamp = crypto.randomUUID();
  const input = path.join(os.tmpdir(), `aac_in_${stamp}.mp4`);
  const output = path.join(os.tmpdir(), `aac_out_${stamp}.mp4`);
  const retry = async (step, request) => {
    item.step = step;
    return retryMediaRequest(async () => {
      item.step = step;
      return request();
    }, { onRetry: e => { item.step = `${step} · aguardando nova tentativa (${errorText(e)})`; } });
  };
  try {
    if (!item.uploaded) {
      item.step = 'Preparando o arquivo';
      const cdn = (process.env.CDN_BASE_URL || '').replace(/\/+$/, '');
      if (!cdn || !item.url.startsWith(cdn + '/')) throw new Error('Endereço fora do CDN configurado');
      const name = decodeURIComponent(item.url.slice(cdn.length + 1).split(/[?#]/)[0]);
      const newName = name.replace(/\.(mp4|m4v)$/i, '') + `.${stamp}.aac-ok.mp4`;
      await retry('Baixando o original', () => downloadFile(item.url, input));
      item.step = 'Convertendo o áudio';
      const result = await convert({ ffmpegPath, ffprobePath }, input, output);
      if (!result.changed) {
        if (!result.before.audio.length || result.before.audio.some(t => t.codec === 'aac' && t.config === null)) {
          throw new Error('Não foi possível confirmar a configuração de todas as faixas');
        }
        item.tracks = tracksOf(result.before);
        item.status = 'ok';
        return;
      }
      fs.unlinkSync(input); // libera espaço antes de enviar
      item.step = 'Enviando à Backblaze';
      const { cdnUrl } = await uploadFileFromPath(output, newName, 'video/mp4', {
        onRetry: e => { item.step = `Enviando à Backblaze · tentando novamente (${errorText(e)})`; },
      });
      item.uploaded = { url: cdnUrl, audioCount: result.after.audio.length, videos: result.after.videos };
      await saveReport();
    }

    const { url, audioCount, videos } = item.uploaded;
    if (!item.uploaded.tracks) {
      const online = await retry('Conferindo o arquivo enviado', () => inspect(url, ffprobePath));
      if (online.audio.some(t => t.broken || (t.codec === 'aac' && t.config === null))
        || online.audio.length !== audioCount || online.videos !== videos) {
        delete item.uploaded;
        throw new Error('O arquivo enviado não passou na conferência');
      }
      item.uploaded.tracks = tracksOf(online);
    }
    await saveReport(); // permite repetir a atualização do catálogo após uma interrupção
    item.step = 'Atualizando o catálogo';
    await replaceMediaUrl(supabase, item.url, url);
    item.newUrl = url;
    item.tracks = item.uploaded.tracks;
    item.status = 'fixed';
    delete item.uploaded;
  } catch (error) {
    item.error = `${item.step}: ${errorText(error)}`.slice(0, 240);
    throw error;
  } finally {
    for (const f of [input, output]) { try { fs.unlinkSync(f); } catch {} }
    delete item.step;
  }
}

async function work() {
  while (queue.length && !stop.signal.aborted) {
    const url = queue.shift();
    const item = report.found.find(f => f.url === url);
    if (!item || item.status === 'fixed') continue;
    current = item.title;
    item.status = 'converting';
    delete item.error;
    try {
      await fixOne(item);
      console.log('[audio-51] consertado:', item.title, item.newUrl || '(já estava bom)');
    } catch (e) {
      item.status = 'error';
      console.error('[audio-51]', item.title, item.error);
    }
    await saveReport();
    await sleep(PAUSE_MS);
  }
}

function start(kind, task, done) {
  activity = kind;
  stop = new AbortController();
  message = '';
  task()
    .catch(e => { message = 'Erro: ' + e.message; console.error('[audio-51]', e.message); })
    .finally(async () => {
      queue.length = 0;
      report.found.forEach(f => { if (f.status === 'queued') f.status = f.error ? 'error' : 'broken'; });
      current = '';
      try { await saveReport(); }
      catch (e) { message = e.message; console.error('[audio-51]', e.message); }
      finally { activity = null; stop = null; done(); }
    });
}
const BUSY = 'Outro conserto de vídeo está rodando no servidor. Espere ele terminar.';
const safeRoute = handler => (req, res, next) => Promise.resolve(handler(req, res)).catch(next);

router.get('/status', async (req, res) => {
  try {
    await loadReport();
    const { seen, unreadableIds, found, ...visible } = report;
    res.json({
      activity, current, message, stopping: !!stop?.signal.aborted, ...visible,
      found: found.map(({ uploaded, ...item }) => ({ ...item, canResume: !!uploaded })),
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/scan', safeRoute(async (req, res) => {
  await loadReport();
  if (activity) return res.status(409).json({ error: 'Já há uma tarefa em andamento.' });
  const done = takeTurn('audio-51');
  if (!done) return res.status(409).json({ error: BUSY });
  if (req.body?.restart) {
    // "conferir tudo de novo": mantém o histórico dos que já foram consertados
    report = {
      cursor: 0, total: 0, finished: false, unreadable: 0, seen: [], unreadableIds: [],
      found: report.found.filter(f => f.status === 'fixed' || f.uploaded),
    };
  }
  start('scan', scan, done);
  res.json({ ok: true });
}));

router.post('/fix', safeRoute(async (req, res) => {
  const urls = new Set(Array.isArray(req.body?.urls) ? req.body.urls : []);
  await loadReport();
  if (activity === 'scan') return res.status(409).json({ error: 'Pare a busca antes de converter.' });
  if (stop?.signal.aborted || (activity === 'fix' && !current)) {
    return res.status(409).json({ error: 'A conversão está encerrando. Aguarde alguns instantes.' });
  }
  const items = report.found.filter(f => urls.has(f.url) && (f.status === 'broken' || f.status === 'error'));
  if (!items.length) return res.status(400).json({ error: 'Nada para converter.' });
  // já convertendo: só entra na fila
  const done = activity ? null : takeTurn('audio-51');
  if (!activity && !done) return res.status(409).json({ error: BUSY });
  items.forEach(f => { f.status = 'queued'; queue.push(f.url); });
  if (done) {
    cleanLeftovers(os.tmpdir(), /^aac_(in|out)_/);
    start('fix', work, done);
  }
  res.json({ ok: true, queued: items.length });
}));

// Termina o arquivo atual e para
router.post('/stop', (req, res) => {
  stop?.abort();
  res.json({ ok: true });
});

module.exports = router;
