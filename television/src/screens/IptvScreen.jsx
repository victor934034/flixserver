import React, { useEffect, useState, useCallback, useRef } from 'react';
import { View, Text, StyleSheet, Pressable, FlatList, ActivityIndicator, Dimensions, Image, BackHandler } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import api from '../lib/api';
import { iptvFav, isFavorite } from '../lib/iptvFav';
import { useTvKeys } from '../lib/tvKeys';

const { width: W, height: H } = Dimensions.get('window');
const S = Math.min(W / 1920, H / 1080);
const r = v => Math.max(1, Math.round(v * S));
const ACCENT = '#C81D2C';
const COLS = 4;
const FAV = '__fav';
const RECENT = '__recent';
const CARD_H = r(196);
const GAP = r(18);
const PAGE = COLS * 3;
const SPECIAL = { [FAV]: '★ ', [RECENT]: '↺ ' };
const COLORS = ['#1F4D32', '#7A2E14', '#2A4A7A', '#4A2A5A', '#2F6F85', '#4F7A1F', '#3F3F46', '#7A5A1F'];
const colorOf = (n) => COLORS[[...String(n || '')].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];

let _statusCache = null;
let _catCache = null;
const _chCache = {};

function TVPressable({ children, style, onPress, onLongPress, onFocus, onBlur, hasTVPreferredFocus, nativeID }) {
  return (
    <Pressable focusable nativeID={nativeID} hasTVPreferredFocus={hasTVPreferredFocus} onFocus={onFocus} onBlur={onBlur} onPress={onPress} onLongPress={onLongPress} delayLongPress={450} style={style}>
      {children}
    </Pressable>
  );
}

function Btn({ label, red, onPress, preferred }) {
  const [foc, setFoc] = useState(false);
  return (
    <TVPressable hasTVPreferredFocus={preferred} onFocus={() => setFoc(true)} onBlur={() => setFoc(false)} onPress={onPress}
      style={[s.btn, red && s.btnRed, foc && s.btnFoc]}>
      <Text style={s.btnTxt}>{label}</Text>
    </TVPressable>
  );
}

function CatRow({ item, count, active, grab, onFocus, onPress }) {
  const [foc, setFoc] = useState(false);
  return (
    <TVPressable hasTVPreferredFocus={grab} onFocus={() => { setFoc(true); onFocus(); }} onBlur={() => setFoc(false)} onPress={onPress} style={[s.cat, active && s.catOn, foc && s.catFoc]}>
      <Text style={[s.catTxt, active && { color: '#111', fontWeight: '800' }]} numberOfLines={1}>{SPECIAL[item.category_id] || ''}{item.category_name}</Text>
      <Text style={s.catCount}>{count}</Text>
    </TVPressable>
  );
}

function ChannelCard({ ch, fav, grab, opening, onFocus, onPress, onToggleFav }) {
  const [foc, setFoc] = useState(false);
  return (
    <TVPressable nativeID={`tvlong:${ch.stream_id}`} hasTVPreferredFocus={grab} onFocus={() => { setFoc(true); onFocus(); }} onBlur={() => setFoc(false)}
      onPress={onPress} onLongPress={onToggleFav} style={[s.ch, foc && s.chFoc]}>
      <View style={s.chTop}>
        <View style={[s.logo, { backgroundColor: colorOf(ch.name) }]}>
          {ch.stream_icon ? <Image source={{ uri: ch.stream_icon }} style={{ width: r(76), height: r(44) }} resizeMode="contain" /> : <Text style={s.logoTxt}>{String(ch.name || '?').slice(0, 5).toUpperCase()}</Text>}
        </View>
        <Text style={[s.star, fav && { color: '#FBBF24' }]}>{fav ? '★' : '☆'}</Text>
      </View>
      <Text style={s.chName} numberOfLines={1}>{ch.name}</Text>
      <Text style={s.chLive}>{opening ? 'ABRINDO…' : 'AO VIVO'}</Text>
    </TVPressable>
  );
}

export default function IptvScreen({ navigation }) {
  const [status, setStatus] = useState(_statusCache || 'loading');
  const [cats, setCats] = useState(_catCache || []);
  const [catId, setCatId] = useState(null);
  const [chans, setChans] = useState([]);
  const [loadingCh, setLoadingCh] = useState(false);
  const [favs, setFavs] = useState([]);
  const [recents, setRecents] = useState([]);
  const [grab, setGrab] = useState(null);     // item que deve receber o foco: 'cat:<id>' ou 'ch:<id>'
  const [toast, setToast] = useState('');
  const [opening, setOpening] = useState(null);
  const [trial, setTrial] = useState(null);
  const [trialBusy, setTrialBusy] = useState(false);
  const [trialErr, setTrialErr] = useState('');
  const [loadKey, setLoadKey] = useState(0);

  const focused = useRef({ area: 'side', id: null });
  const gridRef = useRef(null);
  const catTimer = useRef(null);
  const toastTimer = useRef(null);
  const opened = useRef(false);
  const view = useRef({ shown: [], cur: {} });

  // favoritos e vistos: primeiro a cópia do aparelho, depois o que está na conta
  const refreshFavs = useCallback(async () => {
    setFavs(await iptvFav.load());
    setRecents(await iptvFav.recent());
    iptvFav.sync().then(setFavs).catch(() => {});
  }, []);
  useEffect(() => { refreshFavs().catch(() => {}); return () => { clearTimeout(catTimer.current); clearTimeout(toastTimer.current); }; }, [refreshFavs]);

  useEffect(() => {
    (async () => {
      try {
        const { data } = await api.get('/iptv/status');
        _statusCache = data.status;
        setStatus(data.status);
        setTrial(data.trial || null);
        if (data.status !== 'active') _catCache = null;
        if (data.status === 'active') {
          if (!_catCache) { const res = await api.get('/iptv/categories'); _catCache = Array.isArray(res.data) ? res.data : []; }
          setCats(_catCache);
          // quem tem favoritos já abre neles
          const saved = await iptvFav.load().catch(() => []);
          setCatId(x => x || (saved.length ? FAV : _catCache[0]?.category_id || FAV));
        }
      } catch { if (!_catCache) setStatus('none'); }
    })();
  }, [loadKey]);

  // Quando o teste vence, a tela volta sozinha para os planos
  useEffect(() => {
    if (status !== 'active' || !trial?.expires_at) return undefined;
    const t = setTimeout(() => setLoadKey(k => k + 1), Math.max(1000, Date.parse(trial.expires_at) - Date.now() + 2000));
    return () => clearTimeout(t);
  }, [status, trial?.expires_at]);

  const startTrial = async () => {
    if (trialBusy) return;
    setTrialBusy(true); setTrialErr('');
    try { await api.post('/iptv/trial'); setLoadKey(k => k + 1); }
    catch (e) { setTrialErr(e.response?.data?.error || 'Não foi possível iniciar o teste agora.'); }
    setTrialBusy(false);
  };

  useEffect(() => {
    if (!catId || SPECIAL[catId]) return;
    if (_chCache[catId]) { setChans(_chCache[catId]); return; }
    let alive = true;
    setLoadingCh(true);
    api.get('/iptv/streams', { params: { category_id: catId } })
      .then(r => { const l = Array.isArray(r.data) ? r.data : []; _chCache[catId] = l; if (alive) setChans(l); })
      .catch(() => { if (alive) setChans([]); })
      .finally(() => { if (alive) setLoadingCh(false); });
    return () => { alive = false; };
  }, [catId]);

  const list = [{ category_id: FAV, category_name: 'Favoritos' }, { category_id: RECENT, category_name: 'Vistos agora' }, ...cats];
  const cur = list.find(c => c.category_id === catId) || list[2] || list[0];
  const shown = cur.category_id === FAV ? favs : cur.category_id === RECENT ? recents : chans;
  view.current = { shown, cur };

  const focusItem = (key) => { setGrab(null); setTimeout(() => setGrab(key), 30); };
  const focusChannel = (index) => {
    const ch = view.current.shown[index];
    if (!ch) return;
    try { gridRef.current?.scrollToOffset({ offset: Math.max(0, Math.floor(index / COLS) - 1) * (CARD_H + GAP), animated: false }); } catch {}
    setTimeout(() => focusItem(`ch:${ch.stream_id}`), 60);
  };

  // passar o controle pela lista não pede os canais de cada categoria no caminho
  const onCatFocus = (id) => {
    focused.current = { area: 'side', id };
    setGrab(null);
    clearTimeout(catTimer.current);
    catTimer.current = setTimeout(() => setCatId(id), 250);
  };

  const say = (text) => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 2500);
  };

  const toggleFav = async (ch) => {
    const { shown: items, cur: category } = view.current;
    const at = items.findIndex(c => String(c.stream_id) === String(ch.stream_id));
    const { list: next, added, synced } = await iptvFav.toggle(ch);
    setFavs(next);
    synced.then(setFavs).catch(() => {});
    say(added ? `★ ${ch.name} entrou nos favoritos` : `${ch.name} saiu dos favoritos`);
    // o canal tirado dos favoritos some da grade: o foco vai para o vizinho
    if (!added && category.category_id === FAV) {
      const near = next[Math.min(at, next.length - 1)];
      if (!near) focused.current = { area: 'side', id: FAV };
      focusItem(near ? `ch:${near.stream_id}` : `cat:${FAV}`);
    }
  };

  const openChannel = useCallback(async (ch, idx) => {
    if (opening) return;
    setOpening(ch.stream_id);
    try {
      const { data } = await api.get(`/iptv/stream-url/${ch.stream_id}`, { params: { fmt: 'm3u8' } });
      const base = Math.max(0, (idx || 0) - 150);
      const channels = view.current.shown.slice(base, base + 300).map(c => ({ stream_id: c.stream_id, name: c.name, stream_icon: c.stream_icon }));
      opened.current = true;
      navigation.navigate('Player', { url: data.url, title: ch.name, tracks: { dubbing: data.url }, subtitles: {}, contentMeta: null, live: { list: channels, index: (idx || 0) - base, base, cat: view.current.cur.category_name } });
    } catch { say('Não foi possível abrir o canal.'); }
    setOpening(null);
  }, [opening, navigation]);

  // na volta do player o foco cai no último canal assistido, mesmo que tenha trocado lá dentro
  useEffect(() => navigation.addListener('focus', async () => {
    if (!opened.current) return;
    opened.current = false;
    await refreshFavs().catch(() => {});
    const last = (await iptvFav.recent())[0];
    setTimeout(() => {
      const index = view.current.shown.findIndex(c => String(c.stream_id) === String(last?.stream_id));
      focusChannel(index >= 0 ? index : 0);
    }, 80);
  }), [navigation, refreshFavs]);

  // Voltar na grade leva para a categoria; só na lista de categorias é que sai da tela
  useEffect(() => {
    const h = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!navigation.isFocused() || focused.current.area !== 'grid') return false;
      const id = view.current.cur.category_id;
      focused.current = { area: 'side', id };
      focusItem(`cat:${id}`);
      return true;
    });
    return () => h.remove();
  }, [navigation]);

  useTvKeys((key, target) => {
    if (!navigation.isFocused() || focused.current.area !== 'grid') return;
    const items = view.current.shown;
    const index = items.findIndex(c => String(c.stream_id) === String(focused.current.id));
    if (index < 0) return;
    if (key === 'longOk') { if (target === `tvlong:${items[index].stream_id}`) toggleFav(items[index]); }
    else if (key === 'menu' || key === 'favorite') toggleFav(items[index]);
    // Canal +/- pula três linhas de uma vez
    else if (key === 'channelUp') focusChannel(Math.max(0, index - PAGE));
    else if (key === 'channelDown') focusChannel(Math.min(items.length - 1, index + PAGE));
  });

  const goBack = () => navigation.goBack();

  if (status === 'loading') return <View style={s.center}><ActivityIndicator color={ACCENT} size="large" /></View>;

  if (status === 'none') return (
    <View style={s.center}>
      <View style={s.tile}><Ionicons name="tv-outline" size={r(64)} color={ACCENT} /></View>
      <Text style={s.bigTitle}>Canais ao vivo, 24h</Text>
      <Text style={s.sub}>Esportes, notícias, filmes e infantis no mesmo app. Até 2 telas.</Text>
      {trial?.used ? <Text style={s.sub}>Seu teste grátis de 4 horas acabou. Assine para continuar assistindo.</Text> : null}
      {trialErr ? <Text style={[s.sub, { color: '#F87171' }]}>{trialErr}</Text> : null}
      <View style={s.row}>
        {trial?.available ? <Btn red preferred label={trialBusy ? 'Criando seu acesso…' : `Testar grátis por ${trial.hours} horas`} onPress={startTrial} /> : null}
        <Btn red={!trial?.available} preferred={!trial?.available} label="Ver planos IPTV" onPress={() => navigation.navigate('Subscription', { tab: 'iptv' })} />
        <Btn label="Voltar" onPress={goBack} />
      </View>
      <Text style={[s.sub, { marginTop: r(24) }]}>Já tem IPTV de outro fornecedor? Cadastre pelo celular ou pelo site, na aba IPTV, com esta mesma conta.</Text>
    </View>
  );

  if (status === 'pending') return (
    <View style={s.center}>
      <Text style={s.kicker}>AGUARDANDO ATIVAÇÃO</Text>
      <Text style={s.bigTitle}>Estamos ligando seu acesso</Text>
      <Text style={s.sub}>Pagamento recebido. Normalmente leva até 30 minutos.</Text>
      <View style={s.timeline}>
        <Text style={[s.tl, { color: '#4ADE80' }]}>✓  Pagamento confirmado</Text>
        <Text style={[s.tl, { color: '#FBBF24' }]}>◔  Ativando</Text>
        <Text style={[s.tl, { color: '#777' }]}>○  Pronto para assistir</Text>
      </View>
      <Btn preferred label="Voltar ao início" onPress={goBack} />
    </View>
  );

  return (
    <View style={s.root}>
      <View style={s.side}>
        <Text style={s.logoMark}><Text style={{ color: '#fff' }}>FLIX</Text><Text style={{ color: '#FF7A85' }}>HOME</Text></Text>
        <FlatList data={list} keyExtractor={c => String(c.category_id)} showsVerticalScrollIndicator={false} removeClippedSubviews={false}
          extraData={`${grab}|${cur.category_id}|${favs.length}|${recents.length}`}
          renderItem={({ item }) => (
            <CatRow item={item} active={item.category_id === cur.category_id} grab={grab === `cat:${item.category_id}`}
              count={item.category_id === FAV ? favs.length : item.category_id === RECENT ? recents.length : (_chCache[item.category_id]?.length ?? '')}
              onFocus={() => onCatFocus(item.category_id)}
              onPress={() => { clearTimeout(catTimer.current); setCatId(item.category_id); setTimeout(() => focusChannel(0), 120); }} />
          )} />
      </View>
      <View style={s.main}>
        <View style={s.head}>
          <Text style={s.h1} numberOfLines={1}>{cur.category_name}</Text>
          <Text style={s.hint}>{trial?.expires_at ? `Teste grátis até ${new Date(trial.expires_at).toTimeString().slice(0, 5)} · ` : ''}{loadingCh ? 'Carregando…' : `${shown.length} ${shown.length === 1 ? 'canal' : 'canais'}`}</Text>
        </View>
        {!loadingCh && shown.length === 0 ? (
          <Text style={s.empty}>{cur.category_id === FAV ? 'Nenhum favorito ainda. Entre numa categoria e segure OK em um canal.' : cur.category_id === RECENT ? 'Os canais que você assistir aparecem aqui.' : 'Nenhum canal nesta categoria.'}</Text>
        ) : (
          <FlatList key={cur.category_id} ref={gridRef} data={shown} numColumns={COLS} keyExtractor={c => String(c.stream_id)} columnWrapperStyle={{ gap: GAP }}
            style={{ flex: 1 }} removeClippedSubviews={false} windowSize={9} extraData={`${grab}|${favs.length}|${opening}`}
            getItemLayout={(_, row) => ({ length: CARD_H + GAP, offset: row * (CARD_H + GAP), index: row })}
            contentContainerStyle={{ gap: GAP, paddingBottom: r(60), paddingHorizontal: r(12), paddingTop: r(12) }} showsVerticalScrollIndicator={false}
            renderItem={({ item, index }) => (
              <View style={{ width: `${100 / COLS - 1.4}%` }}>
                <ChannelCard ch={item} fav={isFavorite(favs, item.stream_id)} opening={opening === item.stream_id} grab={grab === `ch:${item.stream_id}`}
                  onFocus={() => { focused.current = { area: 'grid', id: item.stream_id }; setGrab(null); }}
                  onPress={() => openChannel(item, index)} onToggleFav={() => toggleFav(item)} />
              </View>
            )} />
        )}
        <Text style={s.legend}>OK assistir  ·  Segure OK ou ☰ Menu favorita  ·  Voltar vai para as categorias  ·  Canal +/− pula a página</Text>
        {toast ? <View style={s.toast} pointerEvents="none"><Text style={s.toastTxt} numberOfLines={1}>{toast}</Text></View> : null}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, backgroundColor: '#0F0E11', alignItems: 'center', justifyContent: 'center', paddingHorizontal: r(120), gap: r(14) },
  tile: { width: r(130), height: r(130), borderRadius: r(32), backgroundColor: '#222027', alignItems: 'center', justifyContent: 'center', marginBottom: r(10) },
  kicker: { color: '#FBBF24', fontSize: r(22), fontWeight: '900', letterSpacing: r(8) },
  bigTitle: { color: '#fff', fontSize: r(56), fontWeight: '900', textAlign: 'center' },
  sub: { color: '#A3A3A3', fontSize: r(28), textAlign: 'center', marginBottom: r(20) },
  timeline: { backgroundColor: '#18161B', borderRadius: r(20), padding: r(30), gap: r(10), marginBottom: r(24), borderWidth: 1, borderColor: '#222027' },
  tl: { fontSize: r(28), fontWeight: '800' },
  row: { flexDirection: 'row', gap: r(20) },
  btn: { paddingHorizontal: r(40), paddingVertical: r(18), borderRadius: 999, backgroundColor: '#26232B', borderWidth: 3, borderColor: 'transparent' },
  btnRed: { backgroundColor: ACCENT },
  btnFoc: { borderColor: '#fff', transform: [{ scale: 1.06 }] },
  btnTxt: { color: '#fff', fontSize: r(26), fontWeight: '800' },
  root: { flex: 1, flexDirection: 'row', backgroundColor: '#0F0E11' },
  side: { width: r(320), backgroundColor: '#121115', paddingTop: r(40), paddingHorizontal: r(24), borderRightWidth: 1, borderRightColor: '#1C1A20' },
  logoMark: { color: ACCENT, fontSize: r(22), fontWeight: '900', letterSpacing: r(16), marginBottom: r(30) },
  cat: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: r(16), paddingVertical: r(14), borderRadius: 999, marginBottom: r(6), borderWidth: 3, borderColor: 'transparent' },
  catOn: { backgroundColor: '#fff' },
  catFoc: { borderColor: ACCENT, transform: [{ scale: 1.03 }] },
  catTxt: { color: '#A3A3A3', fontSize: r(26), fontWeight: '600', flex: 1 },
  catCount: { color: '#777', fontSize: r(22), marginLeft: r(8) },
  main: { flex: 1, paddingTop: r(40), paddingHorizontal: r(40) },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: r(18) },
  h1: { color: '#fff', fontSize: r(52), fontWeight: '900', flexShrink: 1, marginRight: r(20) },
  legend: { color: '#8A8A8A', fontSize: r(22), paddingVertical: r(16) },
  toast: { position: 'absolute', alignSelf: 'center', bottom: r(80), backgroundColor: '#2D2A33', borderRadius: r(14), borderWidth: 2, borderColor: '#FBBF24', paddingHorizontal: r(34), paddingVertical: r(18) },
  toastTxt: { color: '#fff', fontSize: r(28), fontWeight: '800' },
  hint: { color: '#A3A3A3', fontSize: r(24) },
  empty: { flex: 1, color: '#888', fontSize: r(28), marginTop: r(40) },
  ch: { padding: r(20), borderRadius: r(18), backgroundColor: '#18161B', height: CARD_H, borderWidth: 3, borderColor: 'transparent' },
  chFoc: { backgroundColor: '#2D2A33', borderColor: '#fff', transform: [{ scale: 1.06 }], zIndex: 5 },
  chTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: r(14) },
  logo: { minWidth: r(76), height: r(50), borderRadius: r(10), alignItems: 'center', justifyContent: 'center', paddingHorizontal: r(8), overflow: 'hidden' },
  logoTxt: { color: '#fff', fontWeight: '900', fontSize: r(20) },
  star: { color: '#666', fontSize: r(30) },
  chName: { color: '#fff', fontSize: r(28), fontWeight: '800' },
  chLive: { color: '#F87171', fontSize: r(22), fontWeight: '900', marginTop: r(6) },
});
