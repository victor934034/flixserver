import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { KEY } from '../hooks/useNav.js';
import { useAuth } from '../contexts/AuthContext.jsx';

// Recado do dono sobre a assinatura, para quem está sem plano. Aparece uma vez, em três
// telas curtas; só depois dele vêm os outros avisos (children).
const PAGES = [
  { emoji: '💛', title: 'Um recado pra você', big: 'O custo do app passou do limite.', lines: ['Por isso tive que colocar uma assinatura.'], mark: 'Mas ela é bem barata!' },
  { emoji: '📺', title: 'Vai assinar? Escolha o IPTV', big: 'Você ganha muito mais:', lines: ['➕ Mais de 60 mil filmes e séries', '📡 Canais de TV ao vivo', '✅ O app já vem junto'], mark: 'O IPTV é a melhor escolha!' },
  { emoji: '💬', title: 'Ficou com dúvida?', big: 'Fale comigo no Chat ao vivo.', lines: ['Abra o app no celular, na aba Perfil.'], mark: 'Por favor, não abandone o nosso app 🙏' },
];
const WAIT = 4; // segundos em cada tela, pra ninguém passar sem ler

function alreadySeen(key) {
  try { return !!window.localStorage.getItem(key); } catch (e) { return true; }
}

export default function RecadoAssinatura({ children }) {
  const { user, activeProfile, subscriptionEnabled, hasValidSubscription } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const key = 'recadoAssinatura:' + (user && user.id);
  const [closed, setClosed] = useState('');
  const [page, setPage] = useState(0);
  const [left, setLeft] = useState(WAIT);
  const [sel, setSel] = useState(0); // na última tela: 0 = planos, 1 = agora não
  const needed = !!user && subscriptionEnabled && !hasValidSubscription() && closed !== key && !alreadySeen(key);
  const open = needed && !!activeProfile && pathname === '/';
  const last = page === PAGES.length - 1;
  const st = useRef({});
  st.current = { page, left, sel, last };

  useEffect(() => {
    if (!open || left <= 0) return undefined;
    const t = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(t);
  }, [open, left]);

  useEffect(() => {
    if (!open) return undefined;
    const finish = (plans) => {
      try { window.localStorage.setItem(key, '1'); } catch (e) {}
      setClosed(key);
      if (plans) navigate('/subscription?tab=iptv');
    };
    const go = (n) => { setPage(n); setLeft(WAIT); };
    // captura antes das telas: enquanto o recado está aberto, o controle é só dele
    const fn = (e) => {
      const k = e.keyCode;
      const back = k === KEY.BACK || k === 461 || k === KEY.BACKSPACE;
      if (!back && [KEY.LEFT, KEY.RIGHT, KEY.UP, KEY.DOWN, KEY.ENTER].indexOf(k) < 0) return;
      e.preventDefault(); e.stopImmediatePropagation();
      const now = st.current;
      if (back) { if (now.page > 0) go(now.page - 1); return; }
      if (now.left > 0) return;
      if (now.last && k === KEY.LEFT) setSel(0);
      else if (now.last && k === KEY.RIGHT) setSel(1);
      else if (k === KEY.ENTER) { if (now.last) finish(now.sel === 0); else go(now.page + 1); }
    };
    document.addEventListener('keydown', fn, true);
    return () => document.removeEventListener('keydown', fn, true);
  }, [open, key]);

  if (!needed) return children || null;
  if (!open) return null;
  const p = PAGES[page];
  const locked = left > 0;
  const btn = (on, off) => ({ padding: '18px 52px', borderRadius: 999, fontSize: 26, fontWeight: 800, background: off ? '#3A333B' : '#C81D2C', border: '3px solid ' + (on ? '#fff' : 'transparent') });
  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 9992, background: 'rgba(0,0,0,0.9)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ width: 1100, padding: 48, borderRadius: 24, background: '#18161B', border: '1px solid #2D2A33', color: '#fff', textAlign: 'center' }}>
        <div style={{ fontSize: 76 }}>{p.emoji}</div>
        <div style={{ color: '#FF7A85', fontSize: 24, fontWeight: 800, marginTop: 8 }}>{p.title} · {page + 1} de {PAGES.length}</div>
        <div style={{ fontSize: 48, fontWeight: 900, marginTop: 14 }}>{p.big}</div>
        {p.lines.map(l => <div key={l} style={{ fontSize: 32, fontWeight: 600, color: '#E5E5E5', marginTop: 14 }}>{l}</div>)}
        <div style={{ fontSize: 34, fontWeight: 900, color: '#4ADE80', marginTop: 26 }}>{p.mark}</div>
        <div style={{ display: 'flex', justifyContent: 'center', gap: 22, marginTop: 36 }}>
          <div style={btn(!last || locked || sel === 0, locked)}>{locked ? 'Leia com calma (' + left + ')' : last ? 'Ver planos com IPTV' : 'Continuar (OK)'}</div>
          {last && !locked && <div style={btn(sel === 1, true)}>Agora não</div>}
        </div>
      </div>
    </div>
  );
}
