'use client';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import Navbar from '../../../components/Navbar';
import api from '../../../lib/api';
import { useParental } from '../../../contexts/ParentalContext';
import { IptvEpisodes, IptvPlayerOverlay } from '../../../components/IptvVod';

const button = { background: '#E50914', color: '#fff', border: 0, borderRadius: 8, padding: '12px 22px', fontWeight: 800, cursor: 'pointer', textDecoration: 'none', display: 'inline-block' };

function Content() {
  const sp = useSearchParams();
  const router = useRouter();
  const { checkAccess } = useParental();
  const kind = sp.get('kind') === 'series' ? 'series' : 'movies';
  const id = sp.get('id');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState(null);
  const close = useCallback(() => setPlaying(null), []);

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

  if (error) return <><p role="alert">{error}</p><button style={button} onClick={load}>Tentar de novo</button></>;
  if (!data) return <p>Carregando…</p>;

  const play = async (version) => {
    if (await checkAccess({ age_rating: '18' })) setPlaying({ title: data.title, url: data.versions[version] });
  };

  return (
    <>
      <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap' }}>
        {data.poster_url && <img src={data.poster_url} alt="" style={{ width: 220, borderRadius: 10, alignSelf: 'flex-start' }} onError={e => { e.currentTarget.style.display = 'none'; }} />}
        <div style={{ flex: 1, minWidth: 260 }}>
          <span style={{ background: '#14532d', color: '#4ade80', fontWeight: 900, fontSize: 12, padding: '3px 9px', borderRadius: 4 }}>IPTV</span>
          <h1 style={{ margin: '12px 0 6px' }}>{data.title}</h1>
          <p style={{ color: '#999' }}>{[data.year, data.genre, data.duration].filter(Boolean).join(' · ')}</p>
          {data.synopsis && <p style={{ color: '#ccc', lineHeight: 1.6, margin: '14px 0', maxWidth: 720 }}>{data.synopsis}</p>}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {kind === 'movies' && Object.keys(data.versions || {}).map(v => <button key={v} style={button} onClick={() => play(v)}>▶ Assistir {v === 'subtitled' ? 'Legendado' : 'Dublado'}</button>)}
            {kind === 'series' && data.our_id && <Link href={`/serie/${data.our_id}`} style={button}>Abrir no FlixHome</Link>}
          </div>
        </div>
      </div>
      {kind === 'series' && <IptvEpisodes episodes={data.episodes || []} seriesTitle={data.title} onPlay={setPlaying} />}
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
