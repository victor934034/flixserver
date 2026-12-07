// Comentários: moderação automática, perfil infantil, denúncias e permissões
const { test } = require('node:test');
const assert = require('assert');
const path = require('path');
const express = require('express');
const jwt = require('jsonwebtoken');
const B = path.join(__dirname, '..', 'src') + path.sep;
process.env.JWT_SECRET = 'segredo-de-teste';

const stub = (file, exports) => { require.cache[require.resolve(B + file)] = { id: file, filename: file, loaded: true, exports }; };
const ADULT = '11111111-1111-1111-1111-111111111111';
const KID = '22222222-2222-2222-2222-222222222222';
const tables = {
  comments: [], comment_reports: [],
  profiles: [{ id: ADULT, user_id: 'ana', name: 'Ana', is_kids: false }, { id: KID, user_id: 'ana', name: 'Pequeno', is_kids: true },
    { id: '33333333-3333-3333-3333-333333333333', user_id: 'bia', name: 'Bia', is_kids: false }, { id: '44444444-4444-4444-4444-444444444444', user_id: 'caio', name: 'Caio', is_kids: false },
    { id: '55555555-5555-5555-5555-555555555555', user_id: 'dani', name: 'Dani', is_kids: false }],
  users: [{ id: 'adm', is_admin: true }, { id: 'ana', is_admin: false }],
};
let seq = 0;
const from = (table) => {
  const f = []; let mode = 'select', payload, one = false, head = false;
  const rows = () => tables[table];
  const run = () => {
    let out = rows().filter(r => f.every(fn => fn(r)));
    if (mode === 'update') out.forEach(r => Object.assign(r, payload));
    if (mode === 'delete') tables[table] = rows().filter(r => !out.includes(r));
    if (mode === 'insert') {
      if (table === 'comment_reports' && rows().some(r => r.comment_id === payload.comment_id && r.user_id === payload.user_id)) return { data: null, error: { code: '23505' } };
      const row = { id: table === 'comments' ? `c0000000-0000-0000-0000-${String(++seq).padStart(12, '0')}` : undefined, created_at: new Date(Date.now() + seq).toISOString(), ...payload };
      rows().push(row); out = [row];
    }
    const count = out.length;
    out = out.map(r => ({ ...r }));
    return { data: head ? null : one ? out[0] || null : out, count, error: null };
  };
  const q = {
    select(_c, o) { if (o?.head) head = true; return q; },
    eq(c, v) { f.push(r => r[c] === v); return q; }, gte(c, v) { f.push(r => r[c] >= v); return q; },
    order() { return q; }, limit() { return q; }, single() { one = true; return q; }, maybeSingle() { one = true; return q; },
    insert(p) { mode = 'insert'; payload = p; return q; }, update(p) { mode = 'update'; payload = p; return q; }, delete() { mode = 'delete'; return q; },
    then(ok, no) { return Promise.resolve(run()).then(ok, no); },
  };
  return q;
};
stub('services/supabase', { supabase: { from } });

const app = express();
app.use(express.json());
app.use('/api/comments', require(B + 'routes/comments'));

async function withServer(fn) {
  const server = app.listen(0);
  const call = async (method, url, { user, data, params } = {}) => {
    const qs = params ? `?${new URLSearchParams(params)}` : '';
    const headers = { 'Content-Type': 'application/json' };
    if (user) headers.Authorization = `Bearer ${jwt.sign({ id: user }, process.env.JWT_SECRET)}`;
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${url}${qs}`, { method, headers, body: data && JSON.stringify(data) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  try { await fn(call); } finally { server.close(); }
}
const reset = () => { tables.comments.length = 0; tables.comment_reports.length = 0; seq = 0; };

test('comentário normal aparece para todo mundo', async () => {
  reset();
  await withServer(async (call) => {
    const r = await call('POST', '/comments/movie/10', { user: 'ana', data: { profile_id: ADULT, body: '  Filme   ótimo, chorei no final!  ' } });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.body.hidden, false);
    const anon = await call('GET', '/comments/movie/10');
    assert.strictEqual(anon.body.comments.length, 1);
    assert.strictEqual(anon.body.comments[0].author, 'Ana');
    assert.strictEqual(anon.body.comments[0].body, 'Filme ótimo, chorei no final!');
    assert.strictEqual(anon.body.comments[0].mine, false);
    const other = await call('GET', '/comments/series/10');
    assert.strictEqual(other.body.comments.length, 0);
  });
});

test('linguagem explícita fica oculta: só o autor vê, com aviso', async () => {
  reset();
  await withServer(async (call) => {
    const r = await call('POST', '/comments/movie/10', { user: 'ana', data: { profile_id: ADULT, body: 'que p0rr4 de filme, vai tomar no cu' } });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.body.hidden, true);
    assert.strictEqual(r.body.reason, 'auto');
    assert.strictEqual((await call('GET', '/comments/movie/10')).body.comments.length, 0);
    assert.strictEqual((await call('GET', '/comments/movie/10', { user: 'bia' })).body.comments.length, 0);
    const mine = (await call('GET', '/comments/movie/10', { user: 'ana', params: { profile_id: ADULT } })).body.comments;
    assert.strictEqual(mine.length, 1);
    assert.strictEqual(mine[0].hidden, true);
    assert.strictEqual(mine[0].hidden_reason, 'auto');
  });
});

test('link também é ocultado; crítica dura sem palavrão pesado passa', async () => {
  reset();
  await withServer(async (call) => {
    const link = await call('POST', '/comments/movie/11', { user: 'bia', data: { profile_id: '33333333-3333-3333-3333-333333333333', body: 'assista grátis em www.site.com' } });
    assert.strictEqual(link.body.reason, 'link');
    const ok = await call('POST', '/comments/movie/11', { user: 'caio', data: { profile_id: '44444444-4444-4444-4444-444444444444', body: 'Que merda de roteiro, odiei' } });
    assert.strictEqual(ok.body.hidden, false);
  });
});

test('perfil infantil não vê nem escreve comentários', async () => {
  reset();
  await withServer(async (call) => {
    await call('POST', '/comments/movie/10', { user: 'ana', data: { profile_id: ADULT, body: 'Muito bom' } });
    const view = await call('GET', '/comments/movie/10', { user: 'ana', params: { profile_id: KID } });
    assert.deepStrictEqual(view.body, { kids: true, comments: [] });
    const w = await call('POST', '/comments/movie/10', { user: 'ana', data: { profile_id: KID, body: 'oi pessoal' } });
    assert.strictEqual(w.status, 403);
  });
});

test('validações: vazio, grande demais, perfil de outra conta, sem login, intervalo', async () => {
  reset();
  await withServer(async (call) => {
    const P = { profile_id: ADULT };
    assert.strictEqual((await call('POST', '/comments/movie/10', { user: 'ana', data: { ...P, body: ' ' } })).status, 400);
    assert.strictEqual((await call('POST', '/comments/movie/10', { user: 'ana', data: { ...P, body: 'a'.repeat(501) } })).status, 400);
    assert.strictEqual((await call('POST', '/comments/movie/10', { user: 'bia', data: { ...P, body: 'perfil que não é meu' } })).status, 400);
    assert.strictEqual((await call('POST', '/comments/movie/10', { data: { ...P, body: 'sem login' } })).status, 401);
    assert.strictEqual((await call('POST', '/comments/filme/10', { user: 'ana', data: { ...P, body: 'tipo inválido' } })).status, 400);
    assert.strictEqual((await call('POST', '/comments/movie/10', { user: 'ana', data: { ...P, body: 'primeiro' } })).status, 201);
    assert.strictEqual((await call('POST', '/comments/movie/10', { user: 'ana', data: { ...P, body: 'segundo logo em seguida' } })).status, 429);
  });
});

test('só o autor (ou o admin) apaga', async () => {
  reset();
  await withServer(async (call) => {
    const id = (await call('POST', '/comments/movie/10', { user: 'ana', data: { profile_id: ADULT, body: 'meu comentário' } })).body.comment.id;
    await call('DELETE', `/comments/${id}`, { user: 'bia' });
    assert.strictEqual(tables.comments.length, 1);
    await call('DELETE', `/comments/${id}`, { user: 'ana' });
    assert.strictEqual(tables.comments.length, 0);
    const id2 = (await call('POST', '/comments/movie/12', { user: 'ana', data: { profile_id: ADULT, body: 'outro comentário' } })).body.comment.id;
    await call('DELETE', `/comments/${id2}`, { user: 'adm' });
    assert.strictEqual(tables.comments.length, 0);
  });
});

test('3 denúncias de pessoas diferentes ocultam; denunciar duas vezes não conta em dobro', async () => {
  reset();
  await withServer(async (call) => {
    const id = (await call('POST', '/comments/movie/10', { user: 'ana', data: { profile_id: ADULT, body: 'comentário polêmico' } })).body.comment.id;
    assert.strictEqual((await call('POST', `/comments/${id}/report`, { user: 'ana' })).status, 400); // o próprio
    await call('POST', `/comments/${id}/report`, { user: 'bia' });
    await call('POST', `/comments/${id}/report`, { user: 'bia' });
    await call('POST', `/comments/${id}/report`, { user: 'caio' });
    assert.strictEqual(tables.comments[0].status, 'visible');
    await call('POST', `/comments/${id}/report`, { user: 'dani' });
    assert.strictEqual(tables.comments[0].status, 'hidden');
    assert.strictEqual(tables.comments[0].hidden_reason, 'reports');
    assert.strictEqual((await call('GET', '/comments/movie/10')).body.comments.length, 0);
  });
});

test('admin vê a fila de ocultos e restaura; usuário comum não', async () => {
  reset();
  await withServer(async (call) => {
    await call('POST', '/comments/movie/10', { user: 'ana', data: { profile_id: ADULT, body: 'puta que pariu' } });
    assert.strictEqual((await call('GET', '/comments/admin/hidden', { user: 'ana' })).status, 403);
    const q = await call('GET', '/comments/admin/hidden', { user: 'adm' });
    assert.strictEqual(q.body.length, 1);
    await call('POST', `/comments/admin/${q.body[0].id}/restore`, { user: 'adm' });
    assert.strictEqual((await call('GET', '/comments/movie/10')).body.comments.length, 1);
  });
});
