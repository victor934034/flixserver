'use client';
// Filmes e séries do IPTV mostrados junto do catálogo (só para quem tem IPTV)
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import api from '../lib/api';
import { getToken } from '../lib/auth';
import { useProfile } from '../contexts/ProfileContext';
import { useParental } from '../contexts/ParentalContext';
import VideoPlayer from './VideoPlayer';
import { loadIptvRows, resumeOf, iptvSubtitles } from '../lib/iptvEpisodes';
import s from './IptvVod.module.css';

// `available` fica falso sem IPTV, sem login, em perfil infantil (sem classificação) ou com falha
export function useIptvVod(kind, { search = '', enabled = true } = {}) {
  const { activeProfile } = useProfile();
  const on = enabled && !activeProfile?.is_kids;
  const [state, setState] = useState({ items: [], page: 0, total: 0, hasMore: false, available: false, loading: false });
  const request = useRef(0);

  const fetchPage = useCallback(async (page) => {
    const mine = ++request.current;
    setState(v => ({ ...v, loading: true }));
    try {
      const { data } = await api.get(`/iptv/vod/${kind}`, { params: { page, limit: 24, search: search || undefined }, timeout: 100000 });
      if (mine !== request.current) return;
      setState(v => ({ items: page === 1 ? data.data : [...v.items, ...data.data], page, total: data.total, hasMore: data.has_more, available: true, loading: false }));
    } catch {
      if (mine !== request.current) return;
      setState(v => (page === 1 ? { items: [], page: 0, total: 0, hasMore: false, available: false, loading: false } : { ...v, loading: false }));
    }
  }, [kind, search]);

  useEffect(() => {
    if (on && getToken()) { fetchPage(1); return; }
    request.current += 1;
    setState({ items: [], page: 0, total: 0, hasMore: false, available: false, loading: false });
  }, [on, fetchPage]);

  return { ...state, loadMore: () => { if (!state.loading && state.hasMore) fetchPage(state.page + 1); } };
}

export function IptvCard({ kind, item }) {
  return (
    <Link href={`/iptv/titulo?kind=${kind}&id=${item.id}`} className={s.card}>
      <div className={s.poster}>
        <span className={s.noImage}>{item.title}</span>
        {/* capas do IPTV vêm de vários endereços; sem capa, fica o nome */}
        {item.poster_url && <img src={item.poster_url} alt="" loading="lazy" onError={e => { e.currentTarget.style.display = 'none'; }} />}
        <span className={s.badge}>IPTV</span>
      </div>
      <div className={s.label}>{item.title}{item.year ? ` (${item.year})` : ''}</div>
    </Link>
  );
}

export function IptvGrid({ kind, vod, heading }) {
  if (!vod.items.length) return null;
  return (
    <section className={s.section}>
      {heading && <h2>{heading}</h2>}
      <div className={s.grid}>
        {vod.items.map(item => <IptvCard key={item.id} kind={kind} item={item} />)}
      </div>
      {vod.hasMore && <button type="button" className={s.more} onClick={vod.loadMore} disabled={vod.loading}>{vod.loading ? 'Carregando…' : 'Ver mais do IPTV'}</button>}
    </section>
  );
}

const code = (e) => `T${e.season_number}E${String(e.episode_number).padStart(2, '0')}`;

// Episódios do título do IPTV (mesma aparência dos nossos: "Visto", progresso e continuar de onde parou)
export function IptvEpisodes({ episodes, seriesTitle, posterUrl, vodId, tmdb, heading, onPlay }) {
  const { checkAccess } = useParental();
  const { activeProfile } = useProfile();
  const seasons = [...new Set(episodes.map(e => e.season_number))].sort((a, b) => a - b);
  const [season, setSeason] = useState(null);
  const [marks, setMarks] = useState({});
  const current = seasons.includes(season) ? season : seasons[0];

  useEffect(() => {
    if (!vodId) return undefined;
    let alive = true;
    loadIptvRows({ profileId: activeProfile?.id, vodId }).then(rows => {
      if (!alive) return;
      const m = {};
      for (const r of rows) {
        const k = /^s:\d+:(\d+x\d+)$/.exec(r.ref)?.[1];
        if (!k || m[k]) continue;
        m[k] = { done: !!r.completed || (r.duration > 0 && r.progress >= r.duration * 0.9), ratio: r.duration > 0 ? Math.min(r.progress / r.duration, 1) : 0 };
      }
      setMarks(m);
    });
    return () => { alive = false; };
  }, [vodId, activeProfile?.id, onPlay]);

  if (!episodes.length) return null;
  const play = async (ep, version) => {
    if (!(await checkAccess({ age_rating: '18' }))) return;
    onPlay(await prepare(ep, version));
  };
  // o player recebe também como abrir o episódio seguinte (mantendo dublado/legendado quando houver)
  async function prepare(ep, version) {
    const ordered = [...episodes].sort((a, b) => a.season_number - b.season_number || a.episode_number - b.episode_number);
    const next = ordered[ordered.findIndex(e => code(e) === code(ep)) + 1];
    const chosen = ep.versions[version] ? version : Object.keys(ep.versions)[0];
    const playing = await prepareIptvPlay({
      title: `${seriesTitle} · ${code(ep)} · ${ep.title}`,
      versions: { [chosen]: ep.versions[chosen] },
      ref: vodId ? `s:${vodId}:${ep.season_number}x${ep.episode_number}` : undefined,
      meta: { title: seriesTitle, episode_title: ep.title, poster_url: posterUrl || '' },
      profileId: activeProfile?.id, vodId, tmdb, kind: 'episode', season: ep.season_number, episode: ep.episode_number,
    });
    return {
      ...playing, tmdb, season: ep.season_number, episode: ep.episode_number,
      next: next ? () => prepare(next, version) : null,
      nextLabel: next ? `${code(next)}: ${next.title}` : undefined,
    };
  }
  return (
    <section className={s.section}>
      {heading && <h2>{heading}</h2>}
      <div className={s.chips}>
        {seasons.map(n => <button type="button" key={n} className={n === current ? s.chipOn : s.chip} onClick={() => setSeason(n)}>{n === 0 ? 'Especiais' : `Temporada ${n}`}</button>)}
      </div>
      {episodes.filter(e => e.season_number === current).map(e => {
        const mark = marks[`${e.season_number}x${e.episode_number}`];
        return (
          <div key={code(e)} className={s.row}>
            <span><b>{code(e)}</b>{e.title}{mark?.done ? <em style={{ color: '#4ade80', marginLeft: 10, fontStyle: 'normal', fontSize: 12 }}>✓ Visto</em> : (mark?.ratio > 0.01 ? <em style={{ color: '#aaa', marginLeft: 10, fontStyle: 'normal', fontSize: 12 }}>{Math.round(mark.ratio * 100)}%</em> : null)}</span>
            {e.versions.dubbing && <button type="button" onClick={() => play(e, 'dubbing')}>▶ Dublado</button>}
            {e.versions.subtitled && <button type="button" onClick={() => play(e, 'subtitled')}>▶ Legendado</button>}
          </div>
        );
      })}
    </section>
  );
}

// Filme ou episódio do IPTV no mesmo player do FlixHome, em tela cheia por cima da página.
// playing: { title, versions: { dubbing, subtitled }, ref, meta, startAt, subtitle, profileId }
export function IptvPlayerOverlay({ playing: opened, onClose }) {
  const [playing, setPlaying] = useState(opened);
  useEffect(() => { setPlaying(opened); }, [opened]);
  useEffect(() => {
    if (!playing) return undefined;
    const onKey = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [playing, onClose]);
  if (!playing || !opened) return null;
  const save = (current, total) => {
    if (!playing.ref || !current || !total) return;
    api.post('/iptv/vod/progress', {
      ref: playing.ref, title: playing.meta?.title, episode_title: playing.meta?.episode_title, poster_url: playing.meta?.poster_url,
      progress: Math.floor(current), duration: Math.floor(total), profile_id: playing.profileId || null,
    }).catch(() => {});
  };
  const content = {
    title: playing.title,
    file_dubbing: playing.versions?.dubbing || null,
    file_subtitled: playing.versions?.subtitled || null,
    subtitle_pt: playing.subtitle || null,
    iptv: true,
    tmdb_id: playing.tmdb || null, season_number: playing.season, episode_number: playing.episode,
  };
  const goNext = playing.next ? () => playing.next().then(setPlaying).catch(() => {}) : undefined;
  return (
    <div className={s.overlay} style={{ alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ width: 'min(100vw, 177.7vh)' }}>
        <VideoPlayer key={playing.ref || playing.title} content={content} startAt={playing.startAt || 0} onProgress={save} onClose={onClose} overlayTitle={playing.title} onNextEpisode={goNext} nextEpisodeLabel={playing.nextLabel} />
      </div>
    </div>
  );
}

// Monta o que o player precisa: de onde retomar e a legenda em português (buscada na hora)
export async function prepareIptvPlay({ title, versions, ref, meta, profileId, vodId, tmdb, kind, season, episode }) {
  const [startAt, subtitle] = await Promise.all([
    ref ? resumeOf(ref, { profileId, vodId }) : 0,
    iptvSubtitles({ tmdb, kind, season, episode }),
  ]);
  return { title, versions, ref, meta, profileId, startAt, subtitle: subtitle.pt || null };
}
