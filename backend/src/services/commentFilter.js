// Detecta linguagem explícita (sexual, palavrões pesados, ofensas discriminatórias) e links em
// comentários. Só pega o que é claro: palavras leves ("merda", "droga") passam, para não esconder
// críticas normais. Para ampliar a lista sem mexer no código: COMMENT_EXTRA_BLOCKLIST="termo1,termo2".

const TERMS = [
  // sexual / palavrões pesados
  'porra', 'caralho', 'caralh', 'buceta', 'bucetinha', 'xoxota', 'xereca', 'piroca', 'punheta', 'siririca',
  'foder', 'fodido', 'fodida', 'fodase', 'fodasse', 'foda se', 'fdp', 'vsf', 'vtnc', 'vtmnc', 'tnc', 'pqp',
  'puta', 'puto', 'putaria', 'putinha', 'prostituta', 'arrombado', 'arrombada', 'cuzao', 'cuzona', 'cu', 'otario',
  'porno', 'pornografia', 'pornô', 'xvideos', 'xvideo', 'pornhub', 'onlyfans', 'nudes', 'gozar', 'gozada', 'tesao',
  'boquete', 'rabuda', 'chupa meu', 'chupa minha', 'vai se foder', 'vai tomar no cu', 'toma no cu',
  // ofensas discriminatórias
  'viado', 'viadinho', 'veado', 'sapatao', 'traveco', 'retardado', 'retardada', 'crioulo', 'macaco imundo', 'nigger', 'nigga',
  'nazista de merda', 'judeu safado',
  // inglês
  'fuck', 'fucking', 'fucker', 'motherfucker', 'shit', 'bitch', 'cunt', 'pussy', 'asshole', 'whore', 'slut', 'porn', 'blowjob',
];

const LEET = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', '$': 's', '!': 'i', '€': 'e' };

// minúsculas, sem acento, sem número no lugar de letra (p0rr4 → porra) e letras soltas
// separadas por espaço ou ponto ("p o r r a", "p.o.r.r.a") viram uma palavra só
function normalize(text) {
  let t = String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  t = t.replace(/[0134578@$!€]/g, c => LEET[c]);
  t = t.replace(/\b((?:[a-z][\s.\-_*]+){2,}[a-z])\b/g, m => m.replace(/[\s.\-_*]+/g, ''));
  t = t.replace(/[*_\-.]+/g, ''); // "p*rra", "put.a"
  return t.replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

const asPattern = (term) => term.split(' ').map(w => w.split('').map(c => `${c}+`).join('')).join('\\s+');
const extra = () => String(process.env.COMMENT_EXTRA_BLOCKLIST || '').split(',').map(s => normalize(s)).filter(Boolean);

let cache = { key: '', re: null };
function matcher() {
  const list = [...TERMS.map(normalize), ...extra()];
  const key = list.join('|');
  if (cache.key !== key) {
    cache = { key, re: new RegExp(`(?:^|\\s)(?:${[...new Set(list)].filter(Boolean).map(asPattern).join('|')})(?=\\s|$)`) };
  }
  return cache.re;
}

const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|xyz|club|link|bet|tv|me|io|br)\b|wa\.me|t\.me)/i;

// → null se estiver limpo, ou 'auto' (linguagem explícita) / 'link'
function check(text) {
  const raw = String(text || '');
  if (matcher().test(normalize(raw))) return 'auto';
  if (LINK.test(raw)) return 'link';
  return null;
}

module.exports = { check, normalize };
