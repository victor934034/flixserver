const fs = require('node:fs');
const path = require('node:path');
const axios = require('axios');
const router = require('express').Router();
const { adminMiddleware } = require('../middleware/admin');
const { supabase } = require('../services/supabase');
const { getDetails } = require('../services/tmdb');
const { publisher } = require('../services/downloadPublish');
const { notifyImportReport } = require('../services/importNotify');
const { createQueue, QueueError, lookup, workerTarget, catalogTarget, catalogEpisodes } = require('../services/goAnimeVpsQueue');

router.use(adminMiddleware);

const enabled = process.env.GOANIME_VPS_ENABLED === '1';
const root = process.env.GOANIME_VPS_DIR || '/var/lib/flixhome-goanime';
const binary = process.env.GOANIME_VPS_BIN || '/usr/local/bin/flixhome-goanime';
const concurrency = Number(process.env.GOANIME_VPS_CONCURRENCY || 3);
const required = ['TMDB_API_KEY', 'BACKBLAZE_KEY_ID', 'BACKBLAZE_APP_KEY', 'BACKBLAZE_BUCKET_ID', 'CDN_BASE_URL'];
let queue;
let reason = enabled ? 'Fila GoAnime da VPS indisponível.' : 'A fila GoAnime ainda não está habilitada no servidor.';

async function tmdb(endpoint, params = {}) {
  const { data } = await axios.get('https://api.themoviedb.org/3/' + endpoint, {
    params: { api_key: process.env.TMDB_API_KEY, language: 'pt-BR', ...params }, timeout: 15000,
  });
  return data;
}

if (enabled) {
  try {
    const missing = required.filter(key => !process.env[key]);
    if (missing.length) throw new QueueError('Configuração ausente no servidor: ' + missing.join(', '));
    if (!path.isAbsolute(root) || !path.isAbsolute(binary)) throw new QueueError('Configure caminhos absolutos na VPS.');
    fs.accessSync(binary, fs.constants.X_OK);
    const max = Number(process.env.GOANIME_VPS_MAX_FILE_GB || 25);
    if (!Number.isFinite(max) || max < 1 || max > 100) throw new QueueError('Limite por arquivo da VPS inválido.');
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 6) {
      throw new QueueError('O limite de tarefas simultâneas da VPS deve estar entre 1 e 6.');
    }
    queue = createQueue({
      root, binary, getDetails, concurrency, maxBytes: Math.floor(max * 1024 ** 3),
      getSeason: (id, season) => tmdb('tv/' + id + '/season/' + season),
      publish: publisher(supabase, process.env.CDN_BASE_URL),
      notifyPublished: item => notifyImportReport(supabase, { success: [item] }),
    });
    queue.start();
  } catch (error) {
    reason = error instanceof QueueError ? error.message : 'Confira o executável e o volume GoAnime da VPS.';
    console.warn('[goanime-vps]', reason);
  }
}

router.get('/status', (_req, res) => res.json({ ready: Boolean(queue), concurrency, message: queue ? 'Fila da VPS disponível.' : reason }));
router.use((_req, res, next) => queue ? next() : res.status(503).json({ error: reason }));

const action = fn => async (req, res) => {
  try { await fn(req, res); }
  catch (error) {
    if (error instanceof QueueError) return res.status(400).json({ error: error.message });
    if (error.response?.status === 404) return res.status(404).json({ error: 'Título ou temporada indisponível no TMDB.' });
    res.status(502).json({ error: 'Não foi possível consultar os metadados ou gravar a fila da VPS.' });
  }
};

const normalizedTitle = value => (value || '').normalize('NFD').toLowerCase()
  .replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

router.get('/search', action(async (req, res) => {
  const { q, type } = req.query;
  if (typeof q !== 'string' || q.trim().length < 2 || q.length > 160 || !['movie', 'series'].includes(type)) {
    throw new QueueError('Informe um título e escolha Filme ou Série.');
  }
  const [data, catalog] = await Promise.all([
    tmdb('search/' + (type === 'movie' ? 'movie' : 'tv'), { query: q.trim(), include_adult: false }),
    lookup(binary, '--catalog', { Query: q.trim(), Type: type }).catch(() => []),
  ]);
  const incomplete = catalog.length !== 4 || catalog.some(source => !source.Complete);
  const results = (data.results || []).slice(0, 15).map(row => {
    const title = row.title || row.name;
    const year = (row.release_date || row.first_air_date || '').slice(0, 4);
    const titles = [title, row.original_title || row.original_name].filter(Boolean).map(normalizedTitle);
    const sources = catalog.flatMap(source => {
      const matches = source.Titles.filter(entry => titles.includes(normalizedTitle(entry.Title)) &&
        (!year || !entry.Year || year === entry.Year));
      if (!matches.length) return [];
      return [{ name: source.Source, versions: [...new Set(matches.map(entry => entry.Version).filter(Boolean))] }];
    });
    return {
      id: row.id, title, year, sources, synopsis: row.overview,
      cover: row.poster_path ? 'https://image.tmdb.org/t/p/w185' + row.poster_path : '',
    };
  });
  res.json({ results, incomplete });
}));

router.get('/availability/:id', action(async (req, res) => {
  const { type, version, season, episode } = req.query;
  if (!/^[1-9]\d{0,9}$/.test(req.params.id) || !['movie', 'series'].includes(type) ||
      !['dubbing', 'subtitled'].includes(version) ||
      (type === 'series' && (typeof season !== 'string' || !/^[1-9]\d{0,3}$/.test(season) ||
        typeof episode !== 'string' || !/^[1-9]\d{0,4}$/.test(episode)))) {
    throw new QueueError('Selecione um título, a versão e o episódio que deseja consultar.');
  }
  const id = Number(req.params.id);
  const details = await getDetails(id, type === 'movie' ? 'movie' : 'tv');
  if (details?.id !== id) throw new QueueError('Título indisponível no TMDB.');
  let slot = { season: 0, episode: 1, sourceEpisode: 1 };
  if (type === 'series') {
    const seasonNumber = Number(season);
    if (!details.seasons?.some(row => row.season_number === seasonNumber && row.episode_count > 0)) {
      throw new QueueError('Temporada indisponível no TMDB.');
    }
    const data = await tmdb('tv/' + id + '/season/' + seasonNumber);
    slot = catalogEpisodes(data, seasonNumber)[Number(episode) - 1];
    if (!slot) throw new QueueError('Episódio indisponível no TMDB.');
  }
  let sources;
  try {
    sources = await lookup(binary, '--inspect', workerTarget({ ...catalogTarget(details, type, version), ...slot }));
  } catch (error) {
    if (error instanceof QueueError) throw error;
    return res.status(502).json({ error: 'A VPS não conseguiu consultar os players do GoAnime.' });
  }
  res.json(sources.map(row => ({
    name: row.Source, status: row.Status, qualities: row.Qualities, sharedPanel: row.SharedPanel,
  })));
}));

router.get('/seasons/:id', action(async (req, res) => {
  if (!/^[1-9]\d{0,9}$/.test(req.params.id)) throw new QueueError('Série inválida.');
  const details = await getDetails(Number(req.params.id), 'tv');
  res.json((details.seasons || []).filter(s => s.season_number > 0 && s.episode_count > 0)
    .map(s => ({ number: s.season_number, name: s.name, count: s.episode_count })));
}));

router.get('/jobs', (_req, res) => res.json(queue.list()));
router.post('/jobs', action(async (req, res) => {
  const jobs = await queue.enqueue(req.body);
  res.status(202).json({ count: jobs.length });
}));
router.post('/jobs/:id/retry', action(async (req, res) => {
  queue.retry(req.params.id);
  res.status(202).json({ ok: true });
}));
router.delete('/jobs/:id', action(async (req, res) => {
  queue.remove(req.params.id);
  res.sendStatus(204);
}));

module.exports = router;
