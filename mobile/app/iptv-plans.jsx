import { useEffect, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../contexts/AuthContext';
import api from '../lib/api';
import PlanPicker, { brl, priceOf } from '../components/PlanPicker';

const ACCENT = '#C81D2C';

// Planos IPTV (design): selo, cards com preço grande e rodapé fixo
export default function IptvPlansScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);


  useEffect(() => {
    api.get('/iptv/plans').then(r => {
      const list = r.data || [];
      setPlans(list);
      setSelected((list.find(p => p.highlight) || list[0])?.id || null);
    }).catch(() => {}).finally(() => setLoading(false));
  }, []);

  const sel = plans.find(p => p.id === selected);
  const subtitleOf = (p) => [p.max_streams ? `${p.max_streams} tela${p.max_streams > 1 ? 's' : ''}` : null, 'canais ao vivo + app'].filter(Boolean).join(' · ');

  return (
    <View style={s.root}>
      <ScrollView contentContainerStyle={{ paddingTop: insets.top + 8, paddingHorizontal: 20, paddingBottom: insets.bottom + 32 }} showsVerticalScrollIndicator={false}>
        <View style={s.top}>
          <TouchableOpacity accessibilityLabel="Voltar" onPress={() => router.back()} style={s.back}><Ionicons name="chevron-back" size={22} color="#fff" /></TouchableOpacity>
          <Text style={s.h1}>TV ao vivo</Text>
        </View>
        <View style={s.live}><Text style={s.liveTxt}>IPTV AO VIVO</Text></View>
        <Text style={s.lead}>Assine e o acesso é ativado em poucos minutos.</Text>

        <View style={s.bundle}>
          <Ionicons name="gift-outline" size={20} color="#4ADE80" />
          <Text style={s.bundleTxt}>Inclui a assinatura do app (filmes e séries) pelo mesmo período, sem pagar a mais.</Text>
        </View>

        {loading ? <ActivityIndicator color={ACCENT} size="large" style={{ marginTop: 40 }} /> : plans.length === 0 ? (
          <Text style={s.empty}>Nenhum plano IPTV disponível no momento.</Text>
        ) : (
          <View style={{ marginTop: 18 }}>
            <PlanPicker plans={plans} selected={selected} onSelect={(p) => p && setSelected(p.id)} subtitleOf={subtitleOf} />
          </View>
        )}

        {!loading && sel && (
          <TouchableOpacity style={s.btn} activeOpacity={0.9} onPress={() => router.push({ pathname: '/checkout', params: { kind: 'iptv', plan_id: sel.id } })}>
            <Text style={s.btnTxt}>Assinar agora · {brl(priceOf(sel))}</Text>
          </TouchableOpacity>
        )}
        <Text style={s.note}>Ativação manual pelo admin após o pagamento (geralmente em até 30 min). Você acompanha o status no app.</Text>
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0F0E11' },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 14 },
  back: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#1C1A20', alignItems: 'center', justifyContent: 'center' },
  h1: { color: '#fff', fontSize: 20, fontWeight: '800' },
  live: { alignSelf: 'flex-start', backgroundColor: '#C81D2C', borderRadius: 6, paddingHorizontal: 9, paddingVertical: 4 },
  liveTxt: { color: '#fff', fontWeight: '900', fontSize: 11 },
  lead: { color: '#8B8691', fontSize: 14, marginTop: 12 },
  bundle: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14, padding: 12, borderRadius: 14, backgroundColor: 'rgba(34,197,94,0.10)', borderWidth: 1, borderColor: 'rgba(34,197,94,0.35)' },
  bundleTxt: { flex: 1, color: '#D1FAE5', fontSize: 13.5, lineHeight: 18, fontWeight: '600' },
  empty: { color: '#888', textAlign: 'center', marginTop: 40 },
  note: { color: '#777', fontSize: 12.5, textAlign: 'center', marginTop: 16, lineHeight: 18 },
  btn: { height: 48, borderRadius: 999, backgroundColor: ACCENT, alignItems: 'center', justifyContent: 'center', marginTop: 14 },
  btnTxt: { color: '#fff', fontSize: 15, fontWeight: '800' },
});
