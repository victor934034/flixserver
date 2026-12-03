const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

// planExpiry só precisa de datas; o supabase real nunca é carregado
const stub = { supabase: {} };
const orig = Module._load;
Module._load = function (req, ...a) { return /\/supabase$/.test(req) ? stub : orig.call(this, req, ...a); };
const { rewardIptvReferrer } = require('../src/services/iptvReferrals');
Module._load = orig;

// Banco de mentira com o suficiente do encadeamento do supabase-js
function fakeDb(seed) {
  const t = { referrals: [], iptv_referral_rewards: [], iptv_credentials: [], users: [], system_settings: [], iptv_plans: [], ...seed };
  let id = 0;
  const from = (name) => {
    const rows = t[name];
    const q = { filters: [], mode: 'select', patch: null, head: false, ins: null, single: false };
    const match = (r) => q.filters.every(f => f(r));
    const run = () => {
      if (q.mode === 'insert') {
        const row = { id: `id${++id}`, ...q.ins };
        if (name === 'iptv_referral_rewards' && rows.some(r => r.referrer_id === row.referrer_id && r.seq === row.seq)) return { data: null, error: { message: 'dup' } };
        rows.push(row);
        return { data: q.single ? row : [row], error: null };
      }
      const hit = rows.filter(match);
      if (q.mode === 'update') { hit.forEach(r => Object.assign(r, q.patch)); return { data: hit, error: null }; }
      if (q.head) return { count: hit.length, error: null };
      return { data: q.single ? hit[0] : hit, error: null };
    };
    const api = {
      select() { q.head = arguments[1]?.head; return api; },
      insert(v) { q.mode = 'insert'; q.ins = v; return api; },
      update(v) { q.mode = 'update'; q.patch = v; return api; },
      eq(k, v) { q.filters.push(r => r[k] === v); return api; },
      in(k, v) { q.filters.push(r => v.includes(r[k])); return api; },
      is(k, v) { q.filters.push(r => (r[k] ?? null) === v); return api; },
      not(k, _op, v) { q.filters.push(r => (r[k] ?? null) !== v); return api; },
      order() { return api; },
      single() { q.single = true; return api; },
      maybeSingle() { q.single = true; return api; },
      then(res, rej) { return Promise.resolve(run()).then(res, rej); },
    };
    return api;
  };
  return { from, t };
}

const base = (n) => ({
  referrals: Array.from({ length: n }, (_, i) => ({ id: `r${i}`, referrer_id: 'A', referred_id: `F${i}`, iptv_paid_at: null })),
  iptv_credentials: [{ user_id: 'A', xc_username: 'u1', active: true, expires_at: new Date(Date.now() + 5 * 86400000).toISOString(), plan_id: null }],
  users: [{ id: 'A', plan_expires_at: null, push_token: null }],
});

test('2 amigos pagando não dão prêmio; o 3º dá 1 mês', async () => {
  const db = fakeDb(base(4));
  const before = Date.parse(db.t.iptv_credentials[0].expires_at);
  await rewardIptvReferrer(db, 'F0'); await rewardIptvReferrer(db, 'F1');
  assert.strictEqual(db.t.iptv_referral_rewards.length, 0);
  const r = await rewardIptvReferrer(db, 'F2');
  assert.strictEqual(r.rewards.length, 1);
  assert.strictEqual(db.t.iptv_referral_rewards[0].status, 'granted');
  assert.ok(Date.parse(db.t.iptv_credentials[0].expires_at) > before + 25 * 86400000);
});

test('o mesmo amigo pagando de novo não conta duas vezes', async () => {
  const db = fakeDb(base(3));
  await rewardIptvReferrer(db, 'F0'); 
  assert.strictEqual(await rewardIptvReferrer(db, 'F0'), null);
  assert.strictEqual(db.t.referrals.filter(r => r.iptv_paid_at).length, 1);
});

test('quem não tem acesso IPTV fica com prêmio pendente', async () => {
  const db = fakeDb({ ...base(3), iptv_credentials: [] });
  for (const f of ['F0', 'F1', 'F2']) await rewardIptvReferrer(db, f);
  assert.strictEqual(db.t.iptv_referral_rewards[0].status, 'pending');
});

test('6 amigos = 2 prêmios', async () => {
  const db = fakeDb(base(6));
  for (let i = 0; i < 6; i++) await rewardIptvReferrer(db, `F${i}`);
  assert.deepStrictEqual(db.t.iptv_referral_rewards.map(r => r.seq), [1, 2]);
});

test('quem não foi indicado não gera nada', async () => {
  const db = fakeDb(base(3));
  assert.strictEqual(await rewardIptvReferrer(db, 'ZZ'), null);
});
