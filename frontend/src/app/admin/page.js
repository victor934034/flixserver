'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import api from '../../lib/api';
import styles from './page.module.css';
import CatalogReports from '../../components/admin/CatalogReports';
import CatalogSubtitleSearch from './CatalogSubtitleSearch';

export default function AdminDashboard() {
  const [stats, setStats] = useState(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState({});
  const [recent, setRecent] = useState(null);

  useEffect(() => {
    api.get('/admin/stats').then(r => setStats(r.data)).catch(() => setFailed(true));
    // cada aviso carrega sozinho: se um falhar, os outros continuam aparecendo
    const count = (key, request, pick) => request.then(r => setPending(p => ({ ...p, [key]: pick(r.data) }))).catch(() => {});
    count('iptv', api.get('/admin/iptv/orders'), d => (d || []).filter(o => o.status === 'pending').length);
    count('chat', api.get('/chat/admin/unread'), d => d?.unread || 0);
    count('sugestoes', api.get('/suggestions', { params: { status: 'pending' } }), d => (d || []).length);
    api.get('/admin/movies', { params: { limit: 6, sort: 'recent' } }).then(r => setRecent(r.data.data || [])).catch(() => setRecent([]));
  }, []);

  const cards = [
    ['Filmes', stats?.movies],
    ['Séries', stats?.series],
    ['Episódios', stats?.episodes],
    ['Usuários', stats?.users],
    ['Com versão Cinema', stats?.movies_with_cinema],
  ];

  const alerts = [
    { n: pending.iptv, title: 'Pagamentos de IPTV aguardando ativação', hint: 'Criar o usuário no painel', href: '/admin/iptv', action: 'Ativar' },
    { n: stats?.movies_missing_video, title: 'Filmes sem vídeo', hint: 'Cadastro sem arquivo', href: '/admin/filmes?filtro=no_video', action: 'Ver lista' },
    { n: pending.chat, title: 'Mensagens sem resposta', hint: 'Chat ao vivo', href: '/admin/chat', action: 'Responder' },
    { n: pending.sugestoes, title: 'Sugestões pendentes', hint: 'Pedidos de usuários', href: '/admin/sugestoes', action: 'Avaliar' },
  ].filter(a => a.n > 0);

  return (
    <div>
      <div className={styles.head}>
        <h1 className={styles.heading}>Dashboard</h1>
        <Link href="/admin/importar" className={styles.btnRed}>+ Novo filme</Link>
        <Link href="/admin/upload" className={styles.btnGhost}>Enviar vídeo</Link>
      </div>

      <div className={styles.grid}>
        {cards.map(([label, value]) => (
          <div key={label} className={styles.card}>
            <span className={styles.cardLabel}>{label}</span>
            <span className={styles.cardValue}>{value ?? '—'}</span>
          </div>
        ))}
      </div>
      {failed && <p className={styles.error}>Não foi possível carregar as estatísticas.</p>}

      <div className={styles.columns}>
        <section className={styles.panel}>
          <h2>Precisa da sua atenção</h2>
          {alerts.length === 0 && <p className={styles.muted}>Nada pendente por enquanto.</p>}
          {alerts.map(a => (
            <div key={a.href} className={styles.row}>
              <div>
                <b>{a.title} <em>{a.n}</em></b>
                <small>{a.hint}</small>
              </div>
              <Link href={a.href} className={styles.btnGhost}>{a.action}</Link>
            </div>
          ))}
        </section>

        <section className={styles.panel}>
          <h2>Filmes adicionados recentemente</h2>
          {recent === null && <p className={styles.muted}>Carregando...</p>}
          {recent?.length === 0 && <p className={styles.muted}>Nenhum filme encontrado.</p>}
          {recent?.map(m => (
            <div key={m.id} className={styles.row}>
              <div className={styles.title}>
                {m.poster_url ? <img src={m.poster_url} alt="" /> : <span />}
                <div><b>{m.title}</b><small>{m.year || '—'}</small></div>
              </div>
              <span className={`${styles.badge} ${m.is_active ? styles.on : ''}`}>{m.is_active ? 'Publicado' : 'Oculto'}</span>
            </div>
          ))}
        </section>
      </div>

      <CatalogSubtitleSearch />

      <div style={{ marginTop: 32 }}>
        <CatalogReports />
      </div>
    </div>
  );
}
