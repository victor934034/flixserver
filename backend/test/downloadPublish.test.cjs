const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, rmSync, writeFileSync, statSync } = require('fs');
const { tmpdir } = require('os');
const path = require('path');
const { test } = require('node:test');
const { publisher } = require('../src/services/downloadPublish');

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'flixhome-publish-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const rows = { movies: [], series: [], episodes: [] };
  const objects = new Map();
  const transfers = [];
  const seasons = [{ season_number: 1, episode_count: 3 }, { season_number: 2, episode_count: 2 }];

  const db = { from(table) {
    let op = 'read', filters = {}, data;
    return {
      select() { return this; },
      match(criteria) { filters = criteria; return this; },
      update(values) { op = 'update'; data = values; return this; },
      eq(field, value) { filters[field] = value; return this; },
      is(field, value) { return this.eq(field, value); },
      async upsert(values, options) {
        assert.equal(options.ignoreDuplicates, true);
        const key = options.onConflict.split(',');
        if (!rows[table].some(row => key.every(field => row[field] === values[field]))) {
          rows[table].push({ id: table + rows[table].length, file_dubbing: null, file_subtitled: null, ...values });
        }
        return {};
      },
      async maybeSingle() {
        const entry = rows[table].find(row => Object.keys(filters).every(field => row[field] === filters[field]));
        if (entry && op === 'update') {
          if (db.failOnce) { db.failOnce = false; return { error: Error('database unavailable') }; }
          Object.assign(entry, data);
        }
        return { data: entry || null };
      },
    };
  } };
  function item(media_type, extras = {}) {
    const dir = path.join(root, { anime: 'anime', series: 'series', movie: 'movies' }[media_type]);
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'Nome da fonte.mp4');
    writeFileSync(file, 'mock locally verified media');
    const stat = statSync(file);
    return {
      root, file, size: stat.size, modified_ms: stat.mtimeMs,
      media_type, version: 'subtitled', season: 1, episode: 4,
      catalog_id: media_type === 'movie' ? 'tmdb-movie-91' : 'tmdb-tv-23', ...extras,
    };
  }

  const publish = publisher(db, 'https://cdn.example.test', {
    detailsFor: async (id, type) => type === 'movie'
      ? { id, title: 'Ação / Filme', release_date: '2022-04-01' }
      : { id, name: 'Série de Áção', first_air_date: '2020-01-01', seasons },
    loadSeason: async (_id, season) => ({
      episodes: (season === 2 ? [4, 5] : [1, 2, 3]).map(i => ({
        id: 100 + i, season_number: season, episode_number: i, name: 'Episódio ' + i,
      })),
    }),
    latest: async name => objects.get(name),
    upload: async (file, name, type) => {
      transfers.push({ file, name, type });
      objects.set(name, { contentLength: statSync(file).size });
      return { cdnUrl: 'https://cdn.example.test/' + name };
    },
  });
  return { db, rows, transfers, item, publish };
}

test('renames a movie, stores the chosen variant and preserves an existing version', async t => {
  const f = fixture(t);
  const media = f.item('movie', { version: 'dubbing' });
  f.rows.movies.push({ id: 'existing', tmdb_id: 91, title: 'Catálogo editado', file_dubbing: null, file_subtitled: 'keep' });
  const result = await f.publish(media);
  assert.equal(result.status, 'published');
  assert.deepEqual(result.notification, { type: 'movie', title: 'Ação / Filme', id: 'existing' });
  assert.match(result.name, /^movies\/Acao\.Filme\.2022\.TMDB-91\.Dublado\.[a-f0-9]{20}\.mp4$/);
  assert.equal(f.rows.movies[0].file_dubbing, 'https://cdn.example.test/' + result.name);
  assert.equal(f.rows.movies[0].file_subtitled, 'keep');
  assert.equal(f.rows.movies[0].title, 'Catálogo editado');
  assert.deepEqual(await f.publish(media), { status: 'already_published' });
  assert.equal(f.transfers.length, 1);
});

test('maps absolute anime episode and creates a season entry with canonical B2 name', async t => {
  const f = fixture(t);
  const result = await f.publish(f.item('anime'));
  assert.equal(result.status, 'published');
  assert.equal(result.catalog_season, 2);
  assert.equal(result.catalog_episode, 4);
  assert.deepEqual(result.notification, {
    type: 'series', title: 'Série de Áção', seriesId: f.rows.series[0].id, season: 2, episode: 4,
  });
  assert.match(result.name, /^series\/Serie\.de\.Acao\.2020\.TMDB-23\/Temporada02\/.*\.S02E04\.Legendado\..*\.mp4$/);
  assert.equal(f.rows.episodes[0].tmdb_episode_id, 104);
  assert.equal(f.rows.episodes[0].episode_number, 4);
  assert.equal(f.rows.episodes[0].series_id, f.rows.series[0].id);
});

test('retries a catalog write and reuses the existing B2 object', async t => {
  const f = fixture(t);
  const media = f.item('movie');
  f.rows.movies.push({ id: 'existing', tmdb_id: 91, file_subtitled: null });
  f.db.failOnce = true;
  await assert.rejects(f.publish(media), /database unavailable/);
  assert.equal((await f.publish(media)).status, 'published');
  assert.equal(f.transfers.length, 1);
});

test('rejects mismatched TMDB types, changed files and nonexistent episodes before uploading', async t => {
  const f = fixture(t);
  await assert.rejects(f.publish(f.item('movie', { catalog_id: 'tmdb-tv-1' })), /identificado pelo TMDB/);
  await assert.rejects(f.publish(f.item('movie', { size: 1 })), /mudou/);
  await assert.rejects(f.publish(f.item('series', { episode: 9999 })), /não foi encontrado/);
  assert.equal(f.transfers.length, 0);
});
