import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, PanResponder, Switch } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { FITS, ZOOM_MIN, ZOOM_MAX, ZOOM_STEPS } from '../lib/videoZoom';

// Aviso rápido ("Zoom 150%", "Preencher"…) enquanto o usuário ajusta a imagem.
export function ZoomToast({ zoom }) {
  const [text, setText] = useState(null);
  const timer = useRef(null);
  useEffect(() => zoom.subscribe(t => {
    setText(t);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setText(null), 1000);
  }), [zoom]);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!text) return null;
  return (
    <View style={st.toastWrap} pointerEvents="none">
      <View style={st.toast}><Text style={st.toastText}>{text}</Text></View>
    </View>
  );
}

function Slider({ value, onChange, accent }) {
  const track = useRef(null);
  const box = useRef({ left: 0, width: 1 });
  const frac = (value - ZOOM_MIN) / (ZOOM_MAX - ZOOM_MIN);
  const onChangeRef = useRef(onChange); onChangeRef.current = onChange;
  const set = px => {
    const f = Math.min(1, Math.max(0, (px - box.current.left) / box.current.width));
    onChangeRef.current(Math.round((ZOOM_MIN + f * (ZOOM_MAX - ZOOM_MIN)) * 20) / 20);
  };
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: e => {
      const x = e.nativeEvent.pageX;
      track.current?.measureInWindow((left, _y, width) => {
        box.current = { left, width: Math.max(1, width) };
        set(x);
      });
    },
    onPanResponderMove: (_, g) => set(g.moveX),
  }), []);
  return (
    <View ref={track} style={st.sliderHit} {...pan.panHandlers}>
      <View style={st.sliderBg} />
      <View style={[st.sliderFill, { width: `${frac * 100}%`, backgroundColor: accent }]} />
      <View style={[st.sliderKnob, { left: `${frac * 100}%`, backgroundColor: accent }]} />
    </View>
  );
}

// Conteúdo do painel "Tela": enquadramento, zoom, posição e restaurar.
export function ZoomPanel({ zoom: Z, accent = '#C81D2C' }) {
  const pctText = `${Math.round(Z.zoom * 100)}%`;
  return (
    <View>
      <Text style={st.title}>Tela e zoom</Text>

      <Text style={st.section}>ENQUADRAMENTO</Text>
      {FITS.map(f => {
        const on = Z.fit === f.key;
        return (
          <TouchableOpacity key={f.key} style={[st.row, on && { backgroundColor: 'rgba(255,255,255,0.06)' }]} onPress={() => Z.setFit(f.key)} activeOpacity={0.7}>
            <Ionicons name={f.icon} size={20} color={on ? accent : '#888'} />
            <View style={{ flex: 1, marginLeft: 14 }}>
              <Text style={[st.rowText, on && st.rowTextOn]}>{f.label}</Text>
              <Text style={st.rowHint}>{f.hint}</Text>
            </View>
            {on && <Ionicons name="checkmark" size={20} color={accent} />}
          </TouchableOpacity>
        );
      })}

      <Text style={st.section}>ZOOM</Text>
      <View style={st.zoomLine}>
        <TouchableOpacity style={st.roundBtn} onPress={() => Z.setZoom(Math.round((Z.zoom - 0.25) * 4) / 4)} hitSlop={8}>
          <Ionicons name="remove" size={20} color="#fff" />
        </TouchableOpacity>
        <Text style={st.pct}>{pctText}</Text>
        <TouchableOpacity style={st.roundBtn} onPress={() => Z.setZoom(Math.round((Z.zoom + 0.25) * 4) / 4)} hitSlop={8}>
          <Ionicons name="add" size={20} color="#fff" />
        </TouchableOpacity>
      </View>
      <View style={st.sliderPad}><Slider value={Z.zoom} onChange={Z.setZoom} accent={accent} /></View>
      <View style={st.chips}>
        {ZOOM_STEPS.map(n => {
          const on = Math.abs(Z.zoom - n) < 0.01;
          return (
            <TouchableOpacity key={n} style={[st.chip, on && { backgroundColor: accent, borderColor: accent }]} onPress={() => Z.setZoom(n)}>
              <Text style={[st.chipText, on && { color: '#fff' }]}>{Math.round(n * 100)}%</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      <Text style={st.tip}>Dica: use dois dedos na tela para dar zoom com a pinça, arraste para mover a imagem e toque duas vezes para alternar entre Ajustar e Preencher.</Text>

      {Z.zoomed && <>
        <Text style={st.section}>POSIÇÃO</Text>
        <View style={st.dpad}>
          <TouchableOpacity style={st.dBtn} onPress={() => Z.nudge(0, 1)}><Ionicons name="chevron-up" size={22} color="#fff" /></TouchableOpacity>
          <View style={st.dMid}>
            <TouchableOpacity style={st.dBtn} onPress={() => Z.nudge(1, 0)}><Ionicons name="chevron-back" size={22} color="#fff" /></TouchableOpacity>
            <TouchableOpacity style={[st.dBtn, { backgroundColor: 'rgba(255,255,255,0.18)' }]} onPress={Z.center}><Ionicons name="locate" size={20} color="#fff" /></TouchableOpacity>
            <TouchableOpacity style={st.dBtn} onPress={() => Z.nudge(-1, 0)}><Ionicons name="chevron-forward" size={22} color="#fff" /></TouchableOpacity>
          </View>
          <TouchableOpacity style={st.dBtn} onPress={() => Z.nudge(0, -1)}><Ionicons name="chevron-down" size={22} color="#fff" /></TouchableOpacity>
        </View>
      </>}

      <View style={[st.row, { marginTop: 10 }]}>
        <View style={{ flex: 1 }}>
          <Text style={st.rowText}>Lembrar o zoom</Text>
          <Text style={st.rowHint}>Mantém o nível de zoom nos próximos vídeos</Text>
        </View>
        <Switch value={Z.remember} onValueChange={Z.setRemember} trackColor={{ true: accent, false: '#39353F' }} thumbColor="#fff" />
      </View>

      <TouchableOpacity style={st.resetBtn} onPress={Z.reset} activeOpacity={0.8}>
        <Ionicons name="refresh" size={16} color="#fff" />
        <Text style={st.resetText}>Restaurar imagem original</Text>
      </TouchableOpacity>
    </View>
  );
}

const st = StyleSheet.create({
  toastWrap: { position: 'absolute', top: '14%', left: 0, right: 0, alignItems: 'center' },
  toast: { backgroundColor: 'rgba(0,0,0,0.72)', paddingHorizontal: 18, paddingVertical: 9, borderRadius: 20 },
  toastText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  title: { color: '#fff', fontSize: 16, fontWeight: '700', textAlign: 'center', paddingVertical: 14, paddingHorizontal: 20, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.08)' },
  section: { color: '#666', fontSize: 11, fontWeight: '700', letterSpacing: 1, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 20 },
  rowText: { color: '#bbb', fontSize: 15 },
  rowTextOn: { color: '#fff', fontWeight: '700' },
  rowHint: { color: '#666', fontSize: 11.5, marginTop: 2 },
  zoomLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 22, paddingVertical: 4 },
  roundBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  pct: { color: '#fff', fontSize: 22, fontWeight: '800', minWidth: 80, textAlign: 'center' },
  sliderPad: { paddingHorizontal: 26, paddingVertical: 8 },
  sliderHit: { height: 34, justifyContent: 'center' },
  sliderBg: { height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.18)' },
  sliderFill: { position: 'absolute', left: 0, height: 4, borderRadius: 2 },
  sliderKnob: { position: 'absolute', width: 20, height: 20, borderRadius: 10, marginLeft: -10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 20, paddingTop: 4 },
  chip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)' },
  chipText: { color: '#bbb', fontSize: 13, fontWeight: '600' },
  tip: { color: '#666', fontSize: 11.5, lineHeight: 16, paddingHorizontal: 20, paddingTop: 12 },
  dpad: { alignItems: 'center', gap: 6, paddingVertical: 4 },
  dMid: { flexDirection: 'row', gap: 6 },
  dBtn: { width: 46, height: 40, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.1)', alignItems: 'center', justifyContent: 'center' },
  resetBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginHorizontal: 20, marginTop: 10, paddingVertical: 12, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.1)' },
  resetText: { color: '#fff', fontSize: 14, fontWeight: '600' },
});
