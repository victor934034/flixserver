'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { getMe } from '../../lib/auth';
import api from '../../lib/api';
import styles from './layout.module.css';

const NAV = [
  { title: 'Visão geral', items: [
    { href: '/admin', label: 'Dashboard' },
    { href: '/admin/relatorios', label: 'O que assistem' },
    { href: '/admin/atividade', label: 'Atividade' },
    { href: '/admin/likes', label: 'Likes' },
  ] },
  { title: 'Catálogo', items: [
    { href: '/admin/filmes', label: 'Filmes' },
    { href: '/admin/series', label: 'Séries' },
    { href: '/admin/categorias', label: 'Categorias' },
    { href: '/admin/colecoes', label: 'Cronologias' },
    { href: '/admin/avatares', label: 'Avatares' },
  ] },
  { title: 'Entrada de vídeo', items: [
    { href: '/admin/upload', label: 'Upload' },
    { href: '/admin/upload-desenhos', label: 'Upload de desenhos' },
    { href: '/admin/importar', label: 'Importar TMDB' },
    { href: '/admin/goanime', label: 'GoAnime' },
  ] },
  { title: 'Pessoas', items: [
    { href: '/admin/usuarios', label: 'Usuários' },
    { href: '/admin/chat', label: 'Chat ao vivo', badge: 'chat' },
    { href: '/admin/sugestoes', label: 'Sugestões' },
    { href: '/admin/ajuda', label: 'Ajuda / FAQ' },
  ] },
  { title: 'Receita', items: [
    { href: '/admin/pagamentos', label: 'Assinaturas' },
    { href: '/admin/iptv', label: 'IPTV' },
  ] },
  { title: 'Sistema', items: [
    { href: '/admin/seguranca', label: 'Segurança' },
    { href: '/admin/audio-51', label: 'Áudio com defeito' },
    { href: '/admin/configuracoes', label: 'Configurações e banners' },
  ] },
];

export default function AdminLayout({ children }) {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(true);
  const router = useRouter();
  const pathname = usePathname();
  const [chatUnread, setChatUnread] = useState(0);
  const [localDownloads, setLocalDownloads] = useState(false);

  useEffect(() => {
    if (window.location.host !== '127.0.0.1:3000') return;
    const controller = new AbortController();
    fetch('/local-downloads-api/health', {
      headers: { 'X-Flixhome-Downloads': '1' },
      signal: controller.signal,
    }).then(response => setLocalDownloads(response.ok)).catch(() => {});
    return () => controller.abort();
  }, []);

  // Contador de mensagens não lidas do chat no menu
  useEffect(() => {
    if (!user) return;
    let alive = true;
    const tick = () => api.get('/chat/admin/unread').then(r => { if (alive) setChatUnread(r.data?.unread || 0); }).catch(() => {});
    tick();
    const t = setInterval(tick, 15000);
    return () => { alive = false; clearInterval(t); };
  }, [user, pathname]);

  useEffect(() => {
    getMe()
      .then(u => {
        if (!u.is_admin) { router.replace('/'); return; }
        setUser(u);
      })
      .catch(() => router.replace('/login'))
      .finally(() => setChecking(false));
  }, [router]);

  if (checking) return <div className={styles.loading}>Verificando acesso...</div>;
  if (!user) return null;

  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar}>
        <div className={styles.logo}>FLIX<span>HOME</span></div>
        <nav className={styles.nav}>
          {localDownloads && <Link href="/downloads" className={styles.navLink}>Downloads locais</Link>}
          {NAV.map(group => (
            <div key={group.title} className={styles.group}>
              <span className={styles.groupTitle}>{group.title}</span>
              {group.items.map(n => (
                <Link
                  key={n.href}
                  href={n.href}
                  aria-current={pathname === n.href ? 'page' : undefined}
                  className={`${styles.navLink} ${pathname === n.href ? styles.active : ''}`}
                >
                  {n.label}
                  {n.badge === 'chat' && chatUnread > 0 && <span className={styles.count}>{chatUnread}</span>}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <div className={styles.userInfo}>
          <span>{user.name}</span>
          <Link href="/" className={styles.siteLink}>Ver site</Link>
        </div>
      </aside>
      <main className={styles.content}>{children}</main>
    </div>
  );
}
