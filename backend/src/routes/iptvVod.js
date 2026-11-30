// Filmes e séries do IPTV (VOD). Só para quem tem IPTV ativo.
//  GET /api/iptv/vod/movies|series?search=&page=&limit=   lista sem o que já é do FlixHome
//  GET /api/iptv/vod/movies/:id | series/:id              detalhes com os endereços de reprodução
//  GET /api/iptv/vod/extra-episodes/:ourSeriesId          episódios que só o IPTV tem
//  GET /api/iptv/vod/web-stream?t=                        repasse HTTPS para o site
const router = require('express').Router();
const axios = require('axios');
const jwt = require('jsonwebtoken');
const { supabase } = require('../services/supabase');
const { authMiddleware } = require('../middleware/auth');
const catalog = require('../services/iptvCatalog');
const trial = require('../services/iptvTrial');

async function activeCred(userId) {
  const { data } = await supabase.from('iptv_credentials').select('xc_username, xc_password, active').eq('user_id', userId).maybeSingle();
  if (!data) return null;
  const cred = await trial.expireIfOver(userId, data);
  return cred.active ? cred : null;
}

// O navegador não abre vídeo http dentro do site https, e a tag <video> não manda o login:
// o site recebe um endereço nosso, assinado, que repassa o arquivo (com Range para avançar).
router.get('/web-stream', async (req, res) => {
  let t;
  try { t = jwt.verify(String(req.query.t || ''), process.env.JWT_SECRET, { algorithms: ['HS256'] }); } catch { return res.sendStatus(403); }
  if (t.k !== 'vod' || !/^(movie|series)$/.test(t.m) || !/^\d+\.[a-z0-9]{2,5}$/.test(t.f)) return res.sendStatus(403);
  try {
    const cred = await activeCred(t.u);
    if (!cred) return res.sendStatus(403);
    const [id, ext] = t.f.split('.');
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    const upstream = await axios.get(catalog.mediaUrl(cred, t.m, id, ext), {
      responseType: 'stream', timeout: 20000, maxRedirects: 5, signal: abort.signal,
      headers: { 'Accept-Encoding': 'identity', ...(req.headers.range ? { Range: req.headers.range } : {}) },
      validateStatus: s => s === 200 || s === 206 || s === 416,
    });
    res.status(upstream.status);
    for (const h of ['content-length', 'content-range', 'accept-ranges']) if (upstream.headers[h]) res.set(h, upstream.headers[h]);
    res.set({ 'Content-Type': ext === 'mkv' ? 'video/x-matroska' : 'video/mp4', 'Cache-Control': 'no-store' });
    upstream.data.on('error', () => res.destroy());
    upstream.data.pipe(res);
  } catch (e) {
    if (!res.headersSent) res.sendStatus(502); else res.destroy();
  }
});

router.use(authMiddleware, async (req, res, next) => {
  try {
    if (!(await catalog.enabled())) return res.status(403).json({ error: 'Catálogo do IPTV desligado', code: 'vod_off' });
    req.iptv = await activeCred(req.user.id);
    if (!req.iptv) return res.status(403).json({ error: 'Sem acesso IPTV ativo', code: 'no_iptv' });
    next();
  } catch (e) {
    console.error('[iptv-vod]', e.message);
    res.status(500).json({ error: 'Não foi possível abrir o catálogo do IPTV' });
  }
});

const handle = (fn) => async (req, res) => {
  try {
    const out = await fn(req);
    if (out === null) return res.status(404).json({ error: 'Título não encontrado no IPTV' });
    res.json(out);
  } catch (e) {
    console.error('[iptv-vod]', e.message);
    res.status(502).json({ error: 'O servidor do IPTV não respondeu. Tente de novo.' });
  }
};

// Troca {id, ext} pelo endereço pronto: o app toca direto, o site pelo repasse assinado
function withUrls(req, type, versions) {
  const web = String(req.headers['x-platform'] || 'web').toLowerCase() === 'web';
  const out = {};
  for (const [key, v] of Object.entries(versions || {})) {
    out[key] = web
      ? `/api/iptv/vod/web-stream?t=${jwt.sign({ k: 'vod', u: req.user.id, m: type, f: `${v.id}.${v.ext}` }, process.env.JWT_SECRET, { expiresIn: 8 * 3600 })}`
      : catalog.mediaUrl(req.iptv, type, v.id, v.ext);
  }
  return out;
}
const withEpisodeUrls = (req, episodes) => episodes.map(e => ({ ...e, versions: withUrls(req, 'series', e.versions) }));

router.get('/extra-episodes/:seriesId', handle(async req =>
  withEpisodeUrls(req, await catalog.extraEpisodes(req.iptv, req.params.seriesId))));

router.get('/:kind(movies|series)', handle(req => catalog.list(req.iptv, req.params.kind, req.query)));

router.get('/movies/:id(\\d+)', handle(async req => {
  const movie = await catalog.movieDetail(req.iptv, req.params.id);
  return movie && { ...movie, versions: withUrls(req, 'movie', movie.versions) };
}));

router.get('/series/:id(\\d+)', handle(async req => {
  const serie = await catalog.seriesDetail(req.iptv, req.params.id);
  return serie && { ...serie, episodes: withEpisodeUrls(req, serie.episodes) };
}));

module.exports = router;
