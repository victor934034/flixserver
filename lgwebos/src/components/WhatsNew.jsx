import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { KEY } from '../hooks/useNav.js';
import { useAuth } from '../contexts/AuthContext.jsx';

// Novidades mostradas na primeira abertura de cada versão.
// A CADA versão com mudança para o usuário, troque VERSION e ITEMS.
export const VERSION = '2.0.2';
const ITEMS = [
  'Olhe tudo à vontade: a assinatura só aparece na hora de assistir.',
  'Visual novo em todas as telas, com botões maiores e mais fáceis de achar.',
  'Toda vez que abrir o app, uma animação de entrada aparece e você escolhe quem vai assistir, como na Netflix.',
  'Na TV, o botão selecionado agora fica com um contorno branco, fácil de ver de longe.',
  'IPTV: os canais favoritos agora ficam na sua conta e aparecem iguais no celular, no site e na TV.',
  'IPTV: nova lista “Vistos agora” e, quem tem favoritos, já abre neles.',
  'Assistindo ao vivo: ▲▼ ou Canal +/− trocam de canal e o botão amarelo favorita.',
  'Saindo do player, o foco volta ao canal que você estava vendo.',
  'Já tem IPTV de outro fornecedor? Cadastre pelo celular ou site, na aba IPTV, e o catálogo dele (canais, filmes e séries) aparece aqui na TV.',
  'No IPTV, as séries passam sozinhas para o próximo episódio e têm o botão Pular abertura.',
  'Filmes e séries do IPTV agora entram na Minha Lista e no Assistir juntos.',
  'Com IPTV de outro fornecedor, o perfil infantil mostra só o que está em categoria infantil.',
  'Séries incompletas agora são completadas com os episódios do IPTV, no mesmo lugar e do mesmo jeito.',
  'O que você assiste do IPTV entra no Continuar assistindo e volta de onde parou.',
  'Legendas em português buscadas automaticamente, inclusive para o que vem do IPTV.',
  'Com o IPTV você tem mais de 60 mil filmes, séries e canais ao vivo.',
  'Indique 3 amigos que assinem o IPTV e ganhe 1 mês grátis (pelo app ou pelo site).',
  'Vídeos em formato que o aparelho não toca (HEVC 10 bits) agora são convertidos sozinhos.',
  'Filmes e séries do IPTV agora aparecem misturados com os do FlixHome, e a busca e os filtros valem para os dois.',
  'Teste o IPTV grátis por 1 hora: abra o IPTV e toque em “Testar grátis”. Vale uma vez por pessoa.',
  'O IPTV agora é liberado automaticamente depois do pagamento.',
  'Continuar assistindo: cada série aparece uma vez só, no último episódio que você assistiu.',
  'Passar de episódio ficou mais estável, e a série continua no Continuar assistindo.',
  'Vídeo travado carregando ou sem imagem: o player tenta se recuperar sozinho.',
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

function alreadySeen() {
  try { return window.localStorage.getItem(SEEN_KEY) === VERSION; } catch (e) { return true; }
}

export default function WhatsNew() {
  const { user, activeProfile } = useAuth();
  const { pathname } = useLocation();
  const [closed, setClosed] = useState(alreadySeen);
  const open = !closed && !!user && !!activeProfile && pathname === '/';

  useEffect(() => {
    if (!open) return undefined;
    // captura antes das telas: enquanto o aviso está aberto, o controle é só dele
    const fn = (e) => {
      const k = e.keyCode;
      if ([KEY.LEFT, KEY.RIGHT, KEY.UP, KEY.DOWN, KEY.ENTER, KEY.BACK, 461, KEY.BACKSPACE].indexOf(k) < 0) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (k === KEY.ENTER || k === KEY.BACK || k === 461 || k === KEY.BACKSPACE) {
        try { window.localStorage.setItem(SEEN_KEY, VERSION); } catch (err) {}
        setClosed(true);
      }
    };
    document.addEventListener('keydown', fn, true);
    return () => document.removeEventListener('keydown', fn, true);
  }, [open]);

  if (!open) return null;
  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 9990, background: 'rgba(0,0,0,0.82)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ width: 900, padding: 44, borderRadius: 20, background: '#18161B', border: '1px solid #2D2A33', color: '#fff' }}>
        <div style={{ fontSize: 38, fontWeight: 900 }}>✨ Novidades</div>
        <div style={{ color: '#C81D2C', fontSize: 16, fontWeight: 800, letterSpacing: 2, marginTop: 8 }}>VERSÃO {VERSION}</div>
        <ul style={{ margin: '24px 0 32px', paddingLeft: 26, fontSize: 24, lineHeight: 1.5, color: '#ddd' }}>
          {ITEMS.map(t => <li key={t} style={{ marginBottom: 10 }}>{t}</li>)}
        </ul>
        <div style={{ display: 'inline-block', padding: '16px 48px', borderRadius: 999, fontSize: 22, fontWeight: 800, background: '#C81D2C', border: '3px solid #fff' }}>Entendi (OK)</div>
      </div>
    </div>
  );
}
