// Catálogo de filmes e séries (VOD) do IPTV junto do catálogo do FlixHome.
//  - Título que já existe no FlixHome não aparece pelo IPTV (casa pelo TMDB ou por nome + ano).
//  - Categorias e itens adultos nunca entram.
//  - Dublado e legendado do mesmo título viram um item só.
//   Começa DESLIGADO: o admin liga em IPTV → Planos (system_settings.iptv_vod_enabled = 'true')
const crypto = require('crypto');
const axios = require('axios');
const { supabase, fetchAll } = require('./supabase');
const { netOptions, kidSafe } = require('./iptvExternal');

const KINDS = {
  movies: { categories: 'get_vod_categories', list: 'get_vod_streams', idField: 'stream_id', table: 'movies', yearField: 'year' },
  series: { categories: 'get_series_categories', list: 'get_series', idField: 'series_id', table: 'series', yearField: 'year_start' },
};

const servers = () => (process.env.IPTV_SERVER_URL || '').split(',').map(u => u.trim().replace(/\/$/, '')).filter(Boolean);

// servidores da conta: os do fornecedor próprio ou os nossos
const serversOf = (cred) => (cred?.servers?.length ? cred.servers : servers());

// GET na player_api.php com failover. A mensagem de erro não leva a URL (tem usuário e senha).
async function xc(cred, action, extra = '', timeout = 20000) {
  let lastErr;
  for (const server of serversOf(cred)) {
    try {
      const url = `${server}/player_api.php?username=${encodeURIComponent(cred.xc_username)}&password=${encodeURIComponent(cred.xc_password)}&action=${action}${extra}`;
      const { data } = await axios.get(url, { timeout, maxContentLength: 120 * 1024 * 1024, ...(cred.external ? netOptions(server) : {}) });
      return data;
    } catch (e) { lastErr = new Error(`servidor IPTV: ${e.response?.status || e.code || 'falha'}`); }
  }
  throw lastErr || new Error('IPTV_SERVER_URL não configurado');
}

// ───────────── nomes ─────────────
const ADULT = /(adult|xxx|\+\s?18|18\s?\+|er[oó]tic|porn|sensual|onlyfans)/i;
const isAdultCategory = (name) => ADULT.test(name || '') || /\bhot\b/i.test(name || '');
const LEGENDADO = /\[\s*l(eg(endado)?)?\s*\]|\(\s*l(eg(endado)?)?\s*\)|\blegendado\b|\bleg\b\s*$/i;
const TAG = /(?:\s*[-|:]?\s*)\b(4k|uhd|fhd|full ?hd|hdcam|hd|sd|cam|ts|h\.?26[45]|hevc|hybrid|dublado|dub|legendado|leg|dual(?: [aá]udio)?|nacional)\s*$/i;

function parseName(raw) {
  let name = String(raw || '').trim();
  const legendado = LEGENDADO.test(name);
  let year = null;
  name = name.replace(/\[[^\]]*\]/g, ' ');
  name = name.replace(/\(([^)]*)\)/g, (m, inside) => {
    const y = /^\s*((?:19|20)\d{2})\s*$/.exec(inside);
    if (y) { year = Number(y[1]); return ' '; }
    return /^\s*(l|leg|legendado|dub|dublado|4k|hd|fhd|cam)\s*$/i.test(inside) ? ' ' : m;
  });
  name = name.replace(/\s+/g, ' ').trim();
  // etiquetas e ano soltos só no fim do nome, para não mutilar títulos como "Cam"
  for (;;) {
    let next = name.replace(TAG, '').trim();
    const y = /^(.+?)\s*[-|]\s*((?:19|20)\d{2})$/.exec(next);
    if (y) { year = year || Number(y[2]); next = y[1].trim(); }
    if (!next || next === name) break;
    name = next;
  }
  name = name.replace(/\s*[-|:]\s*$/, '').trim();
  return { title: name || String(raw || '').trim(), year, legendado };
}

const normalize = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/&/g, ' e ').replace(/[^a-z0-9]+/g, ' ').trim();
const yearOf = (v) => { const m = /\b(19|20)\d{2}\b/.exec(String(v || '')); return m ? Number(m[0]) : null; };
const closeYears = (a, b) => !a || !b || Math.abs(a - b) <= 1;
const safeExt = (v) => (/^[a-z0-9]{2,5}$/i.test(String(v || '')) ? String(v).toLowerCase() : 'mp4');
const tmdbOf = (o) => { const n = Number(o?.tmdb_id || o?.tmdb); return Number.isInteger(n) && n > 0 ? n : null; };
const dateOf = (v) => (/^(19|20)\d{2}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : null);
const httpUrl = (v) => (/^https?:\/\//i.test(String(v || '')) ? String(v) : null);

// Lista crua do painel → um item por título (versões juntas), sem adultos, mais novos primeiro
function buildItems(kind, rows, categories) {
  const cfg = KINDS[kind];
  const catName = new Map((categories || []).map(c => [String(c.category_id), c.category_name || '']));
  const allowed = new Set([...catName].filter(([, n]) => !isAdultCategory(n)).map(([id]) => id));
  const groups = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = String(row?.[cfg.idField] || '');
    const cat = String(row?.category_id || '');
    if (!/^\d+$/.test(id) || !allowed.has(cat) || String(row.is_adult) === '1' || ADULT.test(row.name || '')) continue;
    const p = parseName(row.name || row.title);
    const year = p.year || yearOf(row.year) || yearOf(row.releaseDate || row.release_date || row.releasedate);
    const tmdb = tmdbOf(row);
    const norm = normalize(p.title);
    if (!norm) continue;
    const key = tmdb ? `t${tmdb}` : `n${norm}|${year || ''}`;
    const variant = { id, ext: safeExt(row.container_extension), legendado: p.legendado || /legendad/i.test(catName.get(cat) || '') };
    const added = Number(row.added || row.last_modified) || 0;
    // no painel o gênero vem no campo "genre" (séries) ou só no nome da categoria (filmes)
    const genreText = normalize(`${row.genre || ''} ${catName.get(cat) || ''}`);
    const release = dateOf(row.releaseDate || row.release_date || row.releasedate);
    const g = groups.get(key);
    if (g) {
      if (!g.genreText.includes(genreText)) g.genreText += ` ${genreText}`;
      g.release = g.release || release;
      g.rating = g.rating || Number(row.rating) || null;
      g.variants.push(variant);
      g.added = Math.max(g.added, added);
      g.year = g.year || year;
      g.poster = g.poster || httpUrl(row.stream_icon || row.cover);
    } else {
      groups.set(key, {
        title: p.title, norm, year, tmdb, added, genreText, release, variants: [variant],
        poster: httpUrl(row.stream_icon || row.cover),
        rating: Number(row.rating) || null,
      });
    }
  }
  const items = [...groups.values()];
  for (const it of items) {
    it.variants.sort((a, b) => Number(a.legendado) - Number(b.legendado) || Number(a.id) - Number(b.id));
    it.id = it.variants[0].id;
  }
  return items.sort((a, b) => b.added - a.added);
}

// ───────────── o que já é nosso ─────────────
function indexOurs(rows, yearField) {
  const tmdb = new Map(), names = new Map();
  for (const r of rows || []) {
    if (r.tmdb_id) tmdb.set(Number(r.tmdb_id), r.id);
    for (const n of [normalize(parseName(r.title).title), normalize(r.original_title)]) {
      if (!n) continue;
      if (!names.has(n)) names.set(n, []);
      names.get(n).push({ id: r.id, year: Number(r[yearField]) || null });
    }
  }
  return { tmdb, names };
}
// id do nosso título equivalente, ou null
function findOurs(index, item) {
  if (item.tmdb && index.tmdb.has(item.tmdb)) return index.tmdb.get(item.tmdb);
  const hit = (index.names.get(item.norm) || []).find(o => closeYears(o.year, item.year));
  return hit ? hit.id : null;
}

// Releitura a cada minuto: o título adicionado no admin esconde o do IPTV logo em seguida
const oursCache = {};
async function loadOurs(kind) {
  const hit = oursCache[kind];
  if (hit && Date.now() - hit.at < 60000) return hit;
  const { table, yearField } = KINDS[kind];
  const { data, error } = await fetchAll(() => supabase.from(table)
    .select(`id, tmdb_id, title, original_title, ${yearField}, rating, genres, release_date, created_at, views`)
    .eq('is_active', true).order('id'));
  if (error) throw error;
  const rows = data || [];
  oursCache[kind] = { at: Date.now(), index: indexOurs(rows, yearField), entries: rows.map(r => ourEntry(r, yearField)) };
  return oursCache[kind];
}
const ours = async (kind) => (await loadOurs(kind)).index;
// com fornecedor próprio o catálogo do FlixHome sai de cena: nada nosso para esconder ou misturar
const NONE = { index: indexOurs([], 'year'), entries: [] };
const mineFor = (cred, kind) => (cred.external ? NONE : loadOurs(kind));

// ───────────── cache do catálogo ─────────────
// Contas com o mesmo pacote veem as mesmas categorias, então dividem o mesmo catálogo.
const CATALOG_TTL = 6 * 3600 * 1000;
const categoryCache = new Map(); // usuário do painel → { at, categories }
const catalogCache = new Map();  // tipo+categorias → { at, items, loading }

async function categoriesOf(cred, kind) {
  const key = `${kind}|${cred.external ? cred.provider : ''}|${cred.xc_username}`;
  const hit = categoryCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60000) return hit.categories;
  const categories = await xc(cred, KINDS[kind].categories);
  if (!Array.isArray(categories)) {
    // sem dados da conta no log: só o formato da resposta
    const shape = categories && typeof categories === 'object' ? `objeto com ${Object.keys(categories).slice(0, 5).join(', ') || 'nada'}` : String(typeof categories);
    throw new Error(`servidor IPTV não devolveu as categorias (veio ${shape})`);
  }
  if (categoryCache.size > 500) categoryCache.clear();
  categoryCache.set(key, { at: Date.now(), categories });
  return categories;
}

async function catalog(cred, kind) {
  const categories = await categoriesOf(cred, kind);
  const key = `${kind}|${cred.external ? cred.server_url || '' : ''}|${crypto.createHash('sha1').update(categories.map(c => c.category_id).sort().join(',')).digest('hex')}`;
  let entry = catalogCache.get(key);
  if (entry?.items && Date.now() - entry.at < CATALOG_TTL) return entry.items;
  if (!entry?.loading) {
    const loading = xc(cred, KINDS[kind].list, '', 90000).then(rows => {
      if (!Array.isArray(rows)) throw new Error('servidor IPTV não devolveu a lista');
      const items = buildItems(kind, rows, categories);
      if (catalogCache.size >= 12) catalogCache.delete(catalogCache.keys().next().value);
      catalogCache.set(key, { at: Date.now(), items });
      return items;
    }).catch(e => {
      const old = catalogCache.get(key);
      if (old?.items) { catalogCache.set(key, { at: Date.now() - CATALOG_TTL + 5 * 60000, items: old.items }); return old.items; }
      catalogCache.delete(key);
      throw e;
    });
    entry = { ...(entry || {}), loading };
    catalogCache.set(key, entry);
  }
  const all = await (entry.items || entry.loading); // lista vencida continua servindo enquanto atualiza
  return cred.kids ? all.filter(it => kidSafe(it.genreText)) : all;
}

const publicItem = (kind, it) => ({
  id: it.id, kind, title: it.title, year: it.year, poster_url: it.poster, rating: it.rating,
  dubbing: it.variants.some(v => !v.legendado), subtitled: it.variants.some(v => v.legendado),
});

async function list(cred, kind, query = {}) {
  const { page = 1, limit = 21 } = query;
  const [items, { index }] = await Promise.all([catalog(cred, kind), mineFor(cred, kind)]);
  const filters = readFilters(query);
  const size = Math.min(60, Math.max(1, Number(limit) || 21));
  const at = (Math.max(1, Number(page) || 1) - 1) * size;
  const visible = items.filter(it => !findOurs(index, it) && matches(iptvEntry(it), filters));
  return { data: visible.slice(at, at + size).map(it => publicItem(kind, it)), total: visible.length, has_more: at + size < visible.length };
}

// Nomes que o painel costuma usar para os gêneros do FlixHome
const GENRE_ALIASES = [
  ['acao', 'action'], ['aventura', 'adventure'], ['animacao', 'animation', 'desenho', 'desenhos', 'anime', 'animes'],
  ['comedia', 'comedy'], ['crime', 'policial'], ['documentario', 'documentarios', 'docs', 'documentary'], ['drama', 'dramas'],
  ['fantasia', 'fantasy'], ['ficcao cientifica', 'ficcao', 'sci fi', 'scifi', 'science fiction'], ['terror', 'horror'],
  ['misterio', 'mystery'], ['romance', 'romances'], ['suspense', 'thriller'], ['familia', 'family', 'infantil', 'kids'],
  ['guerra', 'war'], ['faroeste', 'western'], ['musica', 'musical', 'music'], ['historia', 'history'],
];
function genreWords(name) {
  const n = normalize(name);
  const group = GENRE_ALIASES.find(g => g.includes(n));
  // "Action & Adventure" e parecidos: vale qualquer uma das partes
  return group || n.split(/ e | /).filter(w => w.length > 3).flatMap(w => GENRE_ALIASES.find(g => g.includes(w)) || [w]);
}
const hasWord = (text, word) => ` ${text} `.includes(` ${word} `);

function ourEntry(r, yearField) {
  return {
    ours: true, id: r.id, title: r.title || '', norm: normalize(`${r.title || ''} ${r.original_title || ''}`),
    year: Number(r[yearField]) || null, rating: Number(r.rating) || 0, release: dateOf(r.release_date),
    added: Date.parse(r.created_at) || 0, views: Number(r.views) || 0,
    genres: (r.genres || []).map(normalize),
  };
}
const iptvEntry = (it) => ({
  ours: false, item: it, title: it.title, norm: it.norm, year: it.year || null, rating: it.rating || 0,
  release: it.release || null, added: it.added * 1000, views: 0, genreText: it.genreText,
});

function readFilters(q = {}) {
  const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };
  const days = num(q.released_days);
  return {
    words: normalize(String(q.search || '').slice(0, 100)).split(' ').filter(Boolean),
    genres: String(q.genre || '').split(',').map(g => g.trim()).filter(Boolean),
    yearFrom: num(q.year) || num(q.year_from), yearTo: num(q.year) || num(q.year_to),
    minRating: num(q.min_rating),
    since: days ? new Date(Date.now() - days * 86400000).toISOString().slice(0, 10) : null,
    sort: ['created_at', 'release_date', 'year', 'year_start', 'rating', 'views', 'title'].includes(q.sort) ? q.sort : 'created_at',
    asc: q.order === 'asc',
  };
}

function matches(e, f) {
  if (!f.words.every(w => e.norm.includes(w))) return false;
  if (f.genres.length) {
    const ok = f.genres.some(g => (e.ours ? e.genres.includes(normalize(g)) : genreWords(g).some(w => hasWord(e.genreText, w))));
    if (!ok) return false;
  }
  if (f.yearFrom && !(e.year >= f.yearFrom)) return false;
  if (f.yearTo && !(e.year && e.year <= f.yearTo)) return false;
  if (f.minRating && !(e.rating >= f.minRating)) return false;
  if (f.since && !(e.release && e.release >= f.since && e.release <= new Date().toISOString().slice(0, 10))) return false;
  return true;
}

const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });
function sorter(f) {
  const value = {
    created_at: e => e.added, views: e => e.views, rating: e => e.rating,
    year: e => e.year || 0, year_start: e => e.year || 0,
    release_date: e => e.release || (e.year ? `${e.year}-01-01` : ''),
  }[f.sort];
  const dir = f.asc ? 1 : -1;
  return (a, b) => {
    if (f.sort === 'title') return dir * collator.compare(a.title, b.title) || Number(b.ours) - Number(a.ours);
    const x = value(a), y = value(b);
    // quem não tem o dado vai para o fim nos dois sentidos
    if (!x !== !y) return x ? -1 : 1;
    if (x !== y) return (x < y ? -1 : 1) * dir;
    return Number(b.ours) - Number(a.ours) || b.added - a.added; // empate: os nossos primeiro
  };
}

// Mesma regra do catálogo público
const OUR_FIELDS = {
  movies: 'id, tmdb_id, title, original_title, synopsis, year, duration, rating, genres, poster_url, backdrop_url, trailer_url, age_rating, file_dubbing, file_subtitled, file_cinema, file_4k, file_color, file_bw, subtitle_pt, subtitle_en, subtitle_es, is_featured, views, release_date',
  series: 'id, tmdb_id, title, original_title, synopsis, year_start, year_end, total_seasons, rating, genres, poster_url, backdrop_url, trailer_url, age_rating, status, is_featured, views, release_date',
};

// Filmes ou séries dos dois catálogos numa lista só: busca, filtra e ordena ANTES de paginar.
//   source = 'all' (padrão) | 'iptv'
async function browse(cred, kind, query = {}, maxSize = 60) {
  const f = readFilters(query);
  const size = Math.min(maxSize, Math.max(1, Number(query.limit) || 24));
  const page = Math.max(1, Number(query.page) || 1);
  const onlyIptv = cred.external || query.source === 'iptv';
  const mine = await mineFor(cred, kind);
  let iptvFailed = false;
  const items = await catalog(cred, kind).catch(e => { if (onlyIptv) throw e; iptvFailed = true; return []; });

  const ourList = onlyIptv ? [] : mine.entries.filter(e => matches(e, f));
  const iptvList = [];
  for (const it of items) {
    if (findOurs(mine.index, it)) continue;
    const e = iptvEntry(it);
    if (matches(e, f)) iptvList.push(e);
  }
  const all = ourList.concat(iptvList).sort(sorter(f));
  const slice = all.slice((page - 1) * size, page * size);

  const ids = slice.filter(e => e.ours).map(e => e.id);
  const full = new Map();
  if (ids.length) {
    const { data, error } = await supabase.from(KINDS[kind].table).select(OUR_FIELDS[kind]).in('id', ids);
    if (error) throw error;
    for (const row of data || []) full.set(row.id, row);
  }
  return {
    data: slice.map(e => (e.ours ? full.get(e.id) : { ...publicItem(kind, e.item), iptv: true })).filter(Boolean),
    page, total: all.length, total_pages: Math.ceil(all.length / size), has_more: page * size < all.length,
    ours_total: ourList.length, iptv_total: iptvList.length, iptv_failed: iptvFailed,
  };
}

// Só ids que estão no catálogo filtrado (nunca um adulto digitado à mão)
async function findItem(cred, kind, id) {
  const items = await catalog(cred, kind);
  return items.find(it => it.variants.some(v => v.id === String(id))) || null;
}

const mediaUrl = (cred, type, id, ext) =>
  `${serversOf(cred)[0]}/${type}/${encodeURIComponent(cred.xc_username)}/${encodeURIComponent(cred.xc_password)}/${id}.${ext}`;

// O painel nem sempre informa o TMDB, e é por ele que a legenda é encontrada
const tmdbCache = new Map();
async function guessTmdb(kind, item) {
  if (!process.env.TMDB_API_KEY) return null;
  const key = `${kind}|${item.norm}|${item.year || ''}`;
  if (tmdbCache.has(key)) return tmdbCache.get(key);
  try {
    const movie = kind === 'movies';
    const { data } = await axios.get(`https://api.themoviedb.org/3/search/${movie ? 'movie' : 'tv'}`, {
      params: { api_key: process.env.TMDB_API_KEY, language: 'pt-BR', query: item.title }, timeout: 6000,
    });
    const hit = (data.results || []).find(r => [r.title, r.name, r.original_title, r.original_name].some(n => n && normalize(n) === item.norm)
      && closeYears(yearOf(r.release_date || r.first_air_date), item.year));
    if (tmdbCache.size > 2000) tmdbCache.clear();
    tmdbCache.set(key, hit?.id || null);
    return hit?.id || null;
  } catch { return null; }
}

// versões no formato do player: { dubbing: {id, ext}, subtitled: {id, ext} }
function versionsOf(variants) {
  const out = {};
  for (const v of variants) {
    const key = v.legendado ? 'subtitled' : 'dubbing';
    if (!out[key]) out[key] = { id: v.id, ext: v.ext };
  }
  return out;
}

async function movieDetail(cred, id) {
  const item = await findItem(cred, 'movies', id);
  if (!item) return null;
  const raw = await xc(cred, 'get_vod_info', `&vod_id=${item.id}`).catch(() => null);
  const info = raw?.info || {};
  return {
    ...publicItem('movies', item),
    our_id: findOurs((await mineFor(cred, 'movies')).index, { ...item, tmdb: item.tmdb || tmdbOf(info) }),
    tmdb_id: item.tmdb || tmdbOf(info) || await guessTmdb('movies', item),
    synopsis: info.plot || info.description || '',
    genre: info.genre || '',
    duration: info.duration || '',
    poster_url: item.poster || httpUrl(info.movie_image || info.cover_big),
    backdrop_url: httpUrl([].concat(info.backdrop_path || [])[0]),
    versions: versionsOf(item.variants),
  };
}

// Junta os episódios das variantes (dublada e legendada são séries separadas no painel)
async function episodesOf(cred, item) {
  const wanted = [];
  for (const legendado of [false, true]) {
    const v = item.variants.find(x => x.legendado === legendado);
    if (v) wanted.push(v);
  }
  const episodes = new Map();
  let info = {};
  for (const v of wanted) {
    const raw = await xc(cred, 'get_series_info', `&series_id=${v.id}`, 30000);
    if (!info.plot) info = raw?.info || info;
    const groups = raw?.episodes && typeof raw.episodes === 'object' ? Object.entries(raw.episodes) : [];
    for (const [season, rows] of groups) {
      for (const e of [].concat(rows || [])) {
        const s = Number(e.season ?? season), n = Number(e.episode_num);
        if (!/^\d+$/.test(String(e.id)) || !Number.isFinite(s) || !Number.isFinite(n)) continue;
        const key = `${s}x${n}`;
        const ep = episodes.get(key) || {
          season_number: s, episode_number: n,
          // o painel costuma repetir o nome da série: "Série - S01E02 - Nome"
          title: String(e.title || '').replace(/^.*?\bS\d+\s?E\d+\b\s*[-:|]?\s*/i, '').trim() || `Episódio ${n}`,
          thumbnail_url: httpUrl(e.info?.movie_image),
          versions: {},
        };
        const slot = v.legendado ? 'subtitled' : 'dubbing';
        if (!ep.versions[slot]) ep.versions[slot] = { id: String(e.id), ext: safeExt(e.container_extension) };
        episodes.set(key, ep);
      }
    }
  }
  return { info, episodes: [...episodes.values()].sort((a, b) => a.season_number - b.season_number || a.episode_number - b.episode_number) };
}

async function seriesDetail(cred, id) {
  const item = await findItem(cred, 'series', id);
  if (!item) return null;
  const { info, episodes } = await episodesOf(cred, item);
  return {
    ...publicItem('series', item),
    our_id: findOurs((await mineFor(cred, 'series')).index, { ...item, tmdb: item.tmdb || tmdbOf(info) }),
    tmdb_id: item.tmdb || tmdbOf(info) || await guessTmdb('series', item),
    synopsis: info.plot || '',
    genre: info.genre || '',
    poster_url: item.poster || httpUrl(info.cover),
    backdrop_url: httpUrl([].concat(info.backdrop_path || [])[0]),
    episodes,
  };
}

// Série que existe nos dois: devolve só os episódios que o FlixHome ainda não tem
async function extraEpisodes(cred, ourSeriesId) {
  if (cred.external) return [];
  const { data: serie } = await supabase.from('series').select('id, tmdb_id, title, original_title, year_start').eq('id', ourSeriesId).maybeSingle();
  if (!serie) return [];
  const index = indexOurs([serie], 'year_start');
  const items = await catalog(cred, 'series');
  const matches = items.filter(it => findOurs(index, it));
  if (!matches.length) return [];
  const merged = { variants: matches.flatMap(m => m.variants) };
  const [{ episodes }, mine] = await Promise.all([
    episodesOf(cred, merged),
    fetchAll(() => supabase.from('episodes').select('season_number, episode_number').eq('series_id', serie.id).eq('is_active', true).order('id')),
  ]);
  if (mine.error) throw mine.error;
  const have = new Set((mine.data || []).map(e => `${e.season_number}x${e.episode_number}`));
  return episodes.filter(e => !have.has(`${e.season_number}x${e.episode_number}`));
}

async function enabled() {
  const { data } = await supabase.from('system_settings').select('value').eq('key', 'iptv_vod_enabled').maybeSingle();
  return data?.value === 'true';
}

// Diagnóstico do admin: o que o servidor IPTV entrega para uma conta
async function diagnose(cred) {
  const out = {};
  for (const kind of Object.keys(KINDS)) {
    try {
      const categories = await categoriesOf(cred, kind);
      const rows = await xc(cred, KINDS[kind].list, '', 90000);
      if (!Array.isArray(rows)) throw new Error('lista em formato inesperado');
      const items = buildItems(kind, rows, categories);
      const index = await ours(kind);
      const hidden = items.filter(it => findOurs(index, it));
      out[kind] = {
        received: rows.length, titles: items.length, hidden_ours: hidden.length, visible: items.length - hidden.length,
        with_tmdb: rows.filter(r => tmdbOf(r)).length,
        adult_categories: categories.filter(c => isAdultCategory(c.category_name)).length,
        sample: items.slice(0, 5).map(it => `${it.title}${it.year ? ` (${it.year})` : ''}`),
      };
    } catch (e) { out[kind] = { error: e.message }; }
  }
  return out;
}

module.exports = {
  KINDS, servers, list, browse, movieDetail, seriesDetail, extraEpisodes, diagnose, enabled, mediaUrl,
  parseName, normalize, buildItems, indexOurs, findOurs,
};
