// Teste grátis de IPTV: 4 horas, uma única vez por conta (e por aparelho; no site, por rede),
// valendo para contas novas e antigas. O usuário é criado no painel pela API.
//   system_settings.iptv_trial_enabled = 'false' desliga (padrão: ligado)
//   SIGMA_TRIAL_PACKAGE_ID (opcional) escolhe o pacote de teste do painel
const crypto = require('crypto');
const { supabase } = require('./supabase');
const sigma = require('./sigma');

const HOURS = 4;
const fail = (code, message, status = 400) => ({ ok: false, code, message, status });

async function setting(key, fallback) {
  const { data } = await supabase.from('system_settings').select('value').eq('key', key).maybeSingle();
  return data?.value ?? fallback;
}
const enabled = async () => sigma.configured() && (await setting('iptv_trial_enabled', 'true')) !== 'false';

// Nunca usa pacote adulto: o teste é liberado sem confirmação de idade.
function pickTrialPackage(packages) {
  const list = (packages || []).filter(p => p.is_trial === 'YES'
    && !p.is_adult && !/com\s+adulto/i.test(p.name || '')
    && p.is_mag !== 'YES' && p.is_restreamer !== 'YES'
    && String(p.status || 'ACTIVE').toUpperCase() === 'ACTIVE');
  const wanted = process.env.SIGMA_TRIAL_PACKAGE_ID;
  if (wanted) return list.find(p => String(p.id) === wanted) || null;
  return list.sort((a, b) => (a.connections || 1) - (b.connections || 1) || (a.credits || 0) - (b.credits || 0))[0] || null;
}

// Usuário fixo por conta: se o painel criar e a resposta se perder, a nova tentativa
// reaproveita o mesmo usuário em vez de criar outro.
function trialUsername(userId) {
  const hex = crypto.createHmac('sha256', String(process.env.JWT_SECRET)).update(`iptv-trial|${userId}`).digest('hex');
  return `9${(BigInt(`0x${hex.slice(0, 14)}`) % 100000000000n).toString().padStart(11, '0')}`;
}
const randomPassword = () => String(crypto.randomInt(100000000, 1000000000));

// null = a pessoa nunca fez o teste. Lança erro se a tabela não existir.
async function findTrial(userId) {
  const { data, error } = await supabase.from('iptv_trials').select('*').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data;
}

// O teste vale como acesso enquanto não vencer; vencido, desliga a credencial.
// Só afeta a credencial criada pelo teste e que não virou assinatura.
async function expireIfOver(userId, cred) {
  if (!cred?.active) return cred;
  try {
    const t = await findTrial(userId);
    if (t && !t.converted_at && t.xc_username === cred.xc_username && t.expires_at && new Date(t.expires_at) <= new Date()) {
      await supabase.from('iptv_credentials').update({ active: false, updated_at: new Date().toISOString() })
        .eq('user_id', userId).eq('xc_username', t.xc_username);
      return { ...cred, active: false };
    }
  } catch (e) { console.error('[iptv-trial] validade:', e.message); }
  return cred;
}

// Chamado quando a conta ganha acesso pago/manual: o teste deixa de controlar a validade.
async function markConverted(userId) {
  const { error } = await supabase.from('iptv_trials').update({ converted_at: new Date().toISOString() })
    .eq('user_id', userId).is('converted_at', null);
  if (error) console.error('[iptv-trial] conversão:', error.message);
}

// Informação que o /iptv/status devolve pros apps
async function trialInfo(userId, cred) {
  try {
    const t = await findTrial(userId);
    const running = !!(t && !t.converted_at && cred?.active && t.xc_username === cred.xc_username);
    return {
      available: !t && !cred?.active && await enabled(),
      used: !!t,
      hours: HOURS,
      expires_at: running ? t.expires_at : null,
    };
  } catch { return { available: false, used: false, hours: HOURS, expires_at: null }; }
}

async function startTrial(userId, req) {
  const guard = require('./guard');
  if (!(await enabled())) return fail('disabled', 'Teste de IPTV indisponível no momento.');

  let existing;
  try { existing = await findTrial(userId); }
  catch (e) { console.error('[iptv-trial] tabela:', e.message); return fail('unavailable', 'Teste de IPTV indisponível no momento.', 503); }
  if (existing) return fail('used', 'Você já usou o teste grátis de IPTV.');

  const { data: cred } = await supabase.from('iptv_credentials').select('active').eq('user_id', userId).maybeSingle();
  if (cred?.active) return fail('has_iptv', 'Você já tem o IPTV ativo.');

  const { data: u } = await supabase.from('users').select('name, email').eq('id', userId).single();
  if (!u) return fail('no_user', 'Usuário não encontrado.', 404);

  const ip = guard.clientIp(req);
  const platform = guard.platformOf(req);
  const dev = guard.deviceHash(req);
  const native = platform !== 'web';
  if (await guard.isBlocked(req, 'trial')) return fail('blocked', 'Teste indisponível para este dispositivo/rede.');
  if (native && !dev) return fail('no_device', 'Atualize o app para ativar o teste.');
  if ((await setting('trial_block_vpn', 'true')) === 'true' && await guard.isVpn(ip)) {
    return fail('vpn', 'Desative a VPN/proxy para ativar o teste.');
  }
  if (!native && ip) {
    const max = Math.max(1, parseInt(await setting('trial_max_per_ip', '1'), 10) || 1);
    const { count } = await supabase.from('iptv_trials').select('id', { count: 'exact', head: true }).eq('ip', ip);
    if (count >= max) return fail('ip_used', 'Esta rede já usou o teste de IPTV.');
  }

  // Reserva ANTES de chamar o painel: os índices únicos barram pedidos simultâneos
  // e um segundo teste no mesmo aparelho.
  const username = trialUsername(userId);
  const { data: claim, error: claimErr } = await supabase.from('iptv_trials')
    .insert({ user_id: userId, device_hash: dev, ip, platform, xc_username: username })
    .select('id').single();
  if (claimErr) {
    if (claimErr.code === '23505') return fail('device_used', 'Este aparelho ou esta conta já usou o teste de IPTV.');
    console.error('[iptv-trial] reserva:', claimErr.message);
    return fail('unavailable', 'Teste de IPTV indisponível no momento.', 503);
  }

  try {
    let customer = await sigma.findCustomer(username);
    if (!customer) {
      const pack = pickTrialPackage(await sigma.listPackages());
      if (!pack) throw new Error('Nenhum pacote de teste (sem adulto) encontrado no painel');
      customer = await sigma.createCustomer({
        server_id: pack.server_id, package_id: pack.id,
        username, password: randomPassword(), trial_hours: HOURS, connections: 1,
        name: u.name || undefined, email: u.email || undefined,
        note: `FlixHome · teste ${HOURS}h`,
      });
    }
    if (!customer?.username || !customer?.password) throw new Error('Painel não devolveu usuário/senha');

    // Nunca passa de 4h; se o painel vencer antes, vale o painel.
    let end = Date.now() + HOURS * 3600000;
    const panelEnd = Date.parse(customer.expires_at || '');
    // (datas do painel sem fuso são ignoradas para não cortar o teste por engano)
    if (/(Z|[+-]\d\d:?\d\d)$/.test(customer.expires_at || '') && panelEnd < end) end = panelEnd;
    if (end <= Date.now()) return fail('used', 'Você já usou o teste grátis de IPTV.');
    const expires = new Date(end).toISOString();

    const saved = await supabase.from('iptv_trials')
      .update({ xc_username: customer.username, expires_at: expires }).eq('id', claim.id);
    if (saved.error) throw saved.error;
    const linked = await supabase.from('iptv_credentials').upsert(
      { user_id: userId, xc_username: customer.username, xc_password: customer.password, active: true, notes: `teste grátis ${HOURS}h`, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' });
    if (linked.error) throw linked.error;

    require('./whatsapp').sendTelegram(`🧪 *Teste de IPTV (${HOURS}h)*\n\n👤 ${u.name || 'Usuário'}\n📧 ${u.email || '-'}`)?.catch?.(() => {});
    return { ok: true, hours: HOURS, expires_at: expires };
  } catch (e) {
    // Falhou: libera a reserva pra pessoa não perder o teste
    await supabase.from('iptv_trials').delete().eq('id', claim.id);
    console.error('[iptv-trial] painel:', e.message);
    require('./whatsapp').sendTelegram(`⚠️ *Falha ao criar teste de IPTV*\n\n👤 ${u.name || 'Usuário'}\n❌ ${e.message}`)?.catch?.(() => {});
    return fail('panel', 'Não foi possível criar o teste agora. Tente de novo em alguns minutos.', 502);
  }
}

module.exports = { HOURS, startTrial, trialInfo, expireIfOver, markConverted, pickTrialPackage, trialUsername };
