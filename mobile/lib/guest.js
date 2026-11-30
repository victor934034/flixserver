// Modo visitante: dá pra navegar pelo app sem conta. O login só é pedido na hora de
// fazer algo (assistir, baixar, salvar...), e a pessoa pode dizer "Agora não".
import { Alert } from 'react-native';
import { router } from 'expo-router';
import { useAuth } from '../contexts/AuthContext';

// Telas que abrem sem conta; qualquer outra pede login
const GUEST_SCREENS = new Set(['(auth)', '(tabs)', 'filme', 'serie', 'cronologia', 'ajuda', 'iptv-plans', '+not-found']);
export const isGuestRoute = (segments) => !segments[0] || GUEST_SCREENS.has(segments[0]);

let asking = false;
export function promptLogin(message = 'Entre ou crie sua conta grátis para continuar.') {
  if (asking) return;
  asking = true;
  const close = (path) => () => { asking = false; if (path) router.push(path); };
  Alert.alert('Faça login para continuar', message, [
    { text: 'Agora não', style: 'cancel', onPress: close() },
    { text: 'Criar conta', onPress: close('/(auth)/register') },
    { text: 'Entrar', onPress: close('/(auth)/login') },
  ], { cancelable: true, onDismiss: close() });
}

// const requireLogin = useRequireLogin();  if (!requireLogin('Entre para assistir.')) return;
export function useRequireLogin() {
  const { token } = useAuth();
  return (message) => {
    if (token) return true;
    promptLogin(message);
    return false;
  };
}
