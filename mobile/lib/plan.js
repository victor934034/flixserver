// A assinatura só aparece na hora de assistir ou baixar: o resto do app (catálogo,
// comentários, conversa com o suporte) fica aberto para quem não tem plano.
import { router } from 'expo-router';
import { useAuth } from '../contexts/AuthContext';
import api from './api';

const valid = (u) => !!(u?.plan && u?.plan_expires_at && new Date(u.plan_expires_at).getTime() > Date.now());

export async function planAllows(user) {
  if (valid(user)) return true;
  try {
    const { data } = await api.get('/settings');
    if (data.subscription_enabled !== 'true') return true;
    // o pagamento pode ter acabado de cair: confere no servidor
    const me = await api.get('/auth/me').then(r => r.data).catch(() => null);
    return valid(me?.id ? me : user);
  } catch { return true; } // sem internet não trava os downloads
}

// const requirePlan = useRequirePlan();  if (!(await requirePlan())) return;
export function useRequirePlan() {
  const { user } = useAuth();
  return async () => {
    if (await planAllows(user)) return true;
    router.push('/subscription');
    return false;
  };
}
