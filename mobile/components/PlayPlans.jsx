import { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator, Alert, Linking } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useIAP, getAvailablePurchases } from 'expo-iap';
import { useAuth } from '../contexts/AuthContext';
import { MANAGE_URL } from '../lib/billing';
import api from '../lib/api';

const PERIODS = [['mensal', 'Mensal', 'por mês'], ['trimestral', 'Trimestral', 'a cada 3 meses'], ['anual', 'Anual', 'por ano']];
const IPTV_PERIODS = [[1, 'Mensal', 'por mês'], [3, 'Trimestral', 'a cada 3 meses'], [6, 'Semestral', 'a cada 6 meses'], [12, 'Anual', 'por ano']];
const matchesProduct = (purchase, iptv) => iptv
  ? purchase.productId === 'flixhome_1canal' || /^flix_home_canais_(trimestral|semestral|anual)$/.test(purchase.productId || '')
  : /^flixhome_\d+telas$/.test(purchase.productId || '');
const phasesOf = (offer) => offer?.pricingPhasesAndroid?.pricingPhaseList || [];
const keyOf = (plan) => `${plan.product_id}/${plan.base_plan_id}`;

// Planos vendidos pela Google Play. Preço, pagamento e cancelamento são todos dela.
export default function PlayPlans({ plans, onClose, onDone, children, iptv = false }) {
  const insets = useSafeAreaInsets();
  const { user, refreshUser } = useAuth();
  const periods = iptv ? IPTV_PERIODS : PERIODS;
  const [period, setPeriod] = useState(iptv ? (plans[0]?.duration_months || 1) : 'mensal');
  const [busy, setBusy] = useState('');

  const confirm = useCallback(async (purchase, finish) => {
    if (!purchase.purchaseToken || !matchesProduct(purchase, iptv)) return false;
    const { data } = await api.post('/payments/google/verify', { purchase_token: purchase.purchaseToken }, iptv ? { timeout: 60000 } : undefined);
    if (data.pending) { Alert.alert('Pagamento pendente', 'Assim que a Google Play confirmar, o acesso é liberado.'); return false; }
    if (!data.active) return false;
    await finish({ purchase, isConsumable: false }).catch(() => {});
    await refreshUser();
    return data.active;
  }, [iptv, refreshUser]);

  const [loaded, setLoaded] = useState(false);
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
    onError: () => setLoaded(true),
  });

  useEffect(() => {
    if (!iptv || connected || loaded) return;
    const timer = setTimeout(() => setLoaded(true), 10000);
    return () => clearTimeout(timer);
  }, [connected, iptv, loaded]);

  useEffect(() => {
    if (!connected) return;
    if (!plans.length) { setLoaded(true); return; }
    fetchProducts({ skus: [...new Set(plans.map(p => p.product_id))], type: 'subs' })
      .catch(() => {}).finally(() => setLoaded(true));
  }, [connected, plans]); // eslint-disable-line react-hooks/exhaustive-deps

  // Oferta de cada plano na loja (preço já na moeda da pessoa)
  const offerOf = (p) => {
    const offers = subscriptions.find(s => s.id === p.product_id)?.subscriptionOffers || [];
    return offers.find(o => {
      if (o.basePlanIdAndroid !== p.base_plan_id || !o.offerTokenAndroid) return false;
      if (!iptv) return true;
      const phases = phasesOf(o);
      return (!o.id || o.id === p.base_plan_id) && phases.length === 1 && phases[0].priceCurrencyCode === 'BRL'
        && Number(phases[0].priceAmountMicros) === p.price_cents * 10000;
    });
  };

  const trialOfferOf = (p) => {
    if (!p.auto_renewing) return null;
    const offers = subscriptions.find(s => s.id === p.product_id)?.subscriptionOffers || [];
    return offers.find(o => {
      const phases = phasesOf(o);
      return o.basePlanIdAndroid === p.base_plan_id && o.offerTokenAndroid && phases.length === 2
        && phases[0].priceAmountMicros === '0' && phases[0].billingCycleCount === 1
        && /^P[1-9]\d*[DWMY]$/.test(phases[0].billingPeriod)
        && phases[1].priceCurrencyCode === 'BRL' && Number(phases[1].priceAmountMicros) === p.price_cents * 10000;
    });
  };

  const buy = async (p, offer = offerOf(p)) => {
    if (!offer || busy) return;
    setBusy(keyOf(p));
    try {
      // quem já assina troca de plano em vez de pagar dois
      const owned = (await getAvailablePurchases()).find(x => matchesProduct(x, iptv));
      if (iptv && owned && (p.auto_renewing || owned.productId !== p.product_id || owned.currentPlanId !== p.base_plan_id)) {
        Alert.alert('Você já tem uma assinatura de canais', 'Gerencie a assinatura atual pela Google Play ou toque em Restaurar compra.');
        setBusy('');
        return;
      }
      await requestPurchase({
        type: 'subs',
        request: { google: {
          skus: [p.product_id],
          subscriptionOffers: [{ sku: p.product_id, offerToken: offer.offerTokenAndroid }],
          obfuscatedAccountId: String(user.id),
          ...(!iptv && owned ? { purchaseToken: owned.purchaseToken } : {}),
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

  const periodOf = (p) => iptv ? p.duration_months : (p.base_plan_id === 'trimestral5' ? 'trimestral' : p.base_plan_id);
  const shown = plans.filter(p => periodOf(p) === period && offerOf(p)).sort((a, b) => (
    iptv ? Number(a.includes_16_plus) - Number(b.includes_16_plus) : 0
  ) || a.max_streams - b.max_streams);
  const unit = periods.find(x => x[0] === period)?.[2];

  if (!iptv && loaded && !plans.some(offerOf)) return children;

  return (
    <View style={s.root}>
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: insets.top + 12, paddingBottom: insets.bottom + 32, gap: 12 }}>
        <TouchableOpacity accessibilityLabel="Fechar" onPress={onClose} style={s.close}><Ionicons name="close" size={22} color="#fff" /></TouchableOpacity>
        <Text style={s.title}>{iptv ? 'Assine os canais ao vivo' : 'Assine o Flix Home'}</Text>
        <View style={s.tabs}>
          {periods.filter(([key]) => !iptv || plans.some(p => periodOf(p) === key)).map(([key, label]) => (
            <TouchableOpacity key={key} style={[s.tab, period === key && s.tabOn]} onPress={() => setPeriod(key)}>
              <Text style={[s.tabTxt, period === key && { color: '#141317' }]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        {!loaded && <ActivityIndicator color="#C81D2C" style={{ marginTop: 30 }} />}
        {iptv && loaded && shown.length === 0 && <Text style={s.note}>{connected
          ? 'Nenhum plano disponível neste período pela Google Play.' : 'Não foi possível se conectar à Google Play.'}</Text>}
        {shown.map(p => {
          const trial = iptv ? trialOfferOf(p) : null;
          const price = offerOf(p).displayPrice;
          return (
          <View key={keyOf(p)} style={s.card}>
            <Text style={s.name}>
              {iptv && (p.includes_16_plus ? 'Com filmes 16+ · ' : 'Sem filmes 16+ · ')}
              {p.max_streams} {p.max_streams === 1 ? 'tela' : 'telas'}
            </Text>
            <Text style={s.price}>{price} <Text style={s.unit}>{iptv && !p.auto_renewing ? 'pré-pago' : unit}</Text></Text>
            {iptv && <Text style={s.note}>{p.auto_renewing ? 'Renovação automática. Cancele pela Google Play.' : `Acesso por ${p.duration_months} ${p.duration_months === 1 ? 'mês' : 'meses'}.`}</Text>}
            <TouchableOpacity style={s.btn} onPress={() => buy(p)} disabled={!!busy}>
              {busy === keyOf(p) ? <ActivityIndicator color="#fff" /> : <Text style={s.btnTxt}>Assinar</Text>}
            </TouchableOpacity>
            {trial && <TouchableOpacity style={s.link} onPress={() => buy(p, trial)} disabled={!!busy}>
              <Text style={s.linkTxt}>{trialLabel(phasesOf(trial)[0].billingPeriod)} grátis. Depois, {price} {unit}.</Text>
            </TouchableOpacity>}
          </View>
          );
        })}
        {loaded && <>
          {!iptv && <Text style={s.note}>A assinatura renova automaticamente no fim de cada período. Cancele quando quiser na Google Play.</Text>}
          {iptv && <Text style={s.note}>Acompanhe a ativação na aba IPTV após confirmar a compra.</Text>}
          <TouchableOpacity style={s.link} onPress={restore} disabled={!!busy || !connected}><Text style={s.linkTxt}>Restaurar compra</Text></TouchableOpacity>
          <TouchableOpacity style={s.link} onPress={() => Linking.openURL(MANAGE_URL)}><Text style={s.linkTxt}>Gerenciar assinatura</Text></TouchableOpacity>
        </>}
      </ScrollView>
    </View>
  );
}

function trialLabel(period) {
  const count = Number(period.slice(1, -1));
  const units = { D: ['dia', 'dias'], W: ['semana', 'semanas'], M: ['mês', 'meses'], Y: ['ano', 'anos'] };
  return `${count} ${units[period.at(-1)][count === 1 ? 0 : 1]}`;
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
