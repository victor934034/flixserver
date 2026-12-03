// Legenda em português para filmes e episódios do IPTV (que não têm legenda cadastrada):
// busca no OpenSubtitles na hora de assistir e guarda um tempo para não gastar o limite do dia à toa.
const os = require('./opensubtitles');
const { pickBest, srtToVtt } = require('./subtitleAuto');

const HIT_MS = 12 * 3600 * 1000, MISS_MS = 3600 * 1000, MAX = 300;
const cache = new Map(); // chave → { at, vtt }
const pending = new Map();

const keyOf = ({ tmdb, kind, season, episode }) => (kind === 'episode' ? `e${tmdb}:${season}x${episode}` : `m${tmdb}`);

function valid({ tmdb, kind, season, episode }) {
  const n = (v) => Number.isInteger(Number(v)) && Number(v) >= 0;
  return /^\d+$/.test(String(tmdb)) && Number(tmdb) > 0 && (kind === 'movie' || (kind === 'episode' && n(season) && n(episode)));
}

async function search(q) {
  for (const lang of ['pt-BR', 'pt-PT']) {
    const best = pickBest(await os.searchSubtitles({ tmdbId: q.tmdb, type: q.kind, lang, seasonNumber: q.season, episodeNumber: q.episode }));
    if (!best) continue;
    const link = await os.getDownloadLink(best.attributes.files[0].file_id);
    const vtt = srtToVtt((await os.downloadContent(link)).toString('utf-8'));
    if (vtt.length >= 200) return vtt;
  }
  return null;
}

// Devolve a legenda em WebVTT ou null
async function find(q) {
  if (!valid(q) || !process.env.OPENSUBTITLES_API_KEY) return null;
  const key = keyOf(q);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (hit.vtt ? HIT_MS : MISS_MS)) return hit.vtt;
  if (pending.has(key)) return pending.get(key);
  const job = search(q).catch(e => { console.warn('[iptv-legenda]', e.message); return undefined; }).then(vtt => {
    pending.delete(key);
    if (vtt === undefined) return null; // falha momentânea: não guarda
    if (cache.size >= MAX) cache.delete(cache.keys().next().value);
    cache.set(key, { at: Date.now(), vtt });
    return vtt;
  });
  pending.set(key, job);
  return job;
}

module.exports = { find, valid, keyOf };
