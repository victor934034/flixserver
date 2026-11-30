const fs = require('fs');
const { createHash } = require('crypto');
const path = require('path');
const axios = require('axios');
const { buildMovieData, buildSeriesData, getDetails } = require('./tmdb');
const { uploadFileFromPath, getLatestFileVersion, sanitizeFilename } = require('./backblaze');
const { retryMediaRequest } = require('./mediaWork');

const mediaTypes = { '.mp4': 'video/mp4', '.mkv': 'video/x-matroska', '.webm': 'video/webm' };
const pad = number => String(number).padStart(2, '0');

async function tmdbSeason(id, season) {
  const token = process.env.TMDB_READ_TOKEN;
  const { data } = await axios.get('https://api.themoviedb.org/3/tv/' + id + '/season/' + season, {
    params: { language: 'pt-BR', api_key: token ? undefined : process.env.TMDB_API_KEY },
    headers: token ? { Authorization: 'Bearer ' + token } : undefined,
    timeout: 15000,
  });
  return data;
}

async function resolveEpisode(details, item, loadSeason) {
  let season = item.season;
  let position = item.episode;
  if (item.media_type === 'anime') {
    const seasons = (details.seasons || []).filter(s => s.season_number > 0 && s.episode_count > 0)
      .sort((a, b) => a.season_number - b.season_number);
    const match = seasons.find(s => {
      if (position <= s.episode_count) return true;
      position -= s.episode_count;
      return false;
    });
    if (!match) throw new Error('O episódio absoluto não consta nas temporadas do TMDB.');
    season = match.season_number;
  }
  const data = await loadSeason(details.id, season);
  const episodes = (data.episodes || []).filter(ep => ep.episode_number > 0)
    .sort((a, b) => a.episode_number - b.episode_number);
  const row = item.media_type === 'anime'
    ? episodes[position - 1]
    : episodes.find(ep => ep.episode_number === position) || episodes[position - 1];
  if (!row?.id || row.season_number !== season) {
    throw new Error('O episódio escolhido não foi encontrado na temporada do TMDB.');
  }
  return { season, episode: row.episode_number, row };
}

function objectName(details, item, ext, digest, episode) {
  const title = item.media_type === 'movie' ? details.title : details.name;
  const year = (details.release_date || details.first_air_date || '').slice(0, 4);
  const clean = (sanitizeFilename(title.replace(/[\\/]/g, ' ')).slice(0, 115) || 'TMDB').replace(/\.+$/, '');
  const slug = [clean, year, 'TMDB-' + details.id].filter(Boolean).join('.');
  const suffix = item.version === 'dubbing' ? 'Dublado' : 'Legendado';
  if (!episode) return 'movies/' + slug + '.' + suffix + '.' + digest + ext;
  const tag = 'S' + pad(episode.season) + 'E' + pad(episode.episode);
  return 'series/' + slug + '/Temporada' + pad(episode.season) + '/' + slug + '.' + tag + '.' + suffix + '.' + digest + ext;
}

async function fingerprint(file) {
  const hash = createHash('sha256');
  for await (const data of fs.createReadStream(file)) hash.update(data);
  return hash.digest('hex').slice(0, 20);
}

function validateFile(item) {
  const ext = path.extname(item.file).toLowerCase();
  const folder = { anime: 'anime', series: 'series', movie: 'movies' }[item.media_type];
  if (!folder || !mediaTypes[ext] || !path.isAbsolute(item.root) || !path.isAbsolute(item.file)) {
    throw new Error('O arquivo de origem é inválido.');
  }
  const root = fs.realpathSync(item.root);
  const file = fs.realpathSync(item.file);
  const relative = path.relative(root, file);
  const parts = relative.split(path.sep);
  const stat = fs.statSync(file);
  if (parts.length < 2 || (parts[0] !== folder && !(folder === 'series' && parts[0] === 'movies')) ||
      parts.includes('.flixhome-in-progress') || !stat.isFile() ||
      !stat.size || stat.size !== item.size || Math.abs(stat.mtimeMs - item.modified_ms) > 1) {
    throw new Error('O vídeo validado mudou ou saiu da pasta de downloads.');
  }
  return { file, ext, size: stat.size };
}

function publisher(db, cdnBase, dependencies = {}) {
  const detailsFor = dependencies.detailsFor || getDetails;
  const loadSeason = dependencies.loadSeason || tmdbSeason;
  const latest = dependencies.latest || getLatestFileVersion;
  const upload = dependencies.upload || uploadFileFromPath;

  async function read(table, key, projection) {
    const result = await db.from(table).select(projection).match(key).maybeSingle();
    if (result.error) throw result.error;
    return result.data;
  }
  async function ensure(table, key, data, projection) {
    const current = await read(table, key, projection);
    if (current) return current;
    const result = await db.from(table).upsert(data, {
      onConflict: Object.keys(key).join(','), ignoreDuplicates: true,
    });
    if (result.error) throw result.error;
    const inserted = await read(table, key, projection);
    if (!inserted) throw new Error('A identificação do título não foi confirmada no catálogo.');
    return inserted;
  }

  return async function publish(item, { onStage = () => {}, resumeUploads = false, onUploadProgress } = {}) {
    onStage('file');
    if (!['dubbing', 'subtitled'].includes(item.version)) throw new Error('Versão do catálogo inválida.');
    const type = item.media_type === 'movie' ? 'movie' : 'tv';
    const match = /^tmdb-(movie|tv)-([1-9]\d{0,9})$/.exec(item.catalog_id);
    if (!match || match[1] !== type) throw new Error('Selecione um título identificado pelo TMDB.');
    const { file, ext, size } = validateFile(item);
    const tmdbId = Number(match[2]);
    onStage('tmdb');
    const details = await retryMediaRequest(() => detailsFor(tmdbId, type));
    if (details?.id !== tmdbId) throw new Error('O título não foi confirmado no TMDB.');
    const episode = type === 'movie' ? null : await resolveEpisode(details, item,
      (id, season) => retryMediaRequest(() => loadSeason(id, season)));
    const variant = 'file_' + item.version;
    const projection = 'id,' + variant;
    const mapped = episode ? { catalog_season: episode.season, catalog_episode: episode.episode } : {};
    function published(name, id, series) {
      const notification = episode
        ? { type: 'series', title: details.name, seriesId: series.id, season: episode.season, episode: episode.episode }
        : { type: 'movie', title: details.title, id };
      return { status: 'published', name, ...mapped, notification };
    }
    const seriesKey = { tmdb_id: tmdbId };
    onStage('catalog');
    let table = 'movies', key = seriesKey, data;
    let series = null;
    if (episode) {
      table = 'episodes';
      series = await read('series', seriesKey, 'id');
      if (series) key = { series_id: series.id, season_number: episode.season, episode_number: episode.episode };
      const row = episode.row;
      data = {
        season_number: episode.season, episode_number: episode.episode, tmdb_episode_id: row.id,
        title: row.name || null, synopsis: row.overview || null, duration: row.runtime || null,
        thumbnail_url: row.still_path ? 'https://image.tmdb.org/t/p/w500' + row.still_path : null,
        air_date: row.air_date || null,
      };
    } else {
      data = buildMovieData(details);
    }
    let record = !episode || series ? await read(table, key, projection) : null;
    if (record?.[variant]) return { status: 'already_published', ...mapped };

    onStage('file');
    const name = objectName(details, item, ext, await fingerprint(file), episode);
    onStage('backblazeLookup');
    const remote = await retryMediaRequest(() => latest(name));
    if (remote && Number(remote.contentLength) !== size) {
      throw new Error('Já existe um objeto incompatível com o nome calculado no Backblaze.');
    }
    if (!remote) {
      onStage('backblazeUpload');
      await upload(file, name, mediaTypes[ext], { resume: resumeUploads, onProgress: onUploadProgress });
    }
    onStage('catalog');
    const url = cdnBase.replace(/\/+$/, '') + '/' + name.split('/').map(encodeURIComponent).join('/');

    if (episode && !series) {
      series = await ensure('series', seriesKey, buildSeriesData(details), 'id');
      key = { series_id: series.id, season_number: episode.season, episode_number: episode.episode };
    }
    if (!record) {
      record = await ensure(table, key, { ...data, ...key, [variant]: url }, projection);
      if (record[variant] === url) return published(name, record.id, series);
    }
    if (record[variant]) return { status: 'already_published', ...mapped };
    const fill = db.from(table).update({ [variant]: url }).eq('id', record.id);
    const condition = record[variant] === '' ? fill.eq(variant, '') : fill.is(variant, null);
    const updated = await condition.select('id').maybeSingle();
    if (updated.error) throw updated.error;
    return updated.data ? published(name, updated.data.id, series) : { status: 'already_published', ...mapped };
  };
}

module.exports = { publisher, resolveEpisode };
