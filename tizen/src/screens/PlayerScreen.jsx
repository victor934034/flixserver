import React, { useRef, useState, useEffect, useLayoutEffect, useCallback, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useTogether } from '../lib/together.js';
import { introVisible, creditsStart } from '../lib/skipRules.js';
import { parseVodRef, iptvSubtitles, iptvSkipTimes } from '../lib/iptvEpisodes.js';
import { KEY, useKeyDown } from '../hooks/useNav.js';
import { useAuth } from '../contexts/AuthContext.jsx';
import api, { historyAPI, BASE_URL } from '../api/index.js';

const SEEK_S             = 10;
const HIDE_MS            = 5000;
const ACCENT             = '#c91c2c';
const INITIAL_BUFFER_S   = 2;  // segundos de buffer antes do primeiro play
const MID_BUFFER_S       = 12; // segundos de buffer para retomar após stall mid-playback

const TRACK_META = {
  dubbing:   { label: 'Dublado',   sub: 'Áudio em português' },
  subtitled: { label: 'Legendado', sub: 'Áudio original' },
  cinema:    { label: 'Cinema',    sub: 'Sem legenda' },
  color:     { label: 'Colorido',  sub: 'Versão colorida' },
  bw:        { label: 'P&B',       sub: 'Preto e branco' },
};
const SUB_META = { pt: 'Português', en: 'English', es: 'Español', off: 'Desativado' };

function fmt(sec) {
  if (!sec || isNaN(sec)) return '0:00';
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  if (h > 0) return h + ':' + String(m % 60).padStart(2,'0') + ':' + String(s % 60).padStart(2,'0');
  return m + ':' + String(s % 60).padStart(2,'0');
}

// ── Icons ─────────────────────────────────────────────────────────────────────
const IC = {
  play: (
    <svg width="32" height="32" viewBox="0 0 24 24" fill="#0a0a0a">
      <path d="M8 5v14l11-7z"/>
    </svg>
  ),
  pause: (
    <svg width="28" height="28" viewBox="0 0 24 24" fill="#0a0a0a">
      <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>
    </svg>
  ),
  back10: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z"/>
      <text x="12" y="14.5" textAnchor="middle" fontSize="5" fontWeight="bold" fill="currentColor">10</text>
    </svg>
  ),
  fwd10: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 5V1l5 5-5 5V7c-3.31 0-6 2.69-6 6s2.69 6 6 6 6-2.69 6-6h2c0 4.42-3.58 8-8 8s-8-3.58-8-8 3.58-8 8-8z"/>
      <text x="12" y="14.5" textAnchor="middle" fontSize="5" fontWeight="bold" fill="currentColor">10</text>
    </svg>
  ),
  prev: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
      <path d="M6 6h2v12H6zm3.5 6 8.5 6V6z"/>
    </svg>
  ),
  next: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
      <path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/>
    </svg>
  ),
  skip: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
      <path d="M5.58 16.89 10.47 12 5.58 7.11 7 5.7l6 6-6 6zM16 6h2v12h-2z"/>
    </svg>
  ),
  audio: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
      <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/>
    </svg>
  ),
  cc: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
      <path d="M19 4H5c-1.11 0-2 .9-2 2v12c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm-8 7H9.5v-.5h-2v3h2V13H11v1c0 .55-.45 1-1 1H7c-.55 0-1-.45-1-1v-4c0-.55.45-1 1-1h3c.55 0 1 .45 1 1v1zm7 0h-1.5v-.5h-2v3h2V13H18v1c0 .55-.45 1-1 1h-3c-.55 0-1-.45-1-1v-4c0-.55.45-1 1-1h3c.55 0 1 .45 1 1v1z"/>
    </svg>
  ),
  config: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
      <path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z"/>
    </svg>
  ),
  back: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
      <path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z"/>
    </svg>
  ),
};

function CtrlBtn({ id, label, icon, focused, onClick, active }) {
  return (
    <button
      onClick={onClick}
      style={{
        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8,
        background: 'none', border: 'none', cursor: 'pointer', padding: '4px 6px',
        minWidth: 72,
      }}
    >
      <div style={{
        width: 54, height: 54, borderRadius: '50%',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        border: focused
          ? '2.5px solid #fff'
          : active ? '2px solid ' + ACCENT : '2px solid rgba(255,255,255,0.22)',
        background: focused
          ? 'rgba(255,255,255,0.18)'
          : active ? 'rgba(201,28,44,0.2)' : 'transparent',
        color: active && !focused ? ACCENT : 'rgba(255,255,255,0.88)',
        boxShadow: focused ? '0 0 18px rgba(255,255,255,0.25)' : 'none',
      }}>
        {icon}
      </div>
      <span style={{
        fontSize: 12, fontWeight: 600,
        color: focused ? '#fff' : 'rgba(255,255,255,0.45)',
        whiteSpace: 'nowrap', letterSpacing: 0.3,
      }}>
        {label}
      </span>
    </button>
  );
}

function PlayBtn({ paused, focused, onClick }) {
  return (
    <button
      onClick={onClick}
      style={{
        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10,
        background: 'none', border: 'none', cursor: 'pointer', padding: '0 4px',
      }}
    >
      <div style={{
        width: 88, height: 88, borderRadius: '50%',
        background: focused ? '#fff' : 'rgba(255,255,255,0.88)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        boxShadow: focused
          ? '0 0 0 6px rgba(255,255,255,0.28), 0 0 40px rgba(255,255,255,0.35), 0 8px 32px rgba(0,0,0,0.6)'
          : '0 4px 24px rgba(0,0,0,0.6)',
        flexShrink: 0,
      }}>
        {paused ? IC.play : IC.pause}
      </div>
      <span style={{
        fontSize: 13, fontWeight: 700,
        color: focused ? '#fff' : 'rgba(255,255,255,0.5)',
        letterSpacing: 0.3,
      }}>
        {paused ? 'Reproduzir' : 'Pausar'}
      </span>
    </button>
  );
}

function PanelOpt({ label, sub, active, focused, onClick }) {
  return (
    <button
      onClick={onClick}
      style={{
        display: 'flex', alignItems: 'center', gap: 14,
        padding: '13px 20px', borderRadius: 10, cursor: 'pointer',
        outline: 'none', width: '100%', textAlign: 'left',
        background: focused ? 'rgba(255,255,255,0.10)' : 'transparent',
        border: focused ? '2px solid rgba(255,255,255,0.6)' : '2px solid transparent',
      }}
    >
      <div style={{
        width: 20, height: 20, borderRadius: '50%', flexShrink: 0,
        border: '2px solid ' + (active ? ACCENT : 'rgba(255,255,255,0.3)'),
        background: active ? ACCENT : 'transparent',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        {active && <div style={{ width: 7, height: 7, borderRadius: '50%', background: '#fff' }} />}
      </div>
      <div>
        <div style={{ fontSize: 15, fontWeight: active ? 700 : 500, color: active ? '#fff' : 'rgba(255,255,255,0.7)' }}>
          {label}
        </div>
        {sub && <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.38)', marginTop: 2 }}>{sub}</div>}
      </div>
    </button>
  );
}

// Cada episódio ganha um player novo. Sem isso a tela era reaproveitada com o
// estado do anterior (posição de retomada, áudio corrigido) e o progresso dele se
// perdia. A pausa dá tempo de a TV liberar o decodificador de vídeo.
// O que o histórico precisa saber do episódio que está tocando (do IPTV ou nosso)
const epMeta = (ep, cur, seriesTitle) => (ep.iptv
  ? { iptv_ref: ep.iptvRef, iptv_tmdb: cur && cur.iptv_tmdb, iptv_meta: { title: seriesTitle || (cur && cur.iptv_meta && cur.iptv_meta.title) || '', episode_title: ep.title || '', poster_url: (cur && cur.iptv_meta && cur.iptv_meta.poster_url) || '' }, series_id: cur && cur.series_id }
  : { content_type: 'episode', content_id: ep.id, episode_id: ep.id, series_id: cur && cur.series_id });

export default function PlayerScreen() {
  const { key } = useLocation();
  const [shown, setShown] = useState(key);
  useEffect(() => {
    if (shown === key) return undefined;
    const t = setTimeout(() => setShown(key), 400);
    return () => clearTimeout(t);
  }, [key, shown]);
  if (shown !== key) return <div style={{ width: '100%', height: '100%', background: '#000' }} />;
  return <Player key={shown} />;
}

function Player() {
  const navigate          = useNavigate();
  const { state }         = useLocation();
  const { activeProfile } = useAuth();
  const {
    url:        initialUrl = '',
    title                  = '',
    tracks                 = {},
    subtitles              = {},
    seriesContext          = null,
    contentMeta            = null,
    startAt                = null,
    room                   = null,
  } = state || {};

  const availTracks = ['dubbing','subtitled','cinema','color','bw'].filter(k => !!tracks[k]);
  const availSubs   = [].concat(['pt','en','es'].filter(k => !!subtitles[k]), ['off']);
  const initTrack   = availTracks.find(k => tracks[k] === initialUrl) || availTracks[0] || 'dubbing';

  const videoRef      = useRef(null);
  const hideTimer     = useRef(null);
  const switchPos     = useRef(startAt && startAt > 5 ? startAt : null);
  const wasLoaded     = useRef(false);
  const bufferingRef     = useRef(false);
  const forcedPauseRef   = useRef(false);  // true quando pausamos manualmente para encher buffer
  const stallTimerRef    = useRef(null);
  const stallSinceRef    = useRef(0);      // desde quando está pausado enchendo o buffer
  const initialPlayedRef = useRef(false);  // true após o primeiro v.play()
  const initPlayTimerRef = useRef(null);   // fallback timer para iniciar mesmo sem buffer ideal
  const lastTickRef      = useRef(0);      // throttle react state updates
  const ctRef            = useRef(0);      // current time ref (no re-render)
  const durRef           = useRef(0);      // duration ref
  const autoRemuxTriedRef = useRef(false); // evita loop se o remux também falhar

  // DOM refs for direct updates (bypass React reconciler — critical for TV performance)
  const playFillRef   = useRef(null);
  const playThumbRef  = useRef(null);
  const bufFillRef    = useRef(null);
  const timeLeftRef   = useRef(null);
  const timeDurRef    = useRef(null);

  const [trackKey,     setTrackKey]     = useState(initTrack);
  const [subKey,       setSubKey]       = useState('off');
  const [panel,        setPanel]        = useState(null);
  const [ctrlVisible,  setCtrlVisible]  = useState(true);
  const [loaded,       setLoaded]       = useState(false);
  const [started,      setStarted]      = useState(false); // true após o primeiro frame renderizado
  const [buffering,    setBuffering]    = useState(false);
  const [error,        setError]        = useState(null);
  const [currentTime,  setCurrentTime]  = useState(0); // 1Hz — only for skipIntro button
  const [duration,     setDuration]     = useState(0);
  const [paused,       setPaused]       = useState(false);
  const [focusedBtn,   setFocusedBtn]   = useState(2);
  const [focusedPanel, setFocusedPanel] = useState(0);
  const [remuxActive,  setRemuxActive]  = useState(false);
  const [streamBlocked, setStreamBlocked] = useState(false);
  const [streamBlockInfo, setStreamBlockInfo] = useState(null);
  const sessionIdRef = useRef(Math.random().toString(36).slice(2) + Date.now());

  const rawUrl      = tracks[trackKey] || initialUrl;
  // Fallback pra AC3/DTS/HE-AAC que o browser não decodifica — reencoda o
  // áudio pra AAC ao vivo, mesmo endpoint usado pelo player web e pela TV.
  const remuxUrl    = rawUrl ? `${BASE_URL}/api/remux?url=${encodeURIComponent(rawUrl)}` : null;
  const currentUrl  = remuxActive ? remuxUrl : rawUrl;

  // ── Assistir juntos: sincroniza play/pause/seek com a sala ──
  const tg = useTogether(room ? String(room) : null);
  const applyingRemote = useRef(false);
  const tgRef = useRef(tg);
  tgRef.current = tg;
  useEffect(() => {
    if (!tg.active) return undefined;
    const v = videoRef.current;
    if (!v) return undefined;
    const unlock = () => setTimeout(() => { applyingRemote.current = false; }, 500);
    const local = (type) => {
      const t = tgRef.current;
      if (applyingRemote.current || t.status !== 'ready' || forcedPauseRef.current) return;
      t.emit({ type, playing: !v.paused, time: v.currentTime });
    };
    const onPlay = () => local('play');
    const onPause = () => local('pause');
    const onSeeked = () => local('seek');
    v.addEventListener('play', onPlay);
    v.addEventListener('pause', onPause);
    v.addEventListener('seeked', onSeeked);
    const apply = (ev) => {
      if (ev.type === 'version' || ev.type === 'subtitle') return;
      const cur = videoRef.current;
      if (!cur) return;
      const lag = ev.playing ? Math.max(0, (tgRef.current.serverNow() - ev.t) / 1000) : 0;
      const target = ev.time + lag;
      applyingRemote.current = true;
      const tol = ev.type === 'tick' ? 1.2 : 0.35;
      if (Math.abs(cur.currentTime - target) > tol) cur.currentTime = target;
      if (ev.playing && cur.paused) cur.play().catch(() => {});
      if (!ev.playing && !cur.paused) cur.pause();
      unlock();
    };
    const unsub = tg.subscribe(apply);
    const tick = setInterval(() => {
      const t = tgRef.current;
      if (t.isHost && t.status === 'ready' && !v.paused) t.emit({ type: 'tick', playing: true, time: v.currentTime });
    }, 4000);
    return () => {
      v.removeEventListener('play', onPlay); v.removeEventListener('pause', onPause); v.removeEventListener('seeked', onSeeked);
      unsub(); clearInterval(tick);
    };
  }, [tg.active]);
  useEffect(() => {
    const st0 = tg.initialState;
    if (!st0) return;
    const v = videoRef.current;
    if (!v) return;
    const go = () => {
      const lag = st0.playing ? Math.max(0, (tg.serverNow() - st0.t) / 1000) : 0;
      applyingRemote.current = true;
      v.currentTime = st0.time + lag;
      if (st0.playing) v.play().catch(() => {}); else v.pause();
      setTimeout(() => { applyingRemote.current = false; }, 800);
    };
    if (v.readyState >= 1) go(); else v.addEventListener('loadedmetadata', go, { once: true });
  }, [tg.initialState]);
  useEffect(() => { if (tg.status === 'ended') navigate(-1); }, [tg.status]);


  const activateRemux = useCallback(() => {
    if (remuxActive || !rawUrl) return;
    switchPos.current = ctRef.current;
    wasLoaded.current = false;
    initialPlayedRef.current = false;
    clearTimeout(initPlayTimerRef.current);
    setError(null);
    setRemuxActive(true);
    setPanel(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remuxActive, rawUrl]);

  // Limite de telas simultâneas por conta — mesmo endpoint/regra do app
  // mobile e da TV Android (backend conta por user_id, sem distinguir
  // plataforma). Sem isso, assistir pela LG nunca contava nem era
  // bloqueado pelo limite do plano.
  useEffect(() => {
    let alive = true;
    const sessionId = sessionIdRef.current;
    api.post('/api/streams/start', { session_id: sessionId, content_title: title })
      .then(() => {
        if (!alive) { api.delete('/api/streams/' + sessionId).catch(() => {}); return; }
      })
      .catch(e => {
        if (!alive) return;
        if (e.response && e.response.status === 429) {
          const v = videoRef.current;
          if (v) v.pause();
          setStreamBlocked(true);
          setStreamBlockInfo(e.response.data);
        }
      });
    const heartbeat = setInterval(() => {
      api.post('/api/streams/heartbeat/' + sessionId).catch(() => {});
    }, 30000);
    return () => {
      alive = false;
      clearInterval(heartbeat);
      api.delete('/api/streams/' + sessionId).catch(() => {});
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Inicia o primeiro play quando há INITIAL_BUFFER_S disponível (ou no timeout)
  const startInitialPlay = useCallback(() => {
    const v = videoRef.current;
    if (!v || initialPlayedRef.current) return;
    initialPlayedRef.current = true;
    clearTimeout(initPlayTimerRef.current);
    v.play().catch(() => {});
  }, []);

  // Poll buffered.end até MID_BUFFER_S estar disponível, então retoma após stall
  const checkBuffer = useCallback(() => {
    clearTimeout(stallTimerRef.current);
    const v = videoRef.current;
    if (!v || !forcedPauseRef.current) return;
    const ct = v.currentTime;
    let ahead = 0;
    for (let i = 0; i < v.buffered.length; i++) {
      if (v.buffered.start(i) <= ct + 0.5 && v.buffered.end(i) > ct) {
        ahead = v.buffered.end(i) - ct;
        break;
      }
    }
    if (!stallSinceRef.current) stallSinceRef.current = Date.now();
    if (ahead >= MID_BUFFER_S || Date.now() - stallSinceRef.current > 15000) {
      stallSinceRef.current = 0;
      forcedPauseRef.current = false;
      bufferingRef.current = false;
      setBuffering(false);
      v.play().catch(() => {});
    } else {
      stallTimerRef.current = setTimeout(checkBuffer, 500);
    }
  }, []);

  // Direct DOM update for progress — runs every frame without React re-render
  function updateProgressDOM(ct, dur) {
    if (!dur || !isFinite(dur)) return;
    const pct = ct / dur * 100;
    if (playFillRef.current)  playFillRef.current.style.width  = pct + '%';
    if (playThumbRef.current) playThumbRef.current.style.left  = pct + '%';
    if (timeLeftRef.current)  timeLeftRef.current.textContent  = fmt(ct);
    if (timeDurRef.current)   timeDurRef.current.textContent   = '-' + fmt(Math.max(0, dur - ct));
  }

  function updateBufferDOM(buf, dur) {
    if (!dur || !isFinite(dur) || !bufFillRef.current) return;
    bufFillRef.current.style.width = (buf / dur * 100) + '%';
  }

  // Verifica buffer disponível a cada evento progress e inicia quando pronto
  function onProgress() {
    const v = videoRef.current;
    if (!v || initialPlayedRef.current || !loaded) return;
    const ct = v.currentTime;
    let ahead = 0;
    for (let i = 0; i < v.buffered.length; i++) {
      if (v.buffered.start(i) <= ct + 0.5 && v.buffered.end(i) > ct) {
        ahead = v.buffered.end(i) - ct;
        break;
      }
    }
    if (ahead >= INITIAL_BUFFER_S) startInitialPlay();
  }

  const nextEp = useMemo(() => {
    if (!seriesContext) return null;
    const { seriesTitle, episodes, currentEpId } = seriesContext;
    const idx = episodes.findIndex(e => e.id === currentEpId);
    if (idx < 0 || idx >= episodes.length - 1) return null;
    const next    = episodes[idx + 1];
    const nextUrl = next.file_dubbing || next.file_subtitled || next.file_cinema || next.file_color || next.file_bw;
    if (!nextUrl) return null;
    const epLabel = 'T' + next.season_number + 'E' + String(next.episode_number).padStart(2,'0');
    return {
      url: nextUrl,
      title: seriesTitle + ' · ' + epLabel + (next.title ? ' · ' + next.title : ''),
      tracks:    { dubbing: next.file_dubbing||null, subtitled: next.file_subtitled||null, cinema: next.file_cinema||null, color: next.file_color||null, bw: next.file_bw||null },
      subtitles: { pt: next.subtitle_pt||null, en: next.subtitle_en||null, es: next.subtitle_es||null },
      seriesContext: Object.assign({}, seriesContext, { currentEpId: next.id }),
      contentMeta: epMeta(next, contentMeta, seriesTitle),
    };
  }, [seriesContext, contentMeta]);

  const prevEp = useMemo(() => {
    if (!seriesContext) return null;
    const { seriesTitle, episodes, currentEpId } = seriesContext;
    const idx = episodes.findIndex(e => e.id === currentEpId);
    if (idx <= 0) return null;
    const prev    = episodes[idx - 1];
    const prevUrl = prev.file_dubbing || prev.file_subtitled || prev.file_cinema || prev.file_color || prev.file_bw;
    if (!prevUrl) return null;
    const epLabel = 'T' + prev.season_number + 'E' + String(prev.episode_number).padStart(2,'0');
    return {
      url: prevUrl,
      title: seriesTitle + ' · ' + epLabel + (prev.title ? ' · ' + prev.title : ''),
      tracks:    { dubbing: prev.file_dubbing||null, subtitled: prev.file_subtitled||null, cinema: prev.file_cinema||null, color: prev.file_color||null, bw: prev.file_bw||null },
      subtitles: { pt: prev.subtitle_pt||null, en: prev.subtitle_en||null, es: prev.subtitle_es||null },
      seriesContext: Object.assign({}, seriesContext, { currentEpId: prev.id }),
      contentMeta: epMeta(prev, contentMeta, seriesTitle),
    };
  }, [seriesContext, contentMeta]);

  // ── Pular abertura / Próximo episódio ───────────────────────────────────────
  // Aviso flutuante, independente dos controles: OK faz a ação, Voltar esconde.
  // do IPTV a chave é o próprio identificador (série do fornecedor ou episódio que completa uma nossa)
  const iptvEp = /^(?:s:(\d+)|o:([0-9a-f-]{36})):(\d+)x(\d+)$/i.exec((contentMeta && contentMeta.iptv_ref) || '');
  const skipEpisodeId = contentMeta && contentMeta.content_type === 'episode' ? contentMeta.content_id : (iptvEp ? contentMeta.iptv_ref : null);
  const [skipInfo, setSkipInfo] = useState(null);       // { id, times }
  const [dismissedPrompt, setDismissedPrompt] = useState('');

  useEffect(() => {
    setSkipInfo(null);
    setDismissedPrompt('');
    if (!skipEpisodeId) return undefined;
    let alive = true;
    const ask = iptvEp
      ? iptvSkipTimes({ tmdb: iptvEp[1] ? contentMeta.iptv_tmdb : null, seriesId: iptvEp[2], season: iptvEp[3], episode: iptvEp[4] })
      : api.get('/api/episodes/' + skipEpisodeId + '/skip-times').then(r => r.data);
    ask.then(times => { if (alive && times) setSkipInfo({ id: skipEpisodeId, times }); }).catch(() => {});
    return () => { alive = false; };
  }, [skipEpisodeId]);

  const skipTimes = skipInfo && skipInfo.id === skipEpisodeId ? skipInfo.times : null;
  const creditsAt = creditsStart(skipTimes, duration);
  // numa sala "juntos" quem troca de episódio não é o aviso
  const promptKind = introVisible(skipTimes, currentTime, duration) ? 'intro'
    : (!room && nextEp && creditsAt !== null && currentTime >= creditsAt ? 'next' : null);
  const prompt = promptKind && dismissedPrompt !== skipEpisodeId + promptKind && !panel && !error && !streamBlocked ? promptKind : null;
  const dismissPrompt = () => setDismissedPrompt(skipEpisodeId + prompt);

  function runPrompt() {
    if (prompt === 'intro') {
      if (videoRef.current) videoRef.current.currentTime = skipTimes.intro_end;
      setCurrentTime(skipTimes.intro_end);
    } else if (prompt === 'next') {
      goEpisode(nextEp);
    }
  }

  // O progresso do atual é salvo ao sair; o novo entra já no "Continuar assistindo"
  const switchingEpRef = useRef(false);
  function goEpisode(ep) {
    if (ep.contentMeta && ep.contentMeta.content_type === 'episode') {
      historyAPI.save({ ...ep.contentMeta, progress: 1, duration: 0, only_if_new: true, profile_id: activeProfile ? activeProfile.id : null }).catch(() => {});
    }
    const vod = parseVodRef(ep.contentMeta && ep.contentMeta.iptv_ref);
    if (!vod) { navigate('/player', { state: ep, replace: true }); return; }
    // série do IPTV: a legenda do episódio novo é buscada na hora (sem segurar a troca por muito tempo)
    if (switchingEpRef.current) return;
    switchingEpRef.current = true;
    const from = window.location.href;
    Promise.race([
      iptvSubtitles({ tmdb: ep.contentMeta.iptv_tmdb, kind: 'episode', season: vod.season, episode: vod.episode }),
      new Promise(resolve => setTimeout(() => resolve({}), 6000)),
    ]).then(subs => {
      switchingEpRef.current = false;
      // se a pessoa saiu do player enquanto a legenda vinha, não volta
      if (window.location.href === from) navigate('/player', { state: Object.assign({}, ep, { subtitles: subs }), replace: true });
    });
  }

  const leftBtns = useMemo(() => {
    const b = [];
    if (prevEp) b.push({ id: 'prev',   label: 'Anterior',   icon: IC.prev });
    b.push(      { id: 'back10', label: 'Voltar 10s',  icon: IC.back10 });
    b.push(      { id: 'play',   label: null,           icon: null });
    b.push(      { id: 'fwd10',  label: 'Avançar 10s', icon: IC.fwd10 });
    if (nextEp) b.push({ id: 'next',   label: 'Próximo',    icon: IC.next });
    return b;
  }, [prevEp, nextEp]);

  const rightBtns = useMemo(() => {
    const b = [];
    if (availTracks.length > 1) b.push({ id: 'audio', label: 'Áudio',          icon: IC.audio });
    if (availSubs.length > 1)   b.push({ id: 'cc',    label: 'CC',             icon: IC.cc });
    b.push({ id: 'config', label: 'Configurações', icon: IC.config });
    return b;
  }, [availTracks.length, availSubs.length]);

  const allBtns = useMemo(() => [...leftBtns, ...rightBtns], [leftBtns, rightBtns]);

  const panelOptions = useMemo(() => {
    if (panel === 'audio')  return [
      ...availTracks.map(k => ({ key: k, label: TRACK_META[k]?.label, sub: TRACK_META[k]?.sub, active: k === trackKey })),
      { key: 'remux', label: 'Sem som?', sub: remuxActive ? 'Já corrigido' : 'Corrigir áudio', active: remuxActive },
    ];
    if (panel === 'sub')    return availSubs.map(k   => ({ key: k, label: SUB_META[k], active: k === subKey }));
    if (panel === 'config') return [{ key: 'quality', label: 'Qualidade: Auto', sub: 'Ajuste automático de qualidade', active: true }];
    return [];
  }, [panel, availTracks, availSubs, trackKey, subKey, remuxActive]);

  const showControls = useCallback(() => {
    setCtrlVisible(true);
    clearTimeout(hideTimer.current);
  }, []);

  const scheduleHide = useCallback(() => {
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => { if (!panel) setCtrlVisible(false); }, HIDE_MS);
  }, [panel]);

  useEffect(() => {
    if (paused || panel) showControls();
    else if (loaded) { showControls(); scheduleHide(); }
    return () => clearTimeout(hideTimer.current);
  }, [paused, panel, loaded]);

  // onTimeUpdate: update DOM directly every frame; update React state only 1x/sec
  function onTimeUpdate() {
    const v = videoRef.current;
    if (!v) return;
    const ct  = v.currentTime;
    const dur = v.duration || durRef.current;
    ctRef.current  = ct;
    durRef.current = dur;

    // Direct DOM — no React re-render, smooth on slow TV CPUs
    updateProgressDOM(ct, dur);
    if (v.buffered.length > 0) updateBufferDOM(v.buffered.end(v.buffered.length - 1), dur);

    // Clear buffering when video is progressing
    if (bufferingRef.current) { bufferingRef.current = false; setBuffering(false); }

    // React state update throttled to 1 Hz (only needed for skip-intro button visibility)
    const now = Date.now();
    if (now - lastTickRef.current >= 1000) {
      lastTickRef.current = now;
      setCurrentTime(ct);
    }
  }

  const saveHistory = useCallback(() => {
    const v = videoRef.current;
    if (!v || !contentMeta || v.currentTime < 5) return;
    // filme/episódio do IPTV: o ponto onde parou vai para o histórico do IPTV (mesmo "Continuar assistindo")
    if (contentMeta.iptv_ref) {
      const m = contentMeta.iptv_meta || {};
      api.post('/api/iptv/vod/progress', {
        ref: contentMeta.iptv_ref, title: m.title || undefined, episode_title: m.episode_title || undefined, poster_url: m.poster_url || undefined,
        progress: Math.floor(v.currentTime), duration: Math.floor(v.duration) || 0, profile_id: activeProfile ? activeProfile.id : null,
      }).catch(() => {});
      return;
    }
    historyAPI.save({
      ...contentMeta,
      progress: Math.floor(v.currentTime),
      duration: Math.floor(v.duration) || 0,
      profile_id: activeProfile ? activeProfile.id : null,
    }).catch(() => {});
  }, [contentMeta, activeProfile]);

  useEffect(() => {
    if (!contentMeta) return;
    const id = setInterval(saveHistory, 15000);
    // Botão Home do controle: a TV pode encerrar o app sem avisar mais
    const away = () => { if (document.hidden) saveHistory(); };
    document.addEventListener('visibilitychange', away);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', away); };
  }, [saveHistory, contentMeta, currentUrl]);

  // Ao sair: salva e solta o vídeo. A TV não libera o decodificador só por a tela
  // sumir, e abrir o próximo assim dava tela preta com som ou fechava o app.
  const saveRef = useRef(saveHistory);
  saveRef.current = saveHistory;
  useLayoutEffect(() => {
    const v = videoRef.current;
    return () => {
      saveRef.current();
      if (!v) return;
      v.pause();
      v.removeAttribute('src');
      v.load();
    };
  }, []);

  // ── Vigias: carregando sem fim, ou som sem imagem ──
  const reloadsRef = useRef(0);
  useEffect(() => {
    if (error || streamBlocked) return undefined;
    let still = 0, blind = 0, last = -1;
    const t = setInterval(() => {
      const v = videoRef.current;
      if (!v || document.hidden || reloadsRef.current >= 2) return;
      const waiting = !initialPlayedRef.current || forcedPauseRef.current || !v.paused;
      still = waiting && v.currentTime === last ? still + 5 : 0;
      blind = !v.paused && v.currentTime !== last && v.videoWidth === 0 ? blind + 5 : 0;
      last = v.currentTime;
      if (still < (remuxActive ? 60 : 30) && blind < 10) return;
      still = 0; blind = 0;
      reloadsRef.current += 1;
      const at = ctRef.current > 1 ? ctRef.current : switchPos.current;
      resetPlayerState();
      switchPos.current = at || null;
      v.load();
    }, 5000);
    return () => clearInterval(t);
  }, [error, streamBlocked, currentUrl, remuxActive]);

  function onCanPlay() {
    if (!wasLoaded.current) {
      wasLoaded.current = true;
      if (switchPos.current !== null) {
        videoRef.current.currentTime = switchPos.current;
        switchPos.current = null;
      }
    }
    setLoaded(true);
    bufferingRef.current = false;
    setBuffering(false);
    const dur = videoRef.current ? videoRef.current.duration || 0 : 0;
    durRef.current = dur;
    setDuration(dur);
    if (timeDurRef.current) timeDurRef.current.textContent = fmt(dur);
    // Fallback: se onProgress não acumular INITIAL_BUFFER_S em 25s, inicia mesmo assim
    initPlayTimerRef.current = setTimeout(startInitialPlay, 25000);
  }

  function resetPlayerState() {
    setLoaded(false);
    setStarted(false);
    setBuffering(false);
    initialPlayedRef.current = false;
    clearTimeout(initPlayTimerRef.current);
    wasLoaded.current = false;
    ctRef.current = 0;
    forcedPauseRef.current = false;
    clearTimeout(stallTimerRef.current);
    updateProgressDOM(0, 1);
    if (bufFillRef.current) bufFillRef.current.style.width = '0%';
    if (timeLeftRef.current) timeLeftRef.current.textContent = '0:00';
  }

  useEffect(() => {
    resetPlayerState();
    return () => {
      clearTimeout(stallTimerRef.current);
      clearTimeout(initPlayTimerRef.current);
    };
  }, [currentUrl]);

  function onVideoError() {
    // Tenta o remux automaticamente uma vez antes de desistir (só uma vez
    // por vídeo, pra não entrar em loop se o remux também falhar).
    if (!remuxActive && !autoRemuxTriedRef.current) {
      autoRemuxTriedRef.current = true;
      activateRemux();
    } else {
      setError('Não foi possível reproduzir o vídeo');
    }
  }

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    Array.from(v.textTracks || []).forEach(t => {
      t.mode = t.language === subKey ? 'showing' : 'disabled';
    });
  }, [subKey, loaded]);

  function execBtn(btn) {
    const v = videoRef.current;
    if (!btn) return;
    if (btn.id === 'play') {
      if (v) { if (paused) v.play(); else v.pause(); }
    } else if (btn.id === 'back10') {
      if (v) v.currentTime = Math.max(0, v.currentTime - SEEK_S);
    } else if (btn.id === 'fwd10') {
      if (v) v.currentTime = Math.min(v.duration || 0, v.currentTime + SEEK_S);
    } else if (btn.id === 'prev' && prevEp) {
      goEpisode(prevEp);
    } else if (btn.id === 'next' && nextEp) {
      goEpisode(nextEp);
    } else if (btn.id === 'audio') {
      setPanel(p => p === 'audio' ? null : 'audio'); setFocusedPanel(0);
    } else if (btn.id === 'cc') {
      setPanel(p => p === 'sub' ? null : 'sub'); setFocusedPanel(0);
    } else if (btn.id === 'config') {
      setPanel(p => p === 'config' ? null : 'config'); setFocusedPanel(0);
    }
  }

  useKeyDown(e => {
    const k = e.keyCode;
    if (prompt) {
      if (k === KEY.ENTER) { e.preventDefault(); if (!e.repeat) runPrompt(); return; }
      if (k === KEY.BACK || k === KEY.BACKSPACE) { e.preventDefault(); dismissPrompt(); return; }
      // andar pelos controles esconde o aviso e devolve o OK pra eles
      if (k === KEY.LEFT || k === KEY.RIGHT) dismissPrompt();
    }
    if (k === KEY.BACK || k === KEY.BACKSPACE) {
      e.preventDefault();
      if (panel) { setPanel(null); showControls(); return; }
      navigate(-1); return;
    }
    showControls();
    if (!paused) scheduleHide();
    const v = videoRef.current;
    if (panel) {
      if (k === KEY.UP)    { e.preventDefault(); setFocusedPanel(p => Math.max(0, p - 1)); }
      if (k === KEY.DOWN)  { e.preventDefault(); setFocusedPanel(p => Math.min(panelOptions.length - 1, p + 1)); }
      if (k === KEY.ENTER) {
        const opt = panelOptions[focusedPanel];
        if (!opt) return;
        if (panel === 'audio') {
          if (opt.key === 'remux') { activateRemux(); }
          else {
            if (opt.key !== trackKey) { switchPos.current = ctRef.current; setTrackKey(opt.key); }
            setPanel(null);
          }
        } else if (panel === 'sub') {
          setSubKey(opt.key); setPanel(null);
        }
      }
      return;
    }
    if (k === KEY.LEFT)    { e.preventDefault(); setFocusedBtn(b => Math.max(0, b - 1)); }
    if (k === KEY.RIGHT)   { e.preventDefault(); setFocusedBtn(b => Math.min(allBtns.length - 1, b + 1)); }
    if (k === KEY.UP || k === KEY.DOWN) { e.preventDefault(); }
    if (k === KEY.REWIND)   { if (v) v.currentTime = Math.max(0, v.currentTime - SEEK_S); }
    if (k === KEY.FAST_FWD) { if (v) v.currentTime = Math.min(v.duration || 0, v.currentTime + SEEK_S); }
    if (k === KEY.PLAY || k === KEY.PAUSE) { if (v) { if (paused) v.play(); else v.pause(); } }
    if (k === KEY.ENTER) { execBtn(allBtns[focusedBtn]); }
  }, [panel, focusedBtn, focusedPanel, panelOptions, paused, currentTime, prompt, nextEp, prevEp, trackKey, allBtns, activateRemux]);

  const subTracks = ['pt','en','es'].filter(k => !!subtitles[k]);

  return (
    <div
      style={{ width: '100%', height: '100%', background: '#000', position: 'relative', overflow: 'hidden' }}
      onMouseMove={() => { showControls(); if (!paused) scheduleHide(); }}
    >
      {prompt && (
        <div onClick={runPrompt} style={{ position: 'absolute', right: 70, bottom: 300, zIndex: 60, cursor: 'pointer', textAlign: 'right' }}>
          <div style={{ display: 'inline-block', background: '#fff', color: '#0a0a0a', borderRadius: 10, padding: '18px 34px', fontSize: 24, fontWeight: 900, boxShadow: '0 10px 40px rgba(0,0,0,0.6)' }}>
            {prompt === 'intro' ? 'Pular abertura' : 'Próximo episódio'}  ⏭
          </div>
          <div style={{ marginTop: 10, color: '#fff', fontSize: 16, textShadow: '0 2px 6px #000' }}>
            OK para {prompt === 'intro' ? 'pular' : 'assistir agora'} · Voltar para esconder
          </div>
        </div>
      )}
      <video
        ref={videoRef}
        src={currentUrl}
        playsInline
        preload="auto"
        style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
        onTimeUpdate={onTimeUpdate}
        onProgress={onProgress}
        onCanPlayThrough={() => startInitialPlay()}
        onDurationChange={() => {
          const dur = videoRef.current ? videoRef.current.duration || 0 : 0;
          durRef.current = dur;
          setDuration(dur);
          if (timeDurRef.current) timeDurRef.current.textContent = fmt(dur);
        }}
        onCanPlay={onCanPlay}
        onError={onVideoError}
        onPlay={() => { setStarted(true); setPaused(false); bufferingRef.current = false; setBuffering(false); }}
        onPause={() => { if (!forcedPauseRef.current) setPaused(true); }}
        onWaiting={() => {
          if (!loaded || !started) return; // durante pré-buffer inicial, não interfere
          bufferingRef.current = true;
          setBuffering(true);
          const v = videoRef.current;
          if (v && !v.paused) {
            forcedPauseRef.current = true;
            v.pause();
          }
          stallTimerRef.current = setTimeout(checkBuffer, 300);
        }}
        onPlaying={() => { forcedPauseRef.current = false; bufferingRef.current = false; setBuffering(false); }}
        onEnded={() => { if (nextEp) goEpisode(nextEp); else navigate(-1); }}
      >
        {subTracks.map(lang => (
          <track key={lang} kind="subtitles" label={SUB_META[lang]} srcLang={lang} src={subtitles[lang]} />
        ))}
      </video>

      {/* Initial loading — mostra enquanto pré-bufferiza (até onPlay disparar) */}
      {!error && !started && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 20, background: '#000' }}>
          <div style={{ width: 56, height: 56, border: '3px solid rgba(255,255,255,0.08)', borderTopColor: ACCENT, borderRadius: '50%', animation: 'spin 0.85s linear infinite' }} />
          <div style={{ fontSize: 16, color: 'rgba(255,255,255,0.4)', fontWeight: 600, letterSpacing: 1 }}>
            {loaded ? 'Carregando…' : 'Abrindo vídeo…'}
          </div>
        </div>
      )}

      {/* Buffering overlay — mid-play stall */}
      {!error && started && buffering && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
          <div style={{ width: 64, height: 64, border: '3px solid rgba(255,255,255,0.1)', borderTopColor: ACCENT, borderRadius: '50%', animation: 'spin 0.85s linear infinite' }} />
        </div>
      )}

      {/* Error */}
      {!!error && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.95)', gap: 18 }}>
          <svg width="60" height="60" viewBox="0 0 24 24" fill={ACCENT}><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/></svg>
          <div style={{ fontSize: 24, fontWeight: 800, color: '#fff' }}>Não foi possível reproduzir</div>
          <div style={{ fontSize: 14, color: 'rgba(255,255,255,0.45)', maxWidth: 480, textAlign: 'center' }}>{error}</div>
          <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.25)', marginTop: 8 }}>Pressione Voltar para sair</div>
        </div>
      )}

      {/* Limite de telas simultâneas atingido */}
      {streamBlocked && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.96)', gap: 18 }}>
          <svg width="56" height="56" viewBox="0 0 24 24" fill={ACCENT}><path d="M21 3H3c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h5v2h8v-2h5c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 14H3V5h18v12z"/></svg>
          <div style={{ fontSize: 24, fontWeight: 800, color: '#fff' }}>Limite de telas atingido</div>
          <div style={{ fontSize: 14, color: 'rgba(255,255,255,0.55)', maxWidth: 480, textAlign: 'center' }}>
            Já há {streamBlockInfo && (streamBlockInfo.active ?? streamBlockInfo.max_streams) || 1}{' '}
            {streamBlockInfo && streamBlockInfo.active === 1 ? 'dispositivo reproduzindo' : 'dispositivos reproduzindo'} nesta conta.
          </div>
          <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.25)', marginTop: 8 }}>Pressione Voltar para sair</div>
        </div>
      )}

      {/* Assistir juntos: chip de sincronia + avatares + avisos (design TV) */}
      {tg.active && (
        <div style={{ position: 'absolute', top: 36, right: 56, zIndex: 40, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 22px', borderRadius: 999, fontSize: 26, fontWeight: 800,
              background: tg.status === 'ready' ? 'rgba(34,197,94,0.18)' : 'rgba(251,191,36,0.18)', color: tg.status === 'ready' ? '#4ADE80' : '#FBBF24' }}>
              <span style={{ width: 12, height: 12, borderRadius: 6, background: tg.status === 'ready' ? '#22C55E' : '#FBBF24' }} />
              {tg.status === 'ready' ? 'Sincronizado · ' + tg.members.length + ' assistindo' : 'Ressincronizando…'}
            </div>
            <div style={{ display: 'flex' }}>
              {tg.members.slice(0, 4).map(function (m, i) {
                return (
                  <div key={m.id} style={{ width: 52, height: 52, borderRadius: 26, marginLeft: i ? -10 : 0, border: '3px solid ' + (m.voice ? '#22C55E' : '#0A0A0A'), background: ['#7c3aed', '#0ea5e9', '#f97316', '#e11d48'][i % 4], display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 20, color: '#fff', overflow: 'hidden' }}>
                    {m.avatar ? <img src={m.avatar} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : String(m.name || '?').trim().split(/\s+/).map(function (w) { return w[0]; }).slice(0, 2).join('').toUpperCase()}
                  </div>
                );
              })}
            </div>
          </div>
          {tg.toasts.map(function (t) {
            return <div key={t.id} style={{ padding: '10px 22px', borderRadius: 999, background: 'rgba(31,31,31,0.95)', border: '1px solid #2A2A2A', fontSize: 24, color: '#E5E5E5' }}>{t.text}</div>;
          })}
        </div>
      )}

      {/* Controls overlay */}
      <div style={{
        position: 'absolute', inset: 0,
        opacity: ctrlVisible ? 1 : 0,
        pointerEvents: ctrlVisible ? 'auto' : 'none',
      }}>
        <div style={{
          position: 'absolute', inset: 0, pointerEvents: 'none',
          background: 'linear-gradient(to bottom, rgba(0,0,0,0.85) 0%, transparent 22%, transparent 60%, rgba(0,0,0,0.75) 82%, rgba(0,0,0,0.96) 100%)',
        }} />

        {/* Top bar */}
        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, padding: '28px 52px', display: 'flex', alignItems: 'center', gap: 20 }}>
          <button
            onClick={() => navigate(-1)}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 10,
              background: 'rgba(255,255,255,0.10)', border: '1.5px solid rgba(255,255,255,0.15)',
              borderRadius: 40, padding: '9px 20px', color: '#fff', fontSize: 14, fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            {IC.back} Voltar
          </button>
          <div style={{ flex: 1, overflow: 'hidden' }}>
            <div style={{ fontSize: 18, fontWeight: 700, color: '#fff', textShadow: '0 2px 8px rgba(0,0,0,0.9)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {title}
            </div>
            {seriesContext && seriesContext.currentEpId && (
              <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.5)', marginTop: 2 }}>
                {(() => {
                  const ep = seriesContext.episodes.find(e => e.id === seriesContext.currentEpId);
                  if (!ep) return null;
                  return 'T' + ep.season_number + ' · E' + ep.episode_number + (ep.title ? ' · ' + ep.title : '');
                })()}
              </div>
            )}
          </div>
          {nextEp && (
            <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.5)', fontWeight: 500, background: 'rgba(255,255,255,0.08)', borderRadius: 6, padding: '6px 14px', border: '1px solid rgba(255,255,255,0.10)' }}>
              Próximo ep. disponível
            </div>
          )}
        </div>

        {/* Panel */}
        {!!panel && (
          <div style={{
            position: 'absolute', bottom: 200, left: 52,
            minWidth: 300, maxWidth: 420,
            background: 'rgba(12,12,14,0.97)', borderRadius: 14,
            border: '1px solid rgba(255,255,255,0.09)', padding: '12px 8px',
            boxShadow: '0 -16px 48px rgba(0,0,0,0.8)', zIndex: 10,
          }}>
            <div style={{ fontSize: 11, fontWeight: 800, color: 'rgba(255,255,255,0.3)', textTransform: 'uppercase', letterSpacing: 1.5, padding: '4px 16px 10px' }}>
              {panel === 'audio' ? 'Idioma de Áudio' : panel === 'sub' ? 'Legenda' : 'Configurações'}
            </div>
            {panelOptions.map((opt, i) => (
              <PanelOpt
                key={opt.key || i}
                label={opt.label}
                sub={opt.sub}
                active={opt.active}
                focused={focusedPanel === i}
                onClick={() => {
                  if (panel === 'audio') {
                    if (opt.key === 'remux') activateRemux();
                    else { if (opt.key !== trackKey) { switchPos.current = ctRef.current; setTrackKey(opt.key); } setPanel(null); }
                  }
                  else if (panel === 'sub') { setSubKey(opt.key); setPanel(null); }
                }}
              />
            ))}
          </div>
        )}

        {/* Bottom controls */}
        <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, padding: '0 52px 36px' }}>
          {/* Progress bar — só visual/informativa. Navegação e avanço/retrocesso
              acontecem pelos botões de controle, nunca arrastando/clicando a
              barra diretamente (evita seek acidental pelo D-pad/ponteiro). */}
          <div
            style={{ height: 6, background: 'rgba(255,255,255,0.18)', borderRadius: 3, marginBottom: 24, position: 'relative', pointerEvents: 'none' }}
          >
            {/* Buffer fill */}
            <div ref={bufFillRef} style={{ position: 'absolute', left: 0, top: 0, height: '100%', width: '0%', background: 'rgba(255,255,255,0.28)', borderRadius: 3 }} />
            {/* Play fill */}
            <div ref={playFillRef} style={{ position: 'absolute', left: 0, top: 0, height: '100%', width: '0%', background: ACCENT, borderRadius: 3 }} />
            {/* Thumb */}
            <div ref={playThumbRef} style={{ position: 'absolute', top: '50%', width: 18, height: 18, borderRadius: '50%', background: '#fff', boxShadow: '0 0 10px rgba(255,255,255,0.5)', transform: 'translate(-50%, -50%)', left: '0%' }} />
          </div>

          {/* Time + controls row */}
          <div style={{ display: 'flex', alignItems: 'flex-end' }}>
            {/* Time left */}
            <div ref={timeLeftRef} style={{ fontSize: 14, fontWeight: 700, color: 'rgba(255,255,255,0.85)', minWidth: 64, flexShrink: 0, paddingBottom: 6 }}>
              0:00
            </div>

            {/* Left buttons */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              {leftBtns.map((btn, i) => {
                const focused = focusedBtn === i;
                if (btn.id === 'play') {
                  return (
                    <PlayBtn
                      key="play"
                      paused={paused}
                      focused={focused}
                      onClick={() => { const v = videoRef.current; if (v) { if (paused) v.play(); else v.pause(); } }}
                    />
                  );
                }
                return <CtrlBtn key={btn.id} id={btn.id} label={btn.label} icon={btn.icon} focused={focused} onClick={() => execBtn(btn)} />;
              })}
            </div>

            <div style={{ flex: 1 }} />

            {/* Right buttons */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              {rightBtns.map((btn, i) => {
                const globalIdx = leftBtns.length + i;
                const focused   = focusedBtn === globalIdx;
                const isActive  = (btn.id === 'audio' && panel === 'audio') ||
                                  (btn.id === 'cc'    && panel === 'sub')   ||
                                  (btn.id === 'config' && panel === 'config');
                return <CtrlBtn key={btn.id} id={btn.id} label={btn.label} icon={btn.icon} focused={focused} active={isActive} onClick={() => execBtn(btn)} />;
              })}
            </div>

            {/* Duration */}
            <div ref={timeDurRef} style={{ fontSize: 14, fontWeight: 700, color: 'rgba(255,255,255,0.5)', minWidth: 64, flexShrink: 0, textAlign: 'right', paddingBottom: 6 }}>
              0:00
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
