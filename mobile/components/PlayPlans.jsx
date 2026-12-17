import { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator, Alert, Linking } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useIAP, getAvailablePurchases } from 'expo-iap';
import { useAuth } from '../contexts/AuthContext';
import { MANAGE_URL } from '../lib/billing';
import api from '../lib/api';

const PERIODS = [['mensal', 'Mensal', 'por mês'], ['trimestral', 'Trimestral', 'a cada 3 meses'], ['anual', 'Anual', 'por ano']];

// Planos vendidos pela Google Play. Preço, pagamento e cancelamento são todos dela.
export default function PlayPlans({ plans, onClose, onDone, children }) {
  const insets = useSafeAreaInsets();
  const { user, refreshUser } = useAuth();
  const [period, setPeriod] = useState('mensal');
  const [busy, setBusy] = useState('');

  const confirm = useCallback(async (purchase, finish) => {
    const { data } = await api.post('/payments/google/verify', { purchase_token: purchase.purchaseToken });
    if (data.pending) { Alert.alert('Pagamento pendente', 'Assim que a Google Play confirmar, o acesso é liberado.'); return false; }
    await finish({ purchase, isConsumable: false }).catch(() => {});
    await refreshUser();
    return data.active;
  }, [refreshUser]);

  const { connected, subscriptions, fetchProducts, requestPurchase, finishTransaction } = useIAP({
    onPurchaseSuccess: async (purchase) => {
      try { if (await confirm(purchase, finishTransaction)) onDone(); }
      catch (e) { Alert.alert('Assinatura', e.response?.data?.error || 'Não foi possível confirmar a compra.'); }
      finally { setBusy(''); }
    },
    onPurchaseError: (e) => {
      setBusy('');
      if (e.code !== 'user-cancelled') Alert.alert('Google Play', 'Não foi possível concluir a compra.');
    },
  });

  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!connected) return;
    fetchProducts({ skus: [...new Set(plans.map(p => p.product_id))], type: 'subs' })
      .catch(() => {}).finally(() => setLoaded(true));
  }, [connected, plans]); // eslint-disable-line react-hooks/exhaustive-deps

  // Oferta de cada plano na loja (preço já na moeda da pessoa)
  const offerOf = (p) => {
    const offers = subscriptions.find(s => s.id === p.product_id)?.subscriptionOffers || [];
    return offers.find(o => o.basePlanIdAndroid === p.base_plan_id && o.offerTokenAndroid);
  };

  const buy = async (p) => {
    const offer = offerOf(p);
    if (!offer || busy) return;
    setBusy(p.plan_id);
    try {
      // quem já assina troca de plano em vez de pagar dois
      const owned = (await getAvailablePurchases()).find(x => x.productId?.startsWith('flixhome_'));
      await requestPurchase({
        type: 'subs',
        request: { google: {
          skus: [p.product_id],
          subscriptionOffers: [{ sku: p.product_id, offerToken: offer.offerTokenAndroid }],
          obfuscatedAccountId: String(user.id),
          ...(owned ? { purchaseToken: owned.purchaseToken } : {}),
        } },
      });
    } catch { setBusy(''); }
  };

  const restore = async () => {
    setBusy('restore');
    try {
      let ok = false;
      for (const purchase of await getAvailablePurchases()) ok = (await confirm(purchase, finishTransaction)) || ok;
      if (ok) onDone();
      else Alert.alert('Restaurar compra', 'Nenhuma assinatura ativa nesta conta da Google Play.');
    } catch (e) {
      Alert.alert('Restaurar compra', e.response?.data?.error || 'Não foi possível restaurar agora.');
    } finally { setBusy(''); }
  };

  const shown = plans.filter(p => p.base_plan_id === period && offerOf(p)).sort((a, b) => a.max_streams - b.max_streams);
  const unit = PERIODS.find(x => x[0] === period)[2];

  if (loaded && !plans.some(offerOf)) return children; // loja sem os produtos: não há o que vender

  return (
    <View style={s.root}>
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: insets.top + 12, paddingBottom: insets.bottom + 32, gap: 12 }}>
        <TouchableOpacity accessibilityLabel="Fechar" onPress={onClose} style={s.close}><Ionicons name="close" size={22} color="#fff" /></TouchableOpacity>
        <Text style={s.title}>Assine o Flix Home</Text>
        <View style={s.tabs}>
          {PERIODS.map(([key, label]) => (
            <TouchableOpacity key={key} style={[s.tab, period === key && s.tabOn]} onPress={() => setPeriod(key)}>
              <Text style={[s.tabTxt, period === key && { color: '#141317' }]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        {!loaded && <ActivityIndicator color="#C81D2C" style={{ marginTop: 30 }} />}
        {shown.map(p => (
          <View key={p.plan_id} style={s.card}>
            <Text style={s.name}>{p.max_streams} telas</Text>
            <Text style={s.price}>{offerOf(p).displayPrice} <Text style={s.unit}>{unit}</Text></Text>
            <TouchableOpacity style={s.btn} onPress={() => buy(p)} disabled={!!busy}>
              {busy === p.plan_id ? <ActivityIndicator color="#fff" /> : <Text style={s.btnTxt}>Assinar</Text>}
            </TouchableOpacity>
          </View>
        ))}
        {loaded && <>
          <Text style={s.note}>A assinatura renova automaticamente no fim de cada período. Cancele quando quiser na Google Play.</Text>
          <TouchableOpacity style={s.link} onPress={restore} disabled={!!busy}><Text style={s.linkTxt}>Restaurar compra</Text></TouchableOpacity>
          <TouchableOpacity style={s.link} onPress={() => Linking.openURL(MANAGE_URL)}><Text style={s.linkTxt}>Gerenciar assinatura</Text></TouchableOpacity>
        </>}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0F0E11' },
  close: { alignSelf: 'flex-end', width: 40, height: 40, borderRadius: 20, backgroundColor: '#1C1A20', alignItems: 'center', justifyContent: 'center' },
  title: { color: '#fff', fontSize: 28, fontWeight: '900' },
  tabs: { flexDirection: 'row', gap: 8 },
  tab: { flex: 1, height: 42, borderRadius: 999, borderWidth: 1, borderColor: '#39353F', alignItems: 'center', justifyContent: 'center' },
  tabOn: { backgroundColor: '#E5E5E5', borderColor: '#E5E5E5' },
  tabTxt: { color: '#E5E5E5', fontWeight: '800', fontSize: 13 },
  card: { backgroundColor: '#18161B', borderRadius: 18, padding: 18, gap: 10, borderWidth: 1, borderColor: '#222027' },
  name: { color: '#A3A3A3', fontSize: 14, fontWeight: '700' },
  price: { color: '#fff', fontSize: 28, fontWeight: '900' },
  unit: { color: '#888', fontSize: 13, fontWeight: '600' },
  btn: { height: 50, borderRadius: 999, backgroundColor: '#C81D2C', alignItems: 'center', justifyContent: 'center' },
  btnTxt: { color: '#fff', fontSize: 15, fontWeight: '800' },
  note: { color: '#888', fontSize: 12, textAlign: 'center', lineHeight: 18 },
  link: { paddingVertical: 8, alignItems: 'center' },
  linkTxt: { color: '#E5E5E5', fontSize: 14, fontWeight: '700' },
});
