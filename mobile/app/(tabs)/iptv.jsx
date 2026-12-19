import { useEffect, useState, useCallback, useRef } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  ActivityIndicator, TextInput, RefreshControl, AppState, Modal, ScrollView, Platform,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Image } from 'react-native';
import api from '../../lib/api';
import { setQueue, iptvFav, isFavorite, streamUrl } from '../../lib/iptvStore';
import { useAuth } from '../../contexts/AuthContext';
import { billingAvailable } from '../../lib/billing';

const CACHE_KEY = 'iptv_categories_cache';
const playCheckout = Platform.OS === 'android' && billingAvailable;
const FAV = '__fav';
const RECENT = '__recent';
const SPECIAL = [
  { category_id: FAV, category_name: 'Favoritos', icon: 'star', color: '#FBBF24' },
  { category_id: RECENT, category_name: 'Vistos agora', icon: 'time', color: '#60A5FA' },
];
const isSpecial = (id) => id === FAV || id === RECENT;
let _memCache = null;

function Step({ state, title, sub }) {
  return (
    <View style={styles.step}>
      <View style={{ flex: 1 }}>
        <Text style={[styles.stepTitle, state === 'todo' && { color: '#8B8691' }]}>{title}</Text>
        {sub ? <Text style={styles.stepSub}>{sub}</Text> : null}
      </View>
      {state === 'done' ? <Ionicons name="checkmark" size={18} color="#4ADE80" />
        : state === 'doing' ? <ActivityIndicator size="small" color="#C81D2C" />
        : <Ionicons name="ellipse-outline" size={13} color="#8B8691" />}
    </View>
  );
}

export default function IptvScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [loadKey,     setLoadKey]     = useState(0);
  const [status,      setStatus]      = useState(_memCache ? 'active' : 'loading');
  const [pendingInfo, setPendingInfo] = useState(null);
  const [categories,  setCategories]  = useState(_memCache || []);
  const [search,      setSearch]      = useState('');
  const [refreshing,  setRefreshing]  = useState(false);

  const [trial, setTrial] = useState(null);
  const [expiresAt, setExpiresAt] = useState(null);
  const [trialBusy, setTrialBusy] = useState(false);
  const [trialErr, setTrialErr] = useState('');
  const { token } = useAuth();
  const [plansAvailableFor, setPlansAvailableFor] = useState(null);
  const showPlayPlans = playCheckout && !!token && plansAvailableFor === token;

  const appStateRef = useRef(AppState.currentState);
  const statusRef   = useRef(status);
  const [external, setExternal] = useState(null); // fornecedor próprio
  const providerRef = useRef(null);
  useEffect(() => { statusRef.current = status; }, [status]);

  const fetchCategories = useCallback(async (showRefresh = false) => {
    if (showRefresh) setRefreshing(true);
    try {
      const { data } = await api.get('/iptv/categories');
      const cats = Array.isArray(data) ? data : [];
      _memCache = cats;
      setCategories(cats);
      await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(cats));
    } catch {}
    if (showRefresh) setRefreshing(false);
  }, []);

  const checkStatus = useCallback(async () => {
    try {
      const { data } = await api.get('/iptv/status');
      setTrial(data.trial || null);
      setExpiresAt(data.expires_at || data.trial?.expires_at || null);
      setExternal(data.external || null);
      const provider = data.external ? `${data.external.server_url}|${data.external.username}` : '';
      const changed = providerRef.current !== null && providerRef.current !== provider;
      providerRef.current = provider;
      if (data.status === 'active' && (statusRef.current !== 'active' || changed)) {
        _memCache = null;
        chCache.current = {};
        setCatId(null);
        setChans([]);
        setStatus('loading');
        setCategories([]);
        setLoadKey(k => k + 1);
      } else if (data.status === 'pending') {
        setPendingInfo(data);
        if (statusRef.current !== 'pending') setStatus('pending');
      } else if (data.status === 'none' && statusRef.current !== 'none') {
        _memCache = null;
        await AsyncStorage.removeItem(CACHE_KEY);
        setStatus('none');
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (token) return;
    _memCache = null;
    AsyncStorage.removeItem(CACHE_KEY).catch(() => {});
    setCategories([]);
    setTrial(null);
    setExpiresAt(null);
    setStatus('none');
  }, [token]);

  // voltou de outra tela (ex.: cadastrou ou removeu o fornecedor próprio)
  useFocusEffect(useCallback(() => {
    if (!token) return;
    checkStatus();
    if (!playCheckout) return;

    let focused = true;
    api.get('/payments/google/iptv/config').then(({ data }) => {
      if (focused) setPlansAvailableFor(data.plans?.length > 0 ? token : null);
    }).catch(() => { if (focused) setPlansAvailableFor(null); });
    return () => { focused = false; };
  }, [token, checkStatus]));

  // Main load effect — re-runs on loadKey change
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (_memCache) {
        setCategories(_memCache);
        setStatus('active');
        // Background verify
        try {
          const { data } = await api.get('/iptv/status');
          if (cancelled) return;
          setTrial(data.trial || null);
          setExpiresAt(data.expires_at || data.trial?.expires_at || null);
          if (data.status !== 'active') {
            _memCache = null;
            await AsyncStorage.removeItem(CACHE_KEY);
            setStatus(data.status === 'pending' ? 'pending' : 'none');
            if (data.status === 'pending') setPendingInfo(data);
          } else {
            fetchCategories(false);
          }
        } catch {}
        return;
      }

      const cached = await AsyncStorage.getItem(CACHE_KEY);
      if (cancelled) return;
      if (cached) {
        try {
          _memCache = JSON.parse(cached);
          setCategories(_memCache);
          setStatus('active');
        } catch {}
      }

      try {
        const { data } = await api.get('/iptv/status');
        if (cancelled) return;
        setTrial(data.trial || null);
        setExpiresAt(data.expires_at || data.trial?.expires_at || null);
        if (data.status === 'active') {
          setStatus('active');
          fetchCategories(false);
        } else if (data.status === 'pending') {
          _memCache = null;
          setPendingInfo(data);
          setStatus('pending');
        } else {
          _memCache = null;
          await AsyncStorage.removeItem(CACHE_KEY);
          setStatus('none');
        }
      } catch {
        if (!cancelled && !cached) setStatus('none');
      }
    })();
    return () => { cancelled = true; };
  }, [loadKey]);

  // Poll every 30s when pending — auto-activate when admin turns it on
  useEffect(() => {
    if (status !== 'pending' && status !== 'none') return;
    const interval = setInterval(checkStatus, 30000);
    return () => clearInterval(interval);
  }, [status, checkStatus]);

  // AppState listener — check on app foreground
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (appStateRef.current.match(/inactive|background/) && nextState === 'active') {
        checkStatus();
      }
      appStateRef.current = nextState;
    });
    return () => sub.remove();
  }, [checkStatus]);

  const reload = useCallback(() => {
    _memCache = null;
    AsyncStorage.removeItem(CACHE_KEY);
    setStatus('loading');
    setCategories([]);
    setLoadKey(k => k + 1);
  }, []);

  // Quando o acesso vence, a tela volta para os planos.
  useEffect(() => {
    if (status !== 'active' || !expiresAt) return;
    let t;
    const schedule = () => {
      const remaining = Date.parse(expiresAt) - Date.now() + 2000;
      t = remaining > 86400000 ? setTimeout(schedule, 86400000) : setTimeout(checkStatus, Math.max(1000, remaining));
    };
    schedule();
    return () => clearTimeout(t);
  }, [status, expiresAt, checkStatus]);

  const startTrial = async () => {
    setTrialBusy(true); setTrialErr('');
    try { await api.post('/iptv/trial'); reload(); }
    catch (e) { setTrialErr(e.response?.data?.error || 'Não foi possível iniciar o teste agora.'); }
    setTrialBusy(false);
  };

  // Ao vivo: canais por categoria, favoritos e busca
  const [catId, setCatId] = useState(null);
  const [catModal, setCatModal] = useState(false);
  const [chans, setChans] = useState([]);
  const [chLoading, setChLoading] = useState(false);
  const [favs, setFavs] = useState([]);
  const [recents, setRecents] = useState([]);
  const [playing, setPlaying] = useState(null);
  const [toast, setToast] = useState('');
  const toastT = useRef(null);
  const chCache = useRef({});

  // relê ao voltar do player; a cópia do aparelho aparece na hora e a da conta chega depois
  const refreshFavs = useCallback(async () => {
    setFavs(await iptvFav.load());
    setRecents(await iptvFav.recent());
    iptvFav.sync().then(setFavs).catch(() => {});
  }, []);
  useFocusEffect(useCallback(() => { refreshFavs().catch(() => {}); }, [refreshFavs, token]));
  useEffect(() => () => clearTimeout(toastT.current), []);
  // quem tem favoritos já abre neles
  useEffect(() => {
    if (catId || !categories.length) return;
    iptvFav.load().catch(() => []).then(saved => setCatId(x => x || (saved.length ? FAV : categories[0].category_id)));
  }, [categories, catId]);
  useEffect(() => {
    if (!catId || isSpecial(catId)) return;
    if (chCache.current[catId]) { setChans(chCache.current[catId]); return; }
    let alive = true;
    setChLoading(true);
    api.get('/iptv/streams', { params: { category_id: catId } })
      .then(r => { const l = Array.isArray(r.data) ? r.data : []; chCache.current[catId] = l; if (alive) setChans(l); })
      .catch(() => { if (alive) setChans([]); })
      .finally(() => { if (alive) setChLoading(false); });
    return () => { alive = false; };
  }, [catId]);

  const toggleFav = async (ch) => {
    const { list, added, synced } = await iptvFav.toggle(ch);
    setFavs(list);
    synced.then(setFavs).catch(() => {});
    setToast(added ? `${ch.name} entrou nos favoritos` : `${ch.name} saiu dos favoritos`);
    clearTimeout(toastT.current);
    toastT.current = setTimeout(() => setToast(''), 2200);
  };
  const base = catId === FAV ? favs : catId === RECENT ? recents : chans;
  const shown = search.trim() ? base.filter(c => c.name?.toLowerCase().includes(search.toLowerCase())) : base;
  const curCat = [...SPECIAL, ...categories].find(c => c.category_id === catId);
  const countOf = (id) => (id === FAV ? favs.length : recents.length);

  const openChannel = async (item, index) => {
    setPlaying(item.stream_id);
    try {
      const url = await streamUrl(item.stream_id, 'm3u8');
      setQueue(shown, index);
      router.push({ pathname: '/iptv-player', params: { url, urlTs: url.replace('.m3u8', '.ts'), name: item.name, logo: item.stream_icon || '', id: String(item.stream_id), cat: curCat?.category_name || '' } });
    } catch {}
    setPlaying(null);
  };

  const filtered = search.trim()
    ? categories.filter(c => c.category_name?.toLowerCase().includes(search.toLowerCase()))
    : categories;

  if (status === 'loading') return (
    <View style={[styles.center, { paddingTop: insets.top }]}>
      <ActivityIndicator size="large" color="#C81D2C" />
    </View>
  );

  if (status === 'none') return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.stateRoot, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 32 }]}>
      <View style={styles.redBadge}><Text style={styles.redBadgeTxt}>SEM IPTV</Text></View>
      <Text style={styles.stateH1}>Canais ao vivo, 24h</Text>
      <Text style={styles.lead}>Esportes, notícias, filmes e infantis no mesmo app. Até 2 telas.</Text>
      <LinearGradient colors={['#2A4A80', '#16294A', '#0A0F1A']} style={styles.promo}>
        <Text style={styles.promoTitle}>IPTV ao vivo</Text>
        <Text style={styles.promoSub}>Mais de 60 mil conteúdos</Text>
      </LinearGradient>
      {trial?.used ? <Text style={styles.stateNote}>Seu teste grátis acabou.</Text> : null}
      {trialErr ? <Text style={[styles.stateNote, { color: '#F87171' }]}>{trialErr}</Text> : null}
      {trial?.available ? (
        <TouchableOpacity style={styles.bigBtn} onPress={startTrial} disabled={trialBusy} activeOpacity={0.9}>
          {trialBusy ? <ActivityIndicator color="#fff" /> : <Text style={styles.bigBtnTxt}>Testar grátis por {trial.hours} {trial.hours === 1 ? 'hora' : 'horas'}</Text>}
        </TouchableOpacity>
      ) : null}
      {!token ? (
        <TouchableOpacity style={styles.softBtn} onPress={() => router.push('/(auth)/login')} activeOpacity={0.9}>
          <Text style={styles.bigBtnTxt}>Entrar para usar o IPTV</Text>
        </TouchableOpacity>
      ) : null}
      {showPlayPlans && (
        <TouchableOpacity style={trial?.available ? styles.softBtn : styles.bigBtn} onPress={() => router.push('/iptv-plans')} activeOpacity={0.9}>
          <Text style={styles.bigBtnTxt}>Ver planos de canais</Text>
        </TouchableOpacity>
      )}
      <TouchableOpacity style={styles.ghostBtn} onPress={() => router.push('/iptv-fornecedor')} activeOpacity={0.9}>
        <Text style={styles.ghostTxt}>Já tenho IPTV de outro fornecedor</Text>
      </TouchableOpacity>
    </ScrollView>
  );

  if (status === 'pending') return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.stateRoot, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 32 }]}>
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', minHeight: 220, gap: 18 }}>
        <View style={styles.redBadge}><Text style={styles.redBadgeTxt}>AGUARDANDO ATIVAÇÃO</Text></View>
        <ActivityIndicator size={72} color="#C81D2C" />
        <Text style={styles.lead}>Pagamento recebido. Você recebe uma notificação quando o acesso estiver pronto.</Text>
      </View>
      <Step state="done" title="Pagamento confirmado" sub={pendingInfo?.ordered_at ? new Date(pendingInfo.ordered_at).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''} />
      <Step state="doing" title="Ativando" sub="Normalmente em até 30 min" />
      <Step state="todo" title="Pronto para assistir" />
      <TouchableOpacity style={styles.bigBtn} onPress={checkStatus} activeOpacity={0.9}><Text style={styles.bigBtnTxt}>Verificar agora</Text></TouchableOpacity>
      <TouchableOpacity style={styles.ghostBtn} onPress={() => router.push('/ajuda')}><Text style={styles.ghostTxt}>Falar com o suporte</Text></TouchableOpacity>
    </ScrollView>
  );

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.liveHead}>
        <Text style={styles.liveH1}>IPTV</Text>
        {external ? (
          <TouchableOpacity style={styles.activeBadge} onPress={() => router.push('/iptv-fornecedor')}>
            <Text style={styles.activeTxt}>Meu fornecedor · Editar</Text>
          </TouchableOpacity>
        ) : trial?.expires_at ? (
          <TouchableOpacity style={styles.activeBadge} disabled={!showPlayPlans}
            accessibilityLabel={showPlayPlans ? 'Ver planos de canais' : undefined} onPress={() => router.push('/iptv-plans')}>
            <Text style={styles.activeTxt}>
              Teste até {new Date(trial.expires_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}{showPlayPlans ? ' · Planos' : ''}
            </Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity style={styles.activeBadge} disabled={!showPlayPlans} onPress={() => router.push('/iptv-plans')}>
            <Text style={styles.activeTxt}>IPTV ativo{showPlayPlans ? ' · Planos' : ''}</Text>
          </TouchableOpacity>
        )}
      </View>

      <Text style={styles.label}>Buscar canal</Text>
      <View style={styles.searchBox}>
        <TextInput style={styles.searchInput} accessibilityLabel="Buscar canal" value={search} onChangeText={setSearch} />
        {search ? <TouchableOpacity accessibilityLabel="Limpar" onPress={() => setSearch('')}><Ionicons name="close-circle" size={18} color="#8B8691" /></TouchableOpacity> : null}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={styles.chipsRow}>
        {[
          ['Ao vivo', !isSpecial(catId), () => setCatId(categories[0]?.category_id || null)],
          ['Favoritos', catId === FAV, () => setCatId(FAV)],
          ['Vistos', catId === RECENT, () => setCatId(RECENT)],
          ['Filmes', false, () => router.push('/(tabs)/filmes')],
          ['Séries', false, () => router.push('/(tabs)/series')],
          ['Meu fornecedor', false, () => router.push('/iptv-fornecedor')],
        ].map(([label, on, go]) => (
          <TouchableOpacity key={label} accessibilityState={{ selected: on }} style={[styles.catChip, on && styles.catOn]} onPress={go} activeOpacity={0.8}>
            <Text style={[styles.catTxt, on && { color: '#111' }]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <TouchableOpacity style={styles.catPick} activeOpacity={0.85} onPress={() => setCatModal(true)} accessibilityRole="button" accessibilityHint="Abre a lista de categorias com mais canais">
        <Ionicons name="grid" size={20} color="#C81D2C" />
        <View style={{ flex: 1 }}>
          <Text style={styles.catPickK} numberOfLines={1}>{curCat?.category_name || 'Escolher categoria'}</Text>
          <Text style={styles.catPickV}>
            {categories.length > 1 ? `Tem mais canais! Toque para ver as ${categories.length} categorias` : 'Toque para ver mais canais'}
          </Text>
        </View>
        <View style={styles.catPickBtn}>
          <Text style={styles.catPickBtnTxt}>Ver mais</Text>
          <Ionicons name="caret-down" size={11} color="#fff" />
        </View>
      </TouchableOpacity>

      <Modal visible={catModal} animationType="slide" transparent onRequestClose={() => setCatModal(false)}>
        <View style={styles.cmOverlay}>
          <View style={styles.cmSheet}>
            <View style={styles.cmHead}>
              <Text style={styles.cmTitle}>Escolha a categoria</Text>
              <TouchableOpacity onPress={() => setCatModal(false)} style={styles.cmClose}><Ionicons name="close" size={22} color="#fff" /></TouchableOpacity>
            </View>
            <Text style={styles.cmHint}>Cada categoria tem canais diferentes. Toque em uma para ver o que tem dentro.</Text>
            <FlatList
              data={[...SPECIAL, ...categories]}
              keyExtractor={c => String(c.category_id)} numColumns={2}
              columnWrapperStyle={{ gap: 10 }} contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: 40 }}
              renderItem={({ item }) => {
                const special = isSpecial(item.category_id);
                const on = catId === item.category_id;
                return (
                  <TouchableOpacity style={[styles.cmCard, on && styles.cmCardOn, item.category_id === FAV && { borderColor: 'rgba(251,191,36,0.5)' }]} activeOpacity={0.85}
                    onPress={() => { setCatId(item.category_id); setCatModal(false); }}>
                    {special ? <Ionicons name={item.icon} size={18} color={item.color} /> : <Ionicons name="tv-outline" size={18} color={on ? '#C81D2C' : '#888'} />}
                    <Text style={[styles.cmTxt, on && { color: '#fff' }]} numberOfLines={2}>{item.category_name}</Text>
                    {special ? <Text style={styles.cmCount}>{countOf(item.category_id)}</Text> : null}
                  </TouchableOpacity>
                );
              }}
            />
          </View>
        </View>
      </Modal>

      <Text style={styles.count}>
        {chLoading ? 'Carregando canais…' : `${shown.length} ${shown.length === 1 ? 'canal' : 'canais'} · segure para favoritar`}
      </Text>

      {chLoading ? (
        <ActivityIndicator color="#C81D2C" style={{ marginTop: 30 }} />
      ) : shown.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.stateTitle}>{search ? 'Nenhum canal encontrado' : catId === FAV ? 'Nenhum favorito ainda' : catId === RECENT ? 'Nada visto ainda' : 'Nenhum canal encontrado'}</Text>
          <Text style={styles.sub}>{search ? 'Tente outro nome ou procure em outra categoria.' : catId === FAV ? 'Toque na estrela de um canal, ou segure nele, para ele aparecer aqui.' : catId === RECENT ? 'Os canais que você assistir aparecem aqui.' : 'Escolha outra categoria.'}</Text>
          {search ? <TouchableOpacity style={styles.ghostBtn2} onPress={() => setSearch('')}><Text style={styles.ghostTxt}>Limpar busca</Text></TouchableOpacity> : null}
        </View>
      ) : (
        <FlatList
          data={shown} keyExtractor={c => String(c.stream_id)}
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => fetchCategories(true)} tintColor="#C81D2C" colors={['#C81D2C']} />}
          renderItem={({ item, index }) => {
            const isFav = isFavorite(favs, item.stream_id);
            return (
              <TouchableOpacity style={styles.chRow} activeOpacity={0.8} onPress={() => openChannel(item, index)} onLongPress={() => toggleFav(item)} delayLongPress={350}>
                <View style={[styles.logoBox, playing === item.stream_id && { borderColor: '#C81D2C' }]}>
                  {item.stream_icon ? <Image source={{ uri: item.stream_icon }} style={{ width: 84, height: 46 }} resizeMode="contain" /> : <Text style={styles.logoTxt}>{(item.name || '?').slice(0, 5).toUpperCase()}</Text>}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.chName} numberOfLines={2}>{item.name}</Text>
                  <View style={styles.chLive}><View style={styles.liveDot} /><Text style={styles.chLiveTxt}>{playing === item.stream_id ? 'Abrindo…' : 'Ao vivo'}</Text></View>
                </View>
                <TouchableOpacity accessibilityLabel="Favorito" hitSlop={10} onPress={() => toggleFav(item)}><Ionicons name={isFav ? 'star' : 'star-outline'} size={20} color={isFav ? '#FBBF24' : '#8B8691'} /></TouchableOpacity>
              </TouchableOpacity>
            );
          }}
        />
      )}
      {toast ? <View style={styles.toast} pointerEvents="none"><Ionicons name="star" size={16} color="#FBBF24" /><Text style={styles.toastTxt} numberOfLines={1}>{toast}</Text></View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  toast:       { position: 'absolute', left: 24, right: 24, bottom: 96, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#2D2A33', borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12 },
  toastTxt:    { color: '#fff', fontWeight: '700', fontSize: 14, flexShrink: 1 },
  catPick: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 16, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 12, backgroundColor: '#1C1A20', borderWidth: 1, borderColor: 'rgba(200,29,44,0.55)' },
  catPickK: { color: '#fff', fontSize: 14, fontWeight: '800' },
  catPickV: { color: '#C9C5CE', fontSize: 12, marginTop: 2 },
  catPickBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 30, paddingHorizontal: 11, borderRadius: 999, backgroundColor: '#C81D2C' },
  catPickBtnTxt: { color: '#fff', fontSize: 12, fontWeight: '800' },
  cmHint: { color: '#A39FA9', fontSize: 13, lineHeight: 19, paddingHorizontal: 18 },
  cmOverlay:   { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' },
  cmSheet:     { maxHeight: '85%', backgroundColor: '#101010', borderTopLeftRadius: 22, borderTopRightRadius: 22 },
  cmHead:      { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 18, paddingBottom: 6 },
  cmTitle:     { color: '#fff', fontSize: 22, fontWeight: '900' },
  cmClose:     { width: 40, height: 40, borderRadius: 12, backgroundColor: '#222027', alignItems: 'center', justifyContent: 'center' },
  cmCard:      { flex: 1, minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: 14, backgroundColor: '#18161B', borderWidth: 1.5, borderColor: '#26232B' },
  cmCardOn:    { borderColor: '#C81D2C', backgroundColor: 'rgba(200,29,44,0.10)' },
  cmTxt:       { flex: 1, color: '#CFCFCF', fontSize: 15, fontWeight: '700' },
  cmCount:     { color: '#FBBF24', fontWeight: '800' },
  liveHead:    { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 },
  liveH1:      { color: '#fff', fontSize: 30, fontWeight: '900' },
  activeBadge: { backgroundColor: 'rgba(34,197,94,0.16)', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 },
  activeTxt:   { color: '#22C55E', fontWeight: '900', fontSize: 13 },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, height: 48, borderRadius: 12, backgroundColor: '#1C1A20', borderWidth: 1, borderColor: '#39353F', paddingHorizontal: 14 },
  searchInput: { flex: 1, color: '#fff', fontSize: 16, padding: 0 },
  chipsRow: { paddingHorizontal: 16, paddingVertical: 14, gap: 8 },
  catChip: { height: 34, paddingHorizontal: 15, borderRadius: 999, borderWidth: 1, borderColor: '#39353F', justifyContent: 'center' },
  catOn: { backgroundColor: '#fff', borderColor: '#fff' },
  catTxt: { color: '#E5E5E5', fontWeight: '600', fontSize: 13 },
  count: { color: '#8B8691', fontSize: 12, paddingHorizontal: 16, marginTop: 10 },
  logoBox: { width: 112, height: 64, borderRadius: 10, borderWidth: 1, borderColor: '#222027', backgroundColor: '#222027', alignItems: 'center', justifyContent: 'center' },
  logoTxt:     { color: '#fff', fontWeight: '900', fontSize: 12 },
  chName: { color: '#fff', fontSize: 13.5, fontWeight: '800' },
  chLive: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  liveDot:     { width: 7, height: 7, borderRadius: 4, backgroundColor: '#F87171' },
  chLiveTxt: { color: '#8B8691', fontSize: 12 },
  emptyBox:    { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 32, paddingBottom: 60 },
  ghostBtn2:   { height: 46, paddingHorizontal: 24, borderRadius: 12, borderWidth: 1, borderColor: '#39353F', alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  stateRoot: { flexGrow: 1, paddingHorizontal: 20, gap: 12 },
  stateH1: { color: '#fff', fontSize: 28, fontWeight: '900' },
  stateTitle: { color: '#fff', fontSize: 18, fontWeight: '800', textAlign: 'center' },
  bigBtn: { height: 48, borderRadius: 999, backgroundColor: '#C81D2C', alignItems: 'center', justifyContent: 'center' },
  bigBtnTxt: { color: '#fff', fontSize: 15, fontWeight: '800' },
  ghostBtn: { height: 48, borderRadius: 999, borderWidth: 1, borderColor: '#5A5560', alignItems: 'center', justifyContent: 'center' },
  ghostTxt:    { color: '#fff', fontWeight: '700', fontSize: 15 },
  container:   { flex: 1, backgroundColor: '#0F0E11' },
  center:      { flex: 1, backgroundColor: '#0F0E11', alignItems: 'center', justifyContent: 'center', gap: 14, padding: 32 },
  sub: { color: '#8B8691', fontSize: 13, textAlign: 'center', lineHeight: 20 },
  label: { color: '#8B8691', fontSize: 12.5, marginHorizontal: 16, marginBottom: 6 },
  chRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 7 },
  redBadge: { alignSelf: 'flex-start', backgroundColor: '#C81D2C', borderRadius: 6, paddingHorizontal: 9, paddingVertical: 4 },
  redBadgeTxt: { color: '#fff', fontSize: 11, fontWeight: '900' },
  lead: { color: '#8B8691', fontSize: 14, lineHeight: 21 },
  stateNote: { color: '#A39FA9', fontSize: 13, textAlign: 'center' },
  promo: { height: 260, borderRadius: 16, padding: 16, justifyContent: 'flex-end' },
  promoTitle: { color: '#fff', fontSize: 30, fontWeight: '900' },
  promoSub: { color: 'rgba(255,255,255,0.85)', fontSize: 12.5, marginTop: 4 },
  softBtn: { height: 48, borderRadius: 999, backgroundColor: '#26232B', alignItems: 'center', justifyContent: 'center' },
  step: { flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12, backgroundColor: '#1C1A20' },
  stepTitle: { color: '#fff', fontSize: 14, fontWeight: '800' },
  stepSub: { color: '#8B8691', fontSize: 12, marginTop: 1 },
});
