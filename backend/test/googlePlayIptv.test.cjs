const test = require('node:test');
const assert = require('node:assert/strict');
const { matchPlans } = require('../src/services/googlePlayIptv');
const { applyPurchase } = require('../src/services/googlePlay');

const prices = [1190, 1690, 2990, 5490, 9990, 1790, 2090, 4490, 8290, 14990];
const familyPeriods = ['P1M', 'P1M', 'P3M', 'P6M', 'P1Y'];
const familyMonths = [1, 1, 3, 6, 12];
const familyProducts = [
  'flixhome_1canal', 'flixhome_1canal', 'flix_home_canais_trimestral',
  'flix_home_canais_semestral', 'flix_home_canais_anual',
];
const periods = [...familyPeriods, ...familyPeriods];
const months = [...familyMonths, ...familyMonths];
const productIds = [...familyProducts, ...familyProducts];
const plans = prices.map((price, i) => ({
  id: `iptv-${i}`, name: `[ONE X] PACOTE ${i < 5 ? 'SEM' : 'COM'} ADULTO`, price: String(price / 100),
  duration_months: months[i], max_streams: i % 5 === 1 ? 2 : 1, is_adult: i >= 5,
}));

const products = [...new Set(productIds)].map(productId => ({
  productId,
  basePlans: productIds.flatMap((id, i) => id === productId ? [{
    basePlanId: `base-${i}`, state: 'ACTIVE', autoRenewingBasePlanType: { billingPeriodDuration: periods[i] },
    regionalConfigs: [{
      regionCode: 'BR', newSubscriberAvailability: true,
      price: { currencyCode: 'BRL', units: String(Math.floor(prices[i] / 100)), nanos: (prices[i] % 100) * 10000000 },
    }],
  }] : []),
}));

test('vincula as duas versões dos cinco planos por período e preço, com 1 ou 2 telas', () => {
  const result = matchPlans(products, plans);
  const expected = [0, 1, 5, 6, 2, 7, 3, 8, 4, 9].map(i => [plans[i].id, `base-${i}`, plans[i].max_streams, plans[i].is_adult]);
  assert.deepEqual(result.map(p => [p.plan_id, p.base_plan_id, p.max_streams, p.includes_16_plus]), expected);
});

test('vincula os trimestrais da Google Play pela variante mesmo quando os preços coincidem', () => {
  const quarterly = structuredClone(products[1]);
  const [withoutAdult, withAdult] = quarterly.basePlans;
  withoutAdult.basePlanId = 'flix-home-1-canal-trial-sem';
  withAdult.basePlanId = 'flix-home-1-canal-trial';
  withAdult.regionalConfigs[0].price = withoutAdult.regionalConfigs[0].price;

  assert.deepEqual(matchPlans([quarterly], plans).map(p => [p.base_plan_id, p.plan_id, p.price_cents]), [
    ['flix-home-1-canal-trial-sem', 'iptv-2', 2990],
    ['flix-home-1-canal-trial', 'iptv-7', 2990],
  ]);
});

test('não vincula preço ambíguo, classificação divergente, outro fornecedor ou plano indisponível', () => {
  const catalog = structuredClone(products);
  catalog[1].basePlans[0].regionalConfigs[0].newSubscriberAvailability = false;
  const result = matchPlans(catalog, [
    ...plans.slice(0, 4), { ...plans[0], id: 'ambiguous' }, { ...plans[4], is_adult: true },
    { ...plans[5], name: '[P2PRO] PACOTE COM ADULTO' },
  ]);
  assert.deepEqual(result.map(p => p.plan_id), ['iptv-1', 'iptv-3']);
});

const purchase = (owner) => ({
  subscriptionState: 'SUBSCRIPTION_STATE_PENDING',
  externalAccountIdentifiers: { obfuscatedExternalAccountId: owner },
  lineItems: [{ productId: productIds[0], offerDetails: { basePlanId: 'base-0' } }],
});

test('compra IPTV de outra conta é recusada antes de conceder acesso', async () => {
  const db = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }) };
  await assert.rejects(applyPurchase(db, 'buyer', 'token', { get: async () => purchase('other') }), /vinculada/);
});

test('compra IPTV pendente é registrada sem acionar o pedido nem confirmar cobrança', async () => {
  const current = { user_id: 'buyer', plan_id: plans[0].id, product_id: productIds[0], base_plan_id: 'base-0' };
  const db = {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: current }) }) }) }),
    rpc: async (name, args) => {
      assert.equal(name, 'sync_google_play_iptv');
      assert.equal(args.p_active, false);
      assert.equal(args.p_google_order_id, null);
      return { data: { order: null, created: false } };
    },
  };
  const result = await applyPurchase(db, 'buyer', 'token', { get: async () => purchase('buyer') });
  assert.equal(result.pending, true);
  assert.equal(result.active, false);
});
