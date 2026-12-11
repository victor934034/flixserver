import { useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { Stack, useRouter, useSegments, useRootNavigationState } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import NetInfo from '@react-native-community/netinfo';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { AuthProvider, useAuth } from '../contexts/AuthContext';
import { DownloadProvider } from '../contexts/DownloadContext';
import { ParentalProvider } from '../contexts/ParentalContext';
import { ProfileProvider, useProfile } from '../contexts/ProfileContext';
import WhatsNewModal from '../components/WhatsNewModal';
import IntroAnimation from '../components/IntroAnimation';
import TutorialHost from '../components/TutorialHost';
import ConfirmHost from '../components/ConfirmHost';
import api from '../lib/api';
import { isGuestRoute, promptLogin } from '../lib/guest';

const isExpoGo = Constants.executionEnvironment === 'storeClient';

// Monitoramento de erros em produção — captura crash/erro sozinho, sem
// precisar que o usuário mande print. Não disponível no Expo Go (módulo
// nativo precisa de build), igual Cast/voz/PiP.
let Sentry = null;
if (!isExpoGo) {
  try {
    Sentry = require('@sentry/react-native');
    Sentry.init({
      dsn: 'https://cab52c0c805514c2a314cdb21eb84970@o4512189153345536.ingest.us.sentry.io/4512189235462144',
      tracesSampleRate: 1.0,
      enableNative: true,
      debug: false,
    });
  } catch {}
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowAlert: true, shouldPlaySound: true, shouldSetBadge: false }),
});

async function setupAndroidChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('default', {
    name: 'Geral',
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#C81D2C',
  });
}

async function registerPushToken() {
  const dbg = {
    execEnv: Constants.executionEnvironment,
    ownership: Constants.appOwnership,
    isExpoGo,
    step: 'start',
    error: null,
  };
  const sendDbg = () => api.post('/auth/push-debug', dbg).catch(() => {});

  if (isExpoGo) { dbg.step = 'skipped-expo-go'; sendDbg(); return; }

  try {
    const { status: existing } = await Notifications.getPermissionsAsync();
    dbg.permStatus = existing;
    let finalStatus = existing;
    if (existing !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
      dbg.permStatus = finalStatus;
    }
    if (finalStatus !== 'granted') { dbg.step = 'no-permission'; sendDbg(); return; }

    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? '77d031ac-6342-4017-8641-8376b1476a3b';
    dbg.projectId = projectId;
    dbg.step = 'getting-token';
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    dbg.tokenPrefix = token ? token.slice(0, 40) : null;
    dbg.step = token ? 'got-token' : 'no-token';

    if (token) {
      await api.post('/auth/push-token', { token });
      dbg.step = 'saved';
    }
  } catch (e) {
    dbg.step = 'error';
    dbg.error = e.message;
  }
  sendDbg();
}

const accountRoutes = new Set(['subscription', 'profile-select', 'autorizar-tv']);

// Telas abertas mesmo sem plano do app: o IPTV (o servidor só libera canais para quem
// tem acesso ou está no teste) e o pagamento.
function isOpenRoute(segments) {
  const [first, second] = segments;
  return accountRoutes.has(first) || first === 'checkout' || String(first || '').startsWith('iptv')
    || (first === '(tabs)' && second === 'iptv');
}

async function checkSubscription(user, router, canRedirect) {
  try {
    const { data } = await api.get('/settings');
    if (data.subscription_enabled !== 'true') return;
    let freshUser = user;
    try {
      const meRes = await api.get('/auth/me');
      if (meRes.data?.id) freshUser = meRes.data;
    } catch {}
    const now = Date.now();
    const hasValid = freshUser?.plan && freshUser?.plan_expires_at
      && new Date(freshUser.plan_expires_at).getTime() > now;
    if (!hasValid && canRedirect()) router.replace('/subscription');
  } catch {}
}

function handleNotificationTap(data, router) {
  if (!data || !router) return;
  try {
    const { screen, id } = data;
    if (screen === 'filme' && id) router.push(`/filme/${id}`);
    else if (screen === 'serie' && id) router.push(`/serie/${id}`);
    else if (screen === 'subscription') router.push('/subscription');
    else if (screen === 'iptv') router.push('/(tabs)/iptv');
    else if (screen === 'chat') router.push('/chat');
    else if (screen === 'admin-chat') router.push(data.userId ? `/admin-chat?userId=${data.userId}` : '/admin-chat');
    else if (screen === 'home') router.replace('/(tabs)');
    else if (screen === 'juntos' && data.code) router.push({ pathname: '/juntos', params: { code: data.code } });
  } catch {}
}

function AppGate() {
  const hadTokenRef = useRef(false);
  const { token, user, loading } = useAuth();
  const { activeProfile, restoreSavedProfile, clearProfile } = useProfile();
  const segments = useSegments();
  const screen = segments[0];
  const screenRef = useRef(screen);
  screenRef.current = screen;
  const segmentsRef = useRef(segments);
  segmentsRef.current = segments;
  const router = useRouter();
  const navState = useRootNavigationState();
  const checkedRef = useRef(false);
  const appStateRef = useRef(AppState.currentState);
  const notifCheckedRef = useRef(false);
  // null/true = considera online ate a primeira checagem real do NetInfo
  // confirmar o contrario - evita falso positivo de "offline" no instante
  // de abrir o app antes do NetInfo responder.
  const [isOnline, setIsOnline] = useState(true);

  useEffect(() => {
    const unsub = NetInfo.addEventListener(state => {
      setIsOnline(state.isConnected !== false);
    });
    return () => unsub();
  }, []);

  // Sem internet: manda direto pros downloads em vez de deixar o usuario
  // preso em telas que dependem de rede. Antes isso so funcionava com perfil
  // ja carregado — mas o perfil vem do servidor, entao abrindo o app offline
  // ficava travado na selecao de perfil e nao dava pra ver os downloads.
  // Agora usa o ultimo perfil salvo no aparelho (ou segue sem perfil).
  useEffect(() => {
    if (!navState?.key || loading || !token || isOnline) return;
    const seg0 = segments[0];
    const onDownloadsTab = seg0 === '(tabs)' && segments[1] === 'downloads';
    const skip = seg0 === '(auth)' || seg0 === 'subscription'
      || seg0 === 'autorizar-tv' || seg0 === 'player' || seg0 === 'iptv-player' || onDownloadsTab;
    if (skip) return;
    (async () => {
      if (!activeProfile) await restoreSavedProfile();
      if (screenRef.current === seg0) router.replace('/(tabs)/downloads');
    })().catch(() => {}); // a tela principal pode ainda não estar montada
  }, [isOnline, token, loading, activeProfile, segments, navState?.key]);

  // Handle notification tap navigation (once nav is ready and user is logged in)
  useEffect(() => {
    if (!navState?.key || !token || loading) return;
    if (notifCheckedRef.current) return;
    notifCheckedRef.current = true;

    Notifications.getLastNotificationResponseAsync().then(response => {
      if (response?.notification?.request?.content?.data) {
        handleNotificationTap(response.notification.request.content.data, router);
      }
    });

    const sub = Notifications.addNotificationResponseReceivedListener(response => {
      handleNotificationTap(response.notification.request.content.data, router);
    });
    return () => sub.remove();
  }, [navState?.key, token, loading]);

  useEffect(() => {
    if (!navState?.key || loading) return;

    const inAuth = segments[0] === '(auth)';
    if (!token) {
      // Sem conta a pessoa navega à vontade; só as telas de ação pedem login
      const justLoggedOut = hadTokenRef.current;
      hadTokenRef.current = false;
      checkedRef.current = false;
      if (justLoggedOut) clearProfile(); // o perfil era da conta que saiu
      if (!isGuestRoute(segments)) {
        if (justLoggedOut || !router.canGoBack()) router.replace('/(tabs)');
        else router.back();
        if (!justLoggedOut) promptLogin();
      }
      return;
    }
    hadTokenRef.current = true;

    if (!checkedRef.current) {
      checkedRef.current = true;
      registerPushToken();
    }

    if (inAuth) { router.replace('/(tabs)'); return; }

    if (!isOpenRoute(segmentsRef.current)) {
      checkSubscription(user, router, () => screenRef.current === screen && !isOpenRoute(segmentsRef.current));
    }
  }, [token, loading, segments, navState?.key]);

  useEffect(() => {
    if (!token || loading) return;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (appStateRef.current.match(/inactive|background/) && nextState === 'active') {
        if (!isOpenRoute(segmentsRef.current)) {
          checkSubscription(user, router, () => screenRef.current === screen && !isOpenRoute(segmentsRef.current));
        }
      }
      appStateRef.current = nextState;
    });
    return () => sub.remove();
  }, [token, loading, user, segments]);

  useEffect(() => {
    if (!navState?.key || loading || !token) return;
    const inAuth = segments[0] === '(auth)';
    // Offline nao manda pra selecao de perfil (ela precisa do servidor)
    if (!isOnline) return;
    if (!inAuth && !isOpenRoute(segmentsRef.current) && !activeProfile) {
      router.replace('/profile-select');
    }
  }, [token, loading, segments, navState?.key, activeProfile, isOnline]);

  // So mostra "novidades" depois de logado e com perfil escolhido - senao
  // o modal aparece por cima da tela de login/selecao de perfil.
  // O passo a passo vem antes das novidades (que esperam ele decidir se abre).
  return token && activeProfile ? (
    <TutorialHost userId={user?.id} name={activeProfile.name}>
      <WhatsNewModal />
    </TutorialHost>
  ) : null;
}

function RootLayout() {
  useEffect(() => {
    setupAndroidChannel();
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <AuthProvider>
          <ProfileProvider>
            <DownloadProvider>
              <ParentalProvider>
                <AppGate />
                <StatusBar style="light" />
                <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#0F0E11' } }}>
                  <Stack.Screen name="(auth)" />
                  <Stack.Screen name="(auth)/forgot-password" />
                  <Stack.Screen name="(tabs)" />
                  <Stack.Screen name="profile-select" />
                  <Stack.Screen name="autorizar-tv" />
                  <Stack.Screen name="subscription" options={{ gestureEnabled: false }} />
                  <Stack.Screen name="filme/[id]" />
                  <Stack.Screen name="serie/[id]" />
                  <Stack.Screen name="historico" />
                  <Stack.Screen name="chat" />
                  <Stack.Screen name="admin-chat" />
                  <Stack.Screen name="parental-controls" />
                  <Stack.Screen name="sugestao" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
                  <Stack.Screen name="player" options={{ animation: 'fade', gestureEnabled: false, orientation: 'landscape' }} />
                  <Stack.Screen name="iptv-channels" options={{ headerShown: false, animation: 'slide_from_right' }} />
                  <Stack.Screen name="iptv-player" options={{ headerShown: false, animation: 'fade', gestureEnabled: false, orientation: 'landscape' }} />
                  <Stack.Screen name="iptv-plans" options={{ headerShown: false, animation: 'slide_from_bottom', presentation: 'modal' }} />
                </Stack>
                <IntroAnimation />
                <ConfirmHost />
              </ParentalProvider>
            </DownloadProvider>
          </ProfileProvider>
        </AuthProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export default Sentry ? Sentry.wrap(RootLayout) : RootLayout;
