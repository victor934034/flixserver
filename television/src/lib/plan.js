import api from './api';

const valid = (u) => !!(u?.plan && u?.plan_expires_at && new Date(u.plan_expires_at).getTime() > Date.now());

// A assinatura só é cobrada na hora de assistir; navegar pelo catálogo é livre.
export async function planAllows(user) {
  if (valid(user)) return true;
  try {
    const { data } = await api.get('/settings');
    if (data.subscription_enabled !== 'true') return true;
    const me = await api.get('/auth/me').then(r => r.data).catch(() => null);
    return valid(me?.id ? me : user);
  } catch { return true; }
}
