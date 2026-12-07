// Canais favoritos: rotas por perfil/fornecedor e a cópia no aparelho que sincroniza depois
const { test } = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const express = require('express');
const jwt = require('jsonwebtoken');
const B = path.join(__dirname, '..', 'src') + path.sep;
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.IPTV_SERVER_URL;

const stub = (file, exports) => { require.cache[require.resolve(B + file)] = { id: file, filename: file, loaded: true, exports }; };
const P1 = '11111111-1111-1111-1111-111111111111';
let broken = false;
const tables = { iptv_external: [], iptv_favorites: [], profiles: [] };
const from = (table) => {
  const filters = [];
  let mode = 'select';
  const match = (r) => filters.every(([c, v]) => (r[c] ?? null) === v);
  const run = () => {
    if (broken && table === 'iptv_favorites') return { data: null, error: { code: '42P01' } };
    if (mode === 'delete') { tables[table] = tables[table].filter(r => !match(r)); return { data: [], error: null }; }
    return { data: tables[table].filter(match), error: null };
  };
  const q = {
    select() { return q; }, eq(c, v) { filters.push([c, v]); return q; }, is(c, v) { filters.push([c, v]); return q; },
    order() { return q; }, limit() { return q; }, delete() { mode = 'delete'; return q; },
    insert: async (row) => { if (broken) return { error: { code: '42P01' } }; tables[table].push(row); return { error: null }; },
    maybeSingle: async () => ({ data: run().data?.[0] || null, error: null }),
    then(ok, no) { return Promise.resolve(run()).then(ok, no); },
  };
  return q;
};
stub('services/supabase', { supabase: { from }, fetchAll: async () => ({ data: [] }) });

const app = express();
app.use(express.json());
app.use('/api/iptv', require(B + 'routes/iptv'));

async function withServer(run) {
  const server = app.listen(0);
  const request = async (method, url, { params, data, user = 'dono' } = {}) => {
    const qs = params && Object.keys(params).length ? `?${new URLSearchParams(params)}` : '';
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${url}${qs}`, {
      method, headers: { Authorization: `Bearer ${jwt.sign({ id: user }, process.env.JWT_SECRET)}`, 'Content-Type': 'application/json' },
      body: data ? JSON.stringify(data) : undefined,
    });
    const body = await res.json();
    if (!res.ok) throw Object.assign(new Error(body.error), { response: { status: res.status } });
    return { status: res.status, data: body };
  };
  try { await run(request); } finally { server.close(); }
}

const channel = (id) => ({ stream_id: id, name: `Canal ${id}`, stream_icon: '' });

test('favoritos ficam separados por pessoa e por perfil, sem repetir', () => withServer(async (request) => {
  tables.iptv_favorites = []; broken = false;
  await request('POST', '/iptv/favorites', { data: { channels: [channel(1), channel(2), channel(1)] } });
  await request('POST', '/iptv/favorites', { data: { profile_id: P1, channels: [channel(3)] } });
  assert.deepStrictEqual((await request('GET', '/iptv/favorites')).data.map(c => c.stream_id), [1, 2]);
  assert.deepStrictEqual((await request('GET', '/iptv/favorites', { params: { profile_id: P1 } })).data.map(c => c.stream_id), [3]);
  assert.deepStrictEqual((await request('GET', '/iptv/favorites', { user: 'vizinho' })).data, []);
  await request('DELETE', '/iptv/favorites/1', { user: 'vizinho' });
  await request('DELETE', '/iptv/favorites/2');
  assert.deepStrictEqual((await request('GET', '/iptv/favorites')).data.map(c => c.stream_id), [1]);
  await assert.rejects(request('POST', '/iptv/favorites', { data: { channels: [{ stream_id: 'x/../1' }] } }), e => e.response.status === 400);
  broken = true;
  await assert.rejects(request('GET', '/iptv/favorites'), e => e.response.status === 503);
}));

// a mesma cópia vai para os cinco aplicativos
const root = path.join(__dirname, '..', '..');
const COPIES = ['mobile/lib', 'television/src/lib', 'frontend/src/lib', 'tizen/src/lib', 'lgwebos/src/lib'];
const source = (dir) => fs.readFileSync(path.join(root, dir, 'iptvFavorites.js'), 'utf8').replace(/\r\n/g, '\n');

const memory = (initial = {}) => {
  const data = { ...initial };
  return { data, get: async k => data[k] ?? null, set: async (k, v) => { data[k] = v; }, remove: async k => { delete data[k]; } };
};

test('as cinco cópias da biblioteca são iguais', () => {
  for (const dir of COPIES.slice(1)) assert.strictEqual(source(dir), source(COPIES[0]), dir);
});

test('aparelho: marca sem rede, sobe os antigos e sincroniza depois', () => withServer(async (request) => {
  tables.iptv_favorites = []; broken = true;
  const { createIptvFavorites } = await import(`data:text/javascript,${encodeURIComponent(source(COPIES[0]))}`);
  const api = {
    get: (u, o) => request('GET', u, o), post: (u, data) => request('POST', u, { data }), delete: (u, o) => request('DELETE', u, o),
  };
  const storage = memory({ old: JSON.stringify([channel(7)]) });
  const fav = createIptvFavorites({ api, base: '/iptv', storage, legacyKey: 'old', profile: async () => null });
  assert.deepStrictEqual((await fav.load()).map(c => c.stream_id), [7]);
  const marked = await fav.toggle(channel(8));
  assert.strictEqual(marked.added, true);
  assert.deepStrictEqual((await marked.synced).map(c => c.stream_id), [7, 8]);
  assert.strictEqual(tables.iptv_favorites.length, 0);
  broken = false;
  assert.deepStrictEqual((await fav.sync()).map(c => c.stream_id), [7, 8]);
  assert.strictEqual(tables.iptv_favorites.length, 2);
  await (await fav.toggle(channel(7))).synced;
  assert.deepStrictEqual(tables.iptv_favorites.map(r => r.stream_id), ['8']);
  // o que foi marcado em outro aparelho aparece aqui
  await request('POST', '/iptv/favorites', { data: { channels: [channel(9)] } });
  assert.deepStrictEqual((await fav.sync()).map(c => c.stream_id), [8, 9]);

  await fav.addRecent(channel(1)); await fav.addRecent(channel(2)); await fav.addRecent(channel(1));
  assert.deepStrictEqual((await fav.recent()).map(c => c.stream_id), [1, 2]);

  const kids = createIptvFavorites({ api, base: '/iptv', storage: memory({ old: JSON.stringify([channel(5)]) }), legacyKey: 'old', profile: async () => ({ id: P1, is_kids: true }) });
  assert.deepStrictEqual(await kids.load(), []);
}));
