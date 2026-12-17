import { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Alert } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../contexts/AuthContext';
import { billingAvailable } from '../lib/billing';
import api from '../lib/api';

// Só builds com o módulo de compras carregam a biblioteca.
const PlayPlans = billingAvailable ? require('../components/PlayPlans').default : null;

// App da Google Play: vende só pelo faturamento dela e não indica outro lugar para pagar.
export default function SubscriptionScreen() {
  const router = useRouter();
  const { user, refreshUser } = useAuth();
  const [plans, setPlans] = useState(null);
  const [trial, setTrial] = useState(null);
  const [busy, setBusy] = useState(false);
  const close = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)'));
  const done = () => router.replace('/profile-select');

  useEffect(() => {
    if (!PlayPlans || !user) { setPlans([]); return; }
    api.get('/payments/google/config').then(r => setPlans(r.data?.enabled ? r.data.plans : [])).catch(() => setPlans([]));
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { api.get('/payments/trial').then(r => setTrial(r.data)).catch(() => {}); }, []);

  const startTrial = async () => {
    setBusy(true);
    try {
      await api.post('/payments/trial/start');
      await refreshUser();
      done();
    } catch (e) {
      Alert.alert('Teste grátis', e.response?.data?.error || 'Não foi possível ativar o teste grátis.');
    } finally { setBusy(false); }
  };

  if (!plans) return <View style={s.root}><ActivityIndicator color="#C81D2C" /></View>;

  const blocked = (
    <View style={s.root}>
      <Ionicons name="lock-closed-outline" size={46} color="#8B8691" />
      <Text style={s.title}>Não disponível</Text>
      <Text style={s.text}>Este conteúdo não está liberado para a sua conta.</Text>
      {trial?.available ? (
        <TouchableOpacity style={s.btn} onPress={startTrial} disabled={busy}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.btnTxt}>Testar grátis por {trial.days} {trial.days === 1 ? 'dia' : 'dias'}</Text>}
        </TouchableOpacity>
      ) : null}
      <TouchableOpacity style={s.ghost} onPress={close}><Text style={s.btnTxt}>Voltar</Text></TouchableOpacity>
    </View>
  );

  return plans.length ? <PlayPlans plans={plans} onClose={close} onDone={done}>{blocked}</PlayPlans> : blocked;
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0F0E11', alignItems: 'center', justifyContent: 'center', padding: 32, gap: 12 },
  title: { color: '#fff', fontSize: 22, fontWeight: '900' },
  text: { color: '#A3A3A3', fontSize: 14, textAlign: 'center', lineHeight: 20 },
  btn: { marginTop: 12, height: 50, paddingHorizontal: 36, borderRadius: 999, backgroundColor: '#C81D2C', alignItems: 'center', justifyContent: 'center' },
  ghost: { height: 48, paddingHorizontal: 36, borderRadius: 999, borderWidth: 1, borderColor: '#39353F', alignItems: 'center', justifyContent: 'center' },
  btnTxt: { color: '#fff', fontSize: 15, fontWeight: '800' },
});
