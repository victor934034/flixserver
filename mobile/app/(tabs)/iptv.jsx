import { useEffect, useState, useCallback, useRef } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  ActivityIndicator, TextInput, RefreshControl, AppState, Modal,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'react-native';
import api from '../../lib/api';
import { setQueue, iptvFav, isFavorite, streamUrl } from '../../lib/iptvStore';
import { useAuth } from '../../contexts/AuthContext';

const CACHE_KEY = 'iptv_categories_cache';
const FAV = '__fav';
const RECENT = '__recent';
const SPECIAL = [
  { category_id: FAV, category_name: 'Favoritos', icon: 'star', color: '#FBBF24' },
  { category_id: RECENT, category_name: 'Vistos agora', icon: 'time', color: '#60A5FA' },
];
const isSpecial = (id) => id === FAV || id === RECENT;
let _memCache = null;

function TLItem({ state, title, sub, last }) {
  const color = state === 'done' ? '#22C55E' : state === 'doing' ? '#FBBF24' : '#555';
  return (
    <View style={{ flexDirection: 'row', gap: 14 }}>
      <View style={{ alignItems: 'center' }}>
        <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: color, backgroundColor: state === 'done' ? '#22C55E' : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
          {state === 'done' && <Ionicons name="checkmark" size={14} color="#0a0a0a" />}
        </View>
        {!last && <View style={{ width: 2, flex: 1, minHeight: 26, backgroundColor: state === 'done' ? '#22C55E' : '#333' }} />}
      </View>
      <View style={{ paddingBottom: last ? 0 : 14 }}>
        <Text style={{ color: state === 'todo' ? '#888' : state === 'doing' ? '#FBBF24' : '#fff', fontWeight: '800', fontSize: 15 }}>{title}</Text>
        {sub ? <Text style={{ color: '#888', fontSize: 12.5, marginTop: 2 }}>{sub}</Text> : null}
      </View>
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
  useFocusEffect(useCallback(() => { if (token) checkStatus(); }, [token, checkStatus]));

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
      <ActivityIndicator size="large" color="#E50914" />
    </View>
  );

  if (status === 'none') return (
    <View style={[styles.stateRoot, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 90 }]}>
      <Text style={styles.stateKicker}>SEM IPTV</Text>
      <Text style={styles.stateH1}>IPTV ao vivo</Text>
      <View style={styles.stateMid}>
        <View style={styles.tile}><Ionicons name="tv-outline" size={44} color="#E50914" /></View>
        <Text style={styles.stateTitle}>Canais ao vivo, 24h</Text>
        <Text style={styles.sub}>Esportes, notícias, filmes e infantis no mesmo app. Até 2 telas.</Text>
      </View>
      {trial?.used ? <Text style={[styles.sub, { color: '#A3A3A3', marginBottom: 12 }]}>Seu teste grátis acabou. Assine para continuar assistindo.</Text> : null}
      {trialErr ? <Text style={[styles.sub, { color: '#F87171', marginBottom: 12 }]}>{trialErr}</Text> : null}
      {trial?.available ? (
        <TouchableOpacity style={styles.bigBtn} onPress={startTrial} disabled={trialBusy} activeOpacity={0.9}>
          {trialBusy ? <ActivityIndicator color="#fff" /> : <Text style={styles.bigBtnTxt}>Testar grátis por {trial.hours} {trial.hours === 1 ? 'hora' : 'horas'}</Text>}
        </TouchableOpacity>
      ) : null}
      {!token ? (
        <TouchableOpacity style={styles.ghostBtn} onPress={() => router.push('/(auth)/login')} activeOpacity={0.9}>
          <Text style={styles.bigBtnTxt}>Entrar para usar o IPTV</Text>
        </TouchableOpacity>
      ) : null}
      <TouchableOpacity style={trial?.available ? styles.ghostBtn : styles.bigBtn} onPress={() => router.push('/iptv-plans')} activeOpacity={0.9}>
        <Text style={styles.bigBtnTxt}>Ver planos a partir de R$ 11,90</Text>
        <Text style={{ color: '#fff', fontSize: 12, opacity: 0.85, marginTop: 2 }}>Mais de 60 mil conteúdos</Text>
      </TouchableOpacity>
      <TouchableOpacity style={styles.ghostBtn} onPress={() => router.push('/iptv-fornecedor')} activeOpacity={0.9}>
        <Text style={styles.ghostTxt}>Já tenho IPTV de outro fornecedor</Text>
      </TouchableOpacity>
    </View>
  );

  if (status === 'pending') return (
    <View style={[styles.stateRoot, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 90 }]}>
      <Text style={styles.stateKicker}>AGUARDANDO ATIVAÇÃO</Text>
      <View style={styles.pendHead}>
        <Text style={styles.stateH1}>{pendingInfo?.plan_name || 'IPTV'}</Text>
        <View style={styles.pendBadge}><Text style={styles.pendTxt}>Pendente</Text></View>
      </View>
      <Text style={[styles.sub, { textAlign: 'left', marginTop: 8 }]}>Pagamento recebido. Estamos ligando seu acesso — você recebe uma notificação quando estiver pronto.</Text>
      <View style={styles.timeline}>
        <TLItem state="done" title="Pagamento confirmado" sub={pendingInfo?.ordered_at ? new Date(pendingInfo.ordered_at).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''} />
        <TLItem state="doing" title="Ativando" sub="Normalmente em até 30 min" />
        <TLItem state="todo" title="Pronto para assistir" last />
      </View>
      <View style={{ flex: 1 }} />
      <TouchableOpacity style={styles.bigBtn} onPress={checkStatus} activeOpacity={0.9}><Text style={styles.bigBtnTxt}>Verificar agora</Text></TouchableOpacity>
      <TouchableOpacity style={styles.ghostBtn} onPress={() => router.push('/ajuda')}><Text style={styles.ghostTxt}>Falar com o suporte</Text></TouchableOpacity>
    </View>
  );

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.liveHead}>
        <Text style={styles.liveH1}>Ao vivo</Text>
        {external ? (
          <TouchableOpacity style={styles.activeBadge} onPress={() => router.push('/iptv-fornecedor')}>
            <Text style={styles.activeTxt}>Meu fornecedor · Editar</Text>
          </TouchableOpacity>
        ) : trial?.expires_at ? (
          <TouchableOpacity style={styles.activeBadge} onPress={() => router.push('/iptv-plans')}>
            <Text style={styles.activeTxt}>Teste até {new Date(trial.expires_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} · Assinar</Text>
          </TouchableOpacity>
        ) : <View style={styles.activeBadge}><Text style={styles.activeTxt}>IPTV ativo</Text></View>}
      </View>

      <View style={styles.searchBox}>
        <Ionicons name="search" size={18} color="#888" />
        <TextInput style={styles.searchInput} placeholder="Buscar canal" placeholderTextColor="#666" value={search} onChangeText={setSearch} />
        {search ? <TouchableOpacity onPress={() => setSearch('')}><Ionicons name="close-circle" size={18} color="#888" /></TouchableOpacity> : null}
      </View>

      <TouchableOpacity style={styles.catPick} activeOpacity={0.85} onPress={() => setCatModal(true)}>
        <View style={styles.catPickIcon}><Ionicons name="grid-outline" size={20} color="#fff" /></View>
        <View style={{ flex: 1 }}>
          <Text style={styles.catPickK}>CATEGORIA</Text>
          <Text style={styles.catPickV} numberOfLines={1}>{curCat?.category_name || 'Escolher categoria'}</Text>
        </View>
        <Text style={styles.catPickN}>{categories.length} categorias</Text>
        <Ionicons name="chevron-down" size={18} color="#A3A3A3" />
      </TouchableOpacity>

      <Modal visible={catModal} animationType="slide" transparent onRequestClose={() => setCatModal(false)}>
        <View style={styles.cmOverlay}>
          <View style={styles.cmSheet}>
            <View style={styles.cmHead}>
              <Text style={styles.cmTitle}>Escolha a categoria</Text>
              <TouchableOpacity onPress={() => setCatModal(false)} style={styles.cmClose}><Ionicons name="close" size={22} color="#fff" /></TouchableOpacity>
            </View>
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
                    {special ? <Ionicons name={item.icon} size={18} color={item.color} /> : <Ionicons name="tv-outline" size={18} color={on ? '#E50914' : '#888'} />}
                    <Text style={[styles.cmTxt, on && { color: '#fff' }]} numberOfLines={2}>{item.category_name}</Text>
                    {special ? <Text style={styles.cmCount}>{countOf(item.category_id)}</Text> : null}
                  </TouchableOpacity>
                );
              }}
            />
          </View>
        </View>
      </Modal>

      <View>
        <FlatList
          horizontal showsHorizontalScrollIndicator={false} data={[...SPECIAL, ...categories]}
          keyExtractor={c => String(c.category_id)} contentContainerStyle={styles.chipsRow} style={{ flexGrow: 0 }}
          renderItem={({ item }) => {
            const fav = item.category_id === FAV;
            const on = catId === item.category_id;
            return (
              <TouchableOpacity activeOpacity={0.8} onPress={() => setCatId(item.category_id)}
                style={[styles.catChip, fav && styles.catFav, on && styles.catOn]}>
                {item.icon && <Ionicons name={item.icon} size={15} color={on ? '#111' : item.color} />}
                <Text style={[styles.catTxt, fav && !on && { color: '#FBBF24' }, on && { color: '#111' }]} numberOfLines={1}>{item.category_name}</Text>
              </TouchableOpacity>
            );
          }}
        />
      </View>

      <Text style={styles.count}>
        {chLoading ? 'Carregando canais…' : `${shown.length} ${shown.length === 1 ? 'canal' : 'canais'}${curCat ? ` em ${curCat.category_name}` : ''} · segure para favoritar`}
      </Text>

      {chLoading ? (
        <View style={styles.grid2}>
          {[0, 1, 2, 3, 4, 5].map(i => <View key={i} style={[styles.chCard, { height: 128, opacity: 0.5 }]} />)}
        </View>
      ) : shown.length === 0 ? (
        <View style={styles.emptyBox}>
          <View style={styles.tile}><Ionicons name={catId === FAV ? 'star-outline' : catId === RECENT ? 'time-outline' : 'search'} size={30} color="#888" /></View>
          <Text style={styles.stateTitle}>{search ? 'Nenhum canal encontrado' : catId === FAV ? 'Nenhum favorito ainda' : catId === RECENT ? 'Nada visto ainda' : 'Nenhum canal encontrado'}</Text>
          <Text style={styles.sub}>{search ? 'Tente outro nome ou procure em todas as categorias.' : catId === FAV ? 'Toque na ★ de um canal, ou segure nele, para ele aparecer aqui.' : catId === RECENT ? 'Os canais que você assistir aparecem aqui.' : 'Escolha outra categoria.'}</Text>
          {search ? <TouchableOpacity style={styles.ghostBtn2} onPress={() => setSearch('')}><Text style={styles.ghostTxt}>Limpar busca</Text></TouchableOpacity> : null}
        </View>
      ) : (
        <FlatList
          data={shown} numColumns={2} keyExtractor={c => String(c.stream_id)}
          columnWrapperStyle={{ gap: 12 }} contentContainerStyle={{ padding: 16, paddingBottom: 24, gap: 12 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => fetchCategories(true)} tintColor="#E50914" colors={['#E50914']} />}
          renderItem={({ item, index }) => {
            const isFav = isFavorite(favs, item.stream_id);
            return (
              <TouchableOpacity style={[styles.chCard, playing === item.stream_id && { borderColor: '#E50914' }]} activeOpacity={0.85} onPress={() => openChannel(item, index)} onLongPress={() => toggleFav(item)} delayLongPress={350}>
                <View style={styles.chTop}>
                  <View style={styles.logoBox}>
                    {item.stream_icon ? <Image source={{ uri: item.stream_icon }} style={{ width: 44, height: 30 }} resizeMode="contain" /> : <Text style={styles.logoTxt}>{(item.name || '?').slice(0, 5).toUpperCase()}</Text>}
                  </View>
                  <TouchableOpacity hitSlop={10} onPress={() => toggleFav(item)}><Ionicons name={isFav ? 'star' : 'star-outline'} size={22} color={isFav ? '#FBBF24' : '#888'} /></TouchableOpacity>
                </View>
                <Text style={styles.chName} numberOfLines={2}>{item.name}</Text>
                <View style={styles.chLive}><View style={styles.liveDot} /><Text style={styles.chLiveTxt} numberOfLines={1}>{playing === item.stream_id ? 'Abrindo…' : 'Ao vivo'}</Text></View>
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
  toast:       { position: 'absolute', left: 24, right: 24, bottom: 96, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#262626', borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12 },
  toastTxt:    { color: '#fff', fontWeight: '700', fontSize: 14, flexShrink: 1 },
  catPick:     { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 16, marginTop: 12, padding: 12, borderRadius: 14, backgroundColor: '#141414', borderWidth: 1, borderColor: '#262626' },
  catPickIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: '#E50914', alignItems: 'center', justifyContent: 'center' },
  catPickK:    { color: '#888', fontSize: 11, fontWeight: '800', letterSpacing: 1.5 },
  catPickV:    { color: '#fff', fontSize: 17, fontWeight: '800', marginTop: 1 },
  catPickN:    { color: '#777', fontSize: 12 },
  cmOverlay:   { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' },
  cmSheet:     { maxHeight: '85%', backgroundColor: '#101010', borderTopLeftRadius: 22, borderTopRightRadius: 22 },
  cmHead:      { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 18, paddingBottom: 6 },
  cmTitle:     { color: '#fff', fontSize: 22, fontWeight: '900' },
  cmClose:     { width: 40, height: 40, borderRadius: 12, backgroundColor: '#1F1F1F', alignItems: 'center', justifyContent: 'center' },
  cmCard:      { flex: 1, minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: 14, backgroundColor: '#161616', borderWidth: 1.5, borderColor: '#222' },
  cmCardOn:    { borderColor: '#E50914', backgroundColor: 'rgba(229,9,20,0.10)' },
  cmTxt:       { flex: 1, color: '#CFCFCF', fontSize: 15, fontWeight: '700' },
  cmCount:     { color: '#FBBF24', fontWeight: '800' },
  liveHead:    { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 },
  liveH1:      { color: '#fff', fontSize: 30, fontWeight: '900' },
  activeBadge: { backgroundColor: 'rgba(34,197,94,0.16)', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 },
  activeTxt:   { color: '#22C55E', fontWeight: '900', fontSize: 13 },
  searchBox:   { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, height: 50, borderRadius: 14, backgroundColor: '#141414', borderWidth: 1, borderColor: '#262626', paddingHorizontal: 14 },
  searchInput: { flex: 1, color: '#fff', fontSize: 16, padding: 0 },
  chipsRow:    { paddingHorizontal: 16, paddingVertical: 14, gap: 8 },
  catChip:     { flexDirection: 'row', alignItems: 'center', gap: 6, height: 42, paddingHorizontal: 18, borderRadius: 999, borderWidth: 1, borderColor: '#333', backgroundColor: 'transparent' },
  catFav:      { borderColor: 'rgba(251,191,36,0.5)', backgroundColor: 'rgba(251,191,36,0.08)' },
  catOn:       { backgroundColor: '#E5E5E5', borderColor: '#E5E5E5' },
  catTxt:      { color: '#E5E5E5', fontWeight: '700', fontSize: 15, maxWidth: 160 },
  count:       { color: '#A3A3A3', fontSize: 14, paddingHorizontal: 16, marginBottom: 2 },
  grid2:       { flexDirection: 'row', flexWrap: 'wrap', gap: 12, padding: 16 },
  chCard:      { flex: 1, minWidth: '45%', backgroundColor: '#141414', borderRadius: 16, padding: 14, gap: 10, borderWidth: 2, borderColor: '#1F1F1F' },
  chTop:       { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  logoBox:     { minWidth: 56, height: 40, borderRadius: 8, backgroundColor: '#1F3A2A', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  logoTxt:     { color: '#fff', fontWeight: '900', fontSize: 12 },
  chName:      { color: '#fff', fontSize: 17, fontWeight: '800', minHeight: 44 },
  chLive:      { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveDot:     { width: 7, height: 7, borderRadius: 4, backgroundColor: '#F87171' },
  chLiveTxt:   { color: '#A3A3A3', fontSize: 13, flex: 1 },
  emptyBox:    { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 32, paddingBottom: 60 },
  ghostBtn2:   { height: 46, paddingHorizontal: 24, borderRadius: 12, borderWidth: 1, borderColor: '#333', alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  stateRoot:   { flex: 1, backgroundColor: '#0A0A0A', paddingHorizontal: 16 },
  stateKicker: { color: '#888', fontSize: 12, fontWeight: '800', letterSpacing: 2 },
  stateH1:     { color: '#fff', fontSize: 30, fontWeight: '900', marginTop: 4 },
  stateMid:    { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 },
  tile:        { width: 96, height: 96, borderRadius: 24, backgroundColor: '#1F1F1F', alignItems: 'center', justifyContent: 'center' },
  stateTitle:  { color: '#fff', fontSize: 22, fontWeight: '800', textAlign: 'center' },
  bigBtn:      { height: 56, borderRadius: 14, backgroundColor: '#E50914', alignItems: 'center', justifyContent: 'center' },
  bigBtnTxt:   { color: '#fff', fontSize: 17, fontWeight: '800' },
  ghostBtn:    { height: 52, borderRadius: 14, borderWidth: 1, borderColor: '#333', alignItems: 'center', justifyContent: 'center', marginTop: 10 },
  ghostTxt:    { color: '#fff', fontWeight: '700', fontSize: 15 },
  pendHead:    { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pendBadge:   { backgroundColor: 'rgba(251,191,36,0.16)', borderRadius: 6, paddingHorizontal: 10, paddingVertical: 4 },
  pendTxt:     { color: '#FBBF24', fontWeight: '900', fontSize: 11 },
  timeline:    { marginTop: 22, backgroundColor: '#141414', borderRadius: 16, padding: 18, borderWidth: 1, borderColor: '#1F1F1F' },
  container:   { flex: 1, backgroundColor: '#0a0a0a' },
  center:      { flex: 1, backgroundColor: '#0a0a0a', alignItems: 'center', justifyContent: 'center', gap: 14, padding: 32 },
  icon:        { fontSize: 52, marginBottom: 4 },
  title:       { color: '#fff', fontSize: 20, fontWeight: '800', textAlign: 'center' },
  pendingPlan: { color: '#E50914', fontWeight: '700', fontSize: 14 },
  sub:         { color: '#555', fontSize: 13, textAlign: 'center', lineHeight: 20 },
  btn:         { backgroundColor: '#E50914', paddingHorizontal: 24, paddingVertical: 12, borderRadius: 10, marginTop: 4 },
  btnText:     { color: '#fff', fontWeight: '700', fontSize: 14 },
  header:      { paddingHorizontal: 16, paddingVertical: 12 },
  headerTitle: { color: '#fff', fontSize: 20, fontWeight: '800' },
  headerSub:   { color: '#555', fontSize: 12, marginTop: 2 },
  search:      { backgroundColor: '#141414', color: '#fff', padding: 11, marginHorizontal: 12, marginBottom: 8, borderRadius: 10, borderWidth: 1, borderColor: '#222', fontSize: 14 },
  grid:        { paddingHorizontal: 8, paddingBottom: 16, gap: 8 },
  card:        { flex: 1, margin: 4, backgroundColor: '#141414', borderRadius: 10, padding: 14, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#1e1e1e', minHeight: 60 },
  cardName:    { flex: 1, color: '#fff', fontSize: 13, fontWeight: '600' },
  cardArrow:   { color: '#444', fontSize: 18, marginLeft: 6 },
  empty:       { color: '#333', textAlign: 'center', fontSize: 14, marginTop: 40 },
});
