const { test } = require('node:test');
// Rota de limpeza do HLS: responde na hora, roda em segundo plano, retoma o andamento e só apaga o que é seguro
const assert = require('assert');
const path = require('path');
const W = path.join(__dirname, '..') + path.sep;
const mock = (rel, exports) => { const p = require.resolve(W + rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
process.env.JWT_SECRET = 't';

const files = [];
const add = (fileName, contentLength) => files.push({ fileId: 'id' + files.length, fileName, contentLength });
add('movies/Filme.mp4', 5e6);
for (let i = 0; i < 12; i++) add(`Filme.seg_${String(i).padStart(4, '0')}.ts`, 4e5);
add('Filme.m3u8', 900);
add('Gravacao.ts', 5e6);                                  // vídeo real em .ts: intocável
for (let i = 0; i < 3; i++) add(`Sem.Lista.seg_${String(i).padStart(4, '0')}.ts`, 4e5); // bloqueado
const deleted = [];

const noop = new Proxy(function () {}, { get: () => noop, apply: () => noop });
const chain = new Proxy({}, { get: () => () => chain });
mock('src/services/supabase.js', { supabase: { from: () => chain }, supabaseAnon: {}, fetchAll: async () => ({ data: [], error: null }) });
mock('src/middleware/admin.js', { adminMiddleware: (req, res, next) => next() });
const bb = require(W + 'src/services/backblaze.js');
bb.listAllFiles = async () => { await new Promise(r => setTimeout(r, 300)); return files.map(f => ({ ...f })); };
bb.deleteFile = async (id, name) => { deleted.push(name); };

test('rota de limpeza do HLS', async () => {
  const express = require(W + 'node_modules/express');
  const app = express();
  app.use(express.json());
  app.use('/api/admin', require(W + 'src/routes/admin.js'));
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}/api/admin/hls-cleanup`;
  const j = async (url, opt) => { const r = await fetch(url, opt); return { status: r.status, body: await r.json() }; };

  const scan = await j(base + '/scan');
  assert.strictEqual(scan.status, 200);
  assert.strictEqual(scan.body.original.groups, 1);
  assert.strictEqual(scan.body.blocked.groups, 1);
  assert.strictEqual(scan.body.convert.groups, 0);

  const t0 = Date.now();
  const start = await j(base + '/delete', { method: 'POST' });
  assert(Date.now() - t0 < 200, 'responde na hora, antes de analisar o bucket');
  assert.strictEqual(start.status, 200); assert(start.body.jobId);

  // segundo clique durante a execução: 409, não duplica
  assert.strictEqual((await j(base + '/delete', { method: 'POST' })).status, 409);
  // recarregar a página: sem jobId, devolve o job em andamento
  const resumed = await j(base + '/status');
  assert.strictEqual(resumed.body.jobId, start.body.jobId); assert.strictEqual(resumed.body.running, true); assert.strictEqual(resumed.body.phase, 'scanning');

  let st;
  for (let i = 0; i < 50; i++) { st = (await j(`${base}/status?jobId=${start.body.jobId}`)).body; if (!st.running) break; await new Promise(r => setTimeout(r, 100)); }
  assert.strictEqual(st.running, false); assert.strictEqual(st.errors, 0); assert.strictEqual(st.done, 1); assert.strictEqual(st.files, 13);
  assert.strictEqual(deleted.length, 13);
  assert(deleted.every(n => /^Filme\.(seg_\d{4}\.ts|m3u8)$/.test(n)), 'só os pedaços do vídeo com original');
  assert(!deleted.includes('Gravacao.ts') && !deleted.some(n => n.startsWith('Sem.Lista')) && !deleted.includes('movies/Filme.mp4'));

  // terminou: dá para iniciar outra
  const again = await j(base + '/delete', { method: 'POST' });
  assert.strictEqual(again.status, 200);
  srv.close();
});
