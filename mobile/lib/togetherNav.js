import api from './api';
import { iptvSubtitles } from './iptvEpisodes';

const VERSION_ORDER = ['dubbing', 'subtitled', 'cinema', '4k', 'color', 'bw'];

// Monta os params do player pra um filme/episódio (mesmo formato das telas de detalhe)
export function buildPlayerParams(type, c, { title, seriesId, room } = {}) {
  const versions = type === 'movie'
    ? { dubbing: c.file_dubbing || null, subtitled: c.file_subtitled || null, cinema: c.file_cinema || null, '4k': c.file_4k || null }
    : { dubbing: c.file_dubbing || null, subtitled: c.file_subtitled || null, cinema: c.file_cinema || null, color: c.file_color || null, bw: c.file_bw || null };
  const first = VERSION_ORDER.find(k => versions[k]);
  if (!first) return null;
  const params = {
    url: versions[first],
    title: title || c.title,
    id: String(c.id),
    type,
    currentVersion: first,
    versions: JSON.stringify(versions),
    subtitles: JSON.stringify({ pt: c.subtitle_pt || null, en: c.subtitle_en || null, es: c.subtitle_es || null }),
    room,
  };
  if (type === 'episode' && seriesId) params.seriesId = String(seriesId);
  return params;
}

// Anfitrião: cria a sala e abre a sala de espera (lobby)
export async function startTogether(router, { type, content, title, seriesId }) {
  const { data: room } = await api.post('/together/rooms', {
    content_type: type === 'movie' ? 'movie' : 'episode',
    content_id: String(content.id), title, poster_url: content.poster_url || null,
  });
  const params = buildPlayerParams(type, content, { title, seriesId, room: room.code });
  if (!params) throw new Error('Vídeo indisponível');
  router.push({ pathname: '/juntos-sala', params: { code: room.code, host: '1', player: JSON.stringify(params) } });
}

// Sala de um filme ou episódio do IPTV. params: os mesmos que abririam o player sozinho
export async function startTogetherIptv(router, { ref, title, poster, params }) {
  const { data: room } = await api.post('/together/rooms', { content_type: 'iptv', content_id: ref, title, poster_url: poster || null });
  const player = { ...params, room: room.code };
  delete player.startAt;
  router.push({ pathname: '/juntos-sala', params: { code: room.code, host: '1', player: JSON.stringify(player) } });
}

// quem entra abre o mesmo título com os endereços da própria conta
async function iptvRoomParams(info) {
  const { data } = await api.get('/iptv/vod/play', { params: { ref: info.content_id }, timeout: 100000 });
  const version = data.versions.dubbing ? 'dubbing' : 'subtitled';
  if (!data.versions[version]) return null;
  const subtitles = await iptvSubtitles({ tmdb: data.tmdb_id, kind: data.kind, season: data.season, episode: data.episode });
  return {
    url: data.versions[version], title: info.title, type: 'iptv', currentVersion: version, room: info.code,
    versions: JSON.stringify(data.versions), subtitles: JSON.stringify(subtitles), posterUrl: data.poster_url || '',
    iptvRef: data.ref, iptvTmdb: String(data.tmdb_id || ''),
    iptvMeta: JSON.stringify({ title: data.title, episode_title: data.episode_title, poster_url: data.poster_url || '' }),
  };
}

// Convidado: busca a sala; se já começou vai direto pro player, senão entra na sala de espera
export async function joinTogether(router, code) {
  const { data: info } = await api.get(`/together/rooms/${code}`);
  let params;
  if (info.content_type === 'iptv') params = await iptvRoomParams(info);
  else {
    const isMovie = info.content_type === 'movie';
    const { data: c } = await api.get(isMovie ? `/movies/${info.content_id}` : `/episodes/${info.content_id}`);
    params = buildPlayerParams(isMovie ? 'movie' : 'episode', c, { title: info.title, seriesId: c.series_id, room: info.code });
  }
  if (!params) throw new Error('Vídeo indisponível');
  if (info.started) router.replace({ pathname: '/player', params });
  else router.replace({ pathname: '/juntos-sala', params: { code: info.code, host: '0', player: JSON.stringify(params) } });
}
