'use client';
import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter, usePathname } from 'next/navigation';
import { getMe, logout } from '../lib/auth';
import api from '../lib/api';
import { useProfile, getAvatar } from '../contexts/ProfileContext';
import { openTutorial } from '../lib/tutorial';
import styles from './Navbar.module.css';

const isUrl = (s) => typeof s === 'string' && s.startsWith('http');

export default function Navbar() {
  const [user, setUser] = useState(null);
  const [search, setSearch] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [showSug, setShowSug] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const debounce = useRef(null);
  const wrapRef = useRef(null);
  const { activeProfile } = useProfile();
  const [chatUnread, setChatUnread] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  // Menu do perfil: fecha ao clicar fora ou com Esc
  useEffect(() => {
    if (!menuOpen) return undefined;
    const outside = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', esc); };
  }, [menuOpen]);

  useEffect(() => {
    if (localStorage.getItem('flixhome_token')) setUser({ _pending: true });
    getMe().then(setUser).catch(() => setUser(null));
    const onScroll = () => setScrolled(window.scrollY > 50);
    window.addEventListener('scroll', onScroll);
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Respostas do suporte ainda não lidas (badge no link "Suporte")
  useEffect(() => {
    if (!user || user._pending) return;
    let alive = true;
    const tick = () => api.get('/chat/unread').then(r => { if (alive) setChatUnread(r.data?.unread || 0); }).catch(() => {});
    tick();
    const t = setInterval(tick, 30000);
    return () => { alive = false; clearInterval(t); };
  }, [user]);

  // Close suggestions when clicking outside
  useEffect(() => {
    const handler = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setShowSug(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  function handleSearchChange(value) {
    setSearch(value);
    clearTimeout(debounce.current);
    if (!value.trim() || value.length < 2) { setSuggestions([]); setShowSug(false); return; }
    debounce.current = setTimeout(async () => {
      try {
        const res = await api.get(`/search?q=${encodeURIComponent(value)}&limit=6`);
        const all = [
          ...(res.data.movies || []).map(m => ({ ...m, _type: 'movie' })),
          ...(res.data.series || []).map(s => ({ ...s, _type: 'series' })),
        ].slice(0, 7);
        setSuggestions(all);
        setShowSug(all.length > 0);
      } catch { setSuggestions([]); setShowSug(false); }
    }, 300);
  }

  function handleSearch(e) {
    e.preventDefault();
    setShowSug(false);
    if (search.trim()) router.push(`/busca?q=${encodeURIComponent(search.trim())}`);
  }

  function pickSuggestion(item) {
    setShowSug(false);
    setSearch('');
    router.push(item._type === 'series' ? `/serie/${item.id}` : `/filme/${item.id}`);
  }

  // Avatar do perfil ativo (ou a inicial da conta)
  function renderAvatar() {
    if (activeProfile && isUrl(activeProfile.avatar)) return <img src={activeProfile.avatar} alt="" className={styles.profileAvatarImg} />;
    const av = activeProfile ? getAvatar(activeProfile.avatar) : null;
    return (
      <span className={styles.profileAvatarEmoji} style={{ background: av ? av.color : '#39353F' }}>
        {av ? av.emoji : (user?.name?.[0] || '').toUpperCase()}
      </span>
    );
  }

  const isLoggedIn = !!user;
  const isPending = user?._pending;

  return (
    <nav className={`${styles.nav} ${scrolled ? styles.scrolled : ''}`}>
      <Link href="/" className={styles.logo}><span style={{ color: '#fff' }}>FLIX</span><span style={{ color: '#FF7A85' }}>HOME</span></Link>

      <div className={styles.links}>
        <Link href="/" aria-current={pathname === '/' ? 'page' : undefined}>Início</Link>
        <Link href="/filmes" aria-current={pathname === '/filmes' ? 'page' : undefined}>Filmes</Link>
        <Link href="/series" aria-current={pathname === '/series' ? 'page' : undefined}>Séries</Link>
        {isLoggedIn && <Link href="/iptv" aria-current={pathname === '/iptv' ? 'page' : undefined}>Ao vivo</Link>}
        <Link href="/cronologias" aria-current={pathname === '/cronologias' ? 'page' : undefined}>Cronologias</Link>
        {isLoggedIn && <Link href="/minha-lista" aria-current={pathname === '/minha-lista' ? 'page' : undefined}>Minha Lista</Link>}
        {isLoggedIn && (
          <Link href="/suporte" aria-current={pathname === '/suporte' ? 'page' : undefined}>
            Suporte{chatUnread > 0 && <span className={styles.chatBadge}>{chatUnread}</span>}
          </Link>
        )}
      </div>

      <div className={styles.right}>
        <div className={styles.searchWrap} ref={wrapRef}>
          <form onSubmit={handleSearch} className={styles.searchForm}>
            <input
              type="text"
              placeholder="Buscar..."
              value={search}
              onChange={e => handleSearchChange(e.target.value)}
              onFocus={() => suggestions.length > 0 && setShowSug(true)}
              className={styles.searchInput}
              autoComplete="off"
            />
          </form>

          {showSug && (
            <div className={styles.suggestions}>
              {suggestions.map(item => (
                <button key={`${item._type}-${item.id}`} className={styles.sugItem} onClick={() => pickSuggestion(item)}>
                  {item.poster_url && (
                    <Image src={item.poster_url} alt={item.title} width={32} height={48} className={styles.sugPoster} />
                  )}
                  <div className={styles.sugInfo}>
                    <span className={styles.sugTitle}>{item.title}</span>
                    <span className={styles.sugMeta}>
                      {item._type === 'series' ? 'Série' : 'Filme'}
                      {(item.year || item.year_start) && ` · ${item.year || item.year_start}`}
                    </span>
                  </div>
                </button>
              ))}
              <button className={styles.sugAll} onClick={handleSearch}>
                Ver todos os resultados para "{search}"
              </button>
            </div>
          )}
        </div>

        {isLoggedIn ? (
          <div className={styles.userMenu} ref={menuRef}>
            {!isPending && user.is_admin && (
              <Link href="/admin" className={styles.adminLink}>Admin</Link>
            )}
            <button type="button" className={styles.profileSwitch} onClick={() => setMenuOpen(o => !o)} aria-haspopup="menu" aria-expanded={menuOpen} aria-label="Menu do perfil">
              {renderAvatar()}
              <span className={styles.profileSwitchName}>{activeProfile?.name || (isPending ? '' : user.name?.split(' ')[0])}</span>
              <span className={styles.caret}>▾</span>
            </button>
            {menuOpen && (
              <div className={styles.menu} role="menu" onClick={() => setMenuOpen(false)}>
                <Link href="/perfil" role="menuitem">Minha conta</Link>
                <Link href="/perfis" role="menuitem">Trocar perfil</Link>
                <Link href="/autorizar-tv" role="menuitem">Autorizar TV</Link>
                <Link href="/suporte" role="menuitem">Suporte</Link>
                <button type="button" role="menuitem" onClick={openTutorial}>ⓘ Como usar o FlixHome</button>
                <hr />
                <button type="button" role="menuitem" onClick={logout}>Sair</button>
              </div>
            )}
          </div>
        ) : (
          <Link href="/login" className={styles.loginBtn}>Entrar</Link>
        )}
      </div>
    </nav>
  );
}
