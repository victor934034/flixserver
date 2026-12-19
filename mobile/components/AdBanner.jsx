// Faixa de publicidade entre as seções do Início e da página da série. Só aparece para quem não
// tem plano e se o servidor mandar mostrar banner. Cada faixa entra um pouco depois da anterior,
// para o AdMob não carregar tudo de uma vez e travar a rolagem.
import { useEffect, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useAuth } from '../contexts/AuthContext';
import { useProfile } from '../contexts/ProfileContext';
import { adError, adEvent, adsSupported, bannerAllowed, loadSdk, unitId } from '../lib/ads';

export default function AdBanner({ slot = 'home', order = 0 }) {
  const { user } = useAuth();
  const { activeProfile } = useProfile();
  const [ads, setAds] = useState(null);
  const hasPlan = !!(user?.plan && new Date(user.plan_expires_at).getTime() > Date.now());
  const kids = !!activeProfile?.is_kids;

  useEffect(() => {
    if (!user || hasPlan || !adsSupported()) return;
    let alive = true;
    const t = setTimeout(async () => {
      if (!(await bannerAllowed(kids))) return;
      const sdk = await loadSdk();
      if (alive && sdk && unitId('banner')) setAds(sdk);
    }, 600 + order * 700);
    return () => { alive = false; clearTimeout(t); };
  }, [user?.id, hasPlan, kids, order]);

  if (!ads) return null;
  return (
    <View style={styles.box}>
      <Text style={styles.label}>Publicidade</Text>
      <ads.BannerAd unitId={unitId('banner')} size={ads.BannerAdSize.ANCHORED_ADAPTIVE_BANNER} width={320}
        onAdLoaded={() => adEvent('impression', 'banner', { placement: slot })}
        onPaid={p => adEvent('paid', 'banner', { placement: slot, value: p?.value, currency: p?.currency })}
        onAdFailedToLoad={(e) => { adError('banner', e); setAds(null); }} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', gap: 4, paddingVertical: 10 },
  label: { color: '#8B8691', fontSize: 11 },
});
