// Publicidade no celular Android. O SDK só é carregado quando o servidor manda mostrar algo:
// assinante nunca chega a carregá-lo. Falha de anúncio nunca impede de assistir.
import { Platform, TurboModuleRegistry } from 'react-native';
import { router } from 'expo-router';
import { useAuth } from '../contexts/AuthContext';
import { useProfile } from '../contexts/ProfileContext';
import api from './api';
import { planAllows } from './plan';

const TIMEOUT = 6000;
let sdk;
let ready;

// APK antigo (sem o módulo) ou TV: fica sem anúncio, e sem quebrar
export function adsSupported() {
  return Platform.OS === 'android' && !Platform.isTV && !!TurboModuleRegistry.get('RNGoogleMobileAdsModule');
}

export function loadSdk() {
  if (!adsSupported()) return Promise.resolve(null);
  if (!ready) {
    ready = (async () => {
      sdk = require('react-native-google-mobile-ads');
      // consentimento (LGPD/GDPR) antes de qualquer pedido de anúncio
      try { await sdk.AdsConsent.gatherConsent(); } catch {}
      await sdk.default().initialize();
      return sdk;
    })().catch(() => { ready = null; return null; });
  }
  return ready;
}

// sem o bloco real configurado, usa os blocos de teste do Google
export const unitId = (format) => {
  const own = {
    interstitial: process.env.EXPO_PUBLIC_ADMOB_INTERSTITIAL,
    rewarded: process.env.EXPO_PUBLIC_ADMOB_REWARDED,
    banner: process.env.EXPO_PUBLIC_ADMOB_BANNER,
  }[format];
  return own || sdk.TestIds[{ interstitial: 'INTERSTITIAL', rewarded: 'REWARDED', banner: 'ADAPTIVE_BANNER' }[format]];
};

export const adEvent = (kind, format, extra) => api.post('/ads/events', { kind, format, ...extra }).catch(() => {});

export async function adDecision(type, id, format, { peek, kids } = {}) {
  try {
    const { data } = await api.get('/ads/decision', {
      timeout: TIMEOUT,
      params: { type, id, format, platform: adsSupported() ? 'android' : 'none', ...(peek ? { peek: 1 } : {}), ...(kids ? { kids: 1 } : {}) },
    });
    return data;
  } catch { return { free: false, show: false }; }
}

// Tela cheia (interstitial ou recompensado). Diz se o anúncio apareceu e se a recompensa foi ganha.
export async function showFullScreen(format) {
  const ads = await loadSdk();
  if (!ads) return { shown: false, earned: false };
  return new Promise((resolve) => {
    let earned = false;
    let shown = false;
    let done = false;
    let timer;
    const off = [];
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      off.forEach(f => f());
      resolve({ shown, earned });
    };
    try {
      const rewarded = format === 'rewarded';
      const ad = (rewarded ? ads.RewardedAd : ads.InterstitialAd).createForAdRequest(unitId(format));
      const on = (event, fn) => off.push(ad.addAdEventListener(event, fn));
      on(rewarded ? ads.RewardedAdEventType.LOADED : ads.AdEventType.LOADED, () => { clearTimeout(timer); ad.show().catch(finish); });
      on(ads.AdEventType.OPENED, () => { shown = true; adEvent('impression', format); });
      on(ads.AdEventType.PAID, p => adEvent('paid', format, { value: p?.value, currency: p?.currency }));
      on(ads.AdEventType.CLOSED, finish);
      on(ads.AdEventType.ERROR, finish);
      if (rewarded) on(ads.RewardedAdEventType.EARNED_REWARD, () => { earned = true; });
      timer = setTimeout(finish, TIMEOUT); // sem inventário ou rede lenta: segue sem anúncio
      ad.load();
    } catch { finish(); }
  });
}

// Pode assistir? Assinante: sim, sem anúncio. Sem plano: só os títulos do próprio dono,
// com anúncio quando couber. O resto pede a assinatura.
export function useWatchGate() {
  const { user } = useAuth();
  const { activeProfile } = useProfile();
  const kids = !!activeProfile?.is_kids;
  return async (type, id) => {
    const hasPlan = !!(user?.plan && new Date(user.plan_expires_at).getTime() > Date.now());
    if (!hasPlan) {
      const d = await adDecision(type, id, 'interstitial', { kids });
      if (d.free) {
        if (d.show) {
          const { shown } = await showFullScreen('interstitial');
          if (shown) adEvent('continued', 'interstitial');
        }
        return true;
      }
    }
    if (await planAllows(user)) return true;
    router.push('/subscription');
    return false;
  };
}
