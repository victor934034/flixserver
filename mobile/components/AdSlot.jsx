// Na página de um título do próprio dono, para quem não tem plano: banner identificado
// como publicidade e a opção de assistir um anúncio para ficar um tempo sem eles.
import { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../contexts/AuthContext';
import { useProfile } from '../contexts/ProfileContext';
import { adDecision, adEvent, adsSupported, loadSdk, showFullScreen, unitId } from '../lib/ads';
import api from '../lib/api';

export default function AdSlot({ type, id }) {
  const { user } = useAuth();
  const { activeProfile } = useProfile();
  const router = useRouter();
  const [banner, setBanner] = useState(null); // SDK pronto
  const [reward, setReward] = useState(0); // minutos oferecidos
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const hasPlan = !!(user?.plan && new Date(user.plan_expires_at).getTime() > Date.now());
  const kids = !!activeProfile?.is_kids;

  useEffect(() => {
    if (!user || hasPlan || !id || !adsSupported()) return;
    let alive = true;
    (async () => {
      const [b, r] = await Promise.all([
        adDecision(type, id, 'banner', { peek: true, kids }),
        adDecision(type, id, 'rewarded', { peek: true, kids }),
      ]);
      if (!alive) return;
      if (r.show) setReward(r.minutes);
      if (b.show) { const ads = await loadSdk(); if (alive && ads) setBanner(ads); }
    })();
    return () => { alive = false; };
  }, [user?.id, hasPlan, type, id, kids]);

  if (hasPlan || (!banner && !reward && !note)) return null;

  const watch = async () => {
    setBusy(true); setNote('');
    if ((await showFullScreen('rewarded')).earned) {
      try {
        const { data } = await api.post('/ads/reward');
        setNote(`Pronto! Você fica ${data.minutes} minutos sem anúncios.`);
        setReward(0); setBanner(null);
      } catch { setNote('Não foi possível registrar a recompensa.'); }
    } else setNote('Nenhum anúncio disponível agora.');
    setBusy(false);
  };

  return (
    <View style={styles.box}>
      {!!reward && (
        <TouchableOpacity style={styles.reward} onPress={watch} disabled={busy}>
          {busy ? <ActivityIndicator color="#fff" /> : <><Ionicons name="gift-outline" size={17} color="#4ADE80" /><Text style={styles.rewardTxt}>Assistir um anúncio e ficar {reward} min sem anúncios</Text></>}
        </TouchableOpacity>
      )}
      {!!note && <Text style={styles.note}>{note}</Text>}
      {!!banner && (
        <View style={styles.banner}>
          <Text style={styles.label}>Publicidade</Text>
          <banner.BannerAd unitId={unitId('banner')} size={banner.BannerAdSize.ANCHORED_ADAPTIVE_BANNER} width={320}
            onAdLoaded={() => adEvent('impression', 'banner')}
            onPaid={p => adEvent('paid', 'banner', { value: p?.value, currency: p?.currency })}
            onAdFailedToLoad={() => setBanner(null)} />
          <TouchableOpacity onPress={() => router.push('/subscription')}><Text style={styles.premium}>Assinar e tirar os anúncios</Text></TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginTop: 18, gap: 10 },
  reward: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44, borderRadius: 12, backgroundColor: '#1C1A20', paddingHorizontal: 12 },
  rewardTxt: { color: '#fff', fontSize: 13, fontWeight: '700', flexShrink: 1 },
  note: { color: '#A39FA9', fontSize: 12.5, textAlign: 'center' },
  banner: { alignItems: 'center', gap: 6, paddingVertical: 8 },
  label: { color: '#8B8691', fontSize: 11 },
  premium: { color: '#FF7A85', fontSize: 12.5, fontWeight: '700', paddingVertical: 6 },
});
