'use client';
import { useEffect, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Navbar from '../../../components/Navbar';
import VideoPlayer from '../../../components/VideoPlayer';
import TogetherPanel from '../../../components/TogetherPanel';
import TogetherInvite from '../../../components/TogetherInvite';
import TogetherLobby from '../../../components/TogetherLobby';
import api from '../../../lib/api';
import { getToken } from '../../../lib/auth';
import { useTogether } from '../../../lib/together';
import { iptvSubtitles } from '../../../lib/iptvEpisodes';
import styles from './page.module.css';

export default function JuntosPage() {
  const { code: rawCode } = useParams();
  const code = String(rawCode || '').toUpperCase();
  const router = useRouter();
  const sp = useSearchParams();
  const isHostLink = sp.get('host') === '1';
  const [info, setInfo] = useState(null);
  const [infoErr, setInfoErr] = useState('');
  const [joined, setJoined] = useState(isHostLink); // quem criou a sala entra direto na sala de espera
  const [content, setContent] = useState(null);
  const [showInvite, setShowInvite] = useState(false);
  const [blocked, setBlocked] = useState('');

  useEffect(() => {
    if (!getToken()) { router.replace(`/login?next=${encodeURIComponent('/juntos/' + code)}`); return; }
    api.get(`/together/rooms/${code}`).then(r => setInfo(r.data)).catch(e => setInfoErr(e.response?.data?.error || 'Sala não encontrada ou encerrada.'));
  }, [code, router]);

  const tg = useTogether(joined ? code : null);

  // carrega o vídeo quando a sala conecta
  useEffect(() => {
    if (tg.status !== 'ready' || !tg.room || content || !tg.started) return;
    // título do IPTV: cada um abre com os endereços da própria conta
    const load = tg.room.content_type === 'iptv'
      ? api.get('/iptv/vod/play', { params: { ref: tg.room.content_id }, timeout: 100000 }).then(async ({ data }) => {
        const subs = await iptvSubtitles({ tmdb: data.tmdb_id, kind: data.kind, season: data.season, episode: data.episode });
        return {
          title: data.title, iptv: true, tmdb_id: data.tmdb_id, season_number: data.season, episode_number: data.episode,
          file_dubbing: data.versions.dubbing || null, file_subtitled: data.versions.subtitled || null, subtitle_pt: subs.pt || null,
        };
      })
      : api.get(tg.room.content_type === 'movie' ? `/movies/${tg.room.content_id}` : `/episodes/${tg.room.content_id}`).then(r => r.data);
    load.then(setContent).catch(e => setBlocked(e.response?.data?.error || 'Não foi possível carregar o conteúdo.'));
  }, [tg.status, tg.room, tg.started, content]);

  if (infoErr) return <><Navbar /><main className={styles.center}><div className={styles.card}><h1>Convite inválido</h1><p>{infoErr}</p><a className={styles.btn} href="/">Ir para o início</a></div></main></>;
  if (!info) return <><Navbar /><main className={styles.center}><p className={styles.muted}>Carregando…</p></main></>;

  if (!joined) {
    return (
      <>
        <Navbar />
        <main className={styles.center}>
          <div className={styles.card}>
            {info.poster_url && <img className={styles.poster} src={info.poster_url} alt="" />}
            <p className={styles.muted}>{info.host_name} chamou você pra assistir junto</p>
            <h1>{info.title}</h1>
            <p className={styles.muted}>{info.members} {info.members === 1 ? 'pessoa já está' : 'pessoas já estão'} na sala</p>
            <button className={styles.btn} onClick={() => setJoined(true)}>Entrar na sala de espera</button>
          </div>
        </main>
      </>
    );
  }

  if (tg.status === 'error') {
    return <><Navbar /><main className={styles.center}><div className={styles.card}><h1>Não foi possível entrar</h1><p>{tg.error === 'login' ? 'Faça login para entrar.' : tg.error}</p><a className={styles.btn} href="/">Ir para o início</a></div></main></>;
  }
  if (tg.status === 'ended') {
    return <><Navbar /><main className={styles.center}><div className={styles.card}><h1>Sessão encerrada</h1><p>O anfitrião encerrou a sessão.</p><a className={styles.btn} href="/">Ir para o início</a></div></main></>;
  }

  // sala de espera: todo mundo que entra pelo link cai aqui até o anfitrião iniciar
  if (!tg.started) {
    if (tg.status !== 'ready') return <><Navbar /><main className={styles.center}><p className={styles.muted}>Conectando à sala…</p></main></>;
    return (
      <>
        <Navbar />
        <TogetherLobby tg={tg} code={code} onLeave={() => { if (tg.you?.host) tg.endRoom(); router.push('/'); }} />
      </>
    );
  }

  return (
    <>
      <Navbar />
      <main className={styles.room}>
        <div className={styles.player}>
          {blocked ? <p className={styles.muted}>{blocked}</p> : !content ? <p className={styles.muted}>Conectando à sala…</p> : (
            <VideoPlayer content={content} sync={tg.sync} together={tg} overlayTitle={tg.room?.title} />
          )}
          {tg.status === 'reconnecting' && <div className={styles.reconnect}>Reconectando…</div>}
        </div>
        <TogetherPanel tg={tg} onInvite={() => setShowInvite(true)} />
      </main>
      {showInvite && tg.room && <TogetherInvite room={tg.room} onClose={() => setShowInvite(false)} />}
    </>
  );
}
