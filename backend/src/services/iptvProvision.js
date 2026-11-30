// Pós-pagamento IPTV: avisa o admin e, com a API do painel configurada, cria/renova
// o usuário automaticamente.
const crypto = require('crypto');
const { supabase } = require('./supabase');
const sigma = require('./sigma');
const { markConverted } = require('./iptvTrial');
const { sendPush } = require('./notifications');
const { notifyAdminIptvOrder, sendTelegram } = require('./whatsapp');

async function pushAdmins(title, body, data) {
  try {
    const { data: admins } = await supabase.from('users').select('push_token').eq('is_admin', true).not('push_token', 'is', null);
    const tokens = (admins || []).map(a => a.push_token).filter(Boolean);
    if (tokens.length) await sendPush(tokens, title, body, data);
  } catch (e) { console.error('[iptv] push admins:', e.message); }
}

async function activateOrder(order, plan, panelExpiresAt) {
  await supabase.from('iptv_orders').update({ status: 'activated' }).eq('id', order.id);
  if (plan?.duration_months) {
    let exp = new Date(panelExpiresAt || NaN);
    if (!(exp > new Date())) { exp = new Date(); exp.setMonth(exp.getMonth() + Number(plan.duration_months)); }
    await supabase.from('users').update({ iptv_expires_at: exp.toISOString() }).eq('id', order.user_id);
  }
  const { data: u } = await supabase.from('users').select('push_token, notification_prefs').eq('id', order.user_id).single();
  if (u?.push_token && u.notification_prefs?.billing !== false) {
    sendPush([u.push_token], '📺 IPTV ativado!', 'Seu acesso IPTV já está liberado. Bom entretenimento!', { screen: 'iptv' }).catch(() => {});
  }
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
    const { data: current } = await supabase.from('iptv_orders').select('status').eq('id', order.id).maybeSingle();
    if (current?.status === 'activated') throw Object.assign(new Error('Este pedido já foi ativado'), { status: 409 });

    const { data: plan } = await supabase.from('iptv_plans').select('*').eq('id', order.plan_id).maybeSingle();
    if (!plan) throw new Error('O plano deste pedido não existe mais');
    const { packageId, serverId } = await resolvePackage(plan);
    const connections = Number(plan.max_streams) || 1;

    const { data: cred } = await supabase.from('iptv_credentials').select('xc_username').eq('user_id', order.user_id).maybeSingle();
    let customer = cred?.xc_username ? await sigma.findCustomer(cred.xc_username) : null;

    // Renova quem já existe no mesmo servidor (inclui quem veio do teste: vira assinante)
    if (customer && (!customer.server_id || customer.server_id === serverId)) {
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

    const { error } = await supabase.from('iptv_credentials').upsert(
      { user_id: order.user_id, xc_username: customer.username, xc_password: customer.password, active: true, notes: 'criado pela API do painel', updated_at: new Date().toISOString() },
      { onConflict: 'user_id' });
    if (error) throw error;
    await markConverted(order.user_id);
    await activateOrder(order, plan, customer.expires_at);
    return customer;
  } finally { running.delete(order.id); }
}

// chamado quando o pagamento IPTV é confirmado
async function onIptvPaid(orderRow, info) {
  await notifyAdminIptvOrder(info);
  await pushAdmins('🆕 Novo pedido IPTV', `${info.userName} · ${info.planName}`, { screen: 'admin-iptv' });

  if (!sigma.autoEnabled()) return { auto: false };
  try {
    const c = await provisionOrder(orderRow);
    await sendTelegram(`✅ *IPTV ativado automaticamente*\n\n👤 ${info.userName}\n📦 ${info.planName}\n🔑 Usuário: ${c.username}`);
    return { auto: true };
  } catch (e) {
    console.error('[iptv] auto-ativação falhou:', e.message);
    await sendTelegram(`⚠️ *Falha na ativação automática do IPTV*\n\n👤 ${info.userName}\n📦 ${info.planName}\n❌ ${e.message}\n\nAtive manualmente em /admin/pagamentos → IPTV.`);
    return { auto: false, error: e.message };
  }
}

module.exports = { onIptvPaid, provisionOrder, activateOrder, matchPackage };
