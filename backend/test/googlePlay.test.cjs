const test = require('node:test');
const assert = require('node:assert');
const { planIdFor, productFor, applyPurchase, sweep } = require('../src/services/googlePlay');

function fakeDb(user, rows = []) {
  const tables = { users: [{ id: 'u1', ...user }], google_purchases: rows };
  return {
    tables,
    from(name) {
      const filters = [];
      let patch = null;
      const match = () => tables[name].filter(r => filters.every(f => f(r)));
      const q = {
        select: () => q,
        eq: (k, v) => { filters.push(r => r[k] === v); return q; },
        neq: (k, v) => { filters.push(r => r[k] !== v); return q; },
        maybeSingle: async () => ({ data: match()[0] ? { ...match()[0] } : null }),
        single: async () => ({ data: match()[0] ? { ...match()[0] } : null }),
        update: (p) => { patch = p; return q; },
        upsert: async (row) => {
          const cur = tables[name].find(r => r.purchase_token === row.purchase_token);
          if (cur) Object.assign(cur, row); else tables[name].push({ ...row });
          return {};
        },
        then: (done) => { if (patch) match().forEach(r => Object.assign(r, patch)); done({ data: match() }); },
      };
      return q;
    },
  };
}

const future = (days) => new Date(Date.now() + days * 86400000).toISOString();
const info = (over = {}) => ({
  subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
  acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
  externalAccountIdentifiers: { obfuscatedExternalAccountId: 'u1' },
  lineItems: [{ productId: 'flixhome_2telas', offerDetails: { basePlanId: 'mensal' }, expiryTime: future(30) }],
  ...over,
});
const deps = (data, acks = []) => ({ get: async () => data, acknowledge: async (p) => acks.push(p) });

test('produto e plano se convertem nos dois sentidos', () => {
  assert.equal(planIdFor('flixhome_5telas', 'anual'), 'yearly_5');
  assert.deepEqual(productFor('quarterly_3'), { product_id: 'flixhome_3telas', base_plan_id: 'trimestral' });
  assert.equal(planIdFor('outro', 'mensal'), null);
});

test('compra ativa libera o plano e confirma no Google', async () => {
  const db = fakeDb({ plan: null, plan_expires_at: null });
  const acks = [];
  const r = await applyPurchase(db, 'u1', 't1', deps(info(), acks));
  assert.equal(r.active, true);
  assert.equal(db.tables.users[0].plan, 'monthly_2');
  assert.equal(acks.length, 1);
});

test('compra de outra conta é recusada', async () => {
  const db = fakeDb({});
  await assert.rejects(applyPurchase(db, 'u2', 't1', deps(info())), /outra conta/);
});

test('não encurta um acesso maior', async () => {
  const far = future(200);
  const db = fakeDb({ plan: 'yearly_5', plan_expires_at: far });
  await applyPurchase(db, 'u1', 't1', deps(info()));
  assert.equal(db.tables.users[0].plan_expires_at, far);
});

test('reembolso tira o acesso que a compra deu', async () => {
  const db = fakeDb({ plan: null, plan_expires_at: null });
  const data = info();
  await applyPurchase(db, 'u1', 't1', deps(data));
  await sweep(db, deps({ ...data, subscriptionState: 'SUBSCRIPTION_STATE_EXPIRED' }));
  assert.equal(db.tables.users[0].plan, null);
});
