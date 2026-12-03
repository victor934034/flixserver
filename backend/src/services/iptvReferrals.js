// Indicação do IPTV: cada N amigos (padrão 3) que assinam o IPTV com o seu código
// dão M meses (padrão 1) de IPTV grátis a quem indicou. Repete a cada grupo de N.
const { planExpiry } = require('./iptvAccess');

async function iptvReferralConfig(supabase) {
  const { data } = await supabase.from('system_settings').select('key, value')
    .in('key', ['iptv_referral_enabled', 'iptv_referral_needed', 'iptv_referral_months']);
  const map = Object.fromEntries((data || []).map(r => [r.key, r.value]));
  return {
    enabled: map.iptv_referral_enabled !== 'false', // ligado por padrão
    needed: Math.min(20, Math.max(1, parseInt(map.iptv_referral_needed) || 3)),
    months: Math.min(12, Math.max(1, parseInt(map.iptv_referral_months) || 1)),
  };
}

const addMonths = (from, months) => planExpiry(months, Math.max(from, Date.now()));

// Aplica os meses grátis na conta de quem indicou. Devolve { granted, note }.
// deps: { sigma, resolvePackage } só para o renovar no painel (sem eles, fica manual).
async function grantMonths(supabase, referrerId, months, deps = {}) {
  const { data: cred } = await supabase.from('iptv_credentials')
    .select('xc_username, active, expires_at, plan_id').eq('user_id', referrerId).maybeSingle();
  if (!cred?.xc_username) return { granted: false, note: 'sem acesso IPTV ainda; ative manualmente' };

  const current = Date.parse(cred.expires_at || '') || 0;
  let expiresAt = addMonths(current, months);
  let note = 'validade somada no app; renove o painel manualmente';
  const { sigma } = deps;
  if (sigma?.autoEnabled?.()) {
    try {
      const { data: plans } = await supabase.from('iptv_plans').select('*').eq('is_active', true).eq('duration_months', 1).order('price');
      const own = cred.plan_id ? (await supabase.from('iptv_plans').select('max_streams').eq('id', cred.plan_id).maybeSingle()).data : null;
      const need = Number(own?.max_streams) || 1;
      const plan = (plans || []).find(p => (Number(p.max_streams) || 1) >= need) || (plans || [])[0];
      const customer = await sigma.findCustomer(cred.xc_username);
      if (plan && customer) {
        const { packageId } = await deps.resolvePackage(plan);
        for (let i = 0; i < months; i++) {
          await sigma.renewCustomer(customer.id, { package_id: packageId, connections: Number(plan.max_streams) || 1 });
        }
        const panelEnd = Date.parse((await sigma.findCustomer(cred.xc_username))?.expires_at || '');
        if (panelEnd > Date.now()) expiresAt = new Date(panelEnd).toISOString();
        note = 'renovado no painel';
      }
    } catch (e) { note = `painel falhou (${String(e.message).slice(0, 80)}); validade somada no app`; }
  }
  const { error } = await supabase.from('iptv_credentials')
    .update({ active: true, expires_at: expiresAt, updated_at: new Date().toISOString() }).eq('user_id', referrerId);
  if (error) throw error;
  // o app (filmes e séries) acompanha, se a pessoa já tem plano ativo
  const { data: u } = await supabase.from('users').select('plan_expires_at').eq('id', referrerId).single();
  if (u?.plan_expires_at && new Date(u.plan_expires_at) > new Date()) {
    await supabase.from('users').update({ plan_expires_at: addMonths(Date.parse(u.plan_expires_at), months) }).eq('id', referrerId);
  }
  return { granted: true, note };
}

// Chamado quando um pagamento IPTV é confirmado. Conta o amigo uma vez só e premia a cada N.
async function rewardIptvReferrer(supabase, referredId, deps = {}) {
  const cfg = await iptvReferralConfig(supabase);
  if (!cfg.enabled) return null;
  const { data: claimed, error } = await supabase.from('referrals')
    .update({ iptv_paid_at: new Date().toISOString() })
    .eq('referred_id', referredId).is('iptv_paid_at', null).select('referrer_id');
  if (error || !claimed?.length) return null;
  const referrerId = claimed[0].referrer_id;

  const [{ count: paid }, { count: given }] = await Promise.all([
    supabase.from('referrals').select('id', { count: 'exact', head: true }).eq('referrer_id', referrerId).not('iptv_paid_at', 'is', null),
    supabase.from('iptv_referral_rewards').select('id', { count: 'exact', head: true }).eq('referrer_id', referrerId),
  ]);
  const earned = Math.floor((paid || 0) / cfg.needed);
  const results = [];
  for (let seq = (given || 0) + 1; seq <= earned; seq++) {
    // (referrer_id, seq) único: se duas confirmações correrem juntas, só uma cria o prêmio
    const { data: row, error: insertError } = await supabase.from('iptv_referral_rewards')
      .insert({ referrer_id: referrerId, seq, months: cfg.months }).select('id').single();
    if (insertError || !row) continue;
    let outcome = { granted: false, note: 'falhou' };
    try { outcome = await grantMonths(supabase, referrerId, cfg.months, deps); }
    catch (e) { outcome = { granted: false, note: String(e.message).slice(0, 120) }; }
    await supabase.from('iptv_referral_rewards').update({
      status: outcome.granted ? 'granted' : 'pending', note: outcome.note, granted_at: outcome.granted ? new Date().toISOString() : null,
    }).eq('id', row.id);
    results.push({ seq, ...outcome });
    try {
      const { data: user } = await supabase.from('users').select('push_token, notification_prefs').eq('id', referrerId).single();
      if (user?.push_token && user.notification_prefs?.billing !== false) {
        await require('./notifications').sendPush([user.push_token], '🎁 IPTV grátis!',
          `${cfg.needed} amigos assinaram o IPTV: você ganhou ${cfg.months} ${cfg.months > 1 ? 'meses' : 'mês'} grátis.`, { screen: 'indicar' });
      }
    } catch {}
    if (!outcome.granted) console.warn(`[indicação IPTV] prêmio pendente user=${referrerId}: ${outcome.note}`);
  }
  return { referrerId, paid, needed: cfg.needed, rewards: results };
}

module.exports = { iptvReferralConfig, rewardIptvReferrer, grantMonths };
