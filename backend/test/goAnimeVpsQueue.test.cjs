const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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
});

test('only resends a complete file after upload failure and preserves other completed items', async t => {
  const f = fixture(t);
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
});

test('keeps other downloads queued until the active attempt exits', async t => {
  const f = fixture(t);
  const download = f.config.fetchVideo;
  let finish;
  f.config.fetchVideo = async (...args) => {
    await new Promise(resolve => { finish = resolve; });
    return download(...args);
  };
  const queue = f.create();
  await f.enqueue(queue);
  await f.enqueue(queue, { tmdbId: 11 });
  const active = queue.tick();
  await queue.tick();
  assert.equal(queue.list().filter(item => item.status === 'downloading').length, 1);
  assert.equal(queue.list().filter(item => item.status === 'queued').length, 1);
  finish();
  await active;
});

test('reports the failing service and keeps the validated file for retry', async t => {
  const f = fixture(t);
  f.config.publish = async (_item, { onStage, resumeUploads }) => {
    assert.equal(resumeUploads, true);
    onStage('backblazeUpload');
    throw Object.assign(new Error('private endpoint detail'), { code: 'ECONNRESET' });
  };
  const queue = f.create();
  await f.enqueue(queue);
  await queue.tick();
  assert.equal(queue.list()[0].status, 'retrying');
  assert.equal(queue.list()[0].message, 'Falha enviando o vídeo ao Backblaze (ECONNRESET).');
  assert.equal(fs.existsSync(path.join(f.root, 'movies', 'movie-10-0-1-dubbing.mp4')), true);
});

test('stops automatic retries after the configured delays and accepts a manual retry', async t => {
  const f = fixture(t);
  const queue = f.create();
  await f.enqueue(queue);
  f.scenarios.short = true;
  await queue.tick();
  for (const delay of [30_000, 120_000, 600_000]) { f.forward(delay); await queue.tick(); }
  const [job] = queue.list();
  assert.equal(job.status, 'failed');
  assert.equal(job.attempts, 4);
  assert.equal(queue.retry(job.id).status, 'queued');
  assert.equal(queue.list()[0].attempts, 0);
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
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/api/admin/goanime/status';
  const auth = id => ({ headers: { Authorization: 'Bearer ' + jwt.sign({ id }, authKey) } });
  assert.equal((await fetch(endpoint)).status, 401);
  assert.equal((await fetch(endpoint, auth('member'))).status, 403);
  const response = await fetch(endpoint, auth('admin'));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).ready, false);
});
