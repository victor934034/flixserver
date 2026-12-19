import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../contexts/AuthContext';
import { billingAvailable } from '../lib/billing';
import api from '../lib/api';

const PlayPlans = Platform.OS === 'android' && billingAvailable ? require('../components/PlayPlans').default : null;

export default function IptvPlansScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const [plans, setPlans] = useState(null);
  const close = () => router.canGoBack() ? router.back() : router.replace('/(tabs)/iptv');

  useEffect(() => {
    if (!PlayPlans || !user?.id) return;
    let mounted = true;
    setPlans(null);
    api.get('/payments/google/iptv/config').then(({ data }) => {
      if (mounted) setPlans(data.plans || []);
    }).catch(() => { if (mounted) setPlans([]); });
    return () => { mounted = false; };
  }, [user?.id]);

  if (PlayPlans && user?.id) {
    return plans ? <PlayPlans iptv plans={plans} onClose={close} onDone={close} />
      : <View style={s.root}><ActivityIndicator color="#C81D2C" /></View>;
  }

  return (
    <View style={s.root}>
      <Text style={s.title}>Planos de canais indisponíveis</Text>
      <TouchableOpacity onPress={close} style={s.back}><Text style={s.backText}>Voltar</Text></TouchableOpacity>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0F0E11', alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
  title: { color: '#fff', fontSize: 20, fontWeight: '800', textAlign: 'center' },
  back: { paddingHorizontal: 24, paddingVertical: 12, borderRadius: 20, backgroundColor: '#1C1A20' },
  backText: { color: '#fff', fontWeight: '700' },
});
