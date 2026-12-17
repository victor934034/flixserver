import React, { useEffect, useState } from 'react';
import { Modal, View, Text, Pressable, StyleSheet } from 'react-native';
import { dp } from '../lib/screen';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from '../contexts/AuthContext';
import { useProfile } from '../contexts/ProfileContext';

// Novidades mostradas na primeira abertura de cada versão.
// A CADA versão com mudança para o usuário, troque VERSION e ITEMS.
export const VERSION = '2.0.2';
const ITEMS = [
  'Olhe tudo à vontade: a assinatura só aparece na hora de assistir.',
  'Visual novo em todas as telas, com botões maiores e mais fáceis de achar.',
  'Toda vez que abrir o app, uma animação de entrada aparece e você escolhe quem vai assistir, como na Netflix.',
  'Na TV, o botão selecionado agora fica com um contorno branco, fácil de ver de longe.',
  'As telas agora se ajustam ao tamanho de cada TV, inclusive em caixinhas e com a letra do sistema aumentada.',
  'IPTV: os canais favoritos agora ficam na sua conta e aparecem iguais no celular, no site e na TV.',
  'IPTV: nova lista “Vistos agora” e, quem tem favoritos, já abre neles.',
  'Corrigido: segurar OK em um canal agora favorita (o botão Menu também).',
  'Assistindo ao vivo: ▲▼ ou Canal +/− trocam de canal, Menu abre a lista de canais e os números vão direto ao canal.',
  'Na tela de canais, Voltar leva para as categorias e, saindo do player, o foco volta ao canal que você estava vendo.',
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
// a janela não rola na TV: só as mais novas, que cabem inteiras
const SHOWN = 5;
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
          {ITEMS.slice(0, SHOWN).map(t => <Text key={t} style={s.item}>•  {t}</Text>)}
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
  card: { width: '70%', backgroundColor: '#18161B', borderRadius: dp(16), borderWidth: 1, borderColor: '#2D2A33', padding: dp(28) },
  title: { color: '#fff', fontSize: dp(24), fontWeight: '900' },
  version: { color: '#C81D2C', fontSize: dp(12), fontWeight: '800', letterSpacing: dp(2), marginTop: dp(6), marginBottom: dp(16) },
  item: { color: '#ddd', fontSize: dp(15), lineHeight: dp(22), marginBottom: dp(10) },
  btn: { alignSelf: 'flex-start', marginTop: dp(14), backgroundColor: '#C81D2C', borderRadius: 999, paddingHorizontal: dp(32), paddingVertical: dp(12), borderWidth: 3, borderColor: 'transparent' },
  btnFocus: { borderColor: '#fff' },
  btnTxt: { color: '#fff', fontSize: dp(15), fontWeight: '800' },
});
