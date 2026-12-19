const PERIODS = { P1M: 1, P3M: 3, P6M: 6, P1Y: 12, P12M: 12 };
const PRODUCTS = { flixhome_1canal: 1, flix_home_canais_trimestral: 3, flix_home_canais_semestral: 6, flix_home_canais_anual: 12 };

const QUARTERLY_VARIANTS = {
  'flix-home-1-canal-trial': 'COM',
  'flix-home-1-canal-trial-sem': 'SEM',
};

function isIptvProduct(id) {
  return Object.hasOwn(PRODUCTS, id);
}

function cents(money) {
  if (money?.currencyCode !== 'BRL') return null;
  const value = Number(money.units || 0) * 100 + Number(money.nanos || 0) / 10000000;
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function matchPlans(products, plans) {
  const matches = [];
  for (const product of products.filter(p => isIptvProduct(p.productId))) {
    for (const base of product.basePlans || []) {
      if (base.state !== 'ACTIVE') continue;
      const months = PERIODS[(base.autoRenewingBasePlanType || base.prepaidBasePlanType)?.billingPeriodDuration];
      const price = cents(base.regionalConfigs?.find(r => r.regionCode === 'BR' && r.newSubscriberAvailability)?.price);
      if (months !== PRODUCTS[product.productId] || !price) continue;
      const quarterlyVariant = product.productId === 'flix_home_canais_trimestral'
        && QUARTERLY_VARIANTS[base.basePlanId];
      const candidates = plans.filter(p => {
        const variant = /^\[ONE X\].*\b(SEM|COM) ADULTO\b/.exec(p.name)?.[1];
        return variant && p.is_adult === (variant === 'COM') && p.duration_months === months
          && (quarterlyVariant
            ? variant === quarterlyVariant && p.max_streams === 1
            : Math.round(Number(p.price) * 100) === price);
      });
      if (candidates.length !== 1) continue;
      const plan = candidates[0];
      matches.push({
        plan_id: plan.id, max_streams: plan.max_streams, duration_months: months, includes_16_plus: plan.is_adult,
        product_id: product.productId, base_plan_id: base.basePlanId,
        auto_renewing: !!base.autoRenewingBasePlanType, price_cents: price,
      });
    }
  }
  return matches.sort((a, b) => a.duration_months - b.duration_months
    || Number(a.includes_16_plus) - Number(b.includes_16_plus) || a.max_streams - b.max_streams);
}

let cache;
async function catalog(db, google) {
  const { data: plans, error } = await db.from('iptv_plans').select('id,name,price,duration_months,max_streams,is_adult')
    .eq('is_active', true);
  if (error) throw error;
  if (!plans?.length) return [];
  if (cache?.until > Date.now() && cache.google === google) return matchPlans(await cache.products, plans);

  const products = (async () => {
    const all = [];
    let pageToken;
    do {
      const page = await google.list(pageToken);
      all.push(...(page.subscriptions || []));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return all;
  })();
  const entry = { google, products, until: Date.now() + 5 * 60 * 1000 };
  cache = entry;
  try { return matchPlans(await products, plans); }
  catch (e) { if (cache === entry) cache = null; throw e; }
}

async function purchaseRow(db, token) {
  const { data, error } = await db.from('google_purchases').select('user_id,plan_id,product_id,base_plan_id')
    .eq('purchase_token', token).maybeSingle();
  if (error) throw error;
  return data;
}

async function apply({ db, userId, token, info, line, deps, checkedAt, PurchaseError, activeStates }) {
  const productId = line.productId;
  const basePlanId = line.offerDetails?.basePlanId;
  const row = await purchaseRow(db, token);
  const linked = info.linkedPurchaseToken ? await purchaseRow(db, info.linkedPurchaseToken) : null;
  const owner = info.externalAccountIdentifiers?.obfuscatedExternalAccountId;
  if ((owner && owner !== String(userId)) || (row && row.user_id !== userId) || (linked && linked.user_id !== userId)
      || (!owner && !row && !linked)) {
    throw new PurchaseError('Esta compra precisa estar vinculada à sua conta do Flix Home.', 409);
  }

  const previous = [row, linked].find(p => p?.product_id === productId && p.base_plan_id === basePlanId);
  const knownPlan = previous?.plan_id;
  const offer = knownPlan ? null : (await catalog(db, deps)).find(p => p.product_id === productId && p.base_plan_id === basePlanId);
  const planId = knownPlan || offer?.plan_id;
  if (!planId) throw new PurchaseError('Plano de canais ainda não vinculado ao IPTV.');

  const state = info.subscriptionState;
  const expiresAt = line.expiryTime || null;
  const active = activeStates.has(state) && Date.parse(expiresAt) > Date.now();
  const orderId = active ? (line.latestSuccessfulOrderId || info.latestOrderId) : null;
  let amount = null;
  if (active) {
    if (!orderId) throw new Error('Compra ativa sem pedido confirmado pela Play');
    const { data: existing, error } = await db.from('iptv_orders').select('id').eq('payment_provider', 'google_play')
      .eq('provider_payment_id', orderId).maybeSingle();
    if (error) throw error;
    if (!existing) {
      const order = await deps.order(orderId);
      if (order.purchaseToken !== token || !['PROCESSED', 'PARTIALLY_REFUNDED'].includes(order.state)) {
        throw new Error('Pedido da Google Play ainda não confirmado');
      }
      const paid = cents(order.lineItems?.find(item => item.productId === productId)?.total);
      if (paid == null) throw new Error('Pedido IPTV sem total válido em reais');
      amount = paid / 100;
    }
  }

  const { data, error } = await db.rpc('sync_google_play_iptv', {
    p_user_id: userId, p_token: token, p_product: productId, p_base_plan: basePlanId,
    p_plan_id: planId, p_state: state, p_expires_at: expiresAt, p_active: active,
    p_google_order_id: orderId, p_amount: amount, p_checked_at: checkedAt,
  });
  if (error) {
    if (error.code === '42501') throw new PurchaseError('Esta compra é de outra conta do Flix Home.', 409);
    throw error;
  }

  if (data.created) {
    const { onIptvPaid } = require('./iptvProvision');
    const order = data.order;
    onIptvPaid(order, {
      userName: order.user_name, userEmail: order.user_email, planName: order.plan_name,
      amount: order.amount, paymentId: orderId,
    }).catch(e => console.error('[google play] ativação IPTV:', e.message));
  }
  if (active && data.order?.id && info.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_PENDING') {
    await deps.acknowledge(productId, token);
  }
  return { active: active && !!data.order?.id, state, kind: 'iptv', plan_id: planId, expires_at: expiresAt, pending: state === 'SUBSCRIPTION_STATE_PENDING' };
}

module.exports = { isIptvProduct, matchPlans, catalog, apply };
