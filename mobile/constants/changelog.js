// Histórico de novidades mostrado no app após cada atualização (modal
// "O que há de novo"). Adicione uma entrada nova no TOPO a cada versão
// que tiver mudanças relevantes pro usuário — o app mostra só as entradas
// mais novas que a última vista (guardado no AsyncStorage).
// REGRA: toda publicação com mudança para o usuário ganha entrada nova aqui.
export const CHANGELOG = [
  {
    version: '2.0.3',
    items: [
      'Chat ao vivo: a caixa de escrever agora fica em cima do teclado, para você ver o que está digitando.',
      'Player bloqueado: o cadeado some sozinho; toque na tela para ele voltar.',
      'Sair do player ficou suave, sem a tela distorcer.',
    ],
  },
  {
    version: '2.0.2',
    items: [
      'Olhe tudo à vontade: catálogo, comentários e conversa com a gente ficam abertos. A assinatura só aparece na hora de assistir ou baixar.',
      'IPTV: o botão de categoria agora mostra que há muito mais canais dentro das categorias.',
    ],
  },
  {
    version: '2.0.0',
    items: [
      'Visual novo em todas as telas, com botões maiores e mais fáceis de achar.',
      'Barra de baixo com ícones: Início, Filmes, Séries, Buscar, Baixados, IPTV e Perfil.',
      'Animação de entrada ao abrir o app e escolha do perfil toda vez, como na Netflix.',
      'Busca, Minha Lista, Histórico, Cronologias, IPTV, planos e Assistir juntos foram redesenhados.',
      'Na página de cada filme e série agora aparecem títulos parecidos.',
    ],
  },
  {
    version: '1.9.1',
    items: [
      'Agora dá para comentar o que achou de cada filme e série, no fim da página do título. Comentários com palavrões pesados ou links ficam ocultos, e dá para denunciar. Perfis infantis não veem comentários.',
      'Novo botão “Tela” no player (filmes, séries e canais ao vivo): escolha Ajustar, Preencher ou Esticar a imagem.',
      'Zoom de 100% a 400%: use a pinça com dois dedos, arraste para mover a imagem ou ajuste pelo painel.',
      'Toque duas vezes na tela para alternar entre Ajustar e Preencher. Dá para lembrar o zoom nos próximos vídeos.',
    ],
  },
  {
    version: '1.9.0',
    items: [
      'IPTV: os canais favoritos agora ficam na sua conta e aparecem iguais no celular, no site e na TV.',
      'IPTV: nova lista “Vistos agora” e, quem tem favoritos, já abre neles.',
      'No player ao vivo: estrela para favoritar, botões de canal anterior e próximo, voltar ao último canal e lista com Favoritos e Vistos.',
      'Segure o dedo em um canal para favoritar. Transmitindo para a TV, o celular vira controle dos canais.',
    ],
  },
  {
    version: '1.8.0',
    items: [
      'Já tem IPTV de outro fornecedor? Na aba IPTV, coloque o seu usuário e senha (e o servidor, se precisar): o app passa a mostrar os canais, filmes e séries dele, com Continuar assistindo e legendas.',
      'No IPTV, as séries passam sozinhas para o próximo episódio e têm o botão Pular abertura.',
      'Filmes e séries do IPTV agora entram na Minha Lista e no Assistir juntos.',
      'No celular dá para baixar filmes e episódios do IPTV e assistir sem internet.',
      'Com IPTV de outro fornecedor, o perfil infantil mostra só o que está em categoria infantil.',
    ],
  },
  {
    version: '1.7.0',
    items: [
      'Séries incompletas agora são completadas com os episódios do IPTV, no mesmo lugar e do mesmo jeito.',
      'O que você assiste do IPTV entra no Continuar assistindo e volta de onde parou.',
      'Legendas em português buscadas automaticamente, inclusive para o que vem do IPTV.',
      'Com o IPTV você tem mais de 60 mil filmes, séries e canais ao vivo.',
      'Indique 3 amigos que assinem o IPTV e ganhe 1 mês grátis (Perfil → Indique um amigo).',
      'Vídeos em formato que o aparelho não toca (HEVC 10 bits) agora são convertidos sozinhos.',
    ],
  },
  {
    version: '1.6.1',
    items: [
      'Filmes e séries do IPTV agora aparecem misturados com os do FlixHome, e a busca e os filtros valem para os dois.',
    ],
  },
  {
    version: '1.6.0',
    items: [
      '👀 Agora dá para explorar o app sem conta: o login só é pedido na hora de assistir, baixar ou salvar.',
      '🎬 Chegando para quem tem IPTV: filmes e séries do IPTV junto do catálogo, com o selo IPTV, assim que forem liberados.',
    ],
  },
  {
    version: '1.5.1',
    items: [
      'Corrigido: em alguns celulares as séries davam “Não foi possível reproduzir” por causa do som 5.1. Agora o app ajusta o áudio sozinho.',
    ],
  },
  {
    version: '1.5.0',
    items: [
      '📺 Teste o IPTV grátis por 4 horas: abra o IPTV e toque em “Testar grátis”. Vale uma vez por pessoa.',
      'O IPTV agora é liberado automaticamente depois do pagamento.',
    ],
  },
  {
    version: '1.4.1',
    items: [
      'Continuar assistindo: cada série aparece uma vez só, no último episódio que você assistiu.',
    ],
  },
  {
    version: '1.4.0',
    items: [
      '✓ Nas séries: selo “Visto” nos episódios assistidos, barra nos que ficaram pela metade e aviso de qual foi o último.',
      'Janela flutuante só com o vídeo tocando no player, e o próximo episódio passa sozinho dentro dela.',
      'Trocar de episódio ficou mais estável, e a série continua no “Continuar assistindo”.',
      'Quando o vídeo trava carregando ou fica sem imagem, o player tenta recuperar sozinho.',
      'Corrigido: o app pedia para entrar na conta de novo de tempos em tempos.',
    ],
  },
  {
    version: '1.3.0',
    items: [
      'Corrigido: dezenas de filmes que não davam play no Dublado ou no Legendado.',
      '👋 Passo a passo novo: veja em um minuto como usar o FlixHome.',
      'Para abrir: aba Perfil → “Como usar o FlixHome”.',
    ],
  },
  {
    version: '1.2.1',
    items: [
      'Corrigido: o “Pular abertura” e o “Próximo episódio” não ficam mais em cima da linha do tempo.',
      'Corrigido: episódio já assistido recomeça do início, em vez de abrir no final.',
      'O episódio não pula mais sozinho nos créditos, só quando termina.',
    ],
  },
  {
    version: '1.2.0',
    items: [
      '⏭️ “Pular abertura” e “Próximo episódio” aparecem na hora certa nas séries.',
      '✓ Marque um título como já assistido: ele ganha um selo e sai das recomendações.',
      '🎲 Surpreenda-me: escolha um gênero e a gente sorteia um filme.',
      '🏆 Top 10 da semana na tela inicial.',
      '🎉 Aviso quando um título que você pediu entra no catálogo.',
      'Continuar assistindo: não curtiu? Toque no ✕ do título para tirar da lista.',
      'Assistir juntos corrigido: a sala volta a conectar.',
      'No Assistir juntos agora dá para escolher: criar uma sala ou entrar com um código.',
      'Novo botão para avaliar o app (Perfil → Avaliar o app).',
      'IPTV: canais que não abriam agora têm um caminho alternativo, e dá para transmitir para a TV pelo Chromecast.',
    ],
  },
  {
    version: '1.1.0',
    items: [
      'Nova área de IPTV: canais ao vivo por categoria, favoritos e troca rápida de canal no player.',
      'Assistir juntos ganhou convite, sala de espera, avatares e chat para combinar a sessão com os amigos.',
      'Novas telas de planos, teste grátis, pagamento e Minha Assinatura.',
      'Agora você pode apoiar o FlixHome diretamente pelo app.',
      'Filtros de filmes e séries ficaram mais completos para encontrar exatamente o que assistir.',
      'Player de TV ao vivo mais estável, sem voltar para a tela de carregamento a cada oscilação.',
    ],
  },
  {
    version: '1.0.9',
    items: [
      'Novo chat ao vivo com o suporte (Perfil → Falar com o suporte): mande mensagens, fotos, vídeos e arquivos.',
      'Botão do grupo no Telegram no Perfil.',
      'Séries com nome das temporadas (ex.: One Piece mostra "Saga East Blue", "Arco Alabasta"...).',
      'Sem internet: agora dá pra abrir o app e assistir os downloads direto, sem travar na escolha de perfil.',
      'Minha Lista: os títulos ficam lado a lado em grade, ocupando melhor a tela.',
      'Corrigido: remover da Minha Lista não apagava de verdade (o título voltava e o coração continuava vermelho).',
      'O app agora recebe correções automaticamente, sem precisar baixar uma versão nova na loja.',
    ],
  },
  {
    version: '1.0.8',
    items: [
      'Corrigido de vez o erro 404 ao reproduzir alguns vídeos (causa raiz era um bug na ferramenta de limpeza do catálogo).',
      'PIN opcional pra proteger um perfil (ex: o adulto) — configurável na edição do perfil.',
      'Botão de compartilhar filme/série.',
      'Nova tela de Ajuda/FAQ (Perfil → Ajuda).',
      'Sugerir conteúdo agora busca certo (antes quase nunca achava o título pra selecionar).',
      'Recomendados pra você ficou mais preciso, cruzando com títulos parecidos de verdade (não só mesmo gênero).',
      'Categoria da busca agora é um dropdown em vez de fileira de botões.',
      'Cronologias podem ter contagem regressiva pra um evento (ex: estreia de um filme).',
      'Removido o link direto do vídeo de dentro do player — mais segurança, sem vazar URL do armazenamento.',
    ],
  },
  {
    version: '1.0.7',
    items: [
      'Busca muito melhor: "homem aranha" acha "Homem-Aranha", "hercules" acha "Hércules" — ignora acento e hífen (em todos os apps). Agora também dá pra buscar por voz.',
      'Nova fileira "Recomendados pra você" na Home, baseada no que você já assistiu.',
      'Aviso por notificação quando sai episódio novo de uma série da sua Minha Lista.',
      'Detalhes: o botão vira "Continuar assistindo" (e "Continuar T2 E05" nas séries) quando você já começou.',
      'Player: "Próximo episódio" e "Ep. anterior" mais confiáveis (funcionam em qualquer entrada, pulam episódios sem vídeo), lista de episódios abre já no que você está vendo.',
      'Chromecast redesenhado: barra de progresso e tempo da TV, volume, mudo, legendas, trocar áudio/episódio e parar transmissão, tudo pelo celular.',
      'Picture-in-Picture: continue assistindo com o app minimizado. Trailer na tela de detalhes.',
      'Downloads: baixar temporada inteira em fila, baixar o próximo episódio sozinho (Wi-Fi) e apagar depois de assistir (opcional, em Perfil).',
    ],
  },
  {
    version: '1.0.6',
    items: [
      'Login: botão de mostrar/ocultar senha pra conferir o que foi digitado.',
      'Corrigido: o botão "Próximo episódio" não aparecia ao continuar assistindo direto da Home.',
      'Corrigido: pôsteres, capas e fotos de perfil agora ficam salvos no aparelho — não somem mais quando a internet cai.',
      'Sem internet: o app te leva direto para os Downloads em vez de travar em telas em branco.',
      'Popup de transmissão (Chromecast) com ícone mais visível.',
    ],
  },
];
