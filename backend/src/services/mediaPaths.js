// Onde cada vídeo mora no Backblaze: episódios em series/Nome/TemporadaNN/, filmes em movies/.
const { sanitizeFilename } = require('./backblaze');

// Arquivo solto na raiz com cara de episódio (S01E02, T1E2, 1x02) → caminho organizado.
// Retorna null se for filme, se já estiver em pasta de série ou se não der para identificar.
function seriesPathFor(fileName) {
  if (fileName.startsWith('series/')) return null;
  const slash = fileName.lastIndexOf('/');
  const base = slash >= 0 ? fileName.slice(slash + 1) : fileName;
  const match = base.match(/^(.+?)[.\s_-]+(?:[SsTt](\d{1,2})[Ee]|(\d{1,2})x)\d{1,2}/i);
  if (!match) return null;
  const season = parseInt(match[2] || match[3], 10);
  if (isNaN(season)) return null;
  const name = match[1].replace(/[._]/g, ' ')
    .replace(/\b(1080p|720p|4k|2160p|bluray|webrip|bdrip|hdrip|hdtv|x264|x265|hevc|aac|br)\b/gi, '')
    .trim();
  if (!name) return null;
  const folder = name.replace(/\s+/g, '.').replace(/[^a-zA-Z0-9.\-_]/g, '').replace(/\.+/g, '.').replace(/^\.+|\.+$/g, '');
  if (!folder) return null;
  return `series/${folder}/Temporada${String(season).padStart(2, '0')}/${sanitizeFilename(base)}`;
}

// Caminho final de um vídeo: série ou filme
function organizedPath(fileName) {
  if (fileName.startsWith('series/') || fileName.startsWith('movies/')) return fileName;
  const slash = fileName.lastIndexOf('/');
  const base = slash >= 0 ? fileName.slice(slash + 1) : fileName;
  return seriesPathFor(fileName) || `movies/${sanitizeFilename(base)}`;
}

module.exports = { seriesPathFor, organizedPath };
