const router = require('express').Router();
const { supabase } = require('../services/supabase');
const { authMiddleware } = require('../middleware/auth');
const { adminMiddleware } = require('../middleware/admin');
const asaas = require('../services/asaas');
const mercadoPago = require('../services/mercadoPago');
const googlePlay = require('../services/googlePlay');
const crypto = require('crypto');

async function getPlansConfig() {
  try {
    const { data, error } = await supabase
      .from('system_settings')
      .select('value')
      .eq('key', 'plans_config')
      .single();
    if (error) {
      console.error('[payments] getPlansConfig Supabase error:', error.code, error.message);
      return [];
    }
    if (!data) return [];
    return JSON.parse(data.value);
  } catch (e) {
    console.error('[payments] getPlansConfig exception:', e.message);
    return [];
  }
}

// GET /api/payments/plans — planos ativos (público)
router.get('/plans', async (req, res) => {
  try {
    const plans = await getPlansConfig();
    res.json(plans.filter(p => p.active));
  } catch (e) {
    console.error('[payments] GET /plans error:', e.message);
    res.status(500).json({ error: 'Erro ao carregar planos: ' + e.message });
  }
});

// ───────── Google Play (app Android) ─────────
router.get('/google/config', async (req, res) => {
  try {
    const plans = (await getPlansConfig()).filter(p => p.active).map(p => {
      const g = googlePlay.productFor(p.id);
      return g && { plan_id: p.id, name: p.name, max_streams: p.max_streams || 1, duration_days: p.duration_days, ...g };
    }).filter(Boolean);
    res.json({ enabled: googlePlay.enabled(), plans });
  } catch (e) {
    console.error('[google play] config:', e.message);
    res.status(500).json({ error: 'Erro ao carregar planos' });
  }
});

router.get('/google/iptv/config', authMiddleware, async (req, res) => {
  if (!googlePlay.enabled()) return res.json({ plans: [] });
  try {
    const { error } = await supabase.from('iptv_orders').select('google_play_purchase_id').limit(0);
    if (error) throw error;
    res.json({ plans: await googlePlay.iptvCatalog(supabase) });
  } catch (e) {
    console.error('[google play] catálogo IPTV:', e.response?.status || e.message);
    res.status(503).json({ error: 'Planos de canais indisponíveis no momento.' });
  }
});

router.post('/google/verify', authMiddleware, async (req, res) => {
  const token = String(req.body?.purchase_token || '');
  if (!token || token.length > 2000) return res.status(400).json({ error: 'Compra inválida.' });
  if (!googlePlay.enabled()) return res.status(503).json({ error: 'Compra pela Google Play ainda não está configurada.' });
  try {
    res.json(await googlePlay.applyPurchase(supabase, req.user.id, token));
  } catch (e) {
    if (e instanceof googlePlay.PurchaseError) return res.status(e.status).json({ error: e.message });
    console.error('[google play] verify:', e.response?.status || e.message);
    res.status(503).json({ error: 'Não foi possível confirmar a compra agora. Toque em "Restaurar compra" daqui a pouco.' });
  }
});

// GET /api/payments/plans/all — todos os planos (admin)
router.get('/plans/all', adminMiddleware, async (req, res) => {
  try {
    res.json(await getPlansConfig());
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// PUT /api/payments/plans — salva planos (admin)
router.put('/plans', adminMiddleware, async (req, res) => {
  const { plans } = req.body;
  if (!Array.isArray(plans)) return res.status(400).json({ error: 'plans deve ser um array' });
  try {
    const { error } = await supabase
      .from('system_settings')
      .upsert({ key: 'plans_config', value: JSON.stringify(plans), updated_at: new Date().toISOString() }, { onConflict: 'key' });
    if (error) throw error;
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/payments/qr?text=<link> - QR code PNG do link de pagamento (TVs mostram na tela
// pra pagar pelo celular). Só gera QR de links do próprio site (evita virar gerador aberto).
router.get('/qr', async (req, res) => {
  const text = String(req.query.text || '');
  const base = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
  if (!base || !text.startsWith(base + '/') || text.length > 400) return res.status(400).json({ error: 'Link inválido' });
  try {
    const png = await require('qrcode').toBuffer(text, { width: 360, margin: 2, color: { dark: '#000000', light: '#ffffff' } });
    res.set('Content-Type', 'image/png').set('Cache-Control', 'public, max-age=3600').send(png);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ───────────────────────── helpers ─────────────────────────

const frontBase = () => process.env.FRONTEND_URL || 'https://flixhome.com.br';

async function getSetting(key, fallback = null) {
  const { data, error } = await supabase.from('system_settings').select('value').eq('key', key).maybeSingle();
  if (error) throw new Error(`Erro ao ler configuração ${key}: ${error.message}`);
  return data?.value ?? fallback;
}

async function getPaymentProvider() {
  const value = String(await getSetting('payment_provider', 'mercado_pago')).trim().toLowerCase();
  return value === 'asaas' ? 'asaas' : 'mercado_pago';
}

const remoteId = row => row.provider_payment_id || row.asaas_payment_id;
const rowProvider = row => row.provider || (row.asaas_payment_id ? 'asaas' : 'mercado_pago');
const isPaid = status => asaas.isPaid(status);
const checkoutWindow = 24 * 60 * 60_000;
const isHostedCheckout = row => rowProvider(row) === 'mercado_pago' && !remoteId(row) && row.status === 'PENDING';

function checkoutResponse(row) {
  const expired = Date.now() >= new Date(row.created_at).getTime() + checkoutWindow;
  const redirect = row.status === 'PENDING' && (!expired || !isHostedCheckout(row)) ? row.invoice_url : null;
  return {
    payment_id: row.id, provider: rowProvider(row), status: row.status, method: row.method,
    amount: row.amount, kind: row.kind, paid: isPaid(row.status), redirect_url: redirect || null,
    stage: isHostedCheckout(row) ? (expired ? 'checkout_expired' : 'checkout_open') : 'transaction',
  };
}

function gatewayError(provider, e) {
  return provider === 'mercado_pago' ? mercadoPago.errorMessage(e) : asaas.asaasError(e);
}

// GET /api/payments/config - somente dados públicos usados para montar o checkout.
router.get('/config', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    res.json({ provider: await getPaymentProvider() });
  } catch (e) {
    console.error('[payments] GET /config error:', e.message);
    res.status(503).json({ error: 'Não foi possível consultar o gateway de pagamento' });
  }
});

function validCpfCnpj(v) {
  const d = asaas.onlyDigits(v);
  return d.length === 11 || d.length === 14;
}

async function ensureCustomer(userId, { name, email, cpfCnpj, phone }) {
  const { data: u } = await supabase.from('users').select('asaas_customer_id').eq('id', userId).single();
  if (u?.asaas_customer_id) return u.asaas_customer_id;
  const c = await asaas.createCustomer({ name, email, cpfCnpj, phone });
  await supabase.from('users').update({ asaas_customer_id: c.id }).eq('id', userId);
  return c.id;
}

// Resolve o que está sendo comprado (preço sempre vem do servidor, nunca do cliente).
async function resolveItem(kind, body) {
  if (kind === 'plan') {
    const plans = await getPlansConfig();
    const plan = plans.find(p => p.id === body.plan_id && p.active);
    if (!plan) throw Object.assign(new Error('Plano não encontrado ou inativo'), { status: 400 });
    const price = plan.promo_price != null ? plan.promo_price : plan.price;
    return { plan_id: plan.id, plan_name: plan.name, amount: Number(price), duration_days: Number(plan.duration_days) || 30, desc: `FlixHome – ${plan.name}` };
  }
  if (kind === 'iptv') {
    const { data: plan } = await supabase.from('iptv_plans').select('*').eq('id', body.plan_id).eq('is_active', true).maybeSingle();
    if (!plan) throw Object.assign(new Error('Plano IPTV não encontrado ou inativo'), { status: 400 });
    return { plan_id: plan.id, plan_name: plan.name, amount: Number(plan.price), duration_days: null, desc: `FlixHome IPTV – ${plan.name}` };
  }
  if (kind === 'donate') {
    const amount = Number(body.amount);
    if (!amount || amount < 5) throw Object.assign(new Error('Valor mínimo de apoio: R$ 5,00'), { status: 400 });
    return { plan_id: null, plan_name: 'Apoio ao FlixHome', amount, duration_days: null, desc: 'Apoio ao FlixHome' };
  }
  throw Object.assign(new Error('Tipo de compra inválido'), { status: 400 });
}

// Quem assina o IPTV leva a assinatura do app (filmes e séries) junto, pelo mesmo
// período. Escolhe o plano de app mais barato com telas suficientes; se a pessoa
// já tem um plano melhor ativo, mantém o plano e só estende a validade.
async function grantAppWithIptv(row) {
  const { data: iptv } = await supabase.from('iptv_plans').select('duration_months, max_streams').eq('id', row.plan_id).maybeSingle();
  const months = Number(iptv?.duration_months) || 1;
  const streams = Number(iptv?.max_streams) || 1;

  const appPlans = (await getPlansConfig()).filter(p => p.active).sort((a, b) => (a.max_streams || 1) - (b.max_streams || 1) || a.price - b.price);
  const chosen = appPlans.find(p => (p.max_streams || 1) >= streams) || appPlans[appPlans.length - 1];

  const { data: cur } = await supabase.from('users').select('plan, plan_expires_at').eq('id', row.user_id).single();
  const stillValid = cur?.plan_expires_at && new Date(cur.plan_expires_at) > new Date();
  const curPlan = stillValid ? appPlans.find(p => p.id === cur.plan) : null;
  const planId = curPlan && (curPlan.max_streams || 1) >= (chosen?.max_streams || 1) ? curPlan.id : (chosen?.id || cur?.plan);
  if (!planId) return;

  const base = stillValid ? new Date(cur.plan_expires_at) : new Date();
  base.setMonth(base.getMonth() + months);
  await supabase.from('users').update({ plan: planId, plan_expires_at: base.toISOString() }).eq('id', row.user_id);
  console.log(`[payments] app liberado junto do IPTV user=${row.user_id} plano=${planId} expira=${base.toISOString()}`);
}

// Aplica o benefício de um pagamento confirmado. Idempotente: só roda se
// fulfilled_at ainda for nulo (o webhook pode chegar repetido ou junto do polling).
async function fulfill(row) {
  const { data: claimed } = await supabase
    .from('payments')
    .update({ fulfilled_at: new Date().toISOString() })
    .eq('id', row.id)
    .is('fulfilled_at', null)
    .select('id');
  if (!claimed || claimed.length === 0) return false;

  if (row.kind === 'plan') {
    const { data: cur } = await supabase.from('users').select('plan_expires_at').eq('id', row.user_id).single();
    const base = cur?.plan_expires_at && new Date(cur.plan_expires_at) > new Date() ? new Date(cur.plan_expires_at) : new Date();
    const expiresAt = new Date(base.getTime() + (row.duration_days || 30) * 86400000).toISOString();
    await supabase.from('users').update({ plan: row.plan_id, plan_expires_at: expiresAt }).eq('id', row.user_id);
    console.log(`[payments] plano ativado user=${row.user_id} plano=${row.plan_id} expira=${expiresAt}`);
  } else if (row.kind === 'iptv') {
    try { await grantAppWithIptv(row); } catch (e) { console.error('[payments] app junto do IPTV:', e.message); }
    const { data: u } = await supabase.from('users').select('name, email').eq('id', row.user_id).single();
    const { data: order } = await supabase.from('iptv_orders').insert({
      user_id: row.user_id, user_name: u?.name || 'Usuário', user_email: u?.email || '',
      plan_id: row.plan_id, plan_name: row.plan_name, amount: row.amount,
      asaas_payment_id: rowProvider(row) === 'asaas' ? remoteId(row) : null,
      payment_provider: rowProvider(row), provider_payment_id: remoteId(row), status: 'pending',
    }).select().single();
    try {
      const { onIptvPaid } = require('../services/iptvProvision');
      await onIptvPaid(order || { user_id: row.user_id, plan_id: row.plan_id, plan_name: row.plan_name }, {
        userName: u?.name || 'Usuário', userEmail: u?.email || '', planName: row.plan_name, amount: row.amount, paymentId: remoteId(row),
      });
    } catch (e) { console.error('[payments] notify iptv:', e.message); }
  } else {
    console.log(`[payments] apoio recebido user=${row.user_id} valor=${row.amount}`);
  }

  // Indique um amigo: a primeira compra do amigo premia quem indicou
  if (row.kind === 'plan' || row.kind === 'iptv') {
    try {
      const { rewardReferrer } = require('../services/referrals');
      await rewardReferrer(supabase, row.user_id, getPlansConfig);
    } catch (e) { console.error('[payments] indicação:', e.message); }
  }
  // IPTV: a cada 3 amigos que assinam, quem indicou ganha 1 mês de IPTV grátis
  if (row.kind === 'iptv') {
    try {
      const { rewardIptvReferrer } = require('../services/iptvReferrals');
      await rewardIptvReferrer(supabase, row.user_id, { sigma: require('../services/sigma'), resolvePackage: require('../services/iptvProvision').resolvePackage });
    } catch (e) { console.error('[payments] indicação IPTV:', e.message); }
  }
  return true;
}

// Sincroniza no mesmo gateway em que a cobrança nasceu. Trocar o botão do
// admin nunca muda o provedor de pagamentos já existentes.
async function syncPayment(row) {
  const provider = rowProvider(row);
  const id = remoteId(row);
  let remote;
  if (provider === 'mercado_pago') {
    remote = id ? await mercadoPago.getPayment(id) : null;
    if (!remote || !isPaid(mercadoPago.normalizeStatus(remote.status))) {
      remote = await mercadoPago.findPayment(row) || remote;
    }
    if (!remote) return row.status;
    return syncMercadoPayment(row, remote);
  } else {
    if (!id) throw new Error('Pagamento sem identificador do gateway');
    remote = await asaas.getPayment(id);
  }
  const status = remote.status;
  if (status !== row.status) {
    await supabase.from('payments').update({ status, updated_at: new Date().toISOString() }).eq('id', row.id);
    row.status = status;
  }
  if (isPaid(status)) await fulfill(row);
  return status;
}

async function syncMercadoPayment(row, payment) {
  if (!mercadoPago.matchesPayment(payment, row)) throw new Error('Pagamento do Mercado Pago não corresponde ao pedido');
  const id = String(payment.id);
  if ((row.fulfilled_at || isPaid(row.status)) && row.provider_payment_id && row.provider_payment_id !== id) return row.status;
  const status = mercadoPago.normalizeStatus(payment.status);
  const method = String(payment.payment_type_id || payment.payment_method_id || 'CHECKOUT_PRO').toUpperCase();
  if (row.status !== status || row.provider_payment_id !== id || row.method !== method) {
    let update = supabase.from('payments').update({
      provider_payment_id: id, method, status, updated_at: new Date().toISOString(),
    }).eq('id', row.id);
    update = row.provider_payment_id ? update.eq('provider_payment_id', row.provider_payment_id) : update.is('provider_payment_id', null);
    const { data, error } = await update.eq('status', row.status).select('id').maybeSingle();
    if (error) throw error;
    if (!data) {
      const { data: current, error: readError } = await supabase.from('payments').select('*').eq('id', row.id).single();
      if (readError) throw readError;
      Object.assign(row, current);
      if (row.status !== status || row.provider_payment_id !== id) throw new Error('Pagamento atualizado por outra consulta');
    } else {
      Object.assign(row, { status, provider_payment_id: id, method });
    }
  }
  if (isPaid(status) && !row.fulfilled_at) await fulfill(row);
  return status;
}

async function recentHostedCheckout(userId, kind, item) {
  let query = supabase.from('payments').select('*')
    .eq('user_id', userId).eq('kind', kind).eq('provider', 'mercado_pago')
    .eq('amount', item.amount).eq('status', 'PENDING')
    .gte('created_at', new Date(Date.now() - checkoutWindow).toISOString());
  query = item.plan_id ? query.eq('plan_id', item.plan_id) : query.is('plan_id', null);
  const { data: row, error } = await query.order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  if (!row?.invoice_url) return null;
  await syncPayment(row);
  const result = checkoutResponse(row);
  return result.paid || result.redirect_url ? result : null;
}

// ───────────────────────── checkout próprio ─────────────────────────

// POST /api/payments/checkout
// body: { kind: 'plan'|'iptv'|'donate', plan_id?, amount?, method: 'PIX'|'CREDIT_CARD'|'BOLETO',
//         cpf, phone?, card?: { holderName, number, expiryMonth, expiryYear, ccv }, holder?: { postalCode, addressNumber } }
router.post('/checkout', authMiddleware, async (req, res) => {
  const userId = req.user.id || req.user.userId;
  const { kind, method, cpf, phone, card, holder } = req.body || {};

  try {
    const provider = await getPaymentProvider();
    const item = await resolveItem(kind, req.body);
    const { data: user } = await supabase.from('users').select('name, email').eq('id', userId).single();
    const email = user?.email || req.user.email || '';
    const name = user?.name || email.split('@')[0] || 'Cliente FlixHome';

    if (provider === 'mercado_pago') {
      const existing = await recentHostedCheckout(userId, kind, item);
      if (existing) return res.json(existing);
      const localId = crypto.randomUUID();
      const front = frontBase().replace(/\/$/, '');
      const backend = (process.env.BACKEND_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
      const result = new URL('/pagamento', front);
      result.searchParams.set('checkout_id', localId);
      result.searchParams.set('kind', kind);
      if (item.plan_id) result.searchParams.set('plan_id', item.plan_id);
      if (kind === 'donate') result.searchParams.set('amount', item.amount);
      const createdAt = new Date();

      const pref = await mercadoPago.createPreference({
        items: [{
          id: item.plan_id || kind,
          title: item.desc,
          quantity: 1,
          unit_price: item.amount,
          currency_id: 'BRL',
        }],
        payer: { name, email },
        back_urls: {
          success: result.href,
          failure: result.href,
          pending: result.href,
        },
        notification_url: `${backend}/api/payments/webhook/mp`,
        external_reference: localId,
        auto_return: 'approved',
        statement_descriptor: 'FLIXHOME',
        expires: true,
        expiration_date_to: new Date(createdAt.getTime() + checkoutWindow).toISOString(),
      });
      if (!pref.id || !pref.init_point) throw new Error('O Mercado Pago não devolveu o link de checkout');

      const row = {
        id: localId, user_id: userId, kind, plan_id: item.plan_id, plan_name: item.plan_name,
        duration_days: item.duration_days, amount: item.amount, method: 'CHECKOUT_PRO',
        provider: 'mercado_pago', provider_preference_id: pref.id, status: 'PENDING',
        invoice_url: pref.init_point, created_at: createdAt.toISOString(),
      };
      const { error: insErr } = await supabase.from('payments').insert(row);
      if (insErr) throw insErr;

      return res.json(checkoutResponse(row));
    }

    if (!['PIX', 'CREDIT_CARD', 'BOLETO'].includes(method)) return res.status(400).json({ error: 'Forma de pagamento inválida' });
    if (!validCpfCnpj(cpf)) return res.status(400).json({ error: 'Informe um CPF ou CNPJ válido' });

    const customer = await ensureCustomer(userId, { name, email, cpfCnpj: cpf, phone });

    const due = new Date(Date.now() + (method === 'BOLETO' ? 3 : 1) * 86400000).toISOString().slice(0, 10);
    const body = {
      customer,
      billingType: method,
      value: item.amount,
      dueDate: due,
      description: item.desc,
      externalReference: `${kind}|${userId}|${item.plan_id || ''}`,
    };

    if (method === 'CREDIT_CARD') {
      if (!card?.number || !card?.ccv || !card?.expiryMonth || !card?.expiryYear || !card?.holderName) {
        return res.status(400).json({ error: 'Dados do cartão incompletos' });
      }
      body.creditCard = {
        holderName: card.holderName,
        number: asaas.onlyDigits(card.number),
        expiryMonth: String(card.expiryMonth).padStart(2, '0'),
        expiryYear: String(card.expiryYear).length === 2 ? `20${card.expiryYear}` : String(card.expiryYear),
        ccv: asaas.onlyDigits(card.ccv),
      };
      body.creditCardHolderInfo = {
        name: card.holderName,
        email,
        cpfCnpj: asaas.onlyDigits(cpf),
        postalCode: asaas.onlyDigits(holder?.postalCode),
        addressNumber: String(holder?.addressNumber || 'S/N'),
        mobilePhone: /^\d{2}9\d{8}$/.test(asaas.onlyDigits(phone)) ? asaas.onlyDigits(phone) : undefined,
      };
      body.remoteIp = (req.headers['x-forwarded-for'] || req.ip || '').toString().split(',')[0].trim();
    }

    const pay = await asaas.createPayment(body);

    const { data: row, error: insErr } = await supabase.from('payments').insert({
      user_id: userId, kind, plan_id: item.plan_id, plan_name: item.plan_name,
      duration_days: item.duration_days, amount: item.amount, method,
      provider: 'asaas', provider_payment_id: pay.id,
      asaas_payment_id: pay.id, status: pay.status, invoice_url: pay.invoiceUrl || null,
    }).select().single();
    if (insErr) throw insErr;

    const out = { payment_id: pay.id, provider: 'asaas', status: pay.status, method, amount: item.amount, invoice_url: pay.invoiceUrl || null };

    if (method === 'PIX') {
      const qr = await asaas.getPixQrCode(pay.id);
      out.pix = { qr_image: qr.encodedImage, payload: qr.payload, expires_at: qr.expirationDate };
    } else if (method === 'BOLETO') {
      out.boleto = { url: pay.bankSlipUrl || pay.invoiceUrl, due_date: pay.dueDate };
      try { out.boleto.line = (await asaas.getBoletoLine(pay.id)).identificationField; } catch {}
    }

    if (asaas.isPaid(pay.status)) await fulfill(row); // cartão aprovado na hora
    res.json(out);
  } catch (e) {
    const provider = await getPaymentProvider().catch(() => 'mercado_pago');
    console.error(`[${provider}] checkout error:`, e.response?.data || e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : gatewayError(provider, e) });
  }
});

// GET /api/payments/status/:id — o app/web faz polling aqui enquanto espera o PIX
router.get('/status/:id', authMiddleware, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const userId = req.user.id || req.user.userId;
    const id = req.params.id;
    if (!/^[\w-]{1,80}$/.test(id)) return res.status(404).json({ error: 'Pagamento não encontrado' });
    const query = supabase.from('payments').select('*').eq('user_id', userId);
    const { data: row, error } = await (/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)
      ? query.eq('id', id)
      : query.or(`provider_payment_id.eq.${id},asaas_payment_id.eq.${id}`)).maybeSingle();
    if (error) throw error;
    if (!row) return res.status(404).json({ error: 'Pagamento não encontrado' });
    const status = row.fulfilled_at ? row.status : await syncPayment(row);
    res.json(rowProvider(row) === 'mercado_pago' ? checkoutResponse(row)
      : { status, paid: isPaid(status), kind: row.kind, provider: rowProvider(row) });
  } catch (e) {
    console.error('[payments] status:', e.code || e.response?.status || e.message);
    res.status(503).json({ error: 'Não foi possível consultar o pagamento agora.' });
  }
});

// POST /api/payments/webhook/asaas — configure no painel do Asaas com o
// "Token de autenticação" igual a ASAAS_WEBHOOK_TOKEN.
router.post('/webhook/asaas', async (req, res) => {
  const expected = process.env.ASAAS_WEBHOOK_TOKEN;
  if (!expected) {
    console.error('[asaas] ASAAS_WEBHOOK_TOKEN não configurado — webhook recusado');
    return res.sendStatus(503);
  }
  const got = String(req.headers['asaas-access-token'] || '');
  const a = Buffer.from(got), b = Buffer.from(expected);
  if (a.length !== b.length || !require('crypto').timingSafeEqual(a, b)) return res.sendStatus(401);
  res.sendStatus(200);

  try {
    const ev = req.body?.event;
    const id = req.body?.payment?.id;
    if (!id) return;
    const { data: row } = await supabase.from('payments').select('*').eq('asaas_payment_id', id).maybeSingle();
    if (!row) return;
    const status = req.body.payment.status;
    await supabase.from('payments').update({ status, updated_at: new Date().toISOString() }).eq('id', row.id);
    row.status = status;
    if (['PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED'].includes(ev) || asaas.isPaid(status)) await fulfill(row);

    // Estorno / chargeback: tira o acesso que esse pagamento concedeu.
    if (['PAYMENT_REFUNDED', 'PAYMENT_CHARGEBACK_REQUESTED'].includes(ev) && row.fulfilled_at && row.kind === 'plan') {
      const { data: u } = await supabase.from('users').select('plan').eq('id', row.user_id).single();
      if (u?.plan === row.plan_id) {
        await supabase.from('users').update({ plan: null, plan_expires_at: new Date().toISOString() }).eq('id', row.user_id);
        console.log(`[asaas] acesso revogado (${ev}) user=${row.user_id}`);
      }
    }
  } catch (e) {
    console.error('[asaas] webhook error:', e.message);
  }
});

// POST /api/payments/webhook/mp - recebe eventos do Mercado Pago. A assinatura
// é validada quando MP_WEBHOOK_SECRET está configurado e os dados definitivos
// sempre são buscados diretamente na API do Mercado Pago.
router.post('/webhook/mp', async (req, res) => {
  const topic = req.query.topic || req.query.type || req.body?.type;
  const id = String(req.query['data.id'] || req.query.id || req.body?.data?.id || '');
  if (topic && topic !== 'payment') return res.sendStatus(200);
  if (!id) return res.sendStatus(200);
  if (!mercadoPago.validWebhookSignature(req, id)) return res.sendStatus(401);

  try {
    const payment = await mercadoPago.getPayment(id);
    const localId = payment.external_reference;
    if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(localId || '')) return res.sendStatus(200);
    const { data: row, error } = await supabase.from('payments').select('*').eq('id', localId).eq('provider', 'mercado_pago').maybeSingle();
    if (error) throw error;
    if (!row) return res.sendStatus(200);

    // Impede que uma notificação válida de outro valor seja associada ao pedido.
    if (!mercadoPago.matchesPayment(payment, row)) {
      console.error('[mercado_pago] notificação não corresponde ao pedido');
      return res.sendStatus(200);
    }

    const status = await syncMercadoPayment(row, payment);

    if (['REFUNDED', 'CHARGEBACK'].includes(status) && row.fulfilled_at && row.kind === 'plan') {
      const { data: u } = await supabase.from('users').select('plan').eq('id', row.user_id).single();
      if (u?.plan === row.plan_id) {
        await supabase.from('users').update({ plan: null, plan_expires_at: new Date().toISOString() }).eq('id', row.user_id);
        console.log(`[mercado_pago] acesso revogado (${status}) user=${row.user_id}`);
      }
    }
    return res.sendStatus(200);
  } catch (e) {
    console.error('[mercado_pago] webhook error:', e.code || e.response?.status || e.message);
    return res.sendStatus(503);
  }
});

// ───────── compatibilidade com apps antigos (esperavam init_point do Mercado Pago) ─────────
// Em vez de quebrar, mandam o usuário pra página de pagamento própria no site.
router.post('/subscribe', authMiddleware, (req, res) => {
  const { plan_id } = req.body;
  if (!plan_id) return res.status(400).json({ error: 'plan_id obrigatório' });
  res.json({ init_point: `${frontBase()}/pagamento?kind=plan&plan_id=${encodeURIComponent(plan_id)}` });
});
router.post('/donate', authMiddleware, (req, res) => {
  const amount = Number(req.body?.amount);
  if (!amount || amount <= 0) return res.status(400).json({ error: 'Valor inválido' });
  res.json({ init_point: `${frontBase()}/pagamento?kind=donate&amount=${amount}` });
});

// ───────────────────────── teste grátis ─────────────────────────

async function trialConfig() {
  const [enabled, days] = await Promise.all([getSetting('trial_enabled', 'false'), getSetting('trial_days', '7')]);
  return { enabled: enabled === 'true', days: Math.max(1, parseInt(days) || 7) };
}

// Concede o teste grátis com anti-abuso. Retorna { ok: true, days } ou { ok: false, code, message }.
//  - Celular/TV: 1 teste por APARELHO (IP não vale: operadoras compartilham IP entre clientes).
//  - PC/web: 1 teste por IP.
//  - VPN/proxy/datacenter/Tor: bloqueado (configurável em trial_block_vpn).
async function grantTrial(userId, req) {
  const guard = require('../services/guard');
  const cfg = await trialConfig();
  if (!cfg.enabled) return { ok: false, code: 'disabled', message: 'Teste grátis indisponível.' };

  const { data: u } = await supabase.from('users').select('trial_used_at, plan_expires_at').eq('id', userId).single();
  if (!u) return { ok: false, code: 'no_user', message: 'Usuário não encontrado.' };
  if (u.trial_used_at) return { ok: false, code: 'used', message: 'Você já usou o teste grátis.' };
  if (u.plan_expires_at && new Date(u.plan_expires_at) > new Date()) return { ok: false, code: 'has_plan', message: 'Você já tem um plano ativo.' };

  const ip = guard.clientIp(req);
  const platform = guard.platformOf(req);
  const dev = guard.deviceHash(req);
  const native = platform !== 'web';

  if (await guard.isBlocked(req, 'trial')) return { ok: false, code: 'blocked', message: 'Teste grátis indisponível para este dispositivo/rede.' };
  if (native && !dev) return { ok: false, code: 'no_device', message: 'Atualize o app para ativar o teste grátis.' };

  if ((await getSetting('trial_block_vpn', 'true')) === 'true' && await guard.isVpn(ip)) {
    return { ok: false, code: 'vpn', message: 'Desative a VPN/proxy para ativar o teste grátis.' };
  }

  if (dev) {
    const { count } = await supabase.from('trial_claims').select('id', { count: 'exact', head: true }).eq('device_hash', dev);
    if (count > 0) return { ok: false, code: 'device_used', message: 'Este aparelho já usou o teste grátis.' };
  }
  if (!native && ip) {
    const maxIp = Math.max(1, parseInt(await getSetting('trial_max_per_ip', '1')) || 1);
    const { count } = await supabase.from('trial_claims').select('id', { count: 'exact', head: true }).eq('ip', ip);
    if (count >= maxIp) return { ok: false, code: 'ip_used', message: 'Esta rede já usou o teste grátis.' };
  }

  const expires = new Date(Date.now() + cfg.days * 86400000).toISOString();
  // Marca de forma condicional: duas chamadas simultâneas não concedem em dobro.
  const { data: marked } = await supabase.from('users')
    .update({ plan: 'trial', plan_expires_at: expires, trial_used_at: new Date().toISOString() })
    .eq('id', userId).is('trial_used_at', null).select('id');
  if (!marked || marked.length === 0) return { ok: false, code: 'used', message: 'Você já usou o teste grátis.' };
  await supabase.from('trial_claims').insert({ user_id: userId, device_hash: dev, ip, platform });
  return { ok: true, days: cfg.days };
}

// GET /api/payments/mine — pagamentos do próprio usuário (tela "Minha assinatura")
router.get('/mine', authMiddleware, async (req, res) => {
  try {
    const userId = req.user.id || req.user.userId;
    const { data } = await supabase.from('payments')
      .select('id, kind, plan_id, plan_name, amount, method, status, provider, created_at')
      .eq('user_id', userId).order('created_at', { ascending: false }).limit(20);
    res.json(data || []);
  } catch (e) { res.status(500).json({ error: 'Erro ao carregar pagamentos' }); }
});

// GET /api/payments/trial — a tela de planos usa pra decidir se mostra o botão
router.get('/trial', authMiddleware, async (req, res) => {
  const cfg = await trialConfig();
  const { data: u } = await supabase.from('users').select('trial_used_at, plan_expires_at').eq('id', req.user.id).single();
  const hasActive = u?.plan_expires_at && new Date(u.plan_expires_at) > new Date();
  res.json({ enabled: cfg.enabled, days: cfg.days, available: cfg.enabled && !u?.trial_used_at && !hasActive });
});

// POST /api/payments/trial/start
router.post('/trial/start', authMiddleware, async (req, res) => {
  try {
    const r = await grantTrial(req.user.id, req);
    if (!r.ok) return res.status(400).json({ error: r.message, code: r.code });
    res.json({ ok: true, days: r.days });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ───────────────────────── admin: orquestrador de cobranças ─────────────────────────

// GET/PUT /api/payments/admin/provider - alterna somente as próximas cobranças.
router.get('/admin/provider', adminMiddleware, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    res.json({ provider: await getPaymentProvider() });
  } catch (e) {
    res.status(503).json({ error: e.message });
  }
});

router.put('/admin/provider', adminMiddleware, async (req, res) => {
  const provider = String(req.body?.provider || '');
  if (!['mercado_pago', 'asaas'].includes(provider)) return res.status(400).json({ error: 'Provedor inválido' });
  const required = provider === 'mercado_pago' ? 'MP_ACCESS_TOKEN' : 'ASAAS_API_KEY';
  if (!process.env[required]) return res.status(400).json({ error: `${required} não configurada no servidor` });
  const { error } = await supabase.from('system_settings').upsert({
    key: 'payment_provider', value: provider, updated_at: new Date().toISOString(),
  }, { onConflict: 'key' });
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true, provider });
});

// GET /api/payments/admin/list?status=&kind=&limit=
router.get('/admin/list', adminMiddleware, async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 100, 300);
    let q = supabase.from('payments').select('*, users(name, email, plan, plan_expires_at)').order('created_at', { ascending: false }).limit(limit);
    if (req.query.status) q = q.eq('status', req.query.status);
    if (req.query.kind) q = q.eq('kind', req.query.kind);
    const { data, error } = await q;
    if (error) throw error;
    const paid = (data || []).filter(p => isPaid(p.status));
    res.json({
      payments: data || [],
      totals: { count: data?.length || 0, paid_count: paid.length, paid_amount: paid.reduce((a, p) => a + Number(p.amount), 0) },
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/payments/admin/summary - KPIs da tela de pagamentos
router.get('/admin/summary', adminMiddleware, async (req, res) => {
  try {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    const in7 = new Date(Date.now() + 7 * 86400000).toISOString();
    const [paid, pend, checkouts, active, trial, expiring, iptv] = await Promise.all([
      supabase.from('payments').select('amount').in('status', ['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH']).gte('created_at', monthStart),
      supabase.from('payments').select('id', { count: 'exact', head: true }).eq('status', 'PENDING'),
      supabase.from('payments').select('id', { count: 'exact', head: true })
        .eq('status', 'PENDING').eq('provider', 'mercado_pago').is('provider_payment_id', null),
      supabase.from('users').select('id', { count: 'exact', head: true }).gt('plan_expires_at', now.toISOString()).neq('plan', 'trial'),
      supabase.from('users').select('id', { count: 'exact', head: true }).gt('plan_expires_at', now.toISOString()).eq('plan', 'trial'),
      supabase.from('users').select('id', { count: 'exact', head: true }).gt('plan_expires_at', now.toISOString()).lt('plan_expires_at', in7).neq('plan', 'trial'),
      supabase.from('iptv_orders').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    ]);
    res.json({
      revenue_month: (paid.data || []).reduce((a, p) => a + Number(p.amount), 0),
      active_paying: active.count || 0, in_trial: trial.count || 0,
      pending: Math.max(0, (pend.count || 0) - (checkouts.count || 0)), open_checkouts: checkouts.count || 0,
      expiring_7d: expiring.count || 0, iptv_pending: iptv.count || 0,
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/payments/admin/resync-pending - confere cada pendente no gateway de origem (até 50)
router.post('/admin/resync-pending', adminMiddleware, async (req, res) => {
  try {
    const { data: rows, error } = await supabase.from('payments').select('*').eq('status', 'PENDING').order('created_at', { ascending: false }).limit(50);
    if (error) throw error;
    let changed = 0;
    let failed = 0;
    for (const row of rows || []) {
      const before = row.status;
      const previousId = remoteId(row);
      try {
        const status = await syncPayment(row);
        if (status !== before || previousId !== remoteId(row)) changed++;
      } catch (e) {
        failed++;
        console.error('[payments] resync:', e.code || e.response?.status || e.message);
      }
    }
    res.json({ checked: (rows || []).length - failed, changed, failed });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/payments/admin/trial-stats - testes ativos / convertidos / taxa
router.get('/admin/trial-stats', adminMiddleware, async (req, res) => {
  try {
    const nowIso = new Date().toISOString();
    const [active, claims] = await Promise.all([
      supabase.from('users').select('id', { count: 'exact', head: true }).eq('plan', 'trial').gt('plan_expires_at', nowIso),
      supabase.from('trial_claims').select('user_id'),
    ]);
    const ids = [...new Set((claims.data || []).map(c => c.user_id).filter(Boolean))];
    let converted = 0;
    if (ids.length) {
      const { data: paidRows } = await supabase.from('payments').select('user_id').in('user_id', ids).in('status', ['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH']);
      converted = new Set((paidRows || []).map(p => p.user_id)).size;
    }
    res.json({ active: active.count || 0, total: ids.length, converted, rate: ids.length ? Math.round((converted / ids.length) * 1000) / 10 : 0 });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/payments/admin/:id/resync — força consulta ao gateway de origem
router.post('/admin/:id/resync', adminMiddleware, async (req, res) => {
  try {
    const { data: row } = await supabase.from('payments').select('*').eq('id', req.params.id).single();
    if (!row) return res.status(404).json({ error: 'Não encontrado' });
    res.json({ status: await syncPayment(row) });
  } catch (e) {
    res.status(500).json({ error: e.response?.data?.message || asaas.asaasError(e) });
  }
});

module.exports = router;
module.exports.grantTrial = grantTrial;
