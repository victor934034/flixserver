// Catálogo de filmes e séries (VOD) do IPTV junto do catálogo do FlixHome.
//  - Título que já existe no FlixHome não aparece pelo IPTV (casa pelo TMDB ou por nome + ano).
//  - Categorias e itens adultos nunca entram.
//  - Dublado e legendado do mesmo título viram um item só.
//   Começa DESLIGADO: o admin liga em IPTV → Planos (system_settings.iptv_vod_enabled = 'true')
const crypto = require('crypto');
const axios = require('axios');
const { supabase, fetchAll } = require('./supabase');

const KINDS = {
  movies: { categories: 'get_vod_categories', list: 'get_vod_streams', idField: 'stream_id', table: 'movies', yearField: 'year' },
  series: { categories: 'get_series_categories', list: 'get_series', idField: 'series_id', table: 'series', yearField: 'year_start' },
};

const servers = () => (process.env.IPTV_SERVER_URL || '').split(',').map(u => u.trim().replace(/\/$/, '')).filter(Boolean);

// GET na player_api.php com failover. A mensagem de erro não leva a URL (tem usuário e senha).
async function xc(cred, action, extra = '', timeout = 20000) {
  let lastErr;
  for (const server of servers()) {
    try {
      const url = `${server}/player_api.php?username=${encodeURIComponent(cred.xc_username)}&password=${encodeURIComponent(cred.xc_password)}&action=${action}${extra}`;
      const { data } = await axios.get(url, { timeout, maxContentLength: 120 * 1024 * 1024 });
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
    const g = groups.get(key);
    if (g) {
      g.variants.push(variant);
      g.added = Math.max(g.added, added);
      g.year = g.year || year;
      g.poster = g.poster || httpUrl(row.stream_icon || row.cover);
    } else {
      groups.set(key, {
        title: p.title, norm, year, tmdb, added, variants: [variant],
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
async function ours(kind) {
  const hit = oursCache[kind];
  if (hit && Date.now() - hit.at < 60000) return hit.index;
  const { table, yearField } = KINDS[kind];
  const { data, error } = await fetchAll(() => supabase.from(table)
    .select(`id, tmdb_id, title, original_title, ${yearField}`).eq('is_active', true).order('id'));
  if (error) throw error;
  const index = indexOurs(data, yearField);
  oursCache[kind] = { at: Date.now(), index };
  return index;
}

// ───────────── cache do catálogo ─────────────
// Contas com o mesmo pacote veem as mesmas categorias, então dividem o mesmo catálogo.
const CATALOG_TTL = 6 * 3600 * 1000;
const categoryCache = new Map(); // usuário do painel → { at, categories }
const catalogCache = new Map();  // tipo+categorias → { at, items, loading }

async function categoriesOf(cred, kind) {
  const key = `${kind}|${cred.xc_username}`;
  const hit = categoryCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60000) return hit.categories;
  const categories = await xc(cred, KINDS[kind].categories);
  if (!Array.isArray(categories)) throw new Error('servidor IPTV não devolveu as categorias');
  if (categoryCache.size > 500) categoryCache.clear();
  categoryCache.set(key, { at: Date.now(), categories });
  return categories;
}

async function catalog(cred, kind) {
  const categories = await categoriesOf(cred, kind);
  const key = `${kind}|${crypto.createHash('sha1').update(categories.map(c => c.category_id).sort().join(',')).digest('hex')}`;
  let entry = catalogCache.get(key);
  if (entry?.items && Date.now() - entry.at < CATALOG_TTL) return entry.items;
  if (!entry?.loading) {
    const loading = xc(cred, KINDS[kind].list, '', 90000).then(rows => {
      if (!Array.isArray(rows)) throw new Error('servidor IPTV não devolveu a lista');
      const items = buildItems(kind, rows, categories);
      if (catalogCache.size >= 6) catalogCache.delete(catalogCache.keys().next().value);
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
  return entry.items || entry.loading; // lista vencida continua servindo enquanto atualiza
}

const publicItem = (kind, it) => ({
  id: it.id, kind, title: it.title, year: it.year, poster_url: it.poster, rating: it.rating,
  dubbing: it.variants.some(v => !v.legendado), subtitled: it.variants.some(v => v.legendado),
});

async function list(cred, kind, { search = '', page = 1, limit = 21 } = {}) {
  const [items, index] = await Promise.all([catalog(cred, kind), ours(kind)]);
  const words = normalize(search).split(' ').filter(Boolean);
  const size = Math.min(60, Math.max(1, Number(limit) || 21));
  const at = (Math.max(1, Number(page) || 1) - 1) * size;
  const visible = items.filter(it => !findOurs(index, it) && words.every(w => it.norm.includes(w)));
  return { data: visible.slice(at, at + size).map(it => publicItem(kind, it)), total: visible.length, has_more: at + size < visible.length };
}

// Só ids que estão no catálogo filtrado (nunca um adulto digitado à mão)
async function findItem(cred, kind, id) {
  const items = await catalog(cred, kind);
  return items.find(it => it.variants.some(v => v.id === String(id))) || null;
}

const mediaUrl = (cred, type, id, ext) =>
  `${servers()[0]}/${type}/${encodeURIComponent(cred.xc_username)}/${encodeURIComponent(cred.xc_password)}/${id}.${ext}`;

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
    our_id: findOurs(await ours('movies'), { ...item, tmdb: item.tmdb || tmdbOf(info) }),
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
    our_id: findOurs(await ours('series'), { ...item, tmdb: item.tmdb || tmdbOf(info) }),
    synopsis: info.plot || '',
    genre: info.genre || '',
    poster_url: item.poster || httpUrl(info.cover),
    backdrop_url: httpUrl([].concat(info.backdrop_path || [])[0]),
    episodes,
  };
}

// Série que existe nos dois: devolve só os episódios que o FlixHome ainda não tem
async function extraEpisodes(cred, ourSeriesId) {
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
  KINDS, servers, list, movieDetail, seriesDetail, extraEpisodes, diagnose, enabled, mediaUrl,
  parseName, normalize, buildItems, indexOurs, findOurs,
};
