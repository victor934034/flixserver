// Assinaturas compradas pela Google Play. O app manda o purchaseToken; o servidor
// confere na API do Google e só então libera o plano. Um sweep periódico pega
// renovações, cancelamentos e reembolsos sem depender de o app ser aberto.
//
// Produtos no Play Console: flixhome_<telas>telas, com os planos básicos
// mensal, trimestral e anual. Ex.: flixhome_2telas + mensal = plano monthly_2.
const jwt = require('jsonwebtoken');
const axios = require('axios');
const iptv = require('./googlePlayIptv');

const PACKAGE = process.env.GOOGLE_PLAY_PACKAGE || 'com.flixhome.app';
// "trimestral5": no flixhome_5telas o ID "trimestral" foi criado errado (mensal) e não
// pode ser reaproveitado na Play, então o trimestral desse produto tem outro ID.
const PERIODS = { mensal: 'monthly', trimestral: 'quarterly', trimestral5: 'quarterly', anual: 'yearly' };
const ACTIVE = new Set(['SUBSCRIPTION_STATE_ACTIVE', 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD', 'SUBSCRIPTION_STATE_CANCELED']);
const EXPIRED = 'SUBSCRIPTION_STATE_EXPIRED';

function credentials() {
  const raw = (process.env.GOOGLE_PLAY_SERVICE_ACCOUNT || '').trim();
  if (!raw) return null;
  try {
    const c = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
    return c.client_email && c.private_key ? c : null;
  } catch { return null; }
}
const enabled = () => !!credentials();

function planIdFor(productId, basePlanId) {
  const m = /^flixhome_(\d+)telas$/.exec(productId || '');
  const period = PERIODS[basePlanId];
  return m && period ? `${period}_${m[1]}` : null;
}

function productFor(planId) {
  const m = /^(monthly|quarterly|yearly)_(\d+)$/.exec(planId || '');
  if (!m) return null;
  const base = m[1] === 'quarterly' && m[2] === '5' ? 'trimestral5' : Object.keys(PERIODS).find(k => PERIODS[k] === m[1]);
  return { product_id: `flixhome_${m[2]}telas`, base_plan_id: base };
}

let cached = { token: null, until: 0 };
async function accessToken() {
  if (cached.until > Date.now()) return cached.token;
  const c = credentials();
  if (!c) throw new Error('GOOGLE_PLAY_SERVICE_ACCOUNT não configurada');
  const now = Math.floor(Date.now() / 1000);
  const assertion = jwt.sign({
    iss: c.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  }, c.private_key, { algorithm: 'RS256' });
  const { data } = await axios.post('https://oauth2.googleapis.com/token',
    new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
    { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 15000 });
  cached = { token: data.access_token, until: Date.now() + (data.expires_in - 60) * 1000 };
  return cached.token;
}

const api = async (method, path, body, params) => (await axios({
  method, data: body, timeout: 15000,
  url: `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE}/${path}`,
  params,
  headers: { Authorization: `Bearer ${await accessToken()}` },
})).data;

const google = {
  get: (token) => api('get', `purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}`),
  acknowledge: (productId, token) => api('post', `purchases/subscriptions/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}:acknowledge`, {}),
  list: (pageToken) => api('get', 'subscriptions', null, { pageToken, pageSize: 100 }),
  order: (id) => api('get', `orders/${encodeURIComponent(id)}`),
};

const ms = (d) => (d ? new Date(d).getTime() : 0);
const same = (a, b) => !!a && !!b && Math.abs(ms(a) - ms(b)) < 1000;

class PurchaseError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

// Confere a compra no Google e reflete no usuário. Pode rodar quantas vezes for.
async function applyPurchase(db, userId, token, deps = google) {
  const checkedAt = new Date().toISOString();
  const info = await deps.get(token);
  const line = [...(info.lineItems || [])].sort((a, b) => ms(b.expiryTime) - ms(a.expiryTime))[0];
  const productId = line?.productId;
  const basePlanId = line?.offerDetails?.basePlanId;
  const planId = planIdFor(productId, basePlanId);
  if (iptv.isIptvProduct(productId)) {
    return iptv.apply({ db, userId, token, info, line, deps, checkedAt, PurchaseError, activeStates: ACTIVE });
  }
  if (!planId) throw new PurchaseError('Assinatura não reconhecida.');

  const owner = info.externalAccountIdentifiers?.obfuscatedExternalAccountId;
  if (owner && owner !== String(userId)) throw new PurchaseError('Esta compra é de outra conta do Flix Home.', 409);

  const { data: row, error: rowError } = await db.from('google_purchases').select('*').eq('purchase_token', token).maybeSingle();
  if (rowError) throw rowError;
  if (row && row.user_id !== userId) throw new PurchaseError('Esta compra é de outra conta do Flix Home.', 409);

  // troca de plano: o Google cria um token novo apontando para o antigo
  const old = info.linkedPurchaseToken
    ? (await db.from('google_purchases').select('*').eq('purchase_token', info.linkedPurchaseToken).maybeSingle()).data
    : null;

  const state = info.subscriptionState;
  const expiresAt = line.expiryTime || null;
  const active = ACTIVE.has(state) && ms(expiresAt) > Date.now();

  const { data: user, error: userError } = await db.from('users').select('plan, plan_expires_at').eq('id', userId).single();
  if (userError) throw userError;

  const { error: saveError } = await db.from('google_purchases').upsert({
    purchase_token: token, user_id: userId, product_id: productId, base_plan_id: basePlanId,
    plan_id: planId, state, expires_at: expiresAt, updated_at: new Date().toISOString(),
  }, { onConflict: 'purchase_token' });
  if (saveError) throw saveError;

  let update = null;
  if (active) {
    // não encurta um acesso maior vindo de outro lugar (site, IPTV)
    if (ms(expiresAt) > ms(user.plan_expires_at) || user.plan === 'trial' || same(user.plan_expires_at, old?.expires_at)) {
      update = { plan: planId, plan_expires_at: expiresAt };
    }
  } else if (row && same(user.plan_expires_at, row.expires_at) && ms(user.plan_expires_at) > Date.now()) {
    update = { plan: null, plan_expires_at: new Date().toISOString() }; // reembolso/revogação
  }
  if (update) {
    const { error } = await db.from('users').update(update).eq('id', userId);
    if (error) throw error;
  }

  // sem confirmar em 3 dias o Google devolve o dinheiro
  if (active && info.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_PENDING') await deps.acknowledge(productId, token);

  return { active, state, plan_id: planId, expires_at: expiresAt, pending: state === 'SUBSCRIPTION_STATE_PENDING' };
}

async function sweep(db, deps = google) {
  const { data: rows, error } = await db.from('google_purchases').select('purchase_token, user_id').neq('state', EXPIRED);
  if (error) throw error;
  for (const r of rows || []) {
    try { await applyPurchase(db, r.user_id, r.purchase_token, deps); }
    catch (e) {
      // 410: o Google já apagou uma compra muito antiga
      if (e.response?.status === 410) await db.from('google_purchases').update({ state: EXPIRED }).eq('purchase_token', r.purchase_token);
      else console.error('[google play] conferência:', e.response?.status || e.message);
    }
  }
}

module.exports = { enabled, planIdFor, productFor, applyPurchase, sweep, PurchaseError, iptvCatalog: db => iptv.catalog(db, google) };
