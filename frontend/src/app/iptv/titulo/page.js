'use client';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import Navbar from '../../../components/Navbar';
import api from '../../../lib/api';
import { useParental } from '../../../contexts/ParentalContext';
import { useProfile } from '../../../contexts/ProfileContext';
import { loadIptvRows, iptvListId } from '../../../lib/iptvEpisodes';
import TogetherButton from '../../../components/TogetherButton';
import { IptvEpisodes, IptvPlayerOverlay, prepareIptvPlay } from '../../../components/IptvVod';

const button = { background: '#E50914', color: '#fff', border: 0, borderRadius: 8, padding: '12px 22px', fontWeight: 800, cursor: 'pointer', textDecoration: 'none', display: 'inline-block' };

function Content() {
  const sp = useSearchParams();
  const router = useRouter();
  const { checkAccess } = useParental();
  const { activeProfile } = useProfile();
  const [last, setLast] = useState(null);
  const kind = sp.get('kind') === 'series' ? 'series' : 'movies';
  const id = sp.get('id');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState(null);
  const close = useCallback(() => setPlaying(null), []);
  const [listItem, setListItem] = useState(null);
  const [listError, setListError] = useState('');
  const listType = kind === 'series' ? 'series' : 'movie';

  // está na Minha Lista?
  useEffect(() => {
    setListItem(null);
    if (!id) return;
    api.get('/watchlist', { params: { profile_id: activeProfile?.id } })
      .then(r => setListItem((r.data || []).find(i => i.content_id === iptvListId(id) && i.content_type === listType) || null))
      .catch(() => {});
  }, [id, listType, activeProfile?.id]);

  const load = useCallback(() => {
    setData(null); setError('');
    api.get(`/iptv/vod/${kind}/${id}`, { timeout: 100000 })
      .then(r => {
        // filme que passou a existir no FlixHome: abre o nosso
        if (kind === 'movies' && r.data.our_id) router.replace(`/filme/${r.data.our_id}`);
        else setData(r.data);
      })
      .catch(e => setError(e.response?.data?.error || 'Não foi possível abrir este título.'));
  }, [kind, id, router]);
  useEffect(() => { load(); }, [load]);

  // onde a pessoa parou neste título (atualiza ao fechar o player)
  useEffect(() => {
    if (!id) return;
    loadIptvRows({ profileId: activeProfile?.id, vodId: String(id) }).then(rows => setLast(rows.find(r => r.ref.startsWith(kind === 'series' ? 's:' : 'm:')) || null));
  }, [kind, id, activeProfile?.id, playing]);

  if (error) return <><p role="alert">{error}</p><button style={button} onClick={load}>Tentar de novo</button></>;
  if (!data) return <p>Carregando…</p>;

  const play = async (version) => {
    if (!(await checkAccess({ age_rating: '18' }))) return;
    setPlaying(await prepareIptvPlay({
      title: data.title, versions: { [version]: data.versions[version] }, ref: `m:${id}`,
      meta: { title: data.title, poster_url: data.poster_url || '' },
      profileId: activeProfile?.id, vodId: String(id), tmdb: data.tmdb_id, kind: 'movie',
    }));
  };

  const toggleList = async () => {
    setListError('');
    try {
      if (listItem) {
        await api.delete(`/watchlist/${listItem.watchlist_id}`);
        setListItem(null);
      } else {
        const r = await api.post('/watchlist', {
          content_type: listType, content_id: iptvListId(id), profile_id: activeProfile?.id || null,
          title: data.title, poster_url: data.poster_url || null, year: data.year || null,
        });
        setListItem({ ...r.data, watchlist_id: r.data.id });
      }
    } catch (e) { setListError(e.response?.data?.error || 'Não foi possível salvar agora.'); }
  };
  // "Assistir juntos": o filme, ou o episódio em que parou (senão o primeiro)
  const stopped = last && /:(\d+)x(\d+)$/.exec(last.ref);
  const ordered = kind === 'series' ? [...(data.episodes || [])].sort((a, b) => a.season_number - b.season_number || a.episode_number - b.episode_number) : [];
  const first = (stopped && ordered.find(e => e.season_number === Number(stopped[1]) && e.episode_number === Number(stopped[2]))) || ordered[0] || null;
  const roomRef = kind === 'series' ? (first && `s:${id}:${first.season_number}x${first.episode_number}`) : `m:${id}`;
  const roomTitle = first ? `${data.title} · T${first.season_number}E${String(first.episode_number).padStart(2, '0')} · ${first.title}` : data.title;
  const quiet = { ...button, background: '#1f1f1f', border: '1px solid #2a2a2a' };

  return (
    <>
      <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap' }}>
        {data.poster_url && <img src={data.poster_url} alt="" style={{ width: 220, borderRadius: 10, alignSelf: 'flex-start' }} onError={e => { e.currentTarget.style.display = 'none'; }} />}
        <div style={{ flex: 1, minWidth: 260 }}>
          <h1 style={{ margin: '12px 0 6px' }}>{data.title}</h1>
          <p style={{ color: '#999' }}>{[data.year, data.genre, data.duration].filter(Boolean).join(' · ')}</p>
          {data.synopsis && <p style={{ color: '#ccc', lineHeight: 1.6, margin: '14px 0', maxWidth: 720 }}>{data.synopsis}</p>}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {kind === 'movies' && Object.keys(data.versions || {}).map(v => <button key={v} style={button} onClick={() => play(v)}>▶ {last && !last.completed && last.progress > 5 ? 'Continuar' : 'Assistir'} {v === 'subtitled' ? 'Legendado' : 'Dublado'}</button>)}
            {kind === 'series' && data.our_id && <Link href={`/serie/${data.our_id}`} style={button}>Abrir no FlixHome</Link>}
            <button type="button" style={quiet} onClick={toggleList}>{listItem ? '✓ Na Minha Lista' : '+ Minha Lista'}</button>
            {roomRef && <TogetherButton contentType="iptv" contentId={roomRef} title={roomTitle} poster={data.poster_url} style={quiet} />}
          </div>
          {listError && <p role="alert" style={{ color: '#f87171' }}>{listError}</p>}
        </div>
      </div>
      {kind === 'series' && <IptvEpisodes episodes={data.episodes || []} seriesTitle={data.title} posterUrl={data.poster_url} vodId={String(id)} tmdb={data.tmdb_id} onPlay={setPlaying} />}
      <IptvPlayerOverlay playing={playing} onClose={close} />
    </>
  );
}

export default function IptvTitlePage() {
  return (
    <>
      <Navbar />
      <main style={{ padding: '7rem 3rem 4rem' }}>
        <Suspense fallback={<p>Carregando…</p>}><Content /></Suspense>
      </main>
    </>
  );
}
