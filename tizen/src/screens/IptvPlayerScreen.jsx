import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { KEY, useKeyDown } from '../hooks/useNav.js';
import { iptvAPI } from '../api/index.js';
import { iptvFav, isFavorite } from '../lib/iptvFav.js';

const ACCENT   = '#c91c2c';
const HIDE_MS  = 5000;

export default function IptvPlayerScreen() {
  const navigate  = useNavigate();
  const { state } = useLocation();
  const { url = '', id = null, name = '', logo = '', queue = [], index = 0, base = 0 } = state || {};
  const [favs, setFavs] = useState([]);
  const [zapTo, setZapTo] = useState(null);     // canal escolhido, ainda não aberto
  const zapRef = useRef(null);
  const zapTimer = useRef(null);
  const alive = useRef(true);

  const videoRef    = useRef(null);
  const hideTimer   = useRef(null);
  const retryRef    = useRef(0);

  const [ctrlVisible, setCtrlVisible] = useState(true);
  const [isPlaying,   setIsPlaying]   = useState(true);
  const [buffering,   setBuffering]   = useState(true);
  const [hasError,    setHasError]    = useState(false);

  const schedHide = useCallback(() => {
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setCtrlVisible(false), HIDE_MS);
  }, []);

  const showCtrl = useCallback(() => {
    setCtrlVisible(true);
    schedHide();
  }, [schedHide]);

  useEffect(() => {
    alive.current = true;
    schedHide();
    iptvFav.load().then(setFavs).catch(() => {});
    return () => { alive.current = false; clearTimeout(hideTimer.current); clearTimeout(zapTimer.current); };
  }, []);

  useEffect(() => {
    setBuffering(true); setHasError(false); setZapTo(null);
    zapRef.current = null;
    if (id != null) iptvFav.addRecent({ stream_id: id, name, stream_icon: logo }).catch(() => {});
  }, [url]);

  // vários toques seguidos só escolhem o canal; abre o último
  function zap(delta) {
    if (queue.length < 2) return;
    const i = ((zapRef.current === null ? index : zapRef.current) + delta + queue.length) % queue.length;
    zapRef.current = i;
    setZapTo(i);
    clearTimeout(zapTimer.current);
    zapTimer.current = setTimeout(async () => {
      const ch = queue[i];
      if (i === index) { zapRef.current = null; setZapTo(null); return; }
      try {
        const { data } = await iptvAPI.streamUrl(ch.stream_id);
        if (alive.current) navigate('/iptv-player', { replace: true, state: { ...state, url: data.url, id: ch.stream_id, name: ch.name, logo: ch.stream_icon || '', index: i } });
      } catch (e) { zapRef.current = null; setZapTo(null); }
    }, 700);
  }

  async function toggleFav() {
    if (id == null) return;
    const { list, synced } = await iptvFav.toggle({ stream_id: id, name, stream_icon: logo });
    setFavs(list);
    synced.then(setFavs).catch(() => {});
    showCtrl();
  }
  const isFav = id != null && isFavorite(favs, id);

  function togglePlay() {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play();
    else v.pause();
    showCtrl();
  }

  function retry() {
    const v = videoRef.current;
    if (!v) return;
    retryRef.current += 1;
    setHasError(false);
    setBuffering(true);
    v.load();
    v.play().catch(() => {});
    showCtrl();
  }

  useKeyDown(e => {
    const k = e.keyCode;
    if (k === KEY.BACK || k === KEY.BACKSPACE || k === 461) { e.preventDefault(); navigate(-1); return; }
    if (k === KEY.ENTER || k === KEY.PLAY || k === KEY.PAUSE) {
      e.preventDefault();
      if (hasError) { retry(); return; }
      togglePlay();
      return;
    }
    if (k === KEY.UP || k === KEY.CH_UP || k === 33) { e.preventDefault(); zap(1); }
    if (k === KEY.DOWN || k === KEY.CH_DOWN || k === 34) { e.preventDefault(); zap(-1); }
    if (k === KEY.YELLOW || k === 70) { e.preventDefault(); toggleFav(); }
    showCtrl();
  });

  if (!url) return (
    <div style={absCenter}>
      <div style={{ color: '#fff', fontSize: 18 }}>URL inválida</div>
      <button onClick={() => navigate(-1)} style={backBtn}>Voltar</button>
    </div>
  );

  return (
    <div
      style={{ width: '100%', height: '100%', background: '#000', position: 'relative', overflow: 'hidden' }}
      onClick={showCtrl}
    >
      {/* Video */}
      <video
        key={url}
        ref={videoRef}
        src={url}
        autoPlay
        style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
        onPlay={() => { setIsPlaying(true); setBuffering(false); setHasError(false); }}
        onPause={() => setIsPlaying(false)}
        onWaiting={() => setBuffering(true)}
        onPlaying={() => setBuffering(false)}
        onCanPlay={() => setBuffering(false)}
        onError={() => { setHasError(true); setBuffering(false); }}
      />

      {zapTo !== null && queue[zapTo] && (
        <div style={{ position: 'absolute', top: 130, right: 52, zIndex: 10, display: 'flex', gap: 18, alignItems: 'center', padding: '18px 28px', borderRadius: 14, background: 'rgba(16,16,16,0.94)', color: '#fff' }}>
          <b style={{ fontSize: 36 }}>{100 + base + zapTo + 1}</b>
          <span style={{ fontSize: 24, fontWeight: 800 }}>{queue[zapTo].name}</span>
        </div>
      )}

      {/* Buffering spinner */}
      {buffering && !hasError && (
        <div style={absCenter}>
          <div style={{ width: 60, height: 60, border: '4px solid rgba(255,255,255,0.08)', borderTopColor: ACCENT, borderRadius: '50%', animation: 'spin 0.85s linear infinite' }} />
          <div style={{ color: 'rgba(255,255,255,0.4)', fontSize: 14, marginTop: 18 }}>Carregando canal…</div>
        </div>
      )}

      {/* Error */}
      {hasError && (
        <div style={{ ...absCenter, background: 'rgba(0,0,0,0.88)', flexDirection: 'column', gap: 16 }}>
          <div style={{ fontSize: 52 }}>⚠️</div>
          <div style={{ fontSize: 22, fontWeight: 800, color: '#fff' }}>Canal indisponível</div>
          <div style={{ fontSize: 14, color: 'rgba(255,255,255,0.4)', textAlign: 'center', maxWidth: 480 }}>
            Verifique sua conexão ou tente outro canal.
          </div>
          <div style={{ display: 'flex', gap: 16, marginTop: 12 }}>
            <button onClick={retry} style={{ ...accentBtnSt }}>Tentar novamente</button>
            <button onClick={() => navigate(-1)} style={{ ...ghostBtnSt }}>Voltar</button>
          </div>
        </div>
      )}

      {/* Controls overlay */}
      <div style={{
        position: 'absolute', inset: 0,
        opacity: ctrlVisible ? 1 : 0,
        transition: 'opacity 0.35s ease',
        pointerEvents: ctrlVisible ? 'auto' : 'none',
      }}>
        {/* Gradient top */}
        <div style={{
          position: 'absolute', top: 0, left: 0, right: 0, height: 160,
          background: 'linear-gradient(to bottom, rgba(0,0,0,0.82) 0%, transparent 100%)',
          pointerEvents: 'none',
        }} />
        {/* Gradient bottom */}
        <div style={{
          position: 'absolute', bottom: 0, left: 0, right: 0, height: 120,
          background: 'linear-gradient(to top, rgba(0,0,0,0.75) 0%, transparent 100%)',
          pointerEvents: 'none',
        }} />

        {/* Top bar */}
        <div style={{
          position: 'absolute', top: 0, left: 0, right: 0,
          display: 'flex', alignItems: 'center', gap: 20,
          padding: '32px 52px',
        }}>
          <button
            onClick={() => navigate(-1)}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 8,
              background: 'rgba(255,255,255,0.10)', border: '1.5px solid rgba(255,255,255,0.15)',
              borderRadius: 30, padding: '9px 20px',
              color: '#fff', fontSize: 14, fontWeight: 700, cursor: 'pointer',
              backdropFilter: 'blur(6px)',
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z"/></svg>
            Voltar
          </button>

          {!!logo && (
            <img src={logo} alt="" style={{ width: 52, height: 38, objectFit: 'contain', borderRadius: 4, background: 'rgba(255,255,255,0.08)', padding: 3 }} />
          )}

          <div style={{ flex: 1, fontSize: 18, fontWeight: 700, color: '#fff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {name}
          </div>

          {isFav && <span style={{ fontSize: 26, color: '#FBBF24' }}>★</span>}

          {/* LIVE badge */}
          <div style={{
            display: 'flex', alignItems: 'center', gap: 7,
            background: ACCENT, borderRadius: 7, padding: '7px 14px',
          }}>
            <div style={{ width: 7, height: 7, borderRadius: '50%', background: '#fff', animation: 'glow 1.8s ease-in-out infinite' }} />
            <span style={{ fontSize: 12, fontWeight: 800, color: '#fff', letterSpacing: 1 }}>AO VIVO</span>
          </div>
        </div>

        {/* Center play/pause */}
        {!buffering && !hasError && (
          <div style={{
            position: 'absolute', inset: 0,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            pointerEvents: 'none',
          }}>
            {!isPlaying && (
              <div style={{
                width: 90, height: 90, borderRadius: '50%',
                background: 'rgba(255,255,255,0.92)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                boxShadow: '0 0 40px rgba(255,255,255,0.25), 0 8px 32px rgba(0,0,0,0.6)',
              }}>
                <svg width="36" height="36" viewBox="0 0 24 24" fill="#0a0a0a">
                  <path d="M8 5v14l11-7z"/>
                </svg>
              </div>
            )}
          </div>
        )}

        {/* Bottom bar */}
        <div style={{
          position: 'absolute', bottom: 0, left: 0, right: 0,
          padding: '0 52px 32px',
          display: 'flex', alignItems: 'center', gap: 16,
        }}>
          {/* Play/pause button */}
          <button
            onClick={togglePlay}
            style={{
              width: 52, height: 52, borderRadius: '50%',
              background: 'rgba(255,255,255,0.15)',
              border: '2px solid rgba(255,255,255,0.3)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            {isPlaying ? (
              <svg width="22" height="22" viewBox="0 0 24 24" fill="#fff"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>
            ) : (
              <svg width="22" height="22" viewBox="0 0 24 24" fill="#fff" style={{ marginLeft: 3 }}><path d="M8 5v14l11-7z"/></svg>
            )}
          </button>
          <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.45)', fontWeight: 500 }}>
            📡 Transmissão ao vivo{queue.length > 1 ? ' · ▲▼ ou Canal +/− trocam de canal' : ''} · botão amarelo {isFav ? 'tira dos favoritos' : 'favorita'}
          </div>
        </div>
      </div>
    </div>
  );
}

const absCenter = {
  position: 'absolute', inset: 0,
  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
  gap: 12,
};
const accentBtnSt = {
  background: ACCENT, border: 'none', borderRadius: 10, padding: '12px 28px',
  color: '#fff', fontSize: 15, fontWeight: 700, cursor: 'pointer',
};
const ghostBtnSt = {
  background: 'rgba(255,255,255,0.08)', border: '1.5px solid rgba(255,255,255,0.18)',
  borderRadius: 10, padding: '12px 28px',
  color: '#fff', fontSize: 15, fontWeight: 700, cursor: 'pointer',
};
const backBtn = {
  background: 'rgba(255,255,255,0.08)', border: '1.5px solid rgba(255,255,255,0.15)',
  borderRadius: 10, padding: '12px 28px', color: '#fff', fontSize: 15, fontWeight: 700, cursor: 'pointer', marginTop: 20,
};
