const { supabase } = require('./supabase');

const fields = 'xc_username, xc_password, active, access_type, expires_at';
const isExpired = (credential, now = Date.now()) =>
  credential?.expires_at != null && Date.parse(credential.expires_at) <= now;

async function getCredential(userId) {
  const { data, error } = await supabase.from('iptv_credentials').select(fields).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return isExpired(data) ? { ...data, active: false } : data;
}

async function expireCredentials() {
  const now = new Date().toISOString();
  const { error } = await supabase.from('iptv_credentials').update({ active: false, updated_at: now })
    .eq('active', true).lte('expires_at', now);
  if (error) throw error;
}

function planExpiry(months, from = Date.now()) {
  if (!Number.isSafeInteger(months) || months < 1 || months > 1200) throw new Error('Duração do plano IPTV inválida.');
  const end = new Date(from);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(day, lastDay));
  return end.toISOString();
}

module.exports = { isExpired, getCredential, expireCredentials, planExpiry };
