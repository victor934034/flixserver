import { useEffect, useState, useCallback, useRef } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ScrollView,
  ActivityIndicator, Alert, Linking, BackHandler, AppState,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import PlanPicker, { brl, priceOf } from '../components/PlanPicker';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter, useLocalSearchParams } from 'expo-router';
import { useAuth } from '../contexts/AuthContext';
import api from '../lib/api';

const ACCENT = '#C81D2C';

const TABS = [
  { key: 'streaming', label: 'Filmes & Séries', icon: 'film-outline' },
  { key: 'iptv',      label: 'Com IPTV',        icon: 'tv-outline' },
];

export default function SubscriptionScreen() {
  const insets = useSafeAreaInsets();
  const { logout, refreshUser } = useAuth();
  const router = useRouter();
  const params = useLocalSearchParams();

  const [tab,         setTab]         = useState(params?.tab === 'iptv' ? 1 : 0);
  const [basicPlans,  setBasicPlans]  = useState([]);
  const [iptvPlans,   setIptvPlans]   = useState([]);
  const [loading,     setLoading]     = useState(true);
  const [loadError,   setLoadError]   = useState('');
  const [subscribing, setSubscribing] = useState('');
  const [checking,    setChecking]    = useState(false);
  const [trial, setTrial] = useState(null);
  const [trialBusy, setTrialBusy] = useState(false);
  const [iptv, setIptv] = useState(null);
  const appState = useRef(AppState.currentState);
  const focused = useRef(false);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
      return () => {
        focused.current = false;
        sub.remove();
      };
    }, [])
  );

  // Teste de IPTV: reconsulta sempre que a tela volta a aparecer
  useFocusEffect(useCallback(() => {
    api.get('/iptv/status').then(r => setIptv(r.data)).catch(() => {});
  }, []));

  // Check subscription bypass
  useEffect(() => {
    api.get('/settings').then(({ data }) => {
      if (focused.current && data.subscription_enabled !== 'true') router.replace('/profile-select');
    }).catch(() => {});
  }, []);

  // Detect return from browser after payment
  useEffect(() => {
    const sub = AppState.addEventListener('change', async (nextState) => {
      const returned = /inactive|background/.test(appState.current) && nextState === 'active';
      appState.current = nextState;
      if (returned && focused.current) {
        setChecking(true);
        try {
          const { data: settings } = await api.get('/settings');
          if (settings?.subscription_enabled !== 'true') {
            if (focused.current) router.replace('/profile-select');
            return;
          }
          await refreshUser();
          const { data: me } = await api.get('/auth/me');
          const hasValid = me?.plan && me?.plan_expires_at && new Date(me.plan_expires_at).getTime() > Date.now();
          if (focused.current && hasValid) router.replace('/profile-select');
        } catch {}
        finally { setChecking(false); }
      }
    });
    return () => sub.remove();
  }, []);

  // Polling every 30s
  useEffect(() => {
    const interval = setInterval(async () => {
      if (!focused.current) return;
      try {
        const { data: settings } = await api.get('/settings');
        if (settings?.subscription_enabled !== 'true') {
          if (focused.current) router.replace('/profile-select');
          return;
        }
        const { data: me } = await api.get('/auth/me');
        const hasValid = me?.plan && me?.plan_expires_at && new Date(me.plan_expires_at).getTime() > Date.now();
        if (focused.current && hasValid) router.replace('/profile-select');
      } catch {}
    }, 30000);
    return () => clearInterval(interval);
  }, []);

  const loadPlans = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [basicRes, iptvRes] = await Promise.allSettled([
        api.get('/payments/plans').then(r => r.data || []),
        api.get('/iptv/plans').then(r => r.data || []),
      ]);
      const basic = basicRes.status === 'fulfilled' ? basicRes.value : [];
      const iptv  = iptvRes.status === 'fulfilled'  ? iptvRes.value  : [];
      setBasicPlans(basic.filter(p => !p.includes_iptv));
      // IPTV tab: dedicated iptv plans, or combo plans from basic
      setIptvPlans(iptv.length > 0 ? iptv : basic.filter(p => p.includes_iptv));
    } catch (e) {
      setLoadError(e.message || 'Erro ao carregar planos');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadPlans(); }, []);
  useEffect(() => { api.get('/payments/trial').then(r => setTrial(r.data)).catch(() => {}); }, []);

  const startTrial = async () => {
    setTrialBusy(true);
    try {
      await api.post('/payments/trial/start');
      await refreshUser();
      router.replace('/profile-select');
    } catch (e) {
      Alert.alert('Teste grátis', e.response?.data?.error || 'Não foi possível ativar o teste grátis.');
    } finally { setTrialBusy(false); }
  };

  const plans = tab === 0 ? basicPlans : iptvPlans;

  const [selected, setSelected] = useState(null);
  useEffect(() => {
    // seleciona o plano em destaque (ou o primeiro) ao carregar/trocar de aba
    const list = tab === 0 ? basicPlans : iptvPlans;
    if (list.length && !list.find(p => p.id === selected)) setSelected((list.find(p => p.highlight) || list[0]).id);
  }, [tab, basicPlans, iptvPlans]);

  const goCheckout = () => {
    if (!selected) return;
    router.push({ pathname: '/checkout', params: { kind: tab === 1 ? 'iptv' : 'plan', plan_id: selected } });
  };

  const selPlan = plans.find(p => p.id === selected);
  const selPrice = selPlan ? priceOf(selPlan) : 0;
  const subtitleOf = (p) => [
    p.max_streams ? `${p.max_streams} tela${p.max_streams > 1 ? 's' : ''}` : null,
    tab === 1 ? 'canais ao vivo + app' : (p.max_streams >= 2 ? 'assistir juntos' : 'catálogo completo'),
  ].filter(Boolean).join(' · ');

  return (
    <View style={styles.container}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 20, paddingBottom: insets.bottom + 32 }} showsVerticalScrollIndicator={false}>
        <View style={styles.topRow}>
          <Text style={styles.logo}><Text style={{ color: '#fff' }}>FLIX</Text><Text style={{ color: '#FF7A85' }}>HOME</Text></Text>
          <TouchableOpacity accessibilityLabel="Sair" onPress={logout} style={styles.circleBtn} hitSlop={8}><Ionicons name="log-out-outline" size={20} color="#fff" /></TouchableOpacity>
        </View>
        <Text style={styles.h1}>Assista sem limites.</Text>
        <Text style={styles.lead}>Escolha o plano ideal para você e sua família.</Text>

        {trial?.available && (
          <TouchableOpacity style={styles.trialCard} onPress={startTrial} disabled={trialBusy} activeOpacity={0.85}>
            <View style={{ flex: 1 }}>
              <Text style={styles.trialTitle}>Teste grátis por {trial.days} dias</Text>
              <Text style={styles.trialSub}>Sem cartão. Acesso completo ao catálogo.</Text>
            </View>
            {trialBusy ? <ActivityIndicator color="#fff" /> : <Text style={styles.trialGo}>Começar ›</Text>}
          </TouchableOpacity>
        )}

        {(iptv?.trial?.available || iptv?.status === 'active') && (
          <TouchableOpacity accessibilityRole="button" style={styles.iptvBtn} onPress={() => router.push('/(tabs)/iptv')}>
            <Ionicons name="play-circle-outline" size={19} color="#4ADE80" />
            <Text style={styles.tvLinkText}>{iptv.status === 'active' ? 'Assistir IPTV ao vivo' : `Testar IPTV grátis por ${iptv.trial.hours} ${iptv.trial.hours === 1 ? 'hora' : 'horas'}`}</Text>
          </TouchableOpacity>
        )}

        <View style={styles.seg}>
          {TABS.map((t, i) => (
            <TouchableOpacity key={t.key} style={[styles.segBtn, tab === i && styles.segOn]} onPress={() => setTab(i)} activeOpacity={0.85}>
              <Text style={[styles.segTxt, tab === i && { color: '#141317' }]}>{i === 1 ? 'Com IPTV' : t.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {checking && (
          <View style={styles.checking}><ActivityIndicator color={ACCENT} size="small" /><Text style={styles.checkingTxt}>Verificando pagamento...</Text></View>
        )}

        {loading ? (
          <ActivityIndicator color={ACCENT} size="large" style={{ marginTop: 48 }} />
        ) : loadError ? (
          <View style={styles.errorBox}>
            <Ionicons name="alert-circle-outline" size={32} color={ACCENT} />
            <Text style={styles.errorTitle}>Erro ao carregar planos</Text>
            <Text style={styles.errorMsg}>{loadError}</Text>
            <TouchableOpacity style={styles.retryBtn} onPress={loadPlans}><Text style={styles.retryText}>Tentar novamente</Text></TouchableOpacity>
          </View>
        ) : plans.length === 0 ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorTitle}>{tab === 1 ? 'Nenhum plano IPTV disponível' : 'Nenhum plano disponível'}</Text>
            <Text style={styles.errorMsg}>Entre em contato com o administrador.</Text>
          </View>
        ) : (
          <View style={{ marginTop: 16 }}>
            {tab === 1 && (
              <View style={[styles.bundle, { marginTop: 0, marginBottom: 14 }]}>
                <Ionicons name="gift-outline" size={20} color="#4ADE80" />
                <Text style={styles.bundleTxt}>Inclui a assinatura do app (filmes e séries) pelo mesmo período, sem pagar a mais.</Text>
              </View>
            )}
            {tab === 1 && (
              <View style={[styles.bundle, { marginTop: 0, marginBottom: 14 }]}>
                <Ionicons name="film-outline" size={20} color="#4ADE80" />
                <Text style={styles.bundleTxt}>Com o IPTV você tem mais de 60 mil filmes, séries e canais ao vivo.</Text>
              </View>
            )}
            {tab === 1 && (
              <View style={[styles.bundle, { marginTop: 0, marginBottom: 14 }]}>
                <Ionicons name="people-outline" size={20} color="#4ADE80" />
                <Text style={styles.bundleTxt}>Convide 3 amigos que assinem o IPTV e ganhe 1 mês grátis (Perfil → Indique um amigo).</Text>
              </View>
            )}
            <PlanPicker key={tab} plans={plans} selected={selected} onSelect={(p) => p && setSelected(p.id)} subtitleOf={subtitleOf} />
          </View>
        )}
        {!loading && !loadError && plans.length > 0 && (
          <TouchableOpacity style={[styles.ctaBtn, !selected && { opacity: 0.5 }]} disabled={!selected} onPress={goCheckout} activeOpacity={0.9}>
            <Text style={styles.ctaTxt}>Continuar para pagamento{selPlan ? ` · ${brl(selPrice)}` : ''}</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity accessibilityRole="button" style={styles.tvLink} onPress={() => router.push('/autorizar-tv')}>
          <Text style={styles.tvLinkText}>Autorizar TV</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0F0E11' },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  circleBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#1C1A20', alignItems: 'center', justifyContent: 'center' },
  tvLink: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', marginTop: 8 },
  tvLinkText: { color: '#FF7A85', fontSize: 15, fontWeight: '800' },
  logo: { fontWeight: '900', letterSpacing: 1, fontSize: 19 },
  h1: { color: '#fff', fontSize: 28, fontWeight: '900', marginTop: 12 },
  lead: { color: '#8B8691', fontSize: 14, marginTop: 10 },
  bundle: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14, padding: 12, borderRadius: 14, backgroundColor: 'rgba(34,197,94,0.10)', borderWidth: 1, borderColor: 'rgba(34,197,94,0.35)' },
  bundleTxt: { flex: 1, color: '#D1FAE5', fontSize: 13.5, lineHeight: 18, fontWeight: '600' },
  trialCard: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 14, borderRadius: 12, padding: 14, backgroundColor: '#1C1A20' },
  trialTitle: { color: '#fff', fontSize: 14, fontWeight: '800' },
  trialSub: { color: '#8B8691', fontSize: 12, marginTop: 2 },
  seg: { flexDirection: 'row', gap: 8, marginTop: 14 },
  segBtn: { height: 34, paddingHorizontal: 15, borderRadius: 999, borderWidth: 1, borderColor: '#39353F', justifyContent: 'center' },
  segOn: { backgroundColor: '#fff', borderColor: '#fff' },
  segTxt: { color: '#E5E5E5', fontWeight: '600', fontSize: 13 },
  checking: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#18161B', paddingVertical: 10, borderRadius: 10, marginTop: 12 },
  checkingTxt: { color: '#aaa', fontSize: 13 },
  errorBox: { alignItems: 'center', padding: 32, gap: 10 },
  errorTitle: { color: '#fff', fontSize: 16, fontWeight: '700', textAlign: 'center' },
  errorMsg: { color: '#888', fontSize: 13, textAlign: 'center', lineHeight: 18 },
  retryBtn: { backgroundColor: ACCENT, paddingHorizontal: 24, paddingVertical: 10, borderRadius: 999, marginTop: 4 },
  retryText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  ctaBtn: { height: 48, borderRadius: 999, backgroundColor: ACCENT, alignItems: 'center', justifyContent: 'center', marginTop: 14 },
  ctaTxt: { color: '#fff', fontSize: 15, fontWeight: '800' },
  trialGo: { color: '#C9C5CE', fontSize: 14, fontWeight: '700' },
  iptvBtn: { height: 44, borderRadius: 999, borderWidth: 1, borderColor: '#5A5560', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 12 },
});
