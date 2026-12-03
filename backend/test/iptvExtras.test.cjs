// Fornecedor próprio: perfil infantil, conversão de vídeo, Minha Lista, "Assistir juntos" e abertura
const { test } = require('node:test');
const assert = require('assert');
const path = require('path');
const express = require('express');
const jwt = require('jsonwebtoken');
const axios = require('axios');
const B = path.join(__dirname, '..', 'src') + path.sep;
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.IPTV_SERVER_URL;

const stub = (file, exports) => { require.cache[require.resolve(B + file)] = { id: file, filename: file, loaded: true, exports }; };
const KID = '11111111-1111-1111-1111-111111111111';
const ADULT = '22222222-2222-2222-2222-222222222222';
const tables = { iptv_external: [], profiles: [{ id: KID, user_id: 'dono', is_kids: true }, { id: ADULT, user_id: 'dono', is_kids: false }] };
const from = (table) => {
  const filters = [];
  const find = () => (tables[table] || []).filter(r => filters.every(([c, v]) => r[c] === v));
  const q = {
    select() { return q; }, eq(c, v) { filters.push([c, v]); return q; },
    maybeSingle: async () => ({ data: find()[0] || null, error: null }),
  };
  return q;
};
stub('services/supabase', { supabase: { from }, fetchAll: async () => ({ data: [] }) });
const ext = require(B + 'services/iptvExternal');
tables.iptv_external.push(
  { user_id: 'dono', server_url: 'http://fornecedor.example', username: 'u', password: ext.encrypt('p w') },
  { user_id: 'vizinho', server_url: 'http://fornecedor.example', username: 'v', password: ext.encrypt('x') },
  { user_id: 'outro', server_url: 'http://diferente.example', username: 'u', password: ext.encrypt('x') },
);

axios.get = async (url) => {
  const action = new URL(url).searchParams.get('action');
  if (action === 'get_vod_categories') return { data: [{ category_id: '1', category_name: 'Infantil' }, { category_id: '2', category_name: 'Terror' }, { category_id: '3', category_name: 'Animes' }] };
  if (action === 'get_vod_streams') return { data: [
    { stream_id: 10, name: 'Desenho Bom', category_id: '1' }, { stream_id: 20, name: 'Susto', category_id: '2' }, { stream_id: 30, name: 'Luta', category_id: '3' },
  ] };
  return { data: [] };
};

async function call(app, pathname, user, headers = {}) {
  const server = app.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${pathname}`, {
      headers: { Authorization: `Bearer ${jwt.sign({ id: user }, process.env.JWT_SECRET)}`, ...headers },
    });
    return { status: res.status, body: await res.json() };
  } finally { server.close(); }
}

test('perfil infantil só vê as categorias infantis do fornecedor', async () => {
  const app = express();
  app.use('/api', require(B + 'routes/externalCatalog'));
  const titles = async (headers) => (await call(app, '/api/movies?limit=20', 'dono', headers)).body.data.map(m => m.title).sort();
  assert.deepStrictEqual(await titles({ 'X-Active-Profile': KID }), ['Desenho Bom']);
  assert.deepStrictEqual(await titles({ 'X-Active-Profile': ADULT }), ['Desenho Bom', 'Luta', 'Susto']);
  assert.strictEqual(ext.kidSafe('Filmes | Animação'), true);
  assert.strictEqual(ext.kidSafe('Animação Terror'), false);
  assert.strictEqual(ext.kidSafe('Lançamentos'), false);
});

test('conversão aceita só os arquivos da própria conta no fornecedor', async () => {
  const { isOwnProvider } = require(B + 'routes/remux');
  const mine = await ext.getExternal('dono');
  assert.strictEqual(isOwnProvider('http://fornecedor.example/movie/u/p%20w/10.mkv', mine), true);
  assert.strictEqual(isOwnProvider('http://fornecedor.example/series/u/p%20w/10.mp4', mine), true);
  assert.strictEqual(isOwnProvider('http://fornecedor.example/movie/v/x/10.mkv', mine), false);
  assert.strictEqual(isOwnProvider('http://fornecedor.example/movie/u/p%20w/10.m3u8', mine), false);
  assert.strictEqual(isOwnProvider('http://fornecedor.example/movie/u/p%20w/../../x.mkv', mine), false);
  assert.strictEqual(isOwnProvider('http://outro.example/movie/u/p%20w/10.mkv', mine), false);
});

test('o repasse do ffmpeg não alcança a rede interna', async () => {
  const proxy = require(B + 'services/mediaProxy');
  const source = await proxy.open('http://127.0.0.1:1/movie/u/p/1.mkv');
  assert.deepStrictEqual(source.args, ['-protocol_whitelist', 'http,tcp', '-f', 'matroska']);
  const res = await fetch(source.input);
  assert.strictEqual(res.status, 502);
  source.release();
  assert.strictEqual((await fetch(source.input)).status, 404);
});

test('Minha Lista do IPTV confere o que o aplicativo manda', () => {
  const list = require(B + 'services/iptvWatchlist');
  assert.strictEqual(list.isIptvId('iptv-15'), true);
  assert.strictEqual(list.isIptvId(KID), false);
  assert.strictEqual(list.clean({ content_id: 'iptv-15', content_type: 'episode' }), null);
  assert.deepStrictEqual(list.clean({ content_id: 'iptv-15', content_type: 'series', title: 'A', poster_url: 'javascript:1', year: '2024' }),
    { vod_id: '15', content_type: 'series', title: 'A', poster_url: null, year: 2024, profile_id: null });
});

test('"Assistir juntos" do IPTV: só entra quem usa o mesmo servidor', async () => {
  assert.strictEqual(await ext.catalogSource('dono'), await ext.catalogSource('vizinho'));
  assert.notStrictEqual(await ext.catalogSource('dono'), await ext.catalogSource('outro'));
  assert.strictEqual(await ext.catalogSource('sem-fornecedor'), 'flixhome');
});

test('abertura de série do IPTV sem número válido não consulta ninguém', async () => {
  const skip = require(B + 'services/skipTimes');
  assert.strictEqual((await skip.getByTmdb(undefined, 1, 1)).intro_end, null);
});
