import React, { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import {
  View, Text, StyleSheet, Animated,
  Dimensions, BackHandler, Pressable, findNodeHandle, AppState,
} from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useEvent } from 'expo';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import api, { BASE_URL } from '../lib/api';
import { useTogether } from '../lib/together';
import { parseVodRef, iptvSubtitles, iptvSkipTimes } from '../lib/iptvEpisodes';
import { introVisible, creditsStart } from '../lib/skipRules';
import { useProfile } from '../contexts/ProfileContext';
import { iptvFav, isFavorite } from '../lib/iptvFav';
import { useTvKeys } from '../lib/tvKeys';
import LiveChannelList from '../components/LiveChannelList';

const { width: W, height: H } = Dimensions.get('window');
const S = Math.min(W / 1920, H / 1080);
const r = v => Math.max(1, Math.round(v * S));

const SEEK_MS    = 10_000;
const HIDE_DELAY = 5_000;
const ACCENT     = '#c91c2c';

// Parseia VTT externo para overlay manual de legenda (expo-video não tem seleção nativa de textTracks)
function parseVtt(text) {
  const cues = [];
  const blocks = text.split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.trim().split('\n');
    const tl = lines.find(l => l.includes('-->'));
    if (!tl) continue;
    function toSec(s) {
      const p = s.trim().split(':');
      return p.length === 3
        ? Number(p[0]) * 3600 + Number(p[1]) * 60 + parseFloat(p[2])
        : Number(p[0]) * 60 + parseFloat(p[1]);
    }
    const [s, e] = tl.split('-->').map(toSec);
    const txt = lines.slice(lines.indexOf(tl) + 1).join('\n')
      .replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').trim();
    if (txt && !isNaN(s) && !isNaN(e)) cues.push({ start: s, end: e, text: txt });
  }
  return cues;
}

const VER_SHORT = { dubbing: 'DUB', subtitled: 'LEG', cinema: 'CAM', '4k': '4K', color: 'COR', bw: 'P&B' };
const TRACK_META = {
  dubbing:   { label: 'Dublado',   sub: 'Áudio em português' },
  subtitled: { label: 'Legendado', sub: 'Áudio original' },
  cinema:    { label: 'Cinema',    sub: 'Sem legenda' },
  color:     { label: 'Colorido',  sub: 'Versão colorida' },
  bw:        { label: 'P&B',       sub: 'Preto e branco' },
};
const SUB_META = { pt: 'Português', en: 'English', es: 'Español', off: 'Desativado' };

function fmt(ms) {
  if (!ms || isNaN(ms)) return '0:00';
  const sec = Math.floor(ms / 1000);
  const m   = Math.floor(sec / 60);
  const h   = Math.floor(m / 60);
  if (h > 0) return `${h}:${String(m % 60).padStart(2,'0')}:${String(sec % 60).padStart(2,'0')}`;
  return `${m}:${String(sec % 60).padStart(2,'0')}`;
}

// ── PanelOpt ──────────────────────────────────────────────────────────────────
// Nota: usa estado local de foco (useState + onFocus/onBlur), NAO o `focused`
// que o proprio Pressable devolveria via render-prop — esse valor nao estava
// atualizando de forma confiavel no Android TV aqui (o evento onFocus disparava
// certinho, mas o realce visual via {focused => ...} nunca aparecia), mesmo
// padrao ja usado em todo o resto do app (NavItem, ContentCard, etc.).
function PanelOpt({ label, sub, active, grabFocus, onGrabbed, onPress, onFocus }) {
  const [foc, setFoc] = useState(false);
  return (
    <Pressable
      focusable
      hasTVPreferredFocus={grabFocus}
      onFocus={() => { setFoc(true); if (grabFocus) onGrabbed?.(); onFocus?.(); }}
      onBlur={() => setFoc(false)}
      onPress={onPress}
      style={[po.item, foc && po.itemFoc]}
    >
      <View style={po.radio}>
        {active && <View style={po.radioDot} />}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[po.label, active && po.labelActive]}>{label}</Text>
        {!!sub && <Text style={po.sub}>{sub}</Text>}
      </View>
    </Pressable>
  );
}

// ── CtrlBtn — botão circular dos controles ────────────────────────────────────
// Mesma observação do PanelOpt acima: usa useState local em vez do `focused`
// do render-prop do Pressable.
const CtrlBtn = React.forwardRef(function CtrlBtn(
  { icon, label, onPress, onFocus, grabFocus, active, nextFocusLeft, nextFocusRight, nextFocusUp }, ref
) {
  const [foc, setFoc] = useState(false);
  return (
    <Pressable
      ref={ref}
      focusable
      hasTVPreferredFocus={grabFocus}
      onFocus={() => { setFoc(true); onFocus?.(); }}
      onBlur={() => setFoc(false)}
      onPress={onPress}
      nextFocusLeft={nextFocusLeft}
      nextFocusRight={nextFocusRight}
      nextFocusUp={nextFocusUp}
      style={[s.ctrlBtn, foc && s.ctrlBtnFoc, active && s.ctrlBtnActive]}
    >
      <View style={[s.ctrlBtnCircle, foc && s.ctrlBtnCircleFoc, active && !foc && s.ctrlBtnCircleActive]}>
        <Ionicons name={icon} size={r(20)} color={active && !foc ? ACCENT : '#fff'} />
      </View>
      {!!label && (
        <Text style={[s.ctrlBtnLabel, foc && s.ctrlBtnLabelFoc]}>{label}</Text>
      )}
    </Pressable>
  );
});

// ── PlayBtn ────────────────────────────────────────────────────────────────────
const PlayBtn = React.forwardRef(function PlayBtn(
  { isPlaying, onPress, onFocus, grabFocus, nextFocusLeft, nextFocusRight, nextFocusUp }, ref
) {
  const [foc, setFoc] = useState(false);
  return (
    <Pressable
      ref={ref}
      focusable
      hasTVPreferredFocus={grabFocus}
      onFocus={() => { setFoc(true); onFocus?.(); }}
      onBlur={() => setFoc(false)}
      onPress={onPress}
      nextFocusLeft={nextFocusLeft}
      nextFocusRight={nextFocusRight}
      nextFocusUp={nextFocusUp}
      style={s.playBtnWrap}
    >
      <View style={[s.playBtnCircle, foc && s.playBtnCircleFoc]}>
        <Ionicons name={isPlaying ? 'pause' : 'play'} size={r(32)} color="#0a0a0a" />
      </View>
      <Text style={[s.ctrlBtnLabel, foc && s.ctrlBtnLabelFoc]}>
        {isPlaying ? 'Pausar' : 'Reproduzir'}
      </Text>
    </Pressable>
  );
});

// ── PlayerScreen ───────────────────────────────────────────────────────────────
// Muitas TVs têm um só decodificador de vídeo: abrir o próximo antes de soltar o
// anterior fechava o app ou deixava a tela preta. Por isso o player antigo sai da
// tela, e o novo só é criado um instante depois.
// O que o histórico precisa saber do episódio que está tocando (do IPTV ou nosso)
const epMeta = (ep, cur, seriesTitle) => (ep.iptv
  ? { iptv_ref: ep.iptvRef, iptv_tmdb: cur?.iptv_tmdb, iptv_meta: { title: seriesTitle || cur?.iptv_meta?.title || '', episode_title: ep.title || '', poster_url: cur?.iptv_meta?.poster_url || '' }, series_id: cur?.series_id }
  : { content_type: 'episode', content_id: ep.id, episode_id: ep.id, series_id: cur?.series_id });

export default function PlayerScreen({ navigation, route }) {
  const wanted = `${route.params?.url}|${route.params?.room || ''}`;
  const [shown, setShown] = useState(wanted);
  useEffect(() => {
    if (shown === wanted) return undefined;
    const t = setTimeout(() => setShown(wanted), 400);
    return () => clearTimeout(t);
  }, [wanted, shown]);
  if (shown !== wanted) return <View style={s.root} />;
  return <Player key={shown} navigation={navigation} route={route} />;
}

// Troca o vídeo sem empilhar outra tela. Vão todos os campos, para nada sobrar do anterior.
function openNext(navigation, params) {
  navigation.setParams({ startAt: null, room: null, live: null, seriesContext: null, contentMeta: null, ...params });
}

function Player({ navigation, route }) {
  const { activeProfile } = useProfile();
  const {
    url:          initialUrl  = '',
    title                     = '',
    tracks                    = {},
    subtitles                 = {},
    seriesContext             = null,
    contentMeta               = null,
    startAt                   = null,
    room                      = null,
    live                      = null,
  } = route.params ?? {};

  const availTracks = ['dubbing','subtitled','cinema','color','bw'].filter(k => !!tracks[k]);
  const availSubs   = [...['pt','en','es'].filter(k => !!subtitles[k]), 'off'];
  const initKey     = availTracks.find(k => tracks[k] === initialUrl) ?? availTracks[0] ?? 'dubbing';

  // ── Next / Prev episode ─────────────────────────────────────────────────────
  const liveEp = (d) => {
    if (!live || !live.list || live.list.length < 2) return null;
    const i = (live.index + d + live.list.length) % live.list.length;
    return { liveIndex: i, title: live.list[i].name };
  };
  const nextEp = useMemo(() => {
    if (live) return liveEp(1);
    if (!seriesContext) return null;
    const { seriesTitle, episodes, currentEpId } = seriesContext;
    const idx = episodes.findIndex(e => e.id === currentEpId);
    if (idx < 0 || idx >= episodes.length - 1) return null;
    const next    = episodes[idx + 1];
    const nextUrl = next.file_dubbing || next.file_subtitled || next.file_cinema || next.file_color || next.file_bw;
    if (!nextUrl) return null;
    const epLabel = `T${next.season_number}E${String(next.episode_number).padStart(2,'0')}`;
    return {
      url: nextUrl,
      title: `${seriesTitle} · ${epLabel}${next.title ? ` · ${next.title}` : ''}`,
      tracks:    { dubbing: next.file_dubbing||null, subtitled: next.file_subtitled||null, cinema: next.file_cinema||null, color: next.file_color||null, bw: next.file_bw||null },
      subtitles: { pt: next.subtitle_pt||null, en: next.subtitle_en||null, es: next.subtitle_es||null },
      seriesContext: { ...seriesContext, currentEpId: next.id },
      contentMeta: epMeta(next, contentMeta, seriesTitle),
    };
  }, [seriesContext, contentMeta]);

  const prevEp = useMemo(() => {
    if (live) return liveEp(-1);
    if (!seriesContext) return null;
    const { seriesTitle, episodes, currentEpId } = seriesContext;
    const idx = episodes.findIndex(e => e.id === currentEpId);
    if (idx <= 0) return null;
    const prev    = episodes[idx - 1];
    const prevUrl = prev.file_dubbing || prev.file_subtitled || prev.file_cinema || prev.file_color || prev.file_bw;
    if (!prevUrl) return null;
    const epLabel = `T${prev.season_number}E${String(prev.episode_number).padStart(2,'0')}`;
    return {
      url: prevUrl,
      title: `${seriesTitle} · ${epLabel}${prev.title ? ` · ${prev.title}` : ''}`,
      tracks:    { dubbing: prev.file_dubbing||null, subtitled: prev.file_subtitled||null, cinema: prev.file_cinema||null, color: prev.file_color||null, bw: prev.file_bw||null },
      subtitles: { pt: prev.subtitle_pt||null, en: prev.subtitle_en||null, es: prev.subtitle_es||null },
      seriesContext: { ...seriesContext, currentEpId: prev.id },
      contentMeta: epMeta(prev, contentMeta, seriesTitle),
    };
  }, [seriesContext, contentMeta]);

  const gotoEp = async (ep) => {
    if (ep && ep.liveIndex != null) {
      try {
        const ch = live.list[ep.liveIndex];
        const { data } = await api.get(`/iptv/stream-url/${ch.stream_id}`, { params: { fmt: 'm3u8' } });
        if (aliveRef.current) openNext(navigation, { url: data.url, title: ch.name, tracks: { dubbing: data.url }, subtitles: {}, live: { ...live, index: ep.liveIndex, back: live.index } });
      } catch {}
      return;
    }
    recordStart(ep);
    const vod = parseVodRef(ep?.contentMeta?.iptv_ref);
    if (!vod) { openNext(navigation, ep); return; }
    // série do IPTV: a legenda do episódio novo é buscada na hora (sem segurar a troca por muito tempo)
    if (switchingEpRef.current) return;
    switchingEpRef.current = true;
    const subs = await Promise.race([
      iptvSubtitles({ tmdb: ep.contentMeta.iptv_tmdb, kind: 'episode', season: vod.season, episode: vod.episode }),
      new Promise(resolve => setTimeout(() => resolve({}), 6000)),
    ]);
    if (aliveRef.current) openNext(navigation, { ...ep, subtitles: subs });
  };
  const switchingEpRef = useRef(false);
  const aliveRef = useRef(true);
  useEffect(() => { aliveRef.current = true; return () => { aliveRef.current = false; }; }, []);

  // O episódio novo entra já no "Continuar assistindo", mesmo se o app fechar em seguida
  const recordStart = (ep) => {
    if (ep?.contentMeta?.content_type !== 'episode') return;
    api.post('/history', { ...ep.contentMeta, progress: 1, duration: 0, only_if_new: true, profile_id: activeProfile?.id || null }).catch(() => {});
  };

  // ── Refs ────────────────────────────────────────────────────────────────────
  const hideTimer      = useRef(null);
  const switchPosRef   = useRef(startAt && startAt > 5 ? startAt * 1000 : null);
  const wasLoadedRef   = useRef(false);
  const endedRef       = useRef(false);
  const playingRef     = useRef(false);
  const panelRef       = useRef(null);
  const positionRef    = useRef(0);
  const durationRef    = useRef(0);
  const trackWRef      = useRef(W - r(88));

  // Refs dos botoes da barra inferior — usados pra montar a cadeia de foco
  // explicita (nextFocusLeft/Right). Sem isso o algoritmo automatico do
  // Android TV se perde nessa fileira com botoes condicionais e o overlay
  // de opacidade animada, e o D-pad "trava" sem mover o foco visualmente.
  const prevBtnRef  = useRef(null);
  const seekBackRef = useRef(null);
  const playBtnRef  = useRef(null);
  const seekFwdRef  = useRef(null);
  const nextBtnRef  = useRef(null);
  const audioBtnRef = useRef(null);
  const subBtnRef   = useRef(null);
  const listBtnRef  = useRef(null);
  const favBtnRef   = useRef(null);

  // Animated values — atualizados via .setValue() sem causar re-render
  const progressAnim = useRef(new Animated.Value(0)).current;
  const bufferAnim   = useRef(new Animated.Value(0)).current;
  const ctrlOp       = useRef(new Animated.Value(1)).current;

  // ── expo-video player ──────────────────────────────────────────────────────
  const initialSource = useRef({ uri: tracks[initKey] || initialUrl }).current;
  const player = useVideoPlayer(initialSource, p => {
    p.play();
    p.timeUpdateEventInterval = 1;
  });
  const { currentTime = 0 } = useEvent(player, 'timeUpdate', { currentTime: 0 });
  const { isPlaying = false } = useEvent(player, 'playingChange', { isPlaying: false });
  const { status = 'idle', error: playerError } = useEvent(player, 'statusChange', { status: 'idle' });

  // ── Assistir juntos: sincroniza play/pause/seek com a sala ──────────────────
  const tg = useTogether(room ? String(room) : null);
  const applyingRemote = useRef(false);
  const lastPosRef = useRef(0);
  useEffect(() => {
    if (!tg.active) return;
    const unlock = () => setTimeout(() => { applyingRemote.current = false; }, 500);
    const apply = (ev) => {
      if (ev.type === 'version' || ev.type === 'subtitle') return;
      const lag = ev.playing ? Math.max(0, (tg.serverNow() - ev.t) / 1000) : 0;
      const target = ev.time + lag;
      applyingRemote.current = true;
      try {
        const tol = ev.type === 'tick' ? 1.2 : 0.35;
        if (Math.abs((player.currentTime || 0) - target) > tol) player.currentTime = target;
        if (ev.playing && !playingRef.current) player.play();
        if (!ev.playing && playingRef.current) player.pause();
      } catch {}
      unlock();
    };
    return tg.subscribe(apply);
  }, [tg.active]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!tg.initialState) return;
    const st = tg.initialState;
    const lag = st.playing ? Math.max(0, (tg.serverNow() - st.t) / 1000) : 0;
    applyingRemote.current = true;
    try { player.currentTime = st.time + lag; if (st.playing) player.play(); else player.pause(); } catch {}
    setTimeout(() => { applyingRemote.current = false; }, 800);
  }, [tg.initialState]); // eslint-disable-line react-hooks/exhaustive-deps
  // play/pause locais -> sala
  useEffect(() => {
    if (!tg.active || tg.status !== 'ready' || applyingRemote.current) return;
    tg.emit({ type: isPlaying ? 'play' : 'pause', playing: isPlaying, time: player.currentTime || 0 });
  }, [isPlaying]); // eslint-disable-line react-hooks/exhaustive-deps
  // pulo local (posição saltou) -> sala
  useEffect(() => {
    const prev = lastPosRef.current;
    lastPosRef.current = currentTime;
    if (!tg.active || tg.status !== 'ready' || applyingRemote.current) return;
    if (Math.abs(currentTime - prev) > 3) tg.emit({ type: 'seek', playing: isPlaying, time: currentTime });
  }, [currentTime]); // eslint-disable-line react-hooks/exhaustive-deps
  // anfitrião corrige deriva a cada 4s
  useEffect(() => {
    if (!tg.active || !tg.isHost) return;
    const t = setInterval(() => { if (playingRef.current) tg.emit({ type: 'tick', playing: true, time: player.currentTime || 0 }); }, 4000);
    return () => clearInterval(t);
  }, [tg.active, tg.isHost]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tg.status === 'ended') navigation.goBack(); }, [tg.status]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── State ───────────────────────────────────────────────────────────────────
  const [trackKey,    setTrackKey]   = useState(initKey);
  const [subKey,      setSubKey]     = useState('off');
  const [panel,       setPanel]      = useState(null);
  const [loaded,      setLoaded]     = useState(false);
  const [error,       setError]      = useState(null);
  const [displayPos,  setDisplayPos] = useState(0);  // 1Hz — para o texto de tempo
  const [displayDur,  setDisplayDur] = useState(0);
  const [subtitleCues, setSubtitleCues] = useState([]);
  const [panelGrab,   setPanelGrab]  = useState(false);
  const [grabPlay,    setGrabPlay]   = useState(true);
  const [grabAudio,   setGrabAudio]  = useState(false);
  const [grabSub,     setGrabSub]    = useState(false);
  const [grabPrev,    setGrabPrev]   = useState(false);
  const [grabNext,    setGrabNext]   = useState(false);
  const [remuxActive, setRemuxActive] = useState(false);
  const autoRemuxTriedRef = useRef(false);
  const remuxSourceRef = useRef(null);
  const [, forceFocusRewire] = useState(0);
  const sessionIdRef = useRef(Math.random().toString(36).slice(2) + Date.now());
  const [streamBlocked, setStreamBlocked] = useState(false);
  const [streamBlockInfo, setStreamBlockInfo] = useState(null);

  const currentUrl = tracks[trackKey] || initialUrl;

  // ── Canal ao vivo: troca pelo controle, lista de canais e favoritos ─────────
  const channel = live ? live.list[live.index] : null;
  const numberOf = (i) => 100 + (live?.base || 0) + i + 1;
  const [favs, setFavs] = useState([]);
  const [drawer, setDrawer] = useState(false);
  const [zapTo, setZapTo] = useState(null);     // canal escolhido, ainda não aberto
  const [digits, setDigits] = useState('');
  const [notice, setNotice] = useState('');
  const [grabList, setGrabList] = useState(false);
  const drawerRef = useRef(false);
  drawerRef.current = drawer;
  const zapTimer = useRef(null);
  const zapRef = useRef(null);
  const digitsRef = useRef('');
  const noticeTimer = useRef(null);

  useEffect(() => {
    if (!live) return undefined;
    let alive = true;
    iptvFav.load().then(l => { if (alive) setFavs(l); }).catch(() => {});
    iptvFav.addRecent(channel).catch(() => {});
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { clearTimeout(zapTimer.current); clearTimeout(noticeTimer.current); }, []);

  const clearZap = () => {
    clearTimeout(zapTimer.current);
    zapRef.current = null;
    digitsRef.current = '';
    setDigits('');
    setZapTo(null);
  };
  const openIndex = (i) => {
    clearZap();
    if (i === live.index || !live.list[i]) return;
    setZapTo(i);
    gotoEp({ liveIndex: i }).then(() => { if (aliveRef.current) setZapTo(null); });
  };
  // vários toques seguidos só escolhem o canal; abre o último
  const zap = (delta) => {
    if (!live || live.list.length < 2) return;
    const n = live.list.length;
    const i = ((zapRef.current ?? live.index) + delta + n) % n;
    clearZap();
    zapRef.current = i;
    setZapTo(i);
    zapTimer.current = setTimeout(() => openIndex(i), 700);
  };
  const typeDigit = (d) => {
    const typed = (digitsRef.current + d).slice(-4);
    clearTimeout(zapTimer.current);
    digitsRef.current = typed;
    const wanted = Number(typed) - numberOf(0);
    const found = live.list[wanted] ? wanted : null;
    setDigits(typed);
    setZapTo(found);
    zapTimer.current = setTimeout(() => (found === null ? clearZap() : openIndex(found)), 1600);
  };

  const toggleFavorite = async (ch) => {
    if (!ch) return;
    const { list, added, synced } = await iptvFav.toggle(ch);
    setFavs(list);
    synced.then(setFavs).catch(() => {});
    setNotice(added ? `★ ${ch.name} entrou nos favoritos` : `${ch.name} saiu dos favoritos`);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(''), 2500);
  };

  const openDrawer = () => { clearZap(); setGrabPlay(false); setGrabList(false); setDrawer(true); };
  const closeDrawer = () => { setDrawer(false); setGrabList(true); };

  panelRef.current = panel;
  playingRef.current = isPlaying;

  // ── Pular abertura / Próximo episódio ───────────────────────────────────────
  // do IPTV a chave é o próprio identificador (série do fornecedor ou episódio que completa uma nossa)
  const iptvEp = /^(?:s:(\d+)|o:([0-9a-f-]{36})):(\d+)x(\d+)$/i.exec(contentMeta?.iptv_ref || '');
  const skipEpisodeId = contentMeta?.content_type === 'episode' ? contentMeta.content_id : (iptvEp ? contentMeta.iptv_ref : null);
  const [skipInfo, setSkipInfo] = useState(null);       // { id, times }
  const [dismissedPrompt, setDismissedPrompt] = useState('');
  const promptRef = useRef(null);                       // lido pelo botão Voltar

  useEffect(() => {
    setSkipInfo(null);
    setDismissedPrompt('');
    if (!skipEpisodeId) return undefined;
    let alive = true;
    const ask = iptvEp
      ? iptvSkipTimes({ tmdb: iptvEp[1] ? contentMeta.iptv_tmdb : null, seriesId: iptvEp[2], season: iptvEp[3], episode: iptvEp[4] })
      : api.get(`/episodes/${skipEpisodeId}/skip-times`).then(r => r.data);
    ask.then(times => { if (alive && times) setSkipInfo({ id: skipEpisodeId, times }); }).catch(() => {});
    return () => { alive = false; };
  }, [skipEpisodeId]);

  const skipTimes = skipInfo && skipInfo.id === skipEpisodeId ? skipInfo.times : null;
  const creditsAt = creditsStart(skipTimes, displayDur / 1000);
  // numa sala "juntos" quem troca de episódio não é o aviso
  const promptKind = introVisible(skipTimes, displayPos / 1000, displayDur / 1000) ? 'intro'
    : (!room && !live && nextEp && creditsAt !== null && displayPos / 1000 >= creditsAt ? 'next' : null);
  const prompt = promptKind && dismissedPrompt !== skipEpisodeId + promptKind && !panel && !error && !streamBlocked ? promptKind : null;
  promptRef.current = prompt ? () => { setDismissedPrompt(skipEpisodeId + prompt); setGrabPlay(true); } : null;

  // Os refs dos botoes da fileira inferior (usados no focusNav() abaixo) só
  // ficam preenchidos DEPOIS do primeiro commit — no render em que eles
  // aparecem, nextFocusLeft/Right ainda leem null. Sem um re-render seguinte,
  // essa prop fica presa em null pra sempre e trava a navegacao lateral.
  // Mesma causa raiz já corrigida na Home; aqui a cadeia muda de tamanho
  // conforme prevEp/nextEp/availTracks/availSubs ficam disponíveis.
  useEffect(() => {
    forceFocusRewire(v => v + 1);
  }, [loaded, prevEp, nextEp, availTracks.length, availSubs.length, drawer]);

  // Limite de telas simultâneas por conta — mesmo endpoint/regra do app
  // mobile (backend conta por user_id, sem distinguir plataforma). Sem
  // isso, assistir pela TV nunca contava nem era bloqueado pelo limite
  // do plano.
  useEffect(() => {
    let alive = true;
    const sessionId = sessionIdRef.current;
    api.post('/streams/start', { session_id: sessionId, content_title: title })
      .then(() => {
        if (!alive) { api.delete(`/streams/${sessionId}`).catch(() => {}); return; }
      })
      .catch(e => {
        if (!alive) return;
        if (e.response?.status === 429) {
          player.pause();
          setStreamBlocked(true);
          setStreamBlockInfo(e.response.data);
        }
      });
    const heartbeat = setInterval(() => {
      api.post(`/streams/heartbeat/${sessionId}`).catch(() => {});
    }, 30000);
    return () => {
      alive = false;
      clearInterval(heartbeat);
      api.delete(`/streams/${sessionId}`).catch(() => {});
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Carrega e parseia VTT externo quando a legenda muda (overlay manual)
  useEffect(() => {
    if (subKey === 'off' || !subtitles[subKey]) { setSubtitleCues([]); return; }
    let alive = true;
    fetch(subtitles[subKey]).then(r => r.text()).then(parseVtt).then(cues => { if (alive) setSubtitleCues(cues); }).catch(() => { if (alive) setSubtitleCues([]); });
    return () => { alive = false; };
  }, [subKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Progresso e duração — dirigido pelo evento timeUpdate (1x/s)
  useEffect(() => {
    const posMs = currentTime * 1000;
    const durMs = (player.duration || 0) * 1000;
    positionRef.current = posMs;
    durationRef.current = durMs;
    if (durMs > 0) progressAnim.setValue(Math.min(1, posMs / durMs));
    setDisplayPos(posMs);
    setDisplayDur(prev => (durMs > 0 && prev !== durMs ? durMs : prev));
  }, [currentTime]); // eslint-disable-line react-hooks/exhaustive-deps

  // Detecção de fim de vídeo — reativa a isPlaying, sem closures obsoletas
  const isEnded = displayDur > 0 && displayPos > 0 && !isPlaying && (displayDur - displayPos) < 1200;
  useEffect(() => {
    if (isEnded && !endedRef.current) {
      endedRef.current = true;
      if (nextEp && !tg.active && !live) gotoEp(nextEp);
      else navigation.goBack();
    }
  }, [isEnded]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fica pronto para tocar — marca carregado e restaura posição salva (troca de faixa / retomar)
  useEffect(() => {
    if (status === 'readyToPlay' && !wasLoadedRef.current) {
      wasLoadedRef.current = true;
      setLoaded(true);
      setError(null);
      if (switchPosRef.current !== null) {
        player.currentTime = switchPosRef.current / 1000;
        switchPosRef.current = null;
      }
    }
    if (status === 'error') {
      // Tenta o remux automaticamente uma vez antes de desistir (só uma vez
      // por vídeo, pra não entrar em loop se o remux também falhar).
      if (!remuxActive && !autoRemuxTriedRef.current) {
        autoRemuxTriedRef.current = true;
        activateRemux(/MediaCodecVideoRenderer|VideoRenderer error|Decoder init failed|video\/(hevc|av01|x-vnd\.on2\.vp9)|format_supported=NO/i.test(String(playerError?.message || '')));
      } else {
        setError(playerError?.message || 'Erro ao carregar o vídeo');
      }
    }
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Vigias ──────────────────────────────────────────────────────────────────
  // Som sem imagem: recria a imagem; na segunda vez usa a outra forma de desenhar
  const [surface, setSurface] = useState(0);
  const firstFrameRef = useRef(false);
  useEffect(() => {
    if (!isPlaying || status !== 'readyToPlay' || surface >= 2) return undefined;
    const t = setTimeout(() => {
      if (!firstFrameRef.current && AppState.currentState === 'active') setSurface(n => n + 1);
    }, 4000);
    return () => clearTimeout(t);
  }, [isPlaying, status, surface, trackKey]);

  // Carregando sem fim: recarrega sozinho, até duas vezes
  const [stalls, setStalls] = useState(0);
  const stallRef = useRef(null);
  stallRef.current = () => {
    if (error || streamBlocked || AppState.currentState !== 'active') return;
    // ficou pronto sem a tela ser avisada: só tira o "Abrindo vídeo"
    if (player.status === 'readyToPlay') { wasLoadedRef.current = true; setLoaded(true); player.play(); return; }
    setStalls(n => n + 1);
    const at = positionRef.current || switchPosRef.current;
    switchPosRef.current = at > 1000 ? at : null;
    wasLoadedRef.current = false;
    setLoaded(false);
    player.replace(remuxActive ? remuxSourceRef.current : { uri: currentUrl });
    player.play();
  };
  useEffect(() => {
    if ((loaded && status !== 'loading') || stalls >= 2) return undefined;
    const t = setTimeout(() => stallRef.current(), remuxActive ? 60000 : 25000);
    return () => clearTimeout(t);
  }, [loaded, status, stalls, remuxActive]);

  // ── Controls show / hide ────────────────────────────────────────────────────
  const showControls = useCallback(() => {
    clearTimeout(hideTimer.current);
    Animated.timing(ctrlOp, { toValue: 1, duration: 200, useNativeDriver: true }).start();
  }, []);

  const scheduleHide = useCallback(() => {
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      if (!panelRef.current) {
        Animated.timing(ctrlOp, { toValue: 0, duration: 600, useNativeDriver: true }).start();
      }
    }, HIDE_DELAY);
  }, []);

  useEffect(() => {
    if (!isPlaying || panel) showControls();
    else { showControls(); scheduleHide(); }
    return () => clearTimeout(hideTimer.current);
  }, [isPlaying, panel]);

  const onBtnFocus = useCallback(() => {
    showControls();
    if (playingRef.current && !panelRef.current) scheduleHide();
  }, [showControls, scheduleHide]);

  // ── Hardware back ────────────────────────────────────────────────────────────
  useEffect(() => {
    const h = BackHandler.addEventListener('hardwareBackPress', () => {
      if (drawerRef.current) { closeDrawer(); return true; }
      if (panelRef.current) { closePanel(); return true; }
      if (promptRef.current) { promptRef.current(); return true; }
      navigation.goBack();
      return true;
    });
    return () => h.remove();
  }, []);

  // ── History ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!contentMeta) return;
    const save = () => {
      const pos = positionRef.current;
      const dur = durationRef.current;
      if (pos < 5000) return;
      // filme/episódio do IPTV: o ponto onde parou vai para o histórico do IPTV (mesmo "Continuar assistindo")
      if (contentMeta.iptv_ref) {
        const m = contentMeta.iptv_meta || {};
        api.post('/iptv/vod/progress', {
          ref: contentMeta.iptv_ref, title: m.title || undefined, episode_title: m.episode_title || undefined, poster_url: m.poster_url || undefined,
          progress: Math.floor(pos / 1000), duration: Math.floor(dur / 1000), profile_id: activeProfile?.id || null,
        }).catch(() => {});
        return;
      }
      api.post('/history', {
        ...contentMeta,
        progress: Math.floor(pos / 1000),
        duration: Math.floor(dur / 1000),
        profile_id: activeProfile?.id || null,
      }).catch(() => {});
    };
    const id = setInterval(save, 15000);
    // Botão Início do controle: o sistema pode encerrar o app sem avisar mais
    const away = AppState.addEventListener('change', st => { if (st !== 'active') save(); });
    return () => { clearInterval(id); away.remove(); save(); };
  }, [contentMeta, currentUrl, activeProfile]);

  // ── Seek ────────────────────────────────────────────────────────────────────
  const seekBy = useCallback((deltaMs) => {
    const target = Math.max(0, Math.min(durationRef.current, positionRef.current + deltaMs));
    try { player.currentTime = target / 1000; } catch {}
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Toggle play ──────────────────────────────────────────────────────────────
  const togglePlay = useCallback(() => {
    try {
      if (playingRef.current) player.pause();
      else player.play();
    } catch {}
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Teclas do controle ───────────────────────────────────────────────────────
  useTvKeys((key, target) => {
    if (!navigation.isFocused() || streamBlocked) return;
    if (live) {
      if (drawer) {
        const id = target.startsWith('tvlong:') ? target.slice(7) : null;
        const ch = id && live.list.find(c => String(c.stream_id) === id);
        if (key === 'longOk' || key === 'favorite') toggleFavorite(ch);
        else if (key === 'menu' || key === 'guide') closeDrawer();
        return;
      }
      if (key === 'up' || key === 'channelUp' || key === 'next') { zap(1); return; }
      if (key === 'down' || key === 'channelDown' || key === 'previous') { zap(-1); return; }
      if (key === 'lastChannel') { if (live.back != null) openIndex(live.back); return; }
      if (key === 'menu' || key === 'guide') { openDrawer(); return; }
      if (key === 'favorite') { toggleFavorite(channel); return; }
      if (/^[0-9]$/.test(key)) { typeDigit(key); return; }
    } else if (!room) {
      if (key === 'forward') seekBy(SEEK_MS * 3);
      else if (key === 'rewind') seekBy(-SEEK_MS * 3);
      else if (key === 'next' && nextEp) gotoEp(nextEp);
      else if (key === 'previous' && prevEp) gotoEp(prevEp);
    }
    try {
      if (key === 'playPause') togglePlay();
      else if (key === 'play') player.play();
      else if (key === 'pause') player.pause();
    } catch {}
    // qualquer tecla traz os controles de volta
    if (!panelRef.current) onBtnFocus();
  });

  // ── Panel helpers ────────────────────────────────────────────────────────────
  function openPanel(type, returnGrab) {
    setPanel(type);
    setPanelGrab(true);
    if (returnGrab === 'audio') setGrabAudio(false);
    if (returnGrab === 'sub')   setGrabSub(false);
  }

  function closePanel(returnFocusTo) {
    setPanel(null);
    setPanelGrab(false);
    if (returnFocusTo === 'audio') { setGrabAudio(true); }
    if (returnFocusTo === 'sub')   { setGrabSub(true); }
    if (returnFocusTo === 'play')  { setGrabPlay(true); }
  }

  function switchTrack(key) {
    if (key !== trackKey) {
      switchPosRef.current = positionRef.current;
      wasLoadedRef.current = false;
      endedRef.current = false;
      setLoaded(false);
      setError(null);
      setTrackKey(key);
      firstFrameRef.current = false;
      setStalls(0);
      player.replace({ uri: tracks[key] });
    }
    closePanel('audio');
  }

  function switchSub(key) {
    setSubKey(key);
    closePanel('sub');
  }

  // Alguns arquivos tem audio AC3/DTS/HE-AAC surround que o decoder padrao do
  // Android (ExoPlayer via expo-video) nao consegue tocar — o video roda
  // normal mas sem nenhum som, sem disparar erro nenhum (o ExoPlayer so
  // desativa a faixa de audio incompativel em silencio). Mesmo endpoint de
  // remux ao vivo (video copiado, audio reencodado pra AAC) ja usado no
  // player web pra esse mesmo problema.
  async function activateRemux(convertVideo = false) {
    if (remuxActive) return;
    const saved = positionRef.current;
    switchPosRef.current = saved;
    wasLoadedRef.current = false;
    endedRef.current = false;
    setLoaded(false);
    setError(null);
    setRemuxActive(true);
    closePanel('audio');
    const token = await AsyncStorage.getItem('token');
    const remuxUrl = `${BASE_URL}/remux?url=${encodeURIComponent(currentUrl)}${convertVideo ? '&video=1' : ''}`;
    remuxSourceRef.current = { uri: remuxUrl, headers: token ? { Authorization: `Bearer ${token}` } : undefined };
    player.replace(remuxSourceRef.current);
  }

  // Monta a cadeia de foco esquerda/direita da fileira de botoes inferior,
  // pulando os que nao estao presentes nesta tela (prevEp/nextEp/skip/audio/sub
  // sao condicionais).
  const btnChain = [
    prevEp && { ref: prevBtnRef },
    !live && { ref: seekBackRef },
    { ref: playBtnRef },
    !live && { ref: seekFwdRef },
    nextEp && { ref: nextBtnRef },
    live && { ref: listBtnRef },
    live && { ref: favBtnRef },
    availTracks.length > 1 && { ref: audioBtnRef },
    availSubs.length > 1 && { ref: subBtnRef },
  ].filter(Boolean);
  const focusNav = (i) => ({
    nextFocusLeft:  i > 0 ? findNodeHandle(btnChain[i - 1].ref.current) : undefined,
    nextFocusRight: i < btnChain.length - 1 ? findNodeHandle(btnChain[i + 1].ref.current) : undefined,
  });
  let chainIdx = 0;
  const idxPrev = prevEp ? chainIdx++ : -1;
  const idxSeekBack = live ? -1 : chainIdx++;
  const idxPlay = chainIdx++;
  const idxSeekFwd = live ? -1 : chainIdx++;
  const idxNext = nextEp ? chainIdx++ : -1;
  const idxList = live ? chainIdx++ : -1;
  const idxFav = live ? chainIdx++ : -1;
  const idxAudio = availTracks.length > 1 ? chainIdx++ : -1;
  const idxSub = availSubs.length > 1 ? chainIdx++ : -1;

  // ── Render ───────────────────────────────────────────────────────────────────
  return (
    <View style={s.root}>

      <VideoView
        key={surface}
        onFirstFrameRender={() => { firstFrameRef.current = true; }}
        player={player}
        style={StyleSheet.absoluteFill}
        contentFit="contain"
        nativeControls={false}
        surfaceType={surface >= 2 ? 'surfaceView' : 'textureView'}
      />

      {tg.active && (
        <View style={s.tgBadge} pointerEvents="none">
          <View style={s.tgRow}>
            <View style={[s.tgChip, tg.status !== 'ready' && { backgroundColor: 'rgba(251,191,36,0.18)' }]}>
              <View style={[s.tgDot, tg.status !== 'ready' && { backgroundColor: '#FBBF24' }]} />
              <Text style={[s.tgChipTxt, tg.status !== 'ready' && { color: '#FBBF24' }]}>
                {tg.status === 'ready' ? `Sincronizado · ${tg.members.length} assistindo` : tg.status === 'error' ? tg.error : 'Ressincronizando…'}
              </Text>
            </View>
            <View style={{ flexDirection: 'row' }}>
              {tg.members.slice(0, 4).map((m, i) => (
                <View key={m.id} style={[s.tgAv, { marginLeft: i ? -r(10) : 0, backgroundColor: ['#7c3aed', '#0ea5e9', '#f97316', '#e11d48'][i % 4], borderColor: m.voice ? '#22C55E' : '#0A0A0A' }]}>
                  <Text style={s.tgAvTxt}>{String(m.name || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase()}</Text>
                </View>
              ))}
            </View>
          </View>
          {tg.toasts.map(t => <Text key={t.id} style={s.tgToast}>{t.text}</Text>)}
        </View>
      )}

      {/* Loading */}
      {!error && !loaded && (
        <View style={s.center} pointerEvents="none">
          <View style={s.spinner} />
          <Text style={s.loadTxt}>Abrindo vídeo…</Text>
        </View>
      )}

      {/* Error */}
      {!!error && (
        <View style={s.center} pointerEvents="none">
          <Ionicons name="alert-circle" size={r(56)} color={ACCENT} />
          <Text style={s.errTitle}>Não foi possível reproduzir</Text>
          <Text style={s.errMsg}>{error}</Text>
          <Text style={s.errHint}>Pressione Voltar para sair</Text>
        </View>
      )}

      {/* Limite de telas simultâneas atingido */}
      {streamBlocked && (
        <View style={[s.center, { backgroundColor: 'rgba(0,0,0,0.96)' }]}>
          <Ionicons name="tv" size={r(56)} color={ACCENT} />
          <Text style={s.errTitle}>Limite de telas atingido</Text>
          <Text style={s.errMsg}>
            Já há {streamBlockInfo?.active ?? streamBlockInfo?.max_streams ?? 1}{' '}
            {streamBlockInfo?.active === 1 ? 'dispositivo reproduzindo' : 'dispositivos reproduzindo'} nesta conta.
          </Text>
          <Text style={s.errHint}>Pressione Voltar para sair</Text>
        </View>
      )}

      {/* Legenda (VTT externo parseado — expo-video não seleciona textTracks nativamente) */}
      {subtitleCues.length > 0 && (() => {
        const cue = subtitleCues.find(c => currentTime >= c.start && currentTime <= c.end);
        return cue ? (
          <View style={s.subtitleOverlay} pointerEvents="none">
            <Text style={s.subtitleText}>{cue.text}</Text>
          </View>
        ) : null;
      })()}

      {/* Controls overlay */}
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: ctrlOp }]} pointerEvents="box-none">

        <LinearGradient
          colors={['rgba(0,0,0,0.85)','rgba(0,0,0,0)','rgba(0,0,0,0)','rgba(0,0,0,0.75)','rgba(0,0,0,0.96)']}
          locations={[0, 0.22, 0.60, 0.82, 1]}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />

        {/* ── Top bar ──────────────────────────────────────────────────────── */}
        <View style={s.topBar}>
          <View style={s.backChip} pointerEvents="none">
            <Ionicons name="arrow-back" size={r(14)} color="#fff" />
            <Text style={s.backTxt}>Voltar</Text>
          </View>
          <View style={{ flex: 1, overflow: 'hidden' }}>
            <Text style={s.topTitle} numberOfLines={1}>{title}</Text>
            {seriesContext?.currentEpId && (() => {
              const ep = seriesContext.episodes.find(e => e.id === seriesContext.currentEpId);
              if (!ep) return null;
              return (
                <Text style={s.topSub}>
                  {`T${ep.season_number} · E${ep.episode_number}${ep.title ? ` · ${ep.title}` : ''}`}
                </Text>
              );
            })()}
          </View>
          {!live && !!VER_SHORT[trackKey] && (
            <View style={s.verBadge} pointerEvents="none">
              <Text style={s.verBadgeTxt}>{VER_SHORT[trackKey]}</Text>
            </View>
          )}
          {!live && !!nextEp && (
            <View style={s.nextBadge} pointerEvents="none">
              <Text style={s.nextBadgeTxt}>Próximo ep. disponível</Text>
            </View>
          )}
        </View>

        {/* ── Audio panel ──────────────────────────────────────────────────── */}
        {panel === 'audio' && (
          <View style={s.panelWrap}>
            <Text style={s.panelTitle}>Idioma de Áudio</Text>
            {availTracks.map((k, i) => (
              <PanelOpt
                key={k}
                label={TRACK_META[k]?.label}
                sub={TRACK_META[k]?.sub}
                active={trackKey === k}
                grabFocus={panelGrab && i === 0}
                onGrabbed={() => setPanelGrab(false)}
                onPress={() => switchTrack(k)}
                onFocus={onBtnFocus}
              />
            ))}
            <PanelOpt
              label="Sem som?"
              sub={remuxActive ? 'Já corrigido' : 'Corrigir áudio'}
              active={remuxActive}
              onPress={() => activateRemux()}
              onFocus={onBtnFocus}
            />
          </View>
        )}

        {/* ── Subtitle panel ───────────────────────────────────────────────── */}
        {panel === 'sub' && (
          <View style={s.panelWrap}>
            <Text style={s.panelTitle}>Legenda</Text>
            {availSubs.map((k, i) => (
              <PanelOpt
                key={k}
                label={SUB_META[k]}
                active={subKey === k}
                grabFocus={panelGrab && i === 0}
                onGrabbed={() => setPanelGrab(false)}
                onPress={() => switchSub(k)}
                onFocus={onBtnFocus}
              />
            ))}
          </View>
        )}

        {/* ── Bottom controls ───────────────────────────────────────────────── */}
        {!drawer && <View style={s.bottom}>

          {!!live && <Text style={s.liveHint}>▲▼ ou Canal +/− trocam de canal  ·  ☰ Menu abre a lista  ·  números vão direto ao canal</Text>}

          {/* Progress bar */}
          {!live && <View
            style={s.trackWrap}
            onLayout={e => { trackWRef.current = e.nativeEvent.layout.width; }}
            pointerEvents="none"
          >
            <View style={s.trackBg} />
            <Animated.View style={[s.trackBuf, {
              width: bufferAnim.interpolate({ inputRange: [0,1], outputRange: [0, trackWRef.current] }),
            }]} />
            <Animated.View style={[s.trackFill, {
              width: progressAnim.interpolate({ inputRange: [0,1], outputRange: [0, trackWRef.current] }),
            }]} />
            <Animated.View style={[s.trackDot, {
              left: progressAnim.interpolate({ inputRange: [0,1], outputRange: [0, trackWRef.current - r(9)] }),
            }]} />
          </View>}

          {/* Buttons row */}
          <View style={s.btnRow}>

            {/* Tempo atual */}
            <Text style={s.timeTxt}>{live ? 'AO VIVO' : fmt(displayPos)}</Text>

            {/* Controles esquerdos */}
            <View style={s.leftBtns}>
              {!!prevEp && (
                <CtrlBtn
                  ref={prevBtnRef}
                  icon="play-skip-back"
                  label={live ? 'Canal −' : 'Anterior'}
                  grabFocus={grabPrev}
                  onFocus={() => { setGrabPrev(false); onBtnFocus(); }}
                  onPress={() => gotoEp(prevEp)}
                  {...focusNav(idxPrev)}
                />
              )}
              {!live && <CtrlBtn
                ref={seekBackRef}
                icon="play-back"
                label="Voltar 10s"
                onFocus={onBtnFocus}
                onPress={() => seekBy(-SEEK_MS)}
                {...focusNav(idxSeekBack)}
              />}
              <PlayBtn
                ref={playBtnRef}
                isPlaying={isPlaying}
                grabFocus={grabPlay}
                onFocus={() => { setGrabPlay(false); onBtnFocus(); }}
                onPress={togglePlay}
                {...focusNav(idxPlay)}
              />
              {!live && <CtrlBtn
                ref={seekFwdRef}
                icon="play-forward"
                label="Avançar 10s"
                onFocus={onBtnFocus}
                onPress={() => seekBy(SEEK_MS)}
                {...focusNav(idxSeekFwd)}
              />}
              {!!nextEp && (
                <CtrlBtn
                  ref={nextBtnRef}
                  icon="play-skip-forward"
                  label={live ? 'Canal +' : 'Próximo'}
                  grabFocus={grabNext}
                  onFocus={() => { setGrabNext(false); onBtnFocus(); }}
                  onPress={() => gotoEp(nextEp)}
                  {...focusNav(idxNext)}
                />
              )}
              {!!live && (
                <CtrlBtn
                  ref={listBtnRef}
                  icon="list"
                  label="Canais"
                  grabFocus={grabList}
                  onFocus={() => { setGrabList(false); onBtnFocus(); }}
                  onPress={openDrawer}
                  {...focusNav(idxList)}
                />
              )}
              {!!live && (
                <CtrlBtn
                  ref={favBtnRef}
                  icon={isFavorite(favs, channel?.stream_id) ? 'star' : 'star-outline'}
                  label="Favorito"
                  active={isFavorite(favs, channel?.stream_id)}
                  onFocus={onBtnFocus}
                  onPress={() => toggleFavorite(channel)}
                  {...focusNav(idxFav)}
                />
              )}
            </View>

            <View style={{ flex: 1 }} />

            {/* Controles direitos */}
            <View style={s.rightBtns}>
              {availTracks.length > 1 && (
                <CtrlBtn
                  ref={audioBtnRef}
                  icon="volume-high-outline"
                  label="Áudio"
                  active={panel === 'audio'}
                  grabFocus={grabAudio}
                  onFocus={() => { setGrabAudio(false); onBtnFocus(); }}
                  onPress={() => panel === 'audio' ? closePanel('play') : openPanel('audio')}
                  {...focusNav(idxAudio)}
                />
              )}
              {availSubs.length > 1 && (
                <CtrlBtn
                  ref={subBtnRef}
                  icon="chatbubble-ellipses-outline"
                  label="CC"
                  active={panel === 'sub'}
                  grabFocus={grabSub}
                  onFocus={() => { setGrabSub(false); onBtnFocus(); }}
                  onPress={() => panel === 'sub' ? closePanel('play') : openPanel('sub')}
                  {...focusNav(idxSub)}
                />
              )}
            </View>

            {/* Duração total */}
            <Text style={[s.timeTxt, s.timeRight]}>{live ? '' : '-' + fmt(Math.max(0, displayDur - displayPos))}</Text>
          </View>
        </View>}
      </Animated.View>

      {(zapTo !== null || !!digits) && (
        <View style={s.zap} pointerEvents="none">
          <Text style={s.zapNum}>{digits || numberOf(zapTo)}</Text>
          <Text style={s.zapName} numberOfLines={1}>{zapTo !== null ? live.list[zapTo].name : 'Canal não encontrado'}</Text>
        </View>
      )}
      {!!notice && <View style={s.notice} pointerEvents="none"><Text style={s.noticeTxt} numberOfLines={1}>{notice}</Text></View>}
      {drawer && (
        <LiveChannelList list={live.list} index={live.index} favs={favs} numberOf={numberOf} title={live.cat}
          onSelect={i => { if (i === live.index) closeDrawer(); else openIndex(i); }} onToggleFav={toggleFavorite} />
      )}

      {!!prompt && (
        <View style={{ position: 'absolute', right: r(70), bottom: r(320) }}>
          <Pressable
            hasTVPreferredFocus
            onPress={() => {
              if (prompt === 'intro') {
                seekBy(skipTimes.intro_end * 1000 - displayPos);
                setDismissedPrompt(skipEpisodeId + 'intro');
                setGrabPlay(true);
              } else {
                gotoEp(nextEp);
              }
            }}
            style={({ focused }) => ({ backgroundColor: focused ? '#fff' : 'rgba(20,20,20,0.92)', borderRadius: r(10), borderWidth: 2, borderColor: '#fff', paddingHorizontal: r(34), paddingVertical: r(18) })}
          >
            {({ focused }) => (
              <Text style={{ color: focused ? '#0a0a0a' : '#fff', fontSize: r(24), fontWeight: '900' }}>
                {prompt === 'intro' ? 'Pular abertura' : 'Próximo episódio'}  ⏭
              </Text>
            )}
          </Pressable>
        </View>
      )}
    </View>
  );
}

// ── Styles ─────────────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  liveHint:     { color: '#B5B5B5', fontSize: r(20), marginBottom: r(16) },
  zap:          { position: 'absolute', zIndex: 40, top: r(150), right: r(60), flexDirection: 'row', alignItems: 'center', gap: r(22), backgroundColor: 'rgba(16,16,16,0.94)', borderRadius: r(16), paddingHorizontal: r(34), paddingVertical: r(22), maxWidth: r(900) },
  zapNum:       { color: '#fff', fontSize: r(52), fontWeight: '900' },
  zapName:      { color: '#E5E5E5', fontSize: r(32), fontWeight: '800', flexShrink: 1 },
  notice:       { position: 'absolute', zIndex: 41, top: r(150), alignSelf: 'center', backgroundColor: '#262626', borderRadius: r(14), borderWidth: 2, borderColor: '#FBBF24', paddingHorizontal: r(34), paddingVertical: r(18) },
  noticeTxt:    { color: '#fff', fontSize: r(28), fontWeight: '800' },
  tgBadge:      { position: 'absolute', top: r(24), right: r(32), zIndex: 30, alignItems: 'flex-end', gap: r(6) },
  tgRow:        { flexDirection: 'row', alignItems: 'center', gap: r(16) },
  tgChip:       { flexDirection: 'row', alignItems: 'center', gap: r(10), backgroundColor: 'rgba(34,197,94,0.18)', paddingHorizontal: r(22), paddingVertical: r(10), borderRadius: 999 },
  tgDot:        { width: r(12), height: r(12), borderRadius: r(6), backgroundColor: '#22C55E' },
  tgChipTxt:    { color: '#4ADE80', fontSize: r(26), fontWeight: '800' },
  tgAv:         { width: r(52), height: r(52), borderRadius: r(26), borderWidth: 3, alignItems: 'center', justifyContent: 'center' },
  tgAvTxt:      { color: '#fff', fontWeight: '800', fontSize: r(20) },
  tgBadgeTxt:   { color: '#fff', fontSize: r(15), fontWeight: '700', backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: r(14), paddingVertical: r(8), borderRadius: r(999), overflow: 'hidden' },
  tgToast:      { color: '#fff', fontSize: r(14), backgroundColor: 'rgba(229,9,20,0.85)', paddingHorizontal: r(12), paddingVertical: r(6), borderRadius: r(8), overflow: 'hidden' },
  root: { flex: 1, backgroundColor: '#000' },

  center: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center', alignItems: 'center', gap: r(16),
  },
  spinner: {
    width: r(52), height: r(52), borderRadius: r(26),
    borderWidth: 3, borderColor: 'rgba(255,255,255,0.1)',
    borderTopColor: ACCENT,
  },
  loadTxt:  { color: 'rgba(255,255,255,0.5)', fontSize: r(15), fontWeight: '600' },
  errTitle: { color: '#fff', fontSize: r(22), fontWeight: '800' },
  errMsg:   { color: '#888', fontSize: r(13), textAlign: 'center', maxWidth: W * 0.45 },
  errHint:  { color: '#444', fontSize: r(12), marginTop: r(4) },

  subtitleOverlay: { position: 'absolute', bottom: r(140), left: r(80), right: r(80), alignItems: 'center', zIndex: 10 },
  subtitleText: {
    color: '#fff', fontSize: r(20), fontWeight: '600', textAlign: 'center',
    backgroundColor: 'rgba(0,0,0,0.65)', paddingHorizontal: r(16), paddingVertical: r(6),
    borderRadius: r(6), overflow: 'hidden', lineHeight: r(28),
  },

  // Top bar
  topBar: {
    position: 'absolute', top: 0, left: 0, right: 0,
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: r(52), paddingTop: r(28), paddingBottom: r(10),
    gap: r(20),
  },
  backChip: {
    flexDirection: 'row', alignItems: 'center', gap: r(8),
    backgroundColor: 'rgba(255,255,255,0.10)',
    borderRadius: r(24), paddingHorizontal: r(18), paddingVertical: r(9),
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)',
  },
  backTxt:  { color: '#fff', fontSize: r(13), fontWeight: '700' },
  topTitle: {
    color: '#fff', fontSize: r(17), fontWeight: '700',
    textShadowColor: 'rgba(0,0,0,0.9)',
    textShadowOffset: { width: 0, height: 1 }, textShadowRadius: r(4),
  },
  topSub:   { color: 'rgba(255,255,255,0.5)', fontSize: r(12), marginTop: r(2) },
  verBadge: {
    backgroundColor: 'rgba(201,28,44,0.85)',
    borderRadius: r(6), paddingHorizontal: r(12), paddingVertical: r(6), marginRight: r(10),
  },
  verBadgeTxt: { color: '#fff', fontSize: r(12), fontWeight: '800', letterSpacing: 0.5 },
  nextBadge: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: r(6), paddingHorizontal: r(14), paddingVertical: r(6),
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)',
  },
  nextBadgeTxt: { color: 'rgba(255,255,255,0.5)', fontSize: r(12), fontWeight: '500' },

  // Panel
  panelWrap: {
    position: 'absolute', bottom: r(195), left: r(52),
    minWidth: r(300), maxWidth: r(420),
    backgroundColor: 'rgba(12,12,14,0.97)',
    borderRadius: r(14), borderWidth: 1, borderColor: 'rgba(255,255,255,0.09)',
    paddingVertical: r(12), paddingHorizontal: r(8),
    shadowColor: '#000', shadowOpacity: 0.8, shadowRadius: r(24), elevation: 12,
  },
  panelTitle: {
    fontSize: r(11), fontWeight: '800', color: 'rgba(255,255,255,0.3)',
    textTransform: 'uppercase', letterSpacing: 1.5,
    paddingHorizontal: r(16), paddingBottom: r(10),
  },

  // Bottom
  bottom: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    paddingHorizontal: r(52), paddingBottom: r(36),
  },

  // Progress track
  trackWrap: {
    height: r(6), marginBottom: r(24), position: 'relative',
  },
  trackBg: {
    position: 'absolute', left: 0, right: 0, top: 0, bottom: 0,
    backgroundColor: 'rgba(255,255,255,0.18)', borderRadius: r(3),
  },
  trackBuf: {
    position: 'absolute', left: 0, top: 0, bottom: 0,
    backgroundColor: 'rgba(255,255,255,0.28)', borderRadius: r(3),
  },
  trackFill: {
    position: 'absolute', left: 0, top: 0, bottom: 0,
    backgroundColor: ACCENT, borderRadius: r(3),
  },
  trackDot: {
    position: 'absolute', top: -(r(18) - r(6)) / 2,
    width: r(18), height: r(18), borderRadius: r(9),
    backgroundColor: '#fff',
    shadowColor: '#fff', shadowOpacity: 0.5, shadowRadius: r(8), elevation: 6,
  },

  // Button row
  btnRow: {
    flexDirection: 'row', alignItems: 'flex-end', gap: r(4),
  },
  timeTxt: {
    color: 'rgba(255,255,255,0.85)', fontSize: r(14), fontWeight: '700',
    minWidth: r(60), paddingBottom: r(6),
  },
  timeRight: { textAlign: 'right' },
  leftBtns:  { flexDirection: 'row', alignItems: 'center', gap: r(4) },
  rightBtns: { flexDirection: 'row', alignItems: 'center', gap: r(4) },

  // CtrlBtn circular
  ctrlBtn: {
    flexDirection: 'column', alignItems: 'center', gap: r(8),
    paddingHorizontal: r(6), paddingVertical: r(4),
    minWidth: r(72),
  },
  ctrlBtnFoc:    {},
  ctrlBtnActive: {},
  ctrlBtnCircle: {
    width: r(54), height: r(54), borderRadius: r(27),
    alignItems: 'center', justifyContent: 'center',
    borderWidth: r(3), borderColor: 'rgba(255,255,255,0.18)',
    backgroundColor: 'transparent',
  },
  // Mesmo motivo do playBtnCircleFoc: diferença antiga (borda branca 22%
  // opaca -> 100% opaca) era sutil demais pra notar de relance na TV.
  ctrlBtnCircleFoc: {
    borderColor: ACCENT,
    backgroundColor: 'rgba(201,28,44,0.25)',
    transform: [{ scale: 1.2 }],
  },
  ctrlBtnCircleActive: {
    borderColor: ACCENT,
    backgroundColor: 'rgba(201,28,44,0.2)',
  },
  ctrlBtnLabel: {
    fontSize: r(12), fontWeight: '600',
    color: 'rgba(255,255,255,0.45)', textAlign: 'center',
  },
  ctrlBtnLabelFoc: { color: '#fff' },

  // PlayBtn grande
  playBtnWrap: {
    flexDirection: 'column', alignItems: 'center', gap: r(10),
    paddingHorizontal: r(4),
  },
  playBtnCircle: {
    width: r(88), height: r(88), borderRadius: r(44),
    backgroundColor: 'rgba(255,255,255,0.55)',
    borderWidth: r(3), borderColor: 'transparent',
    alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOpacity: 0.6, shadowRadius: r(16), elevation: 8,
  },
  // Sem foco, o botão ficava sempre parecido (88% vs 100% de opacidade branca
  // era imperceptível) — dava a impressão de "travado" no play/pause mesmo
  // quando o foco já tinha ido pra outro botão. Diferença bem mais óbvia
  // agora: opaco+anel vermelho quando focado vs esmaecido quando não.
  playBtnCircleFoc: {
    backgroundColor: '#fff',
    borderColor: ACCENT,
    shadowColor: ACCENT, shadowOpacity: 0.7, shadowRadius: r(28), elevation: 14,
    transform: [{ scale: 1.15 }],
  },
});

// PanelOpt styles
const po = StyleSheet.create({
  item: {
    flexDirection: 'row', alignItems: 'center', gap: r(14),
    paddingHorizontal: r(20), paddingVertical: r(13),
    borderRadius: r(10), borderWidth: 2, borderColor: 'transparent',
  },
  itemFoc: {
    backgroundColor: 'rgba(255,255,255,0.10)',
    borderColor: 'rgba(255,255,255,0.6)',
  },
  radio: {
    width: r(20), height: r(20), borderRadius: r(10), flexShrink: 0,
    borderWidth: 2, borderColor: 'rgba(255,255,255,0.3)',
    alignItems: 'center', justifyContent: 'center',
  },
  radioDot: {
    width: r(8), height: r(8), borderRadius: r(4),
    backgroundColor: ACCENT,
  },
  label:       { fontSize: r(15), fontWeight: '500', color: 'rgba(255,255,255,0.7)' },
  labelActive: { color: '#fff', fontWeight: '700' },
  sub:         { fontSize: r(12), color: 'rgba(255,255,255,0.38)', marginTop: r(2) },
});
