// Fornecedor próprio: as rotas do catálogo passam a responder com o conteúdo dele
const { test } = require('node:test');
const assert = require('assert');
const path = require('path');
const express = require('express');
const jwt = require('jsonwebtoken');
const axios = require('axios');
const B = path.join(__dirname, '..', 'src') + path.sep;
process.env.JWT_SECRET = 'segredo-de-teste';

const stub = (file, exports) => { require.cache[require.resolve(B + file)] = { id: file, filename: file, loaded: true, exports }; };
const rows = {};
const from = (table) => {
  let id;
  const q = {
    select() { return q; }, eq(c, v) { id = v; return q; },
    maybeSingle: async () => ({ data: table === 'iptv_external' ? rows[id] || null : null, error: null }),
  };
  return q;
};
stub('services/supabase', { supabase: { from }, fetchAll: async () => { throw new Error('o catálogo nosso não deve ser lido'); } });
const ext = require(B + 'services/iptvExternal');
rows.dono = { server_url: 'http://fornecedor.example', username: 'u', password: ext.encrypt('p') };

const asked = [];
axios.get = async (url) => {
  asked.push(url);
  const action = new URL(url).searchParams.get('action');
  if (action === 'get_vod_categories') return { data: [{ category_id: '1', category_name: 'Ação' }, { category_id: '9', category_name: 'Adultos' }] };
  if (action === 'get_vod_streams') return { data: [
    { stream_id: 10, name: 'Filme Dele (2024)', category_id: '1', stream_icon: 'http://img.example/a.jpg', added: '200' },
    { stream_id: 11, name: 'Proibido', category_id: '9' },
  ] };
  if (action === 'get_series_categories') return { data: [] };
  return { data: [] };
};

async function call(pathname, user) {
  const app = express();
  app.use('/api', require(B + 'routes/externalCatalog'));
  app.use((req, res) => res.json({ nosso: true }));
  const server = app.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${pathname}`, {
      headers: user ? { Authorization: `Bearer ${jwt.sign({ id: user }, process.env.JWT_SECRET)}` } : {},
    });
    return res.json();
  } finally { server.close(); }
}

test('sem fornecedor próprio (ou sem login) segue o catálogo do FlixHome', async () => {
  assert.deepStrictEqual(await call('/movies', 'outro'), { nosso: true });
  assert.deepStrictEqual(await call('/movies'), { nosso: true });
});

test('com fornecedor próprio só aparece o conteúdo dele, sem adultos', async () => {
  const list = await call('/movies?limit=20', 'dono');
  assert.deepStrictEqual(list.data.map(m => [m.title, m.iptv, m.kind, m.type]), [['Filme Dele', true, 'movies', 'movie']]);
  assert.ok(asked.every(u => u.startsWith('http://fornecedor.example/')));
  assert.strictEqual((await call('/movies/section/new', 'dono')).length, 1);
  assert.strictEqual((await call('/featured', 'dono'))[0].title, 'Filme Dele');
  assert.strictEqual((await call('/search?q=dele', 'dono')).movies.length, 1);
  assert.deepStrictEqual(await call('/recommendations/top10', 'dono'), []);
  assert.deepStrictEqual(await call('/collections', 'dono'), []);
});

test('rotas fora do catálogo não são tocadas', async () => {
  assert.deepStrictEqual(await call('/profiles', 'dono'), { nosso: true });
});
