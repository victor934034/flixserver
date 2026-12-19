const { supabase } = require('./supabase');

function validAppPlan(user, now = Date.now()) {
  return Boolean(user?.plan && user.plan !== 'free' && Date.parse(user.plan_expires_at) > now);
}

async function googleIptvAccess(userId, now = new Date()) {
  const { data, error } = await supabase.from('iptv_orders')
    .select('plan_id,google_play_expires_at')
    .eq('user_id', userId)
    .eq('payment_provider', 'google_play')
    .in('status', ['pending', 'activated'])
    .gt('google_play_expires_at', now.toISOString())
    .order('google_play_expires_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error && error.code !== '42703') throw error;
  return data || null;
}

async function withAppAccess(user) {
  let iptv;
  try {
    iptv = await googleIptvAccess(user.id);
  } catch (error) {
    if (!validAppPlan(user) && !user.is_admin) throw error;
    return user;
  }
  if (!iptv || (validAppPlan(user) && Date.parse(user.plan_expires_at) >= Date.parse(iptv.google_play_expires_at))) return user;
  return {
    ...user,
    plan: validAppPlan(user) && user.plan !== 'trial' ? user.plan : 'iptv',
    plan_expires_at: iptv.google_play_expires_at,
  };
}

module.exports = { validAppPlan, googleIptvAccess, withAppAccess };
