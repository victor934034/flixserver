import React, { useEffect, useState } from 'react';
import { Modal, View, Text, Pressable, StyleSheet } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from '../contexts/AuthContext';
import { useProfile } from '../contexts/ProfileContext';
import { planAllows } from '../lib/plan';
import { dp } from '../lib/screen';

// Recado do dono sobre a assinatura, para quem está sem plano. Aparece uma vez, em três
// telas curtas; só depois dele vêm os outros avisos (children).
const PAGES = [
  { emoji: '💛', title: 'Um recado pra você', big: 'O custo do app passou do limite.', lines: ['Por isso tive que colocar uma assinatura.'], mark: 'Mas ela é bem barata!' },
  { emoji: '📺', title: 'Vai assinar? Escolha o IPTV', big: 'Você ganha muito mais:', lines: ['➕ Mais de 60 mil filmes e séries', '📡 Canais de TV ao vivo', '✅ O app já vem junto'], mark: 'O IPTV é a melhor escolha!' },
  { emoji: '💬', title: 'Ficou com dúvida?', big: 'Fale comigo no Chat ao vivo.', lines: ['Abra o app no celular, na aba Perfil.'], mark: 'Por favor, não abandone o nosso app 🙏' },
];
const WAIT = 4; // segundos em cada tela, pra ninguém passar sem ler

export default function RecadoAssinatura({ atHome, onPlans, children }) {
  const { user } = useAuth();
  const { activeProfile } = useProfile();
  const [state, setState] = useState('checking'); // checking | show | done
  const [page, setPage] = useState(0);
  const [left, setLeft] = useState(WAIT);
  const ready = !!user?.id && !!activeProfile && atHome;
  const key = 'recadoAssinatura:' + user?.id;

  useEffect(() => {
    if (!ready || state !== 'checking') return;
    let alive = true;
    (async () => {
      const seen = await AsyncStorage.getItem(key).catch(() => '1');
      const show = !seen && (await planAllows(user)) === false;
      if (alive) setState(show ? 'show' : 'done');
    })();
    return () => { alive = false; };
  }, [ready, state]);

  useEffect(() => { setState('checking'); setPage(0); setLeft(WAIT); }, [user?.id]);

  useEffect(() => {
    if (!ready || state !== 'show' || left <= 0) return;
    const t = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(t);
  }, [ready, state, left]);

  if (state === 'done') return children || null;
  if (!ready || state !== 'show') return null;

  const go = (n) => { setPage(n); setLeft(WAIT); };
  const finish = (plans) => {
    AsyncStorage.setItem(key, '1').catch(() => {});
    setState('done');
    if (plans) onPlans();
  };
  const p = PAGES[page];
  const last = page === PAGES.length - 1;
  const locked = left > 0;
  const btn = (extra) => ({ focused }) => [s.btn, extra, focused && s.btnFocus];

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => page > 0 && go(page - 1)}>
      <View style={s.overlay}>
        <View style={s.card}>
          <Text style={s.emoji}>{p.emoji}</Text>
          <Text style={s.title}>{p.title}  ·  {page + 1} de {PAGES.length}</Text>
          <Text style={s.big}>{p.big}</Text>
          {p.lines.map(l => <Text key={l} style={s.line}>{l}</Text>)}
          <Text style={s.mark}>{p.mark}</Text>
          <View style={s.row}>
            <Pressable key="main" hasTVPreferredFocus style={btn(locked && s.btnOff)}
              onPress={() => { if (!locked) (last ? finish(true) : go(page + 1)); }}>
              <Text style={s.btnTxt}>{locked ? `Leia com calma (${left})` : last ? 'Ver planos com IPTV' : 'Continuar'}</Text>
            </Pressable>
            {last && !locked && (
              <Pressable style={btn(s.btnOff)} onPress={() => finish(false)}><Text style={s.btnTxt}>Agora não</Text></Pressable>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.9)', alignItems: 'center', justifyContent: 'center' },
  card: { width: '72%', alignItems: 'center', backgroundColor: '#18161B', borderRadius: dp(18), borderWidth: 1, borderColor: '#2D2A33', padding: dp(26) },
  emoji: { fontSize: dp(48) },
  title: { color: '#FF7A85', fontSize: dp(15), fontWeight: '800', marginTop: dp(6) },
  big: { color: '#fff', fontSize: dp(30), fontWeight: '900', textAlign: 'center', marginTop: dp(8) },
  line: { color: '#E5E5E5', fontSize: dp(20), fontWeight: '600', textAlign: 'center', marginTop: dp(8) },
  mark: { color: '#4ADE80', fontSize: dp(22), fontWeight: '900', textAlign: 'center', marginTop: dp(16) },
  row: { flexDirection: 'row', gap: dp(14), marginTop: dp(22) },
  btn: { backgroundColor: '#C81D2C', borderRadius: 999, paddingHorizontal: dp(34), paddingVertical: dp(12), borderWidth: 3, borderColor: 'transparent' },
  btnOff: { backgroundColor: '#3A333B' },
  btnFocus: { borderColor: '#fff' },
  btnTxt: { color: '#fff', fontSize: dp(17), fontWeight: '800' },
});
