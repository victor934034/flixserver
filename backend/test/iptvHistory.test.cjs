// Continuar assistindo do IPTV com um banco em memória
const { test } = require('node:test');
const assert = require('assert');
const path = require('path');
const B = path.join(__dirname, '..', 'src') + path.sep;

const tables = { iptv_history: [] };
let seq = 0;
function from(name) {
  let rows = tables[name], op = 'select', patch = null, single = false;
  const f = (fn) => { rows = rows.filter(fn); return q; };
  const q = {
    select() { return q; },
    eq(c, v) { return f(r => r[c] === v); },
    is(c, v) { return f(r => (r[c] ?? null) === v); },
    order(c, o) { rows = [...rows].sort((a, b) => (String(b[c]) > String(a[c]) ? 1 : -1) * (o?.ascending ? -1 : 1)); return q; },
    limit(n) { rows = rows.slice(0, n); return q; },
    maybeSingle() { return Promise.resolve({ data: rows[0] || null, error: null }); },
    insert(r) { tables[name].push({ id: `id${++seq}`, ...r }); return Promise.resolve({ error: null }); },
    update(p) { op = 'update'; patch = p; return q; },
    delete() { op = 'delete'; return q; },
    then(res, rej) {
      if (op === 'update') rows.forEach(r => Object.assign(r, patch));
      if (op === 'delete') tables[name] = tables[name].filter(r => !rows.includes(r));
      return Promise.resolve({ data: op === 'select' ? rows : null, error: null }).then(res, rej);
    },
  };
  return q;
}
require.cache[require.resolve(B + 'services/supabase')] = { id: 'x', filename: 'x', loaded: true, exports: { supabase: { from } } };
const h = require(B + 'services/iptvHistory');
const U = '11111111-1111-1111-1111-111111111111', P = '22222222-2222-2222-2222-222222222222';

test('ref inválido é recusado', async () => {
  assert.strictEqual(h.cleanEntry({ ref: 'x:1' }), null);
  assert.strictEqual(h.cleanEntry({ ref: "m:1; drop" }), null);
  await assert.rejects(h.saveProgress(U, { ref: 'zzz' }), /ref inválido/);
});

test('grava, atualiza no mesmo ponto e marca concluído em 90%', async () => {
  await h.saveProgress(U, { ref: 'm:77', title: 'Filme IPTV', poster_url: 'https://x/p.jpg', progress: 100, duration: 1000, profile_id: P });
  await h.saveProgress(U, { ref: 'm:77', progress: 400, duration: 1000, profile_id: P });
  assert.strictEqual(tables.iptv_history.length, 1);
  assert.strictEqual(tables.iptv_history[0].progress, 400);
  assert.strictEqual(tables.iptv_history[0].title, 'Filme IPTV'); // título guardado não some
  const r = await h.saveProgress(U, { ref: 'm:77', progress: 950, duration: 1000, profile_id: P });
  assert.strictEqual(r.completed, true);
});

test('perfis são separados', async () => {
  await h.saveProgress(U, { ref: 'm:77', progress: 10, duration: 1000, profile_id: null });
  assert.strictEqual(tables.iptv_history.length, 2);
  assert.strictEqual((await h.listProgress(U, { profileId: P, vodId: '77' })).length, 1);
});

test('série: uma linha só no histórico (a mais recente) e episódio extra de série nossa', async () => {
  const S = '33333333-3333-3333-3333-333333333333';
  await h.saveProgress(U, { ref: 's:500:1x1', title: 'Série', episode_title: 'Piloto', progress: 60, duration: 600, profile_id: P });
  await new Promise(r => setTimeout(r, 5));
  await h.saveProgress(U, { ref: 's:500:1x2', title: 'Série', episode_title: 'Dois', progress: 70, duration: 600, profile_id: P });
  await h.saveProgress(U, { ref: `o:${S}:3x4`, title: 'Nossa', progress: 30, duration: 600, profile_id: P });
  const list = await h.asHistory(U, P);
  const serie = list.filter(i => i.iptv_id === '500');
  assert.strictEqual(serie.length, 1);
  assert.strictEqual(serie[0].episode_number, 2);
  const nossa = list.find(i => i.series_id === S);
  assert.deepStrictEqual([nossa.season_number, nossa.episode_number, nossa.iptv], [3, 4, true]);
  assert.strictEqual((await h.listProgress(U, { profileId: P, ourSeriesId: S })).length, 1);
});

test('remover tira só o que está pela metade, da série toda', async () => {
  const list = await h.asHistory(U, P);
  const serie = list.find(i => i.iptv_id === '500');
  assert.strictEqual(await h.removeFromContinue(U, serie.id), true);
  assert.strictEqual(tables.iptv_history.filter(r => r.vod_id === '500').length, 0);
  assert.ok(tables.iptv_history.some(r => r.ref === 'm:77' && r.completed)); // concluído continua
  assert.strictEqual(await h.removeFromContinue(U, 'nao-existe'), false);
});

// ── legenda do IPTV na hora de assistir ──
test('legenda do IPTV: acha, guarda e não repete a busca; sem TMDB não busca', async () => {
  const osReal = require(B + 'services/opensubtitles');
  let searches = 0;
  osReal.searchSubtitles = async () => { searches += 1; return [{ attributes: { download_count: 3, files: [{ file_id: 9 }] } }]; };
  osReal.getDownloadLink = async () => 'http://dl/9';
  osReal.downloadContent = async () => Buffer.from('1\n00:00:01,000 --> 00:00:02,000\n' + 'Fala de teste com bastante texto. '.repeat(10) + '\n');
  process.env.OPENSUBTITLES_API_KEY = 'k';
  const subs = require(B + 'services/iptvSubtitles');
  const vtt = await subs.find({ tmdb: '55', kind: 'episode', season: '1', episode: '2' });
  assert.ok(vtt.startsWith('WEBVTT'));
  await subs.find({ tmdb: '55', kind: 'episode', season: '1', episode: '2' });
  assert.strictEqual(searches, 1);
  assert.strictEqual(await subs.find({ tmdb: '', kind: 'movie' }), null);
  assert.strictEqual(await subs.find({ tmdb: '5; x', kind: 'movie' }), null);
  assert.strictEqual(subs.valid({ tmdb: '5', kind: 'episode', season: 'a', episode: '1' }), false);
});
