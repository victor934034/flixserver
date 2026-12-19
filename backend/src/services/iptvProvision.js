// Pós-pagamento IPTV: avisa o admin e, com a API do painel configurada, cria/renova
// o usuário automaticamente.
const crypto = require('crypto');
const { supabase } = require('./supabase');
const sigma = require('./sigma');
const { planExpiry } = require('./iptvAccess');
const { sendPush } = require('./notifications');
const { notifyAdminIptvOrder } = require('./whatsapp');

async function pushAdmins(title, body, data) {
  try {
    const { data: admins } = await supabase.from('users').select('push_token').eq('is_admin', true).not('push_token', 'is', null);
    const tokens = (admins || []).map(a => a.push_token).filter(Boolean);
    if (tokens.length) await sendPush(tokens, title, body, data);
  } catch (e) { console.error('[iptv] push admins:', e.message); }
}

async function activateOrder(order, plan, customer, notes = null) {
  if (!order?.user_id) throw Object.assign(new Error('Pedido sem usuário vinculado.'), { status: 400 });
  if (!plan) throw Object.assign(new Error('O plano deste pedido não existe mais.'), { status: 400 });
  const panelEnd = Date.parse(customer?.expires_at || '');
  const expiresAt = panelEnd > Date.now() ? new Date(panelEnd).toISOString() : planExpiry(Number(plan.duration_months));
  const { data, error } = await supabase.rpc('activate_iptv_order', {
    p_order_id: order.id, p_expires_at: expiresAt,
    p_username: customer?.username ?? null, p_password: customer?.password ?? null, p_notes: notes,
  });
  if (error) throw Object.assign(new Error(error.message), { status: error.code === '23514' ? 409 : 500 });
  const { data: u } = await supabase.from('users').select('push_token, notification_prefs').eq('id', order.user_id).single();
  if (u?.push_token && u.notification_prefs?.billing !== false) {
    sendPush([u.push_token], '📺 IPTV ativado!', 'Seu acesso IPTV já está liberado. Bom entretenimento!', { screen: 'iptv' }).catch(() => {});
  }
  return data;
}

// Pacote do painel de um plano: o vínculo salvo ou, sem ele, o pacote com o MESMO nome.
// Não chuta pacote parecido: cada criação gasta créditos.
const normName = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
function matchPackage(plan, packages) {
  const same = (packages || []).filter(p => p.is_trial !== 'YES' && normName(p.name) === normName(plan?.name));
  return same.length === 1 ? same[0] : null;
}
async function resolvePackage(plan) {
  if (plan.sigma_package_id && plan.sigma_server_id) return { packageId: plan.sigma_package_id, serverId: plan.sigma_server_id };
  const found = matchPackage(plan, await sigma.listPackages());
  if (!found) throw new Error(`Nenhum pacote do painel com o nome "${plan.name}". Ligue o plano a um pacote em IPTV → Planos.`);
  await supabase.from('iptv_plans').update({ sigma_package_id: found.id, sigma_server_id: found.server_id }).eq('id', plan.id);
  return { packageId: found.id, serverId: found.server_id };
}

// Usuário fixo por pedido: repetir uma criação que ficou pela metade não gasta crédito de novo.
function orderUsername(orderId) {
  const hex = crypto.createHmac('sha256', String(process.env.JWT_SECRET)).update(`iptv-order|${orderId}`).digest('hex');
  return `8${(BigInt(`0x${hex.slice(0, 14)}`) % 100000000000n).toString().padStart(11, '0')}`;
}

const running = new Set(); // evita clique duplo e o botão do admin junto do automático

async function provisionOrder(order) {
  if (!order?.id) throw new Error('Pedido não encontrado');
  if (running.has(order.id)) throw Object.assign(new Error('Este pedido já está sendo criado no painel'), { status: 409 });
  running.add(order.id);
  try {
    const { data: current, error: orderError } = await supabase.from('iptv_orders').select('status,payment_provider,google_play_expires_at').eq('id', order.id).maybeSingle();
    if (orderError) throw orderError;
    if (current?.status !== 'pending') throw Object.assign(new Error('O pedido precisa estar pendente.'), { status: 409 });
    if (current.payment_provider === 'google_play' && !(Date.parse(current.google_play_expires_at) > Date.now())) {
      throw Object.assign(new Error('A compra na Google Play perdeu a validade.'), { status: 409 });
    }

    const { data: plan, error: planError } = await supabase.from('iptv_plans').select('*').eq('id', order.plan_id).maybeSingle();
    if (planError) throw planError;
    if (!plan) throw new Error('O plano deste pedido não existe mais');
    const { data: cred, error: credentialError } = await supabase.from('iptv_credentials')
      .select('xc_username, expires_at').eq('user_id', order.user_id).maybeSingle();
    if (credentialError) throw credentialError;
    const { packageId, serverId } = await resolvePackage(plan);
    const connections = Number(plan.max_streams) || 1;

    let customer = cred?.xc_username ? await sigma.findCustomer(cred.xc_username) : null;

    // Renova quem já existe no mesmo servidor (inclui quem veio do teste: vira assinante)
    if (customer && (!customer.server_id || String(customer.server_id) === String(serverId))) {
      customer = await sigma.renewCustomer(customer.id, { package_id: packageId, connections });
    } else {
      const username = orderUsername(order.id);
      customer = await sigma.findCustomer(username)
        || await sigma.createCustomer({
          server_id: serverId, package_id: packageId, connections,
          username, password: String(crypto.randomInt(100000000, 1000000000)),
          name: order.user_name || undefined, email: order.user_email || undefined,
          note: `FlixHome · ${order.plan_name} · pedido ${order.id}`,
        });
    }
    if (!customer?.username || !customer?.password) throw new Error('Painel não devolveu usuário/senha');

    await activateOrder(order, plan, customer, 'criado pela API do painel');
    return customer;
  } finally { running.delete(order.id); }
}

// chamado quando o pagamento IPTV é confirmado
async function onIptvPaid(orderRow, info) {
  await pushAdmins('🆕 Novo pedido IPTV', `${info.userName} · ${info.planName}`, { screen: 'admin-iptv' });

  if (!sigma.autoEnabled()) {
    await notifyAdminIptvOrder(info);
    return { auto: false };
  }
  try {
    await provisionOrder(orderRow);
    await notifyAdminIptvOrder({ ...info, activated: true });
    return { auto: true };
  } catch (e) {
    console.error('[iptv] auto-ativação falhou:', e.message);
    await notifyAdminIptvOrder({ ...info, failure: e.message });
    return { auto: false, error: e.message };
  }
}

module.exports = { onIptvPaid, provisionOrder, activateOrder, matchPackage, resolvePackage };
