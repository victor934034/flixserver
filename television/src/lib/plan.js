import api from './api';

const valid = (user) => !!(user?.is_admin || (user?.plan && user.plan !== 'free' && Date.parse(user.plan_expires_at) > Date.now()));

export async function playbackAccess() {
  const { data } = await api.get('/settings');
  if (data.subscription_enabled !== 'true' && data.subscription_enabled !== true) return true;
  const { data: me } = await api.get('/auth/me');
  if (!(me?.user || me)?.id) throw new Error('Conta indisponível');
  return valid(me.user || me);
}

export async function planAllows(user) {
  try { return await playbackAccess(); } catch { return valid(user) || null; }
}
