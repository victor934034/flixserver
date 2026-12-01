const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { execFileSync } = require('node:child_process');
const { createQueue, verifyVideo } = require('../src/services/goAnimeVpsQueue');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flixhome-vps-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let now = 1000;
  const calls = [];
  const scenarios = { corrupt: false, short: false, uploadFailure: false };
  const config = {
    root,
    binary: 'fake-goanime',
    clock: () => now,
    freeSpace: () => 10 * 1024 ** 3,
    getDetails: async (id, type) => type === 'movie'
      ? { id, title: 'Filme', imdb_id: 'tt99' }
      : { id, name: 'Série', seasons: [1, 2].map(season_number => ({ season_number, episode_count: 2 })) },
    getSeason: async (_id, season_number) => ({
      episodes: [1, 2].map(value => ({ id: value, season_number, episode_number: season_number === 2 ? value + 2 : value })),
    }),
    fetchVideo: async (_binary, item, file) => {
      calls.push(['download', item.id, item.sourceEpisode]);
      fs.writeFileSync(file, scenarios.short || scenarios.corrupt ? 'short' : 'verified');
      if (scenarios.short) throw Error('source interrupted');
    },
    verify: async file => {
      calls.push(['verify', path.extname(file)]);
      if (fs.readFileSync(file, 'utf8') !== 'verified') throw Error('truncated');
    },
    publish: async item => {
      calls.push(['publish', item.id, path.extname(item.file)]);
      assert.ok(fs.existsSync(item.file));
      assert.equal(fs.readFileSync(item.file, 'utf8'), 'verified');
      assert.equal(item.modified_ms, fs.statSync(item.file).mtimeMs);
      if (scenarios.uploadFailure) throw Error('Backblaze temporarily unavailable');
      return { status: 'published', name: 'uploaded.mp4' };
    },
  };
  const enqueue = (q, extra) => q.enqueue({ type: 'movie', tmdbId: 10, version: 'dubbing', authorized: true, ...extra });
  return { root, config, calls, scenarios, enqueue, create: () => createQueue(config), forward: ms => { now += ms; } };
}

test('selects multiple whole seasons, single range and deduplicates jobs', async t => {
  const f = fixture(t);
  const queue = f.create();
  await assert.rejects(f.enqueue(queue, { authorized: false }), /autorização/);
  await assert.rejects(f.enqueue(queue, { type: 'series', seasons: [1, 2], from: 1, to: 1 }), /episode|episódios/);
  const complete = await f.enqueue(queue, { type: 'series', seasons: [1, 2] });
  assert.deepEqual(complete.map(job => [job.season, job.episode, job.sourceEpisode]),
    [[1, 1, 1], [1, 2, 2], [2, 3, 1], [2, 4, 2]]);
  const range = await f.enqueue(queue, { type: 'series', seasons: [2], from: 2, to: 2 });
  assert.equal(range[0].episode, 4);
  assert.equal(queue.list().length, 4);
  await assert.rejects(f.enqueue(queue, { type: 'series', seasons: [2], from: 2, to: 3 }), /indisponíveis/);
});

test('never uploads interrupted or invalid files, then retries without losing the item after restart', async t => {
  const f = fixture(t);
  let queue = f.create();
  await f.enqueue(queue);
  f.scenarios.short = true;
  await queue.tick();
  assert.equal(queue.list()[0].status, 'retrying');
  assert.equal(f.calls.some(call => call[0] === 'publish'), false);
  assert.equal(fs.existsSync(path.join(f.root, 'movies', 'movie-10-0-1-dubbing.mp4')), false);
  queue = f.create();
  await queue.tick();
  assert.equal(f.calls.length, 1);
  f.forward(30_000);
  f.scenarios.short = false;
  f.scenarios.corrupt = true;
  await queue.tick();
  assert.equal(queue.list()[0].attempts, 2);
  assert.equal(f.calls.some(call => call[0] === 'publish'), false);
  f.scenarios.corrupt = false;
  f.forward(120_000);
  await queue.tick();
  assert.equal(queue.list()[0].status, 'published');
  assert.deepEqual(f.calls.at(-1), ['publish', 'movie-10-0-1-dubbing', '.mp4']);
  assert.equal(fs.existsSync(path.join(f.root, 'movies', 'movie-10-0-1-dubbing.mp4')), false);
});

test('only resends a complete file after upload failure and preserves other completed items', async t => {
  const f = fixture(t);
  f.config.concurrency = 1;
  let queue = f.create();
  await f.enqueue(queue);
  await f.enqueue(queue, { tmdbId: 11 });
  f.scenarios.uploadFailure = true;
  await queue.tick();
  f.scenarios.uploadFailure = false;
  await queue.tick();
  assert.equal(queue.list().find(job => job.id.startsWith('movie-11')).status, 'published');
  queue = f.create();
  f.forward(30_000);
  await queue.tick();
  assert.equal(queue.list().find(job => job.id.startsWith('movie-10')).status, 'published');
  assert.equal(f.calls.filter(call => call[0] === 'download').length, 2);
  assert.deepEqual(fs.readdirSync(path.join(f.root, 'movies')), []);
});

test('cleans legacy media for completed jobs during startup and keeps pending downloads', async t => {
  const f = fixture(t);
  const queue = f.create();
  const [published] = await f.enqueue(queue);
  const [existing] = await f.enqueue(queue, { tmdbId: 11 });
  const [pending] = await f.enqueue(queue, { tmdbId: 12 });
  const movies = path.join(f.root, 'movies');
  fs.mkdirSync(movies);
  for (const [job, status] of [[published, 'published'], [existing, 'already_published'], [pending, 'publishing']]) {
    fs.writeFileSync(path.join(f.root, 'queue', job.id + '.json'), JSON.stringify({ ...job, status }));
    fs.writeFileSync(path.join(movies, job.id + '.mp4'), 'verified');
  }
  fs.writeFileSync(path.join(movies, published.id + '.mp4.hls.part'), 'partial');
  const restarted = f.create();
  assert.deepEqual(fs.readdirSync(movies), [pending.id + '.mp4']);
  assert.equal(restarted.list().find(job => job.id === pending.id).status, 'retrying');
});

test('fills three slots, reserves disk space and starts a ready retry as soon as a slot opens', async t => {
  const f = fixture(t);
  const download = f.config.fetchVideo;
  const pending = new Map();
  const budgets = [];
  f.config.fetchVideo = async (binary, item, file, available, workBytes) => {
    budgets.push(workBytes);
    await new Promise((resolve, reject) => pending.set(item.tmdbId, { resolve, reject }));
    return download(binary, item, file, available, workBytes);
  };
  const queue = f.create();
  for (const tmdbId of [10, 11, 12, 13]) await f.enqueue(queue, { tmdbId });
  const active = queue.tick();
  await queue.tick();
  assert.deepEqual([...pending.keys()], [10, 11, 12]);
  assert.ok(budgets.reduce((sum, bytes) => sum + bytes, 0) <= 9 * 1024 ** 3);
  assert.equal(queue.list().filter(item => item.status === 'queued').length, 1);
  pending.get(10).reject(new Error('source interrupted'));
  await new Promise(resolve => setImmediate(resolve));
  f.forward(30_000);
  const retry = queue.tick();
  assert.equal(budgets.length, 4);
  assert.equal(pending.has(13), false);
  pending.get(10).resolve();
  await retry;
  const next = queue.tick();
  [11, 12, 13].forEach(id => pending.get(id).resolve());
  await next;
  await active;
  assert.equal(queue.list().filter(item => item.status === 'published').length, 4);
});

test('reports the failing service and keeps the validated file for retry', async t => {
  const f = fixture(t);
  f.config.publish = async (_item, { onStage, resumeUploads }) => {
    assert.equal(resumeUploads, true);
    onStage('backblazeUpload');
    throw Object.assign(new Error('private endpoint detail'), {
      response: { status: 503, data: { code: 'service_unavailable' } }, b2Part: { number: 26, total: 26 },
    });
  };
  const queue = f.create();
  await f.enqueue(queue);
  await queue.tick();
  assert.equal(queue.list()[0].status, 'retrying');
  assert.equal(queue.list()[0].message, 'Falha enviando o vídeo ao Backblaze na parte 26/26 (HTTP 503, service_unavailable).');
  assert.equal(fs.existsSync(path.join(f.root, 'movies', 'movie-10-0-1-dubbing.mp4')), true);
});

test('exposes progress for the current stage and clears it when a retry is scheduled', async t => {
  const f = fixture(t);
  const download = f.config.fetchVideo;
  let finishDownload, uploadStarted, failUpload;
  const uploading = new Promise(resolve => { uploadStarted = resolve; });
  f.config.fetchVideo = async (binary, item, file, maxBytes, workBytes, onProgress) => {
    onProgress('download', 42, {
      player: { source: 'PobreFlix', attempt: 2 },
      previousFailure: 'Player 1 · StartFlix · o arquivo veio sem faixa de áudio.',
    });
    await new Promise(resolve => { finishDownload = resolve; });
    await download(binary, item, file, maxBytes, workBytes);
  };
  f.config.publish = async (_item, { onStage, onUploadProgress }) => {
    onStage('backblazeUpload');
    onUploadProgress(3, 4);
    uploadStarted();
    await new Promise((_resolve, reject) => { failUpload = reject; });
  };
  const queue = f.create();
  await f.enqueue(queue);
  const active = queue.tick();
  assert.deepEqual(queue.list()[0].progress, {
    phase: 'download', percent: 42,
    player: { source: 'PobreFlix', attempt: 2 },
    previousFailure: 'Player 1 · StartFlix · o arquivo veio sem faixa de áudio.',
  });
  finishDownload();
  await uploading;
  assert.deepEqual(queue.list()[0].progress, { phase: 'upload', percent: 75 });
  failUpload(new Error('upload interrupted'));
  await active;
  assert.equal(queue.list()[0].status, 'retrying');
  assert.equal(queue.list()[0].progress, undefined);
});

test('reports the rejected player while looking for a different copy and persists its reason', async t => {
  const worker = new EventEmitter();
  worker.stdin = new PassThrough();
  worker.stdout = new PassThrough();
  worker.stderr = new PassThrough();
  const spawn = t.mock.method(require('node:child_process'), 'spawn', () => worker);
  const service = require.resolve('../src/services/goAnimeVpsQueue');
  const original = require.cache[service];
  delete require.cache[service];
  const { createQueue: createWithMockWorker } = require(service);
  require.cache[service] = original;
  spawn.mock.restore();

  const f = fixture(t);
  const queue = createWithMockWorker({ ...f.config, fetchVideo: undefined });
  await f.enqueue(queue);
  const running = queue.tick();
  try {
    worker.stdout.write('FLIXHOME_SOURCE StartFlix 1 trying\nFLIXHOME_PROGRESS validating -1\n');
    assert.equal(queue.list()[0].progress.phase, 'validating');
    worker.stdout.write('FLIXHOME_SOURCE StartFlix 1 invalid_mp4\n');
    assert.equal(queue.list()[0].progress.phase, 'searching');
    worker.stdout.write('FLIXHOME_SOURCE Pluto TV 2 trying\nFLIXHOME_PROGRESS download 55\n');
    assert.deepEqual(queue.list()[0].progress.player, { source: 'Pluto TV', attempt: 2 });
    assert.equal(queue.list()[0].progress.percent, 55);
    assert.match(queue.list()[0].progress.previousFailure, /MP4 inválido/);
    worker.stdout.end('FLIXHOME_SOURCE Pluto TV 2 no_audio\n');
    worker.stderr.end('O GoAnime encontrou mídia, mas o download ou a validação do arquivo falhou.\n');
  } finally {
    worker.emit('close', 1);
    await running;
  }
  assert.equal(queue.list()[0].status, 'retrying');
  assert.match(queue.list()[0].message, /Pluto TV · o arquivo veio sem faixa de áudio/);
});

test('keeps retrying automatically with capped delays and accepts a manual retry', async t => {
  const f = fixture(t);
  const queue = f.create();
  await f.enqueue(queue);
  f.scenarios.short = true;
  await queue.tick();
  for (const delay of [30_000, 120_000, 600_000, 1_800_000, 1_800_000]) {
    f.forward(delay);
    await queue.tick();
  }
  const [job] = queue.list();
  assert.equal(job.status, 'retrying');
  assert.equal(job.attempts, 6);
  assert.equal(queue.retry(job.id).nextAt, 0);
  assert.equal(queue.list()[0].attempts, 0);
});

test('removes queued and retrying jobs across restarts and protects the running job', async t => {
  const f = fixture(t);
  f.config.concurrency = 1;
  let failDownload;
  f.config.fetchVideo = () => new Promise((_resolve, reject) => { failDownload = reject; });
  const queue = f.create();
  const [current] = await f.enqueue(queue);
  const [waiting] = await f.enqueue(queue, { tmdbId: 11 });
  const active = queue.tick();
  assert.throws(() => queue.remove(current.id), /aguardando/);
  queue.remove(waiting.id);
  failDownload(Error('source unavailable'));
  await active;
  assert.equal(queue.list()[0].status, 'retrying');
  const file = path.join(f.root, 'movies', current.id + '.mp4');
  fs.writeFileSync(file, 'verified');
  queue.remove(current.id);
  assert.equal(fs.existsSync(file), false);
  queue.remove(current.id);
  assert.deepEqual(queue.list(), []);
  assert.deepEqual(f.create().list(), []);
  const [resubmitted] = await f.enqueue(queue);
  assert.equal(resubmitted.status, 'queued');
  assert.equal(resubmitted.attempts, 0);
});

test('resumes items that exhausted retries in an older queue and notifies after publication', async t => {
  const f = fixture(t);
  const [job] = await f.enqueue(f.create());
  fs.writeFileSync(path.join(f.root, 'queue', job.id + '.json'), JSON.stringify({ ...job, status: 'failed', attempts: 4 }));
  const notices = [];
  const notification = { type: 'movie', id: 'catalog-id', title: 'Filme' };
  f.config.publish = async item => item.tmdbId === 10
    ? { status: 'published', notification }
    : { status: 'already_published' };
  const queue = createQueue({ ...f.config, notifyPublished: item => {
    assert.equal(queue.list().find(entry => entry.id === job.id).status, 'published');
    notices.push(item);
  } });
  assert.equal(queue.list()[0].status, 'retrying');
  await f.enqueue(queue, { tmdbId: 11 });
  await queue.tick();
  assert.deepEqual(notices, []);
  f.forward(1_800_000);
  await queue.tick();
  await queue.tick();
  assert.deepEqual(notices, [notification]);
  assert.deepEqual(fs.readdirSync(path.join(f.root, 'movies')), []);
});

test('ffprobe validates a complete MP4 and rejects an MP4 cut halfway', async t => {
  const f = fixture(t);
  const complete = path.join(f.root, 'complete.mp4.part');
  const incomplete = path.join(f.root, 'incomplete.mp4.part');
  const ffmpeg = require('@ffmpeg-installer/ffmpeg').path;
  const ffprobe = require('ffprobe-static').path;
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=12',
    '-t', '2', '-codec:v', 'mpeg4', '-movflags', '+faststart', '-f', 'mp4', complete]);
  await verifyVideo(complete, ffprobe);
  const video = fs.readFileSync(complete);
  fs.writeFileSync(incomplete, video.subarray(0, Math.floor(video.length / 2)));
  await assert.rejects(verifyVideo(incomplete, ffprobe));
});

test('protects the VPS route with the existing admin middleware', async t => {
  const authKey = 'local-test-secret-for-goanime-admin';
  const previousSecret = process.env.JWT_SECRET;
  const previousEnabled = process.env.GOANIME_VPS_ENABLED;
  process.env.JWT_SECRET = authKey;
  process.env.GOANIME_VPS_ENABLED = '0';
  const dbPath = require.resolve('../src/services/supabase');
  const previousDb = require.cache[dbPath];
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { supabase: {
    from() { return {
      select() { return this; },
      eq(_field, id) { this.id = id; return this; },
      async single() { return { data: { id: this.id, is_admin: this.id === 'admin' } }; },
    }; },
  } } };
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
    if (previousEnabled === undefined) delete process.env.GOANIME_VPS_ENABLED;
    else process.env.GOANIME_VPS_ENABLED = previousEnabled;
    if (previousDb) require.cache[dbPath] = previousDb;
    else delete require.cache[dbPath];
  });
  const app = require('express')();
  const jwt = require('jsonwebtoken');
  app.use('/api/admin/goanime', require('../src/routes/goAnimeVps'));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await new Promise(resolve => server.once('listening', resolve));
  const base = 'http://127.0.0.1:' + server.address().port + '/api/admin/goanime';
  const endpoint = base + '/status';
  const auth = id => ({ headers: { Authorization: 'Bearer ' + jwt.sign({ id }, authKey) } });
  assert.equal((await fetch(endpoint)).status, 401);
  assert.equal((await fetch(endpoint, auth('member'))).status, 403);
  const response = await fetch(endpoint, auth('admin'));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).ready, false);
  const jobEndpoint = base + '/jobs/movie-10-0-1-dubbing';
  assert.equal((await fetch(jobEndpoint, { method: 'DELETE' })).status, 401);
  assert.equal((await fetch(jobEndpoint, { method: 'DELETE', ...auth('member') })).status, 403);
});
