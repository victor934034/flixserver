import { useState, useRef, useEffect, useCallback } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, StatusBar, Image, Animated, PanResponder,
  FlatList, ActivityIndicator, Dimensions, ScrollView,
} from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useEvent } from 'expo';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as ScreenOrientation from 'expo-screen-orientation';
import * as KeepAwake from 'expo-keep-awake';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { iptvQueue, setQueue, streamUrl, iptvFav, isFavorite } from '../lib/iptvStore';
import api from '../lib/api';
import { useVideoZoom, fitLabel } from '../lib/videoZoom';
import { ZoomPanel, ZoomToast } from '../components/VideoZoom';
import { makeSafeCastHooks } from '../lib/castSafe';
import useSmoothExit from '../lib/smoothExit';

// Chromecast: o módulo nativo só existe em build (não no Expo Go) — sem ele o botão some e o player segue normal.
const isExpoGo = require('expo-constants').default?.executionEnvironment === 'storeClient';
let CastButton = () => null;
let CastState = {};
let endCastSession = async () => {};
let useCastDevice = () => null;
let useCastState = () => null;
let useRemoteMediaClient = () => null;
if (!isExpoGo) {
  try {
    const cast = require('react-native-google-cast');
    CastButton = cast.CastButton;
    CastState = cast.CastState;
    // encerra e para o vídeo na TV
    endCastSession = () => cast.default.getSessionManager().endCurrentSession(true);
    ({ useCastDevice } = makeSafeCastHooks(cast));
    useCastState = cast.useCastState;
    useRemoteMediaClient = cast.useRemoteMediaClient;
  } catch {}
}

const ACCENT = '#C81D2C';
const DRAWER_TABS = [['list', 'Lista'], ['fav', '★ Favoritos'], ['recent', 'Vistos']];
const ROW_H = 58;

// Player de canal ao vivo (design): barra superior com AO VIVO, troca de canal por swipe ↑↓,
// gaveta de canais e tela de erro com "Tentar outro servidor"
export default function IptvPlayerScreen() {
  const { url, urlTs, name, logo, cat, id } = useLocalSearchParams();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [cur, setCur] = useState({ id: id || iptvQueue.list[iptvQueue.index]?.stream_id, name: String(name || ''), logo: String(logo || ''), url: String(url || ''), urlTs: String(urlTs || ''), index: iptvQueue.index });
  const [attempt, setAttempt] = useState(0); // 0 m3u8, 1 ts, 2 pelo servidor (HTTPS)
  const [failed, setFailed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);
  const Z = useVideoZoom();
  const lastTapRef = useRef(0);
  const [hint, setHint] = useState(null); // { name, num, dir }

  // ─── Favoritos, vistos agora e canal anterior ───
  const [favs, setFavs] = useState([]);
  const [recents, setRecents] = useState([]);
  const [tab, setTab] = useState('list');
  const [previous, setPrevious] = useState(null); // { list, index, name }
  const channelOf = (c) => ({ stream_id: c.id, name: c.name, stream_icon: c.logo });
  useEffect(() => {
    iptvFav.load().then(setFavs).catch(() => {});
    if (cur.id != null) iptvFav.addRecent(channelOf(cur)).then(setRecents).catch(() => {});
  }, []);
  const toggleFav = async (ch) => {
    if (ch?.stream_id == null) return;
    const { list, synced } = await iptvFav.toggle(ch);
    setFavs(list);
    synced.then(setFavs).catch(() => {});
    schedHide();
  };

  // ─── Chromecast: a TV busca o canal sozinha (só o endereço sai do celular) ───
  const castClient = useRemoteMediaClient();
  const castState = useCastState();
  const castDevice = useCastDevice();
  const isCasting = castState === CastState.CONNECTED && !!castClient;
  const [castErr, setCastErr] = useState(null);
  const wasCasting = useRef(false);
  const curRef = useRef(null);

  curRef.current = cur;

  const player = useVideoPlayer({ uri: cur.url }, p => {
    // buffer maior pra ao vivo: evita "carregando" a cada micro-travada da rede
    try { p.bufferOptions = { preferredForwardBufferDuration: 20, minBufferForPlayback: 2, waitsToMinimizeStalling: true }; } catch {}
    p.play();
  });
  const playedOnce = useRef(false);
  const { isPlaying = false } = useEvent(player, 'playingChange', { isPlaying: false });
  const { status = 'idle', error: playerErr = null } = useEvent(player, 'statusChange', { status: 'idle' });
  const [errLog, setErrLog] = useState([]); // motivo real de cada tentativa (diagnóstico)
  useEffect(() => { if (status === 'readyToPlay') playedOnce.current = true; }, [status]);
  // 1ª abertura: tela de carregando. Depois de já ter tocado, travadas viram só um aviso discreto.
  const isBuffering = (status === 'idle' || status === 'loading') && !playedOnce.current;
  const rebuffering = (status === 'loading') && playedOnce.current;
  const isError = status === 'error';

  // Manda o canal (ou troca de canal) para a TV. O endereço passa pelo servidor (HTTPS + CORS), que o Chromecast exige.
  const sendToCast = useCallback(async (client, ch) => {
    try {
      setCastErr(null);
      const sid = ch.stream_id != null ? ch.stream_id : (iptvQueue.list[ch.index] || {}).stream_id;
      if (sid == null) throw new Error('canal sem id');
      const { data } = await api.get(`/iptv/cast-url/${sid}`);
      await client.loadMedia({
        mediaInfo: {
          contentUrl: data.url,
          contentType: 'application/x-mpegURL',
          streamType: 'live',
          metadata: { type: 'generic', title: String(ch.name || ''), images: ch.logo ? [{ url: String(ch.logo) }] : [] },
        },
        autoplay: true,
      });
    } catch {
      setCastErr('Não foi possível transmitir este canal. Confira se a TV está na mesma rede e tente de novo.');
    }
  }, []);

  // Ao conectar: pausa o canal no celular (senão toca nos dois) e manda pra TV. Ao desconectar: volta a tocar aqui.
  useEffect(() => {
    if (isCasting && !wasCasting.current) {
      wasCasting.current = true;
      try { player.pause(); } catch {}
      sendToCast(castClient, curRef.current);
    } else if (!isCasting && wasCasting.current) {
      wasCasting.current = false;
      setCastErr(null);
      try { player.play(); } catch {}
    }
  }, [isCasting]);

  const ctrl = useRef(new Animated.Value(1)).current;
  const [ctrlOn, setCtrlOn] = useState(true);
  const hideT = useRef(null);
  const hintT = useRef(null);

  const fade = (show) => { setCtrlOn(show); Animated.timing(ctrl, { toValue: show ? 1 : 0, duration: 220, useNativeDriver: true }).start(); };
  const schedHide = useCallback(() => { clearTimeout(hideT.current); hideT.current = setTimeout(() => fade(false), 4000); }, []);

  const smooth = useSmoothExit();

  useEffect(() => {
    StatusBar.setHidden(true, 'fade');
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
    KeepAwake.activateKeepAwakeAsync('iptv-player');
    schedHide();
    return () => {
      StatusBar.setHidden(false, 'fade');
      if (!smooth.done.current) ScreenOrientation.unlockAsync().catch(() => {});
      KeepAwake.deactivateKeepAwake('iptv-player');
      clearTimeout(hideT.current); clearTimeout(hintT.current);
    };
  }, []);

  // Terceira via: o canal passa pelo nosso servidor em HTTPS. O Android bloqueia HTTP puro em apps de loja
  // e alguns provedores redirecionam pra IP — o servidor entrega o mesmo canal por HTTPS.
  const playViaServer = async () => {
    try {
      const sid = (iptvQueue.list[curRef.current.index] || {}).stream_id;
      if (sid == null) throw new Error('sem canal');
      const { data } = await api.get(`/iptv/cast-url/${sid}`);
      player.replace({ uri: data.url }); player.play();
    } catch { setFailed(true); }
  };

  // m3u8 falhou -> tenta .ts; depois tenta pelo servidor (HTTPS); só então mostra o erro
  useEffect(() => {
    if (!isError) return;
    setErrLog(l => [...l, `${['HLS', 'TS', 'Seguro'][attempt] || attempt}: ${(playerErr && playerErr.message) || 'sem detalhe'}`.slice(0, 220)]);
    if (attempt === 0 && cur.urlTs && cur.urlTs !== cur.url) { setAttempt(1); player.replace({ uri: cur.urlTs }); player.play(); }
    else if (attempt <= 1) { setAttempt(2); playViaServer(); }
    else setFailed(true);
  }, [isError]);
  useEffect(() => { if (status === 'readyToPlay') setFailed(false); }, [status]);

  const load = async (item, index) => {
    setFailed(false); setAttempt(0); setErrLog([]); playedOnce.current = false;
    try {
      const u = await streamUrl(item.stream_id, 'm3u8');
      setCur({ id: item.stream_id, name: item.name, logo: item.stream_icon || '', url: u, urlTs: u.replace('.m3u8', '.ts'), index });
      iptvQueue.index = index;
      iptvFav.addRecent(item).then(setRecents).catch(() => {});
      if (isCasting) {
        sendToCast(castClient, { name: item.name, logo: item.stream_icon || '', stream_id: item.stream_id });
      } else {
        player.replace({ uri: u }); player.play();
      }
    } catch { setFailed(true); }
  };
  // troca para o canal "index" de uma lista (a da categoria, favoritos ou vistos)
  const tune = (list, index, dir) => {
    const item = list[index]; if (!item) return;
    setPrevious({ list: iptvQueue.list, index: iptvQueue.index, name: cur.name });
    setQueue(list.slice(), index);
    setHint({ name: item.name, num: 100 + index + 1, dir, logo: item.stream_icon });
    clearTimeout(hintT.current); hintT.current = setTimeout(() => setHint(null), 1400);
    load(item, index);
    schedHide();
  };
  const go = (delta) => {
    const list = iptvQueue.list; if (list.length < 2) return;
    tune(list, (cur.index + delta + list.length) % list.length, delta > 0 ? '↓' : '↑');
  };
  const goPrevious = () => { if (previous) tune(previous.list, previous.index, '↺'); };
  const retryAnother = () => { // "outro servidor": alterna o formato do stream (m3u8 <-> ts)
    setFailed(false);
    const n = (attempt + 1) % 3;
    setAttempt(n);
    if (n === 2) playViaServer();
    else { player.replace({ uri: (n === 1 ? cur.urlTs : cur.url) || cur.url }); player.play(); }
  };
  const retry = () => {
    setFailed(false);
    if (attempt === 2) playViaServer();
    else { player.replace({ uri: attempt === 0 ? cur.url : cur.urlTs }); player.play(); }
  };

  // swipe vertical troca de canal
  const goRef = useRef(go); goRef.current = drawer ? () => {} : go;
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 28 && Math.abs(g.dy) > Math.abs(g.dx) * 1.5,
    onPanResponderRelease: (_, g) => { if (g.dy < -50) goRef.current(1); else if (g.dy > 50) goRef.current(-1); },
  })).current;

  const openDrawer = () => { setTab('list'); setDrawer(true); };
  const onTap = () => {
    if (drawer) { setDrawer(false); return; }
    if (zoomOpen) { setZoomOpen(false); return; }
    const now = Date.now(); // toque duplo alterna Ajustar/Preencher
    if (now - lastTapRef.current < 280) { lastTapRef.current = 0; Z.toggleQuick(); } else lastTapRef.current = now;
    const n = !ctrlOn; fade(n); if (n) schedHide(); };
  const togglePlay = () => { if (isPlaying) player.pause(); else player.play(); schedHide(); };

  const q = iptvQueue.list;
  const drawerList = tab === 'fav' ? favs : tab === 'recent' ? recents : q;
  const isFav = cur.id != null && isFavorite(favs, cur.id);

  return (
    <View style={s.root} {...pan.panHandlers}>
      <StatusBar hidden />
      <Animated.View style={[StyleSheet.absoluteFill, Z.frameStyle]}>
        <VideoView player={player} style={StyleSheet.absoluteFill} contentFit={Z.fit} nativeControls={false} surfaceType="textureView" />
      </Animated.View>

      {isBuffering && !failed && !isCasting && (
        <View style={s.overlay} pointerEvents="none"><ActivityIndicator size="large" color={ACCENT} /><Text style={s.bufText}>Carregando canal…</Text></View>
      )}

      {rebuffering && !failed && !isCasting && (
        <View style={s.rebuf} pointerEvents="none"><ActivityIndicator size="small" color="#fff" /><Text style={s.rebufTxt}>Ajustando a conexão…</Text></View>
      )}

      {failed && (
        <View style={s.errRoot}>
          <View style={[s.errTop, { paddingTop: Math.max(insets.top, 12) }]}>
            <TouchableOpacity style={s.back} onPress={() => router.back()}><Ionicons name="chevron-back" size={22} color="#fff" /></TouchableOpacity>
            <Text style={s.errName}>{cur.name}</Text>
            <View style={s.weak}><Ionicons name="cellular" size={14} color="#FBBF24" /><Text style={s.weakTxt}>Rede fraca</Text></View>
          </View>
          <View style={s.errBody}>
            <View style={s.errIcon}><Ionicons name="tv-outline" size={30} color="#F87171" /></View>
            <Text style={s.errTitle}>Este canal não abriu</Text>
            <Text style={s.errSub}>O servidor atual não respondeu. Outro servidor costuma resolver.</Text>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
              <TouchableOpacity style={s.redBtn} onPress={retryAnother}><Text style={s.btnTxt}>Tentar outro servidor</Text></TouchableOpacity>
              <TouchableOpacity style={s.ghost} onPress={retry}><Text style={s.btnTxt}>Tentar de novo</Text></TouchableOpacity>
              <TouchableOpacity style={s.ghost} onPress={() => router.back()}><Text style={s.btnTxt}>Ver canais</Text></TouchableOpacity>
            </View>
            <Text style={s.errCode}>Servidor {attempt + 1} de 3 · código ERR_STREAM_TIMEOUT</Text>
            {errLog.map((e, i) => <Text key={i} style={s.errDetail}>{e}</Text>)}
          </View>
        </View>
      )}

      {!failed && (
        <View style={StyleSheet.absoluteFill} {...Z.panHandlers}>
          <TouchableOpacity style={StyleSheet.absoluteFill} onPress={onTap} activeOpacity={1} />
        </View>
      )}
      <ZoomToast zoom={Z} />

      {/* próximo/anterior canal */}
      {hint && (
        <View style={s.hint} pointerEvents="none">
          {hint.logo ? <Image source={{ uri: hint.logo }} style={s.hintLogo} resizeMode="contain" /> : <View style={[s.hintLogo, { backgroundColor: '#1F3A2A' }]} />}
          <View><Text style={s.hintK}>Canal {hint.dir} · {hint.num}</Text><Text style={s.hintN}>{hint.name}</Text></View>
        </View>
      )}

      {isCasting && !failed && (
        <View style={s.castOverlay} pointerEvents="box-none">
          <View style={s.castIcon}><Ionicons name="tv-outline" size={34} color="#fff" /></View>
          <Text style={s.castTitle}>Transmitindo para {(castDevice && castDevice.friendlyName) || 'a TV'}</Text>
          <Text style={s.castSub} numberOfLines={1}>{cur.name}</Text>
          {castErr ? <Text style={s.castErr}>{castErr}</Text> : null}
          <TouchableOpacity style={[s.redBtn, { marginTop: 8 }]} onPress={() => { Promise.resolve().then(endCastSession).catch(() => {}); }}><Text style={s.btnTxt}>Parar transmissão</Text></TouchableOpacity>
          {q.length > 1 && (
            <View style={s.remote}>
              <TouchableOpacity style={s.remoteBtn} onPress={() => go(-1)} accessibilityLabel="Canal anterior"><Ionicons name="chevron-up" size={26} color="#fff" /><Text style={s.remoteTxt}>Canal −</Text></TouchableOpacity>
              <TouchableOpacity style={s.remoteBtn} onPress={openDrawer} accessibilityLabel="Lista de canais"><Ionicons name="list" size={24} color="#fff" /><Text style={s.remoteTxt}>Canais</Text></TouchableOpacity>
              <TouchableOpacity style={s.remoteBtn} onPress={() => toggleFav(channelOf(cur))} accessibilityLabel="Favoritar canal"><Ionicons name={isFav ? 'star' : 'star-outline'} size={24} color={isFav ? '#FBBF24' : '#fff'} /><Text style={s.remoteTxt}>Favorito</Text></TouchableOpacity>
              <TouchableOpacity style={s.remoteBtn} onPress={() => go(1)} accessibilityLabel="Próximo canal"><Ionicons name="chevron-down" size={26} color="#fff" /><Text style={s.remoteTxt}>Canal +</Text></TouchableOpacity>
            </View>
          )}
        </View>
      )}

      {!failed && (
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: ctrl }]} pointerEvents={ctrlOn ? 'box-none' : 'none'}>
          <View style={[s.top, { paddingTop: Math.max(insets.top, 10) }]}>
            <TouchableOpacity style={s.back} onPress={() => router.back()}><Ionicons name="chevron-back" size={24} color="#fff" /></TouchableOpacity>
            {cur.logo ? <Image source={{ uri: cur.logo }} style={s.logo} resizeMode="contain" /> : null}
            <View style={{ flex: 1 }}>
              <Text style={s.name} numberOfLines={1}>{cur.name}</Text>
              {cat ? <Text style={s.cat} numberOfLines={1}>{cat}</Text> : null}
            </View>
            <View style={s.liveBadge}><View style={s.liveDot} /><Text style={s.liveTxt}>AO VIVO</Text></View>
            <View style={[s.listBtn, isCasting && { backgroundColor: ACCENT }]}>
              <Ionicons name="tv-outline" size={21} color="#fff" />
              {/* O botão nativo fica por cima, transparente: abre a lista de Chromecasts ao tocar */}
              <CastButton style={[StyleSheet.absoluteFillObject, { opacity: 0 }]} tintColor="transparent" />
            </View>
            <TouchableOpacity style={s.listBtn} onPress={() => toggleFav(channelOf(cur))} accessibilityLabel={isFav ? 'Tirar dos favoritos' : 'Favoritar canal'}><Ionicons name={isFav ? 'star' : 'star-outline'} size={22} color={isFav ? '#FBBF24' : '#fff'} /></TouchableOpacity>
            <TouchableOpacity style={s.listBtn} onPress={openDrawer} accessibilityLabel="Lista de canais"><Ionicons name="list" size={22} color="#fff" /></TouchableOpacity>
          </View>

          <View style={[s.bottom, { paddingBottom: Math.max(insets.bottom, 12) }]}>
            <TouchableOpacity onPress={togglePlay} style={s.pp}><Ionicons name={isPlaying ? 'pause' : 'play'} size={26} color="#fff" /></TouchableOpacity>
            <View style={s.quality}><Ionicons name="cellular" size={14} color="#22C55E" /><Text style={s.qTxt}>Ao vivo · {attempt === 0 ? 'HLS' : attempt === 1 ? 'TS' : 'Seguro'}</Text></View>
            <View style={{ flex: 1 }} />
            <TouchableOpacity style={s.quality} onPress={() => setZoomOpen(true)} accessibilityLabel="Tela e zoom">
              <Ionicons name="expand-outline" size={15} color={Z.zoomed || Z.fit !== 'contain' ? ACCENT : '#fff'} />
              <Text style={[s.qTxt, (Z.zoomed || Z.fit !== 'contain') && { color: ACCENT }]}>{Z.zoomed ? `${Math.round(Z.zoom * 100)}%` : Z.fit !== 'contain' ? fitLabel(Z.fit) : 'Tela'}</Text>
            </TouchableOpacity>
            {previous && <TouchableOpacity style={s.quality} onPress={goPrevious}><Ionicons name="return-up-back" size={15} color="#fff" /><Text style={[s.qTxt, { maxWidth: 140 }]} numberOfLines={1}>{previous.name}</Text></TouchableOpacity>}
            {q.length > 1 && (
              <>
                <TouchableOpacity style={s.chBtn} onPress={() => go(-1)} accessibilityLabel="Canal anterior"><Ionicons name="chevron-up" size={24} color="#fff" /></TouchableOpacity>
                <TouchableOpacity style={s.chBtn} onPress={() => go(1)} accessibilityLabel="Próximo canal"><Ionicons name="chevron-down" size={24} color="#fff" /></TouchableOpacity>
              </>
            )}
          </View>
        </Animated.View>
      )}

      {zoomOpen && (
        <View style={[s.drawer, { width: Math.max(300, Math.min(360, Dimensions.get('window').width * 0.5)), paddingTop: Math.max(insets.top, 12), paddingHorizontal: 0, backgroundColor: 'rgba(14,14,14,0.92)' }]}>
          <TouchableOpacity style={[s.dClose, { position: 'absolute', top: Math.max(insets.top, 12), right: 12, zIndex: 2 }]} onPress={() => setZoomOpen(false)}><Ionicons name="close" size={20} color="#fff" /></TouchableOpacity>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 24 }}>
            <ZoomPanel zoom={Z} accent={ACCENT} />
          </ScrollView>
        </View>
      )}

      {/* gaveta de canais */}
      {drawer && (
        <View style={[s.drawer, { width: Math.max(300, Math.min(360, Dimensions.get('window').width * 0.5)), paddingTop: Math.max(insets.top, 12) }]}>
          <View style={s.dHead}>
            <Text style={s.dTitle} numberOfLines={1}>{cat || 'Canais'}</Text>
            <TouchableOpacity style={s.dClose} onPress={() => setDrawer(false)}><Ionicons name="close" size={20} color="#fff" /></TouchableOpacity>
          </View>
          <View style={s.tabs}>
            {DRAWER_TABS.map(([key, label]) => (
              <TouchableOpacity key={key} style={[s.tab, tab === key && s.tabOn]} onPress={() => setTab(key)}><Text style={[s.tabTxt, tab === key && { color: '#141317' }]}>{label}</Text></TouchableOpacity>
            ))}
          </View>
          <FlatList
            key={tab} data={drawerList} keyExtractor={c => String(c.stream_id)} extraData={`${favs.length}|${cur.id}`}
            initialScrollIndex={tab === 'list' && cur.index > 2 && cur.index < drawerList.length ? cur.index - 2 : 0}
            getItemLayout={(_, i) => ({ length: ROW_H, offset: ROW_H * i, index: i })}
            contentContainerStyle={{ paddingBottom: 20 }}
            ListEmptyComponent={<Text style={s.dEmpty}>{tab === 'fav' ? 'Toque na ★ de um canal para ele aparecer aqui.' : 'Nenhum canal aqui ainda.'}</Text>}
            renderItem={({ item: c, index: i }) => {
              const on = String(c.stream_id) === String(cur.id);
              const star = isFavorite(favs, c.stream_id);
              return (
                <TouchableOpacity style={[s.dRow, on && s.dRowOn]} onPress={() => { setDrawer(false); if (!on) tune(drawerList, i, '→'); }} activeOpacity={0.8}>
                  {tab === 'list' ? <Text style={s.dNum}>{100 + i + 1}</Text> : null}
                  {c.stream_icon ? <Image source={{ uri: c.stream_icon }} style={s.dLogo} resizeMode="contain" /> : <View style={[s.dLogo, { backgroundColor: '#1F3A2A' }]} />}
                  <Text style={s.dName} numberOfLines={1}>{c.name}</Text>
                  <TouchableOpacity hitSlop={10} onPress={() => toggleFav(c)}><Ionicons name={star ? 'star' : 'star-outline'} size={20} color={star ? '#FBBF24' : '#777'} /></TouchableOpacity>
                </TouchableOpacity>
              );
            }}
          />
        </View>
      )}
      {smooth.leaving && <View style={[StyleSheet.absoluteFill, { backgroundColor: '#000', zIndex: 999, elevation: 999 }]} />}
    </View>
  );
}

const s = StyleSheet.create({
  chBtn: { width: 48, height: 44, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  remote: { flexDirection: 'row', gap: 10, marginTop: 14 },
  remoteBtn: { width: 84, height: 64, borderRadius: 14, backgroundColor: '#222027', alignItems: 'center', justifyContent: 'center', gap: 2 },
  remoteTxt: { color: '#CFCFCF', fontSize: 11, fontWeight: '700' },
  tabs: { flexDirection: 'row', gap: 6, marginBottom: 10 },
  tab: { flex: 1, height: 34, borderRadius: 999, borderWidth: 1, borderColor: '#39353F', alignItems: 'center', justifyContent: 'center' },
  tabOn: { backgroundColor: '#E5E5E5', borderColor: '#E5E5E5' },
  tabTxt: { color: '#E5E5E5', fontSize: 12, fontWeight: '800' },
  dEmpty: { color: '#888', fontSize: 13, textAlign: 'center', marginTop: 30 },
  root: { flex: 1, backgroundColor: '#000' },
  overlay: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', gap: 10 },
  rebuf: { position: 'absolute', top: 70, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(20,20,20,0.85)', paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999 },
  rebufTxt: { color: '#E5E5E5', fontSize: 12, fontWeight: '700' },
  bufText: { color: 'rgba(255,255,255,0.7)', fontSize: 14 },
  top: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 30, backgroundColor: 'rgba(0,0,0,0.5)' },
  back: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  logo: { width: 48, height: 34, borderRadius: 6 },
  name: { color: '#fff', fontSize: 18, fontWeight: '800' },
  cat: { color: '#A3A3A3', fontSize: 13 },
  liveBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: ACCENT, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7 },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#fff' },
  liveTxt: { color: '#fff', fontWeight: '900', fontSize: 12, letterSpacing: 1 },
  listBtn: { width: 40, height: 40, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  bottom: { position: 'absolute', bottom: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingTop: 30, backgroundColor: 'rgba(0,0,0,0.5)' },
  pp: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  quality: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(255,255,255,0.12)', borderRadius: 999, paddingHorizontal: 14, height: 36 },
  qTxt: { color: '#fff', fontWeight: '800', fontSize: 13 },
  swipe: { color: '#A3A3A3', fontSize: 13 },
  hint: { position: 'absolute', alignSelf: 'center', top: '30%', flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: 'rgba(20,20,20,0.92)', borderRadius: 14, padding: 12, borderWidth: 1, borderColor: '#2D2A33' },
  hintLogo: { width: 48, height: 34, borderRadius: 6 },
  hintK: { color: '#A3A3A3', fontSize: 12 }, hintN: { color: '#fff', fontWeight: '800', fontSize: 16 },
  drawer: { position: 'absolute', top: 0, bottom: 0, right: 0, backgroundColor: 'rgba(14,14,14,0.97)', paddingHorizontal: 14, borderLeftWidth: 1, borderLeftColor: '#26232B' },
  dHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  dTitle: { color: '#fff', fontSize: 18, fontWeight: '800', flex: 1 },
  dClose: { width: 40, height: 40, borderRadius: 12, backgroundColor: '#222027', alignItems: 'center', justifyContent: 'center' },
  dRow: { flexDirection: 'row', alignItems: 'center', gap: 10, height: ROW_H - 8, marginBottom: 8, paddingHorizontal: 10, borderRadius: 12, borderWidth: 1.5, borderColor: 'transparent' },
  dRowOn: { borderColor: ACCENT, backgroundColor: 'rgba(200,29,44,0.08)' },
  dNum: { color: '#888', width: 34, fontWeight: '700' },
  dLogo: { width: 40, height: 28, borderRadius: 6 },
  dName: { flex: 1, color: '#fff', fontWeight: '700', fontSize: 14 },
  castOverlay: { ...StyleSheet.absoluteFillObject, backgroundColor: '#050505', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 30 },
  castIcon: { width: 72, height: 72, borderRadius: 36, backgroundColor: ACCENT, alignItems: 'center', justifyContent: 'center' },
  castTitle: { color: '#fff', fontSize: 22, fontWeight: '900', marginTop: 6 },
  castSub: { color: '#A3A3A3', fontSize: 15 },
  castErr: { color: '#FBBF24', fontSize: 13, textAlign: 'center', maxWidth: 420 },
  errRoot: { ...StyleSheet.absoluteFillObject, backgroundColor: '#000' },
  errTop: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16 },
  errName: { flex: 1, color: '#fff', fontWeight: '800', fontSize: 16 },
  weak: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(251,191,36,0.16)', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  weakTxt: { color: '#FBBF24', fontWeight: '800', fontSize: 12 },
  errBody: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 24 },
  errIcon: { width: 64, height: 64, borderRadius: 32, backgroundColor: 'rgba(239,68,68,0.14)', alignItems: 'center', justifyContent: 'center' },
  errTitle: { color: '#fff', fontSize: 24, fontWeight: '900' },
  errSub: { color: '#A3A3A3', fontSize: 14, textAlign: 'center' },
  redBtn: { height: 46, paddingHorizontal: 20, borderRadius: 999, backgroundColor: ACCENT, alignItems: 'center', justifyContent: 'center' },
  ghost: { height: 46, paddingHorizontal: 20, borderRadius: 999, borderWidth: 1, borderColor: '#39353F', alignItems: 'center', justifyContent: 'center' },
  btnTxt: { color: '#fff', fontWeight: '800', fontSize: 14 },
  errDetail: { color: '#F87171', fontSize: 11, textAlign: 'center', maxWidth: 560 },
  errCode: { color: '#666', fontSize: 12, marginTop: 4 },
});
