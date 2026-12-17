import { useEffect, useState } from 'react';
import { Modal, View, Text, TouchableOpacity, StyleSheet, ScrollView } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { useAuth } from '../contexts/AuthContext';
import { planAllows } from '../lib/plan';

// Recado do dono sobre a assinatura, para quem está sem plano. Aparece uma vez, em três
// telas curtas; só depois dele vêm os outros avisos (children).
const PAGES = [
  { emoji: '💛', title: 'Um recado pra você', big: 'O custo do app passou do limite.', lines: ['Por isso tive que colocar uma assinatura.'], mark: 'Mas ela é bem barata!' },
  { emoji: '📺', title: 'Vai assinar? Escolha o IPTV', big: 'Você ganha muito mais:', lines: ['➕ Mais de 60 mil filmes e séries', '📡 Canais de TV ao vivo', '✅ O app já vem junto'], mark: 'O IPTV é a melhor escolha!' },
  { emoji: '💬', title: 'Ficou com dúvida?', big: 'Fale comigo no Chat ao vivo.', lines: ['Ele fica na aba Perfil.'], mark: 'Por favor, não abandone o nosso app 🙏' },
];
const WAIT = 4; // segundos em cada tela, pra ninguém passar sem ler

export default function RecadoAssinatura({ children }) {
  const { user } = useAuth();
  const router = useRouter();
  const [state, setState] = useState('checking'); // checking | show | done
  const [page, setPage] = useState(0);
  const [left, setLeft] = useState(WAIT);
  const key = 'recadoAssinatura:' + user?.id;

  useEffect(() => {
    if (!user?.id) return;
    let alive = true;
    (async () => {
      const seen = await AsyncStorage.getItem(key).catch(() => '1');
      const show = !seen && !(await planAllows(user));
      if (alive) setState(show ? 'show' : 'done');
    })();
    return () => { alive = false; };
  }, [user?.id]);

  useEffect(() => {
    if (state !== 'show' || left <= 0) return;
    const t = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(t);
  }, [state, left]);

  if (state === 'checking') return null;
  if (state === 'done') return children || null;

  const go = (n) => { setPage(n); setLeft(WAIT); };
  const finish = (path) => {
    AsyncStorage.setItem(key, '1').catch(() => {});
    setState('done');
    if (path) router.push(path);
  };
  const p = PAGES[page];
  const last = page === PAGES.length - 1;
  const locked = left > 0;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => page > 0 && go(page - 1)}>
      <View style={s.overlay}>
        <View style={s.card}>
          <ScrollView contentContainerStyle={s.body}>
            <Text style={s.emoji}>{p.emoji}</Text>
            <Text style={s.title}>{p.title}</Text>
            <Text style={s.big}>{p.big}</Text>
            {p.lines.map(l => <Text key={l} style={s.line}>{l}</Text>)}
            <View style={s.mark}><Text style={s.markTxt}>{p.mark}</Text></View>
          </ScrollView>
          <View style={s.dots}>{PAGES.map((x, i) => <View key={x.title} style={[s.dot, i === page && s.dotOn]} />)}</View>
          <TouchableOpacity style={[s.btn, locked && s.btnOff]} disabled={locked} activeOpacity={0.9}
            onPress={() => (last ? finish({ pathname: '/subscription', params: { tab: 'iptv' } }) : go(page + 1))}>
            <Text style={s.btnTxt}>{locked ? `Leia com calma (${left})` : last ? 'Ver planos com IPTV' : 'Continuar'}</Text>
          </TouchableOpacity>
          {last && !locked && (
            <>
              <TouchableOpacity style={s.ghost} onPress={() => finish('/chat')}><Text style={s.ghostTxt}>Falar comigo agora</Text></TouchableOpacity>
              <TouchableOpacity style={s.skip} onPress={() => finish()}><Text style={s.skipTxt}>Agora não</Text></TouchableOpacity>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.9)', justifyContent: 'center', padding: 20 },
  card: { maxHeight: '92%', backgroundColor: '#18161B', borderRadius: 22, borderWidth: 1, borderColor: '#2D2A33', padding: 22 },
  body: { alignItems: 'center', paddingBottom: 6 },
  emoji: { fontSize: 56 },
  title: { color: '#FF7A85', fontSize: 16, fontWeight: '800', textAlign: 'center', marginTop: 8 },
  big: { color: '#fff', fontSize: 25, lineHeight: 31, fontWeight: '900', textAlign: 'center', marginTop: 10 },
  line: { color: '#E5E5E5', fontSize: 18, lineHeight: 25, fontWeight: '600', textAlign: 'center', marginTop: 10 },
  mark: { marginTop: 18, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 12, backgroundColor: 'rgba(34,197,94,0.16)' },
  markTxt: { color: '#4ADE80', fontSize: 19, fontWeight: '900', textAlign: 'center' },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 8, marginVertical: 14 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#39353F' },
  dotOn: { width: 22, backgroundColor: '#C81D2C' },
  btn: { height: 52, borderRadius: 999, backgroundColor: '#C81D2C', alignItems: 'center', justifyContent: 'center' },
  btnOff: { backgroundColor: '#3A333B' },
  btnTxt: { color: '#fff', fontSize: 17, fontWeight: '800' },
  ghost: { height: 48, borderRadius: 999, borderWidth: 1, borderColor: '#5A5560', alignItems: 'center', justifyContent: 'center', marginTop: 10 },
  ghostTxt: { color: '#fff', fontSize: 16, fontWeight: '700' },
  skip: { height: 40, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  skipTxt: { color: '#8B8691', fontSize: 14 },
});
