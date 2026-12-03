const axios = require('axios');

const BASE = 'https://api.opensubtitles.com/api/v1';

// Erro com o que o OpenSubtitles disse: `quota` = acabou o limite de downloads do dia,
// `retryAfter` = segundos de espera quando ele pede calma (429).
class OpenSubtitlesError extends Error {
  constructor(message, { status, quota = false, retryAfter = 0, resetAt = null } = {}) {
    super(message);
    this.name = 'OpenSubtitlesError';
    this.status = status;
    this.quota = quota;
    this.retryAfter = retryAfter;
    this.resetAt = resetAt;
  }
}

function getHeaders(token) {
  const key = process.env.OPENSUBTITLES_API_KEY;
  if (!key) throw new Error('OPENSUBTITLES_API_KEY não configurado no servidor');
  return {
    'Api-Key': key,
    'User-Agent': 'FlixHome v1.0',
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

// Com usuário e senha do OpenSubtitles (OPENSUBTITLES_USERNAME / OPENSUBTITLES_PASSWORD) o limite diário de
// downloads é bem maior. Sem eles, vale o limite da chave. O login vale ~24h; guardamos por 20h.
let session = null;
async function login() {
  const username = process.env.OPENSUBTITLES_USERNAME, password = process.env.OPENSUBTITLES_PASSWORD;
  if (!username || !password) return null;
  if (session && Date.now() - session.at < 20 * 3600 * 1000) return session;
  const { data } = await axios.post(`${BASE}/login`, { username, password }, { headers: getHeaders(), timeout: 20000 });
  session = { at: Date.now(), token: data.token, base: data.base_url ? `https://${data.base_url}/api/v1` : BASE };
  return session;
}

// O OpenSubtitles aceita poucas chamadas por segundo; este intervalo evita o 429
const GAP_MS = 350;
let lastCall = 0;
async function call(method, path, { params, body, timeout = 20000 } = {}) {
  const wait = lastCall + GAP_MS - Date.now();
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastCall = Date.now();
  const s = await login().catch(() => null);
  try {
    const { data } = await axios({
      method, url: `${s?.base || BASE}${path}`, params, data: body, timeout,
      headers: getHeaders(s?.token),
    });
    return data;
  } catch (e) {
    const r = e.response;
    if (!r) throw e;
    if (r.status === 401) session = null; // login vencido: o próximo pedido entra de novo
    const message = r.data?.message || e.message;
    const quota = r.status === 406 || (r.status !== 429 && /quota|limit/i.test(String(message)));
    throw new OpenSubtitlesError(message, {
      status: r.status, quota,
      retryAfter: Number(r.headers?.['retry-after']) || (r.status === 429 ? 5 : 0),
      resetAt: r.data?.reset_time_utc || null,
    });
  }
}

async function searchSubtitles({ tmdbId, type, lang, seasonNumber, episodeNumber }) {
  const params = { languages: lang, order_by: 'download_count', order_direction: 'desc' };
  if (type === 'episode') {
    params.parent_tmdb_id = String(tmdbId);
    params.season_number = String(seasonNumber);
    params.episode_number = String(episodeNumber);
    params.type = 'episode';
  } else {
    params.tmdb_id = String(tmdbId);
    params.type = 'movie';
  }
  const data = await call('get', '/subtitles', { params });
  return data.data || [];
}

async function getDownloadLink(fileId) {
  const data = await call('post', '/download', { body: { file_id: fileId } });
  return data.link;
}

async function downloadContent(url) {
  const { data } = await axios.get(url, { responseType: 'arraybuffer', timeout: 30000 });
  return Buffer.from(data);
}

module.exports = { searchSubtitles, getDownloadLink, downloadContent, OpenSubtitlesError };
