import { useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, ActivityIndicator, Linking } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import PlanPicker from './PlanPicker';
import { MANAGE_URL } from '../lib/billing';

const ACCENT = '#C81D2C';

export default function IptvPlayPlans({ plans, loaded, connected, busy, onClose, onBuy, onRestore }) {
  const insets = useSafeAreaInsets();
  const [selected, setSelected] = useState(null);
  const sel = plans.find(p => p.id === selected) || plans[0];
  const subtitleOf = p => [
    p.max_streams + (p.max_streams === 1 ? ' tela' : ' telas'),
    'canais ao vivo + app',
  ].join(' · ');

  return (
    <View style={s.root}>
      <ScrollView contentContainerStyle={{ paddingTop: insets.top + 8, paddingHorizontal: 20, paddingBottom: insets.bottom + 32 }} showsVerticalScrollIndicator={false}>
        <View style={s.top}>
          <TouchableOpacity accessibilityLabel="Voltar" onPress={onClose} style={s.back}><Ionicons name="chevron-back" size={22} color="#fff" /></TouchableOpacity>
          <Text style={s.h1}>TV ao vivo</Text>
        </View>
        <View style={s.live}><Text style={s.liveTxt}>IPTV AO VIVO</Text></View>
        <Text style={s.lead}>Assine e o acesso é ativado em poucos minutos.</Text>

        <View style={s.bundle}>
          <Ionicons name="gift-outline" size={20} color="#4ADE80" />
          <Text style={s.bundleTxt}>Inclui a assinatura do app (filmes e séries) pelo mesmo período, sem pagar a mais.</Text>
        </View>

        {!loaded ? <ActivityIndicator color={ACCENT} size="large" style={{ marginTop: 40 }} /> : plans.length === 0 ? (
          <Text style={s.empty}>{connected ? 'Nenhum plano IPTV disponível pela Google Play.' : 'Não foi possível se conectar à Google Play.'}</Text>
        ) : (
          <View style={{ marginTop: 18 }}>
            <PlanPicker plans={plans} selected={sel?.id} onSelect={p => setSelected(p.id)} subtitleOf={subtitleOf} />
          </View>
        )}

        {loaded && sel && (
          <>
            <TouchableOpacity style={s.btn} activeOpacity={0.9} disabled={!!busy} onPress={() => onBuy(sel, sel.offer)}>
              {busy === sel.id ? <ActivityIndicator color="#fff" /> : <Text style={s.btnTxt}>Assinar agora · {sel.offer.displayPrice}</Text>}
            </TouchableOpacity>
            {!!sel.trial && (
              <TouchableOpacity style={s.link} onPress={() => onBuy(sel, sel.trial)} disabled={!!busy}>
                <Text style={s.linkTxt}>{sel.trialLabel} grátis. Depois, {sel.offer.displayPrice}.</Text>
              </TouchableOpacity>
            )}
            <Text style={s.note}>{sel.auto_renewing ? 'Renovação automática. Cancele pela Google Play.' : 'Plano pré-pago.'} Acompanhe a ativação na aba IPTV.</Text>
          </>
        )}
        {loaded && (
          <>
            <TouchableOpacity style={s.link} onPress={onRestore} disabled={!!busy || !connected}>
              <Text style={s.linkTxt}>Restaurar compra</Text>
            </TouchableOpacity>
            <TouchableOpacity style={s.link} onPress={() => Linking.openURL(MANAGE_URL)}>
              <Text style={s.linkTxt}>Gerenciar assinatura</Text>
            </TouchableOpacity>
          </>
        )}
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
  link: { paddingVertical: 8, alignItems: 'center', marginTop: 4 },
  linkTxt: { color: '#E5E5E5', fontSize: 14, fontWeight: '700' },
  btnTxt: { color: '#fff', fontSize: 15, fontWeight: '800' },
});
