// Publicidade no celular Android. O SDK só é carregado quando o servidor manda mostrar algo:
// assinante nunca chega a carregá-lo. Falha de anúncio nunca impede de assistir.
import { Platform, TurboModuleRegistry } from 'react-native';
import { router } from 'expo-router';
import { useAuth } from '../contexts/AuthContext';
import { useProfile } from '../contexts/ProfileContext';
import api from './api';
import { planAllows } from './plan';

const TIMEOUT = 4000; // espera pelo anúncio
const DECISION_TIMEOUT = 8000; // resposta do servidor: se falhar, o título cai na trava de assinatura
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

// Blocos reais do AdMob. Ficam aqui (e não só no eas.json) porque as atualizações OTA não levam
// as variáveis do build: sem isso o app atualizado caía nos blocos de teste do Google.
// Teste só em desenvolvimento; em produção, sem bloco, fica sem anúncio.
const UNITS = {
  banner: 'ca-app-pub-8700039766797156/2605447490',
  interstitial: 'ca-app-pub-8700039766797156/3814587387',
  rewarded: 'ca-app-pub-8700039766797156/6618357468',
};
export const unitId = (format) => {
  const own = {
    interstitial: process.env.EXPO_PUBLIC_ADMOB_INTERSTITIAL,
    rewarded: process.env.EXPO_PUBLIC_ADMOB_REWARDED,
    banner: process.env.EXPO_PUBLIC_ADMOB_BANNER,
  }[format] || UNITS[format];
  if (own) return own;
  return __DEV__ ? sdk.TestIds[{ interstitial: 'INTERSTITIAL', rewarded: 'REWARDED', banner: 'ADAPTIVE_BANNER' }[format]] : null;
};

// motivo de o AdMob não ter entregue anúncio (no máximo um aviso por formato a cada 10 min)
const lastErr = {};
export function adError(format, err) {
  if (Date.now() - (lastErr[format] || 0) < 600000) return;
  lastErr[format] = Date.now();
  adEvent('error', format, { placement: String(err?.code || err?.message || 'desconhecido').slice(0, 40) });
}

export const adEvent = (kind, format, extra) => api.post('/ads/events', { kind, format, ...extra }).catch(() => {});

// diagnóstico temporário: o que o servidor respondeu da última vez
export const adsDebug = { text: 'sem consulta ainda' };

export async function adDecision(type, id, format, { peek, kids } = {}) {
  const supported = adsSupported();
  try {
    const { data } = await api.get('/ads/decision', {
      timeout: DECISION_TIMEOUT,
      params: { type, id, format, platform: supported ? 'android' : 'none', ...(peek ? { peek: 1 } : {}), ...(kids ? { kids: 1 } : {}) },
    });
    adsDebug.text = `${format} sdk=${supported ? 'sim' : 'nao'} free=${data.free} show=${data.show} motivo=${data.reason || '-'} tipo=${type}`;
    return data;
  } catch (e) {
    adsDebug.text = `${format} sdk=${supported ? 'sim' : 'nao'} erro=${e.response?.status || e.message}`;
    return { free: false, show: false };
  }
}

// Faixas de publicidade das páginas (Início etc.): uma consulta serve para todas por um minuto
let bannerAsk = null;
export function bannerAllowed(kids) {
  if (!bannerAsk || Date.now() - bannerAsk.at > 60000) {
    bannerAsk = { at: Date.now(), p: adDecision('page', 'home', 'banner', { peek: true, kids }).then(d => !!d.show) };
  }
  return bannerAsk.p;
}

// Carrega o anúncio de tela cheia enquanto o servidor ainda decide, para o vídeo não esperar por ele.
let pre = null;
export function prefetchInterstitial() {
  if (pre || !adsSupported()) return;
  (async () => {
    const ads = await loadSdk();
    const id = ads && unitId('interstitial');
    if (!id || pre) return;
    try {
      const ad = ads.InterstitialAd.createForAdRequest(id);
      const drop = ad.addAdEventListener(ads.AdEventType.ERROR, () => { if (pre === ad) pre = null; drop(); });
      pre = ad;
      ad.load();
    } catch { pre = null; }
  })();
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
      const id = unitId(format);
      if (!id) return finish();
      const reuse = !rewarded && pre;
      if (reuse) pre = null;
      const ad = reuse || (rewarded ? ads.RewardedAd : ads.InterstitialAd).createForAdRequest(id);
      const on = (event, fn) => off.push(ad.addAdEventListener(event, fn));
      const go = () => { clearTimeout(timer); ad.show().catch(finish); };
      on(rewarded ? ads.RewardedAdEventType.LOADED : ads.AdEventType.LOADED, go);
      on(ads.AdEventType.OPENED, () => { shown = true; adEvent('impression', format); });
      on(ads.AdEventType.PAID, p => adEvent('paid', format, { value: p?.value, currency: p?.currency }));
      on(ads.AdEventType.CLOSED, finish);
      on(ads.AdEventType.ERROR, (e) => { adError(format, e); finish(); });
      if (rewarded) on(ads.RewardedAdEventType.EARNED_REWARD, () => { earned = true; });
      timer = setTimeout(finish, TIMEOUT); // sem inventário ou rede lenta: segue sem anúncio
      if (reuse && ad.loaded) go(); else if (!reuse) ad.load();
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
      prefetchInterstitial();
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
