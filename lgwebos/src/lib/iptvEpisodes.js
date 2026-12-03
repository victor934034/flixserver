// (TV web: os caminhos da API começam com /api)
// Episódios do IPTV que completam uma série nossa: entram na mesma lista e no mesmo player,
// com o mesmo jeito dos episódios do FlixHome (e o "Continuar assistindo" funciona igual).
import api, { BASE_URL } from '../api/index.js';

export const iptvEpisodeId = (season, episode) => `iptv-${season}x${episode}`;
export const iptvOurRef = (seriesId, season, episode) => `o:${seriesId}:${season}x${episode}`;

// formato do episódio do IPTV → formato dos nossos episódios
export function asOurEpisodes(extra, seriesId) {
  return (Array.isArray(extra) ? extra : []).map(e => ({
    id: iptvEpisodeId(e.season_number, e.episode_number),
    iptv: true,
    iptvRef: iptvOurRef(seriesId, e.season_number, e.episode_number),
    series_id: seriesId,
    season_number: e.season_number,
    episode_number: e.episode_number,
    title: e.title,
    thumbnail_url: e.thumbnail_url || null,
    file_dubbing: e.versions?.dubbing || null,
    file_subtitled: e.versions?.subtitled || null,
  })).filter(e => e.file_dubbing || e.file_subtitled);
}

export async function loadExtraEpisodes(seriesId) {
  try {
    const { data } = await api.get(`/api/iptv/vod/extra-episodes/${seriesId}`, { timeout: 100000 });
    return asOurEpisodes(data, seriesId);
  } catch { return []; }
}

// "o:<série>:1x2" → "iptv-1x2" (a chave usada na lista de episódios)
export function keyOfRef(ref) {
  const m = /^(?:o:[0-9a-f-]+|s:\d+):(\d+)x(\d+)$/i.exec(String(ref || ''));
  return m ? iptvEpisodeId(Number(m[1]), Number(m[2])) : null;
}

// Pontos salvos do IPTV de uma série nossa, no formato do histórico (vira marcas e retomada)
export async function loadIptvRows({ profileId, seriesId, vodId }) {
  try {
    const { data } = await api.get('/api/iptv/vod/progress', { params: { profile_id: profileId || undefined, our_series_id: seriesId, vod_id: vodId } });
    return Array.isArray(data) ? data : [];
  } catch { return []; }
}

// Ponto onde a pessoa parou num filme/episódio do IPTV (segundos), ou 0
export async function resumeOf(ref, { profileId, vodId, seriesId }) {
  const rows = await loadIptvRows({ profileId, seriesId, vodId });
  const r = rows.find(x => x.ref === ref);
  if (!r || r.completed || !(r.progress > 5) || (r.duration > 0 && r.progress >= r.duration * 0.9)) return 0;
  return r.progress;
}

// Legenda em português do OpenSubtitles para um filme/episódio do IPTV, se existir: { pt: url } ou {}
export async function iptvSubtitles({ tmdb, kind, season, episode }) {
  if (!tmdb) return {};
  try {
    const { data } = await api.get('/api/iptv/vod/subtitle-url', { params: { tmdb, kind, season, episode }, timeout: 20000 });
    const origin = String(BASE_URL || '').replace(/\/$/, '');
    return data?.url ? { pt: `${origin}${data.url}` } : {};
  } catch { return {}; }
}

// ── Série do IPTV: lista de episódios no player (anterior/próximo), download e pular abertura ──
export function parseVodRef(ref) {
  const m = /^s:(\d+):(\d+)x(\d+)$/.exec(String(ref || ''));
  return m ? { vodId: m[1], season: Number(m[2]), episode: Number(m[3]) } : null;
}
export const iptvDownloadId = (ref) => `iptv-${String(ref).replace(/:/g, '-')}`;

// episódios de /iptv/vod/series/:id no formato do player
export function asVodEpisodes(list, vodId) {
  return (Array.isArray(list) ? list : []).map(e => {
    const ref = `s:${vodId}:${e.season_number}x${e.episode_number}`;
    return {
      id: iptvEpisodeId(e.season_number, e.episode_number), iptv: true, iptvRef: ref, downloadId: iptvDownloadId(ref),
      season_number: e.season_number, episode_number: e.episode_number, title: e.title, thumbnail_url: e.thumbnail_url || null,
      file_dubbing: e.versions?.dubbing || null, file_subtitled: e.versions?.subtitled || null,
    };
  }).filter(e => e.file_dubbing || e.file_subtitled);
}

export async function iptvSkipTimes({ tmdb, seriesId, season, episode }) {
  if (!tmdb && !seriesId) return null;
  try {
    const { data } = await api.get('/api/iptv/vod/skip-times', { params: { tmdb: tmdb || undefined, series_id: seriesId || undefined, season, episode }, timeout: 15000 });
    return data;
  } catch { return null; }
}

// Minha Lista: o título do IPTV entra como "iptv-<número>"
export const iptvListId = (vodId) => `iptv-${vodId}`;
