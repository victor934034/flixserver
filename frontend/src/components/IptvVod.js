'use client';
// Filmes e séries do IPTV mostrados junto do catálogo (só para quem tem IPTV)
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import api from '../lib/api';
import { getToken } from '../lib/auth';
import { useProfile } from '../contexts/ProfileContext';
import { useParental } from '../contexts/ParentalContext';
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

export function IptvEpisodes({ episodes, seriesTitle, heading, onPlay }) {
  const { checkAccess } = useParental();
  const seasons = [...new Set(episodes.map(e => e.season_number))].sort((a, b) => a - b);
  const [season, setSeason] = useState(null);
  const current = seasons.includes(season) ? season : seasons[0];
  if (!episodes.length) return null;
  const play = async (ep, version) => {
    if (!(await checkAccess({ age_rating: '18' }))) return;
    onPlay({ title: `${seriesTitle} · ${code(ep)} · ${ep.title}`, url: ep.versions[version] });
  };
  return (
    <section className={s.section}>
      {heading && <h2>{heading}</h2>}
      <div className={s.chips}>
        {seasons.map(n => <button type="button" key={n} className={n === current ? s.chipOn : s.chip} onClick={() => setSeason(n)}>{n === 0 ? 'Especiais' : `Temporada ${n}`}</button>)}
      </div>
      {episodes.filter(e => e.season_number === current).map(e => (
        <div key={code(e)} className={s.row}>
          <span><b>{code(e)} · IPTV</b>{e.title}</span>
          {e.versions.dubbing && <button type="button" onClick={() => play(e, 'dubbing')}>▶ Dublado</button>}
          {e.versions.subtitled && <button type="button" onClick={() => play(e, 'subtitled')}>▶ Legendado</button>}
        </div>
      ))}
    </section>
  );
}

// Vídeo em tela cheia por cima da página
export function IptvPlayerOverlay({ playing, onClose }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [playing]);
  useEffect(() => {
    if (!playing) return undefined;
    const onKey = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [playing, onClose]);
  if (!playing) return null;
  return (
    <div className={s.overlay}>
      <div className={s.overlayTop}><b>{playing.title}</b><button type="button" onClick={onClose}>✕ Fechar</button></div>
      <video key={playing.url} src={playing.url} controls autoPlay playsInline onError={() => setFailed(true)} />
      {failed && <p role="alert">O navegador não conseguiu tocar este vídeo (formato do arquivo ou servidor IPTV). Tente pelo app do celular.</p>}
    </div>
  );
}

// Nas séries do FlixHome: episódios que só o IPTV tem
export function IptvExtraEpisodes({ seriesId, seriesTitle }) {
  const { activeProfile } = useProfile();
  const [episodes, setEpisodes] = useState([]);
  const [playing, setPlaying] = useState(null);
  const close = useCallback(() => setPlaying(null), []);
  useEffect(() => {
    setEpisodes([]);
    if (!seriesId || activeProfile?.is_kids || !getToken()) return undefined;
    let alive = true;
    api.get(`/iptv/vod/extra-episodes/${seriesId}`, { timeout: 100000 })
      .then(r => { if (alive) setEpisodes(Array.isArray(r.data) ? r.data : []); })
      .catch(() => {});
    return () => { alive = false; };
  }, [seriesId, activeProfile?.is_kids]);
  return (
    <>
      <IptvEpisodes heading="Mais episódios no IPTV" episodes={episodes} seriesTitle={seriesTitle} onPlay={setPlaying} />
      <IptvPlayerOverlay playing={playing} onClose={close} />
    </>
  );
}
