const fs = require('node:fs');
const path = require('node:path');
const axios = require('axios');
const router = require('express').Router();
const { adminMiddleware } = require('../middleware/admin');
const { supabase } = require('../services/supabase');
const { getDetails } = require('../services/tmdb');
const { publisher } = require('../services/downloadPublish');
const { notifyImportReport } = require('../services/importNotify');
const { createQueue, QueueError } = require('../services/goAnimeVpsQueue');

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

router.get('/search', action(async (req, res) => {
  const { q, type } = req.query;
  if (typeof q !== 'string' || q.trim().length < 2 || q.length > 160 || !['movie', 'series'].includes(type)) {
    throw new QueueError('Informe um título e escolha Filme ou Série.');
  }
  const data = await tmdb('search/' + (type === 'movie' ? 'movie' : 'tv'), { query: q.trim(), include_adult: false });
  res.json((data.results || []).slice(0, 15).map(row => ({
    id: row.id, title: row.title || row.name, year: (row.release_date || row.first_air_date || '').slice(0, 4),
    cover: row.poster_path ? 'https://image.tmdb.org/t/p/w185' + row.poster_path : '', synopsis: row.overview,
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
