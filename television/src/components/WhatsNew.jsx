import React, { useEffect, useState } from 'react';
import { Modal, View, Text, Pressable, StyleSheet } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from '../contexts/AuthContext';
import { useProfile } from '../contexts/ProfileContext';

// Novidades mostradas na primeira abertura de cada versão.
// A CADA versão com mudança para o usuário, troque VERSION e ITEMS.
export const VERSION = '1.8.0';
const ITEMS = [
  'Já tem IPTV de outro fornecedor? Cadastre pelo celular ou site, na aba IPTV, e o catálogo dele (canais, filmes e séries) aparece aqui na TV.',
  'No IPTV, as séries passam sozinhas para o próximo episódio e têm o botão Pular abertura.',
  'Filmes e séries do IPTV agora entram na Minha Lista e no Assistir juntos.',
  'Com IPTV de outro fornecedor, o perfil infantil mostra só o que está em categoria infantil.',
  'Corrigido: na tela de entrada pelo celular, o QR code, o código e os botões agora cabem inteiros na TV.',
  'Séries incompletas agora são completadas com os episódios do IPTV, no mesmo lugar e do mesmo jeito.',
  'O que você assiste do IPTV entra no Continuar assistindo e volta de onde parou.',
  'Legendas em português buscadas automaticamente, inclusive para o que vem do IPTV.',
  'Com o IPTV você tem mais de 60 mil filmes, séries e canais ao vivo.',
  'Indique 3 amigos que assinem o IPTV e ganhe 1 mês grátis (pelo app ou pelo site).',
  'Vídeos em formato que o aparelho não toca (HEVC 10 bits) agora são convertidos sozinhos.',
  'Filmes e séries do IPTV agora aparecem misturados com os do FlixHome, e a busca e os filtros valem para os dois.',
  'Teste o IPTV grátis por 1 hora: abra o IPTV e toque em “Testar grátis”. Vale uma vez por pessoa.',
  'O IPTV agora é liberado automaticamente depois do pagamento.',
  'Passar de episódio ficou mais estável, e a série continua no Continuar assistindo.',
  'Vídeo travado carregando ou sem imagem: o player tenta se recuperar sozinho.',
  'Corrigido: o app abria e fechava sozinho na tela de entrada.',
  'Nas séries: selo “Visto” nos episódios assistidos, barra nos que ficaram pela metade e aviso de qual foi o último.',
  'Corrigido: o app pedia para entrar na conta de novo de tempos em tempos.',
  'Corrigido: dezenas de filmes que não davam play no Dublado ou no Legendado.',
  'Passo a passo novo: veja em um minuto como usar o FlixHome.',
  'Para abrir: menu lateral, “Como usar o FlixHome”.',
  'Corrigido: episódio já assistido recomeça do início, em vez de abrir no final.',
  'Pular abertura e Próximo episódio aparecem na hora certa nas séries.',
  'Marque como já assistido, e no Assistir juntos agora dá para entrar com o código.',
  'Surpreenda-me: botão no topo do Início sorteia um filme pelo gênero.',
];
const SEEN_KEY = 'lastSeenChangelogVersion';

export default function WhatsNew() {
  const { user } = useAuth();
  const { activeProfile } = useProfile();
  const [pending, setPending] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(SEEN_KEY).then(v => setPending(v !== VERSION)).catch(() => {});
  }, []);

  const close = () => {
    setPending(false);
    AsyncStorage.setItem(SEEN_KEY, VERSION).catch(() => {});
  };

  if (!pending || !user || !activeProfile) return null;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={close}>
      <View style={s.overlay}>
        <View style={s.card}>
          <Text style={s.title}>✨ Novidades</Text>
          <Text style={s.version}>VERSÃO {VERSION}</Text>
          {ITEMS.map(t => <Text key={t} style={s.item}>•  {t}</Text>)}
          <Pressable hasTVPreferredFocus onPress={close} style={({ focused }) => [s.btn, focused && s.btnFocus]}>
            <Text style={s.btnTxt}>Entendi</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.82)', alignItems: 'center', justifyContent: 'center' },
  card: { width: '55%', backgroundColor: '#141414', borderRadius: 16, borderWidth: 1, borderColor: '#2a2a2a', padding: 28 },
  title: { color: '#fff', fontSize: 24, fontWeight: '900' },
  version: { color: '#E50914', fontSize: 12, fontWeight: '800', letterSpacing: 2, marginTop: 6, marginBottom: 16 },
  item: { color: '#ddd', fontSize: 15, lineHeight: 22, marginBottom: 10 },
  btn: { alignSelf: 'flex-start', marginTop: 14, backgroundColor: '#E50914', borderRadius: 10, paddingHorizontal: 32, paddingVertical: 12, borderWidth: 3, borderColor: 'transparent' },
  btnFocus: { borderColor: '#fff' },
  btnTxt: { color: '#fff', fontSize: 15, fontWeight: '800' },
});
