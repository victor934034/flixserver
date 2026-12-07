import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Dimensions, PanResponder } from 'react-native';
import { getPref, setPref } from './prefs';

// Zoom e enquadramento do vídeo (filmes, séries e IPTV). A imagem é movida por
// Animated (sem re-renderizar o player a cada dedo); só o valor final vira estado.

export const FITS = [
  { key: 'contain', label: 'Ajustar', hint: 'Mostra a imagem inteira (pode sobrar barra preta)', icon: 'contract-outline' },
  { key: 'cover', label: 'Preencher', hint: 'Ocupa a tela toda, cortando as bordas', icon: 'expand-outline' },
  { key: 'fill', label: 'Esticar', hint: 'Estica a imagem para encher a tela (deforma)', icon: 'resize-outline' },
];
export const ZOOM_MIN = 1;
export const ZOOM_MAX = 4;
export const ZOOM_STEPS = [1, 1.25, 1.5, 2, 3];

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const round2 = v => Math.round(v * 100) / 100;

export function fitLabel(key) {
  return (FITS.find(f => f.key === key) || FITS[0]).label;
}

export function useVideoZoom() {
  const [fit, setFitState] = useState('contain');
  const [zoom, setZoomState] = useState(1);
  const [remember, setRememberState] = useState(false);

  const scale = useRef(new Animated.Value(1)).current;
  const tx = useRef(new Animated.Value(0)).current;
  const ty = useRef(new Animated.Value(0)).current;
  const cur = useRef({ s: 1, x: 0, y: 0 }).current;
  const fitRef = useRef('contain');
  const rememberRef = useRef(false);
  const listeners = useRef(new Set()).current;
  const gest = useRef({ n: 0, d0: 0, s0: 1, x0: 0, y0: 0, cx0: 0, cy0: 0 }).current;

  const say = text => listeners.forEach(fn => fn(text));
  const pct = s => `Zoom ${Math.round(s * 100)}%`;

  // limite do arrasto: a imagem ampliada nunca deixa a tela vazia
  const limits = s => {
    const { width: w, height: h } = Dimensions.get('window');
    return [((s - 1) * w) / 2, ((s - 1) * h) / 2];
  };

  const apply = (s, x, y, { commit = false, silent = true } = {}) => {
    s = clamp(s, ZOOM_MIN, ZOOM_MAX);
    const [mx, my] = limits(s);
    x = clamp(x, -mx, mx); y = clamp(y, -my, my);
    cur.s = s; cur.x = x; cur.y = y;
    scale.setValue(s); tx.setValue(x); ty.setValue(y);
    if (!silent) say(pct(s));
    if (commit) {
      setZoomState(round2(s));
      if (rememberRef.current) setPref('videoZoomLevel', round2(s));
    }
  };

  useEffect(() => {
    let alive = true;
    Promise.all([getPref('videoFit'), getPref('videoZoomRemember'), getPref('videoZoomLevel')]).then(([f, r, l]) => {
      if (!alive) return;
      if (FITS.some(x => x.key === f)) { fitRef.current = f; setFitState(f); }
      rememberRef.current = !!r; setRememberState(!!r);
      if (r && l > 1) apply(Number(l), 0, 0, { commit: true });
    });
    return () => { alive = false; };
  }, []);

  const setFit = key => {
    fitRef.current = key; setFitState(key); setPref('videoFit', key);
    say(fitLabel(key));
  };
  const setZoom = n => {
    const s = clamp(n, ZOOM_MIN, ZOOM_MAX);
    apply(s, s <= 1 ? 0 : (cur.x * s) / cur.s, s <= 1 ? 0 : (cur.y * s) / cur.s, { commit: true, silent: false });
  };
  const nudge = (dx, dy) => {
    const { width: w, height: h } = Dimensions.get('window');
    apply(cur.s, cur.x + dx * w * 0.08, cur.y + dy * h * 0.08, { commit: true });
  };
  const center = () => { apply(cur.s, 0, 0, { commit: true }); say('Centralizado'); };
  const reset = () => {
    apply(1, 0, 0, { commit: true });
    fitRef.current = 'contain'; setFitState('contain'); setPref('videoFit', 'contain');
    say('Imagem restaurada');
  };
  const setRemember = v => {
    rememberRef.current = v; setRememberState(v);
    setPref('videoZoomRemember', v);
    setPref('videoZoomLevel', v ? round2(cur.s) : 1);
  };
  // toque duplo: alterna entre "Ajustar" e "Preencher" (ou volta ao normal se já ampliou)
  const toggleQuick = () => {
    if (cur.s > 1.001 || fitRef.current !== 'contain') {
      apply(1, 0, 0, { commit: true });
      setFit('contain');
    } else setFit('cover');
  };

  const panHandlers = useMemo(() => {
    const touches = e => e.nativeEvent.touches || [];
    const dist = t => Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
    const centroid = t => ({
      x: t.reduce((a, p) => a + p.pageX, 0) / t.length,
      y: t.reduce((a, p) => a + p.pageY, 0) / t.length,
    });
    const rebase = e => {
      const t = touches(e);
      if (!t.length) return;
      const c = centroid(t);
      gest.n = t.length; gest.s0 = cur.s; gest.x0 = cur.x; gest.y0 = cur.y;
      gest.cx0 = c.x; gest.cy0 = c.y; gest.d0 = t.length > 1 ? dist(t) : 0;
    };
    const finish = () => {
      if (cur.s < 1.04) apply(1, 0, 0, { commit: true });
      else apply(cur.s, cur.x, cur.y, { commit: true });
    };
    return PanResponder.create({
      // só assume o toque com 2 dedos (pinça) ou arrastando com a imagem ampliada;
      // toque simples continua passando para o player
      onMoveShouldSetPanResponderCapture: (e, g) =>
        touches(e).length >= 2 || (cur.s > 1.001 && (Math.abs(g.dx) > 6 || Math.abs(g.dy) > 6)),
      onPanResponderGrant: rebase,
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: e => {
        const t = touches(e);
        if (!t.length) return;
        if (t.length !== gest.n) { rebase(e); return; }
        const c = centroid(t);
        const s = t.length > 1 && gest.d0 > 0 ? gest.s0 * (dist(t) / gest.d0) : gest.s0;
        apply(s, gest.x0 + (c.x - gest.cx0), gest.y0 + (c.y - gest.cy0), { silent: t.length < 2 });
      },
      onPanResponderRelease: finish,
      onPanResponderTerminate: finish,
    }).panHandlers;
  }, []);

  return {
    fit, zoom, remember,
    zoomed: zoom > 1.001,
    frameStyle: { transform: [{ translateX: tx }, { translateY: ty }, { scale }] },
    panHandlers,
    setFit, setZoom, nudge, center, reset, setRemember, toggleQuick,
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
