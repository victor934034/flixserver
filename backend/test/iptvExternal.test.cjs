const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

const stub = { supabase: {} };
const orig = Module._load;
Module._load = function (req, ...a) { return /\/supabase$/.test(req) ? stub : orig.call(this, req, ...a); };
const ext = require('../src/services/iptvExternal');
const { isPublicIp, safeOptions } = require('../src/services/safeHttp');
Module._load = orig;
process.env.JWT_SECRET = 'segredo-de-teste';

test('aceita endereço sem http e o link M3U inteiro', () => {
  assert.deepStrictEqual(ext.parseInput({ server_url: 'exemplo.com:8080/', username: 'a', password: 'b' }),
    { server_url: 'http://exemplo.com:8080', username: 'a', password: 'b' });
  assert.deepStrictEqual(ext.parseInput({ server_url: 'http://exemplo.com/get.php?username=u1&password=p1&type=m3u' }),
    { server_url: 'http://exemplo.com', username: 'u1', password: 'p1' });
  assert.strictEqual(ext.parseInput({ username: 'a', password: 'b' }).server_url, null);
  assert.throws(() => ext.parseInput({ server_url: 'exemplo.com' }), /usuário e a senha/);
  assert.throws(() => ext.parseInput({ server_url: 'file:///etc/passwd', username: 'a', password: 'b' }), /inválido/);
});

test('recusa a rede interna', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.1', '169.254.169.254', '172.20.0.1', '::1', 'fd00::1', '::ffff:127.0.0.1']) assert.strictEqual(isPublicIp(ip), false, ip);
  assert.strictEqual(isPublicIp('8.8.8.8'), true);
  for (const url of ['http://127.0.0.1', 'http://localhost:3001', 'http://[::1]/', 'http://2130706433/', 'http://169.254.169.254/']) assert.throws(() => safeOptions(url), url);
});

test('nome que aponta para a rede interna é recusado na conexão', async () => {
  const { lookup } = require('../src/services/safeHttp');
  const err = await new Promise(done => lookup('localhost', {}, done));
  assert.strictEqual(err.code, 'EBLOCKED');
});

test('login: aceita ativo, recusa vencido e senha errada', async () => {
  const input = { server_url: 'http://exemplo.com', username: 'a', password: 'b' };
  const http = (data) => ({ get: async () => ({ data }) });
  assert.strictEqual(await ext.testLogin(input, http({ user_info: { auth: 1, status: 'Active' } })), true);
  await assert.rejects(ext.testLogin(input, http({ user_info: { auth: 1, status: 'Expired' } })), /vencido/);
  await assert.rejects(ext.testLogin(input, http({ user_info: { auth: 0 } })), /não aceitos/);
});

test('senha guardada cifrada', () => {
  const v = ext.encrypt('minha-senha');
  assert.ok(!v.includes('minha-senha'));
  assert.strictEqual(ext.decrypt(v), 'minha-senha');
});
