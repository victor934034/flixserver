// Filmes e séries do IPTV (VOD). Só para quem tem IPTV ativo.
//  GET /api/iptv/vod/movies|series?search=&page=&limit=   lista sem o que já é do FlixHome
//  GET /api/iptv/vod/movies/:id | series/:id              detalhes com os endereços de reprodução
//  GET /api/iptv/vod/extra-episodes/:ourSeriesId          episódios que só o IPTV tem
//  POST /api/iptv/vod/progress                            guarda onde parou (Continuar assistindo)
//  GET  /api/iptv/vod/progress?vod_id=|our_series_id=     pontos salvos para retomar
//  GET  /api/iptv/vod/subtitle-url?tmdb=&kind=&season=&episode=  legenda em português (se existir)
//  GET /api/iptv/vod/web-stream?t=                        repasse HTTPS para o site
const router = require('express').Router();
const axios = require('axios');
const jwt = require('jsonwebtoken');
const { authMiddleware } = require('../middleware/auth');
const catalog = require('../services/iptvCatalog');
const external = require('../services/iptvExternal');
const { safeOptions } = require('../services/safeHttp');
const history = require('../services/iptvHistory');
const subs = require('../services/iptvSubtitles');
const skipTimes = require('../services/skipTimes');
const { supabase } = require('../services/supabase');

async function activeCred(userId) {
  const cred = await external.getLiveCredential(userId);
  return cred?.active ? cred : null;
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
    const media = catalog.mediaUrl(cred, t.m, id, ext);
    const upstream = await axios.get(media, {
      ...(cred.external ? safeOptions(media) : { maxRedirects: 5 }),
      responseType: 'stream', timeout: 20000, signal: abort.signal,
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

// Legenda: o app/site baixa por endereço assinado (o player não manda login)
router.get('/subtitle', async (req, res) => {
  let t;
  try { t = jwt.verify(String(req.query.t || ''), process.env.JWT_SECRET, { algorithms: ['HS256'] }); } catch { return res.sendStatus(403); }
  if (t.k !== 'sub') return res.sendStatus(403);
  const vtt = await subs.find(t.q);
  if (!vtt) return res.sendStatus(404);
  res.set({ 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }).send(vtt);
});

router.use(authMiddleware, async (req, res, next) => {
  try {
    req.iptv = await external.forProfile(await activeCred(req.user.id), req);
    // a chave do admin vale para o nosso IPTV; quem tem fornecedor próprio sempre vê o catálogo dele
    if (!req.iptv?.external && !(await catalog.enabled())) return res.status(403).json({ error: 'Catálogo do IPTV desligado', code: 'vod_off' });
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

router.get('/subtitle-url', handle(async req => {
  const q = { tmdb: req.query.tmdb, kind: req.query.kind === 'episode' ? 'episode' : 'movie', season: req.query.season, episode: req.query.episode };
  if (!subs.valid(q) || !(await subs.find(q))) return { url: null };
  const t = jwt.sign({ k: 'sub', q }, process.env.JWT_SECRET, { expiresIn: 8 * 3600 });
  return { url: `/api/iptv/vod/subtitle?t=${t}` };
}));

router.post('/progress', async (req, res) => {
  try { res.json(await history.saveProgress(req.user.id, req.body || {}, req.iptv.provider)); }
  catch (e) {
    if (e.status === 400) return res.status(400).json({ error: e.message });
    console.error('[iptv-vod] progress:', e.message);
    res.status(500).json({ error: 'Não foi possível guardar o ponto onde você parou.' });
  }
});
router.get('/progress', async (req, res) => {
  try {
    res.json(await history.listProgress(req.user.id, {
      profileId: req.query.profile_id, vodId: req.query.vod_id, ourSeriesId: req.query.our_series_id, provider: req.iptv.provider,
    }));
  } catch (e) { console.error('[iptv-vod] progress:', e.message); res.json([]); }
});

// Abertura e créditos: série do IPTV (tmdb) ou episódio do IPTV dentro de uma série nossa (series_id)
router.get('/skip-times', handle(async req => {
  let { tmdb } = req.query;
  if (!tmdb && /^[0-9a-f-]{36}$/i.test(String(req.query.series_id || ''))) {
    const { data } = await supabase.from('series').select('tmdb_id').eq('id', req.query.series_id).maybeSingle();
    tmdb = data?.tmdb_id;
  }
  return skipTimes.getByTmdb(tmdb, req.query.season, req.query.episode);
}));

// Um título pelo identificador ("m:<filme>" ou "s:<série>:<T>x<E>"), já com os endereços DESTA conta.
// Usado por quem entra numa sala do "Assistir juntos".
router.get('/play', handle(async req => {
  const m = /^(?:m:(\d+)|s:(\d+):(\d+)x(\d+))$/.exec(String(req.query.ref || ''));
  if (!m) return null;
  if (m[1]) {
    const movie = await catalog.movieDetail(req.iptv, m[1]);
    if (!movie) return null;
    return {
      ref: m[0], kind: 'movie', vod_id: m[1], title: movie.title, episode_title: '', poster_url: movie.poster_url,
      tmdb_id: movie.tmdb_id, versions: withUrls(req, 'movie', movie.versions),
    };
  }
  const serie = await catalog.seriesDetail(req.iptv, m[2]);
  const ep = serie?.episodes.find(e => e.season_number === Number(m[3]) && e.episode_number === Number(m[4]));
  if (!ep) return null;
  return {
    ref: m[0], kind: 'episode', vod_id: m[2], title: serie.title, episode_title: ep.title || '', poster_url: serie.poster_url,
    tmdb_id: serie.tmdb_id, season: ep.season_number, episode: ep.episode_number, versions: withUrls(req, 'series', ep.versions),
  };
}));

router.get('/extra-episodes/:seriesId', handle(async req =>
  withEpisodeUrls(req, await catalog.extraEpisodes(req.iptv, req.params.seriesId))));

// Os dois catálogos juntos, com busca, filtros e ordem (app, site e TVs)
router.get('/browse/:kind(movies|series)', handle(req => catalog.browse(req.iptv, req.params.kind, req.query)));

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
