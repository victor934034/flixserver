// Fornecedor próprio: no lugar do catálogo do FlixHome, a pessoa vê o do fornecedor dela.
// Responde nas MESMAS rotas e formatos do catálogo, então celular, site e TVs mudam juntos.
const router = require('express').Router();
const jwt = require('jsonwebtoken');
const external = require('../services/iptvExternal');
const catalog = require('../services/iptvCatalog');

router.use(async (req, res, next) => {
  if (req.method !== 'GET') return next();
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return next();
  try {
    const user = jwt.verify(header.slice(7), process.env.JWT_SECRET, { algorithms: ['HS256'] });
    if (!(await external.getExternal(user.id))) return next();
    req.user = user;
    req.iptv = await external.forProfile(await external.getLiveCredential(user.id), req);
    res.set('Cache-Control', 'no-store');
    return handle(req, res, next);
  } catch { return next(); }
});

// item no formato que as telas do catálogo já entendem
function shape(item) {
  const series = item.kind === 'series';
  return {
    ...item, iptv: true, type: series ? 'series' : 'movie', content_type: series ? 'series' : 'movie',
    ...(series ? { year_start: item.year } : {}), backdrop_url: null, synopsis: '', genres: [],
  };
}

// fornecedor fora do ar devolve vazio: o nosso catálogo não reaparece no lugar
async function find(cred, kind, query, max) {
  try {
    const out = await catalog.browse(cred, kind, query, max);
    return { ...out, data: out.data.map(shape) };
  } catch (e) {
    console.error('[fornecedor-proprio]', e.message);
    return { data: [], total: 0, page: 1, total_pages: 0 };
  }
}

const SECTIONS = { new: { sort: 'created_at' }, released: { sort: 'release_date' }, popular: { sort: 'rating' } };
const EMPTY = /^\/(episodes\/section\/recent|collections|collections\/upcoming|recommendations|recommendations\/top10|categories)\/?$/;

async function handle(req, res, next) {
  const path = req.path;
  const q = req.query;
  let m;
  if (path === '/content-version') return res.json({ v: `fornecedor-${req.iptv.provider}${req.iptv.kids ? '-infantil' : ''}` });
  if (EMPTY.test(path)) return res.json([]);
  if (path === '/movies/surprise') return res.status(404).json({ error: 'Nenhum filme encontrado' });
  if ((m = /^\/(movies|series)\/?$/.exec(path))) {
    const limit = Number(q.limit) || 24;
    const out = await find(req.iptv, m[1], { ...q, limit }, 1000);
    return res.json({ data: out.data, total: out.total, page: out.page, limit, total_pages: out.total_pages });
  }
  if ((m = /^\/(movies|series)\/section\/(new|released|popular)$/.exec(path))) {
    return res.json((await find(req.iptv, m[1], { ...SECTIONS[m[2]], limit: 20 })).data);
  }
  if ((m = /^\/(movies|series)\/search$/.exec(path))) {
    if (!String(q.q || '').trim()) return res.json([]);
    return res.json((await find(req.iptv, m[1], { search: q.q, limit: 30 })).data);
  }
  if (path === '/search') {
    const query = { search: q.q, genre: q.genre, limit: Math.min(60, Number(q.limit) || 20) };
    const [movies, series] = await Promise.all(['movies', 'series'].map(kind => {
      if (q.type && q.type !== (kind === 'movies' ? 'movie' : 'series')) return { data: [] };
      return find(req.iptv, kind, query);
    }));
    return res.json({ movies: movies.data, series: series.data, episodes: [] });
  }
  if (path === '/featured') {
    const [movies, series] = await Promise.all(['movies', 'series'].map(kind => find(req.iptv, kind, { limit: 20 })));
    const withPoster = (list) => list.filter(i => i.poster_url).slice(0, 3).map(i => ({ ...i, backdrop_url: i.poster_url }));
    return res.json([...withPoster(movies.data), ...withPoster(series.data)]);
  }
  return next();
}

module.exports = router;
