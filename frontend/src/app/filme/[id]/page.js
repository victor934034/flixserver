'use client';
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Image from 'next/image';
import Navbar from '../../../components/Navbar';
import VideoPlayer from '../../../components/VideoPlayer';
import TogetherButton from '../../../components/TogetherButton';
import WatchedButton from '../../../components/WatchedButton';
import api from '../../../lib/api';
import { getToken } from '../../../lib/auth';
import { useProfile } from '../../../contexts/ProfileContext';
import { useParental } from '../../../contexts/ParentalContext';
import styles from './page.module.css';

export default function FilmePage() {
  const { id } = useParams();
  const { activeProfile } = useProfile();
  const { checkAccess } = useParental();
  const [movie, setMovie] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState(null);
  const [watchlistId, setWatchlistId] = useState(null);
  const [listLoading, setListLoading] = useState(false);
  const [resumeAt, setResumeAt] = useState(0);

  useEffect(() => {
    api.get(`/movies/${id}`)
      .then(r => setMovie(r.data))
      .catch(() => setError('Filme não encontrado'));

    if (getToken()) {
      const params = activeProfile ? { profile_id: activeProfile.id } : undefined;
      api.get('/watchlist', { params })
        .then(r => {
          const entry = (r.data || []).find(w => w.content_id === id);
          if (entry) setWatchlistId(entry.watchlist_id || entry.id);
        })
        .catch(() => {});
      api.get('/history', { params })
        .then(r => {
          const h = (r.data || []).find(item => item.content_id === id && item.content_type === 'movie' && !item.completed && item.progress > 5);
          if (h) setResumeAt(h.progress);
        })
        .catch(() => {});
    }
  }, [id, activeProfile]);

  function saveProgress(current, total) {
    if (!current || !total) return;
    api.post('/history', {
      content_type: 'movie',
      content_id: id,
      progress: Math.floor(current),
      duration: Math.floor(total),
      profile_id: activeProfile?.id || null,
    }).catch(() => {});
  }

  async function toggleList() {
    if (!getToken()) {
      window.location.href = '/login';
      return;
    }
    if (listLoading) return;
    setListLoading(true);
    try {
      if (watchlistId) {
        await api.delete(`/watchlist/${watchlistId}`);
        setWatchlistId(null);
      } else {
        const r = await api.post('/watchlist', { content_type: 'movie', content_id: id, profile_id: activeProfile?.id || null });
        setWatchlistId(r.data.id);
      }
    } catch {}
    setListLoading(false);
  }

  async function handlePlay() {
    const allowed = await checkAccess(movie);
    if (allowed) setPlaying(true);
  }

  if (error) return <div className={styles.error}>{error}</div>;
  if (!movie) return <div className={styles.loading}>Carregando...</div>;

  return (
    <>
      <Navbar />
      <div className={styles.backdrop}>
        {movie.backdrop_url && (
          <Image src={movie.backdrop_url} alt={movie.title} fill style={{ objectFit: 'cover', opacity: 0.3 }} />
        )}
        <div className={styles.backdropGrad} />
      </div>

      <main className={styles.main}>
        {playing ? (
          <div className={styles.playerWrap}>
            <VideoPlayer
              content={movie}
              onProgress={saveProgress}
              startAt={resumeAt}
              onClose={() => setPlaying(false)}
              overlayTitle={movie.title}
            />
          </div>
        ) : (
          <div className={styles.hero}>
            {movie.poster_url && (
              <div className={styles.poster}>
                <Image src={movie.poster_url} alt={movie.title} width={220} height={330} style={{ borderRadius: 8 }} />
              </div>
            )}
            <div className={styles.info}>
              <h1 className={styles.title}>{movie.title}</h1>
              {movie.original_title !== movie.title && (
                <p className={styles.originalTitle}>{movie.original_title}</p>
              )}
              <div className={styles.meta}>
                {movie.year && <span>{movie.year}</span>}
                {movie.duration && <span>{movie.duration} min</span>}
                {movie.rating && <span>★ {Number(movie.rating).toFixed(1)}</span>}
                {movie.age_rating && <span className={`badge-${movie.age_rating}`}>{movie.age_rating}</span>}
              </div>
              <div className={styles.genres}>{movie.genres?.join(' · ')}</div>
              <p className={styles.synopsis}>{movie.synopsis}</p>
              <div className={styles.actions}>
                {(movie.file_dubbing || movie.file_subtitled || movie.file_cinema || movie.file_4k) ? (
                  <button className={styles.btnPlay} onClick={handlePlay}>
                    {resumeAt > 5 ? 'Continuar Assistindo' : 'Assistir'}
                  </button>
                ) : (
                  <span className={styles.noVideo}>Vídeo não disponível</span>
                )}
                {(movie.file_dubbing || movie.file_subtitled || movie.file_cinema || movie.file_4k) && getToken() && (
                  <TogetherButton contentType="movie" contentId={movie.id} title={movie.title} poster={movie.poster_url} style={{ background: '#26232B', color: '#fff', border: '1px solid transparent', borderRadius: 999, padding: '12px 20px', fontWeight: 700, cursor: 'pointer', fontSize: 15 }} />
                )}
                {getToken() && <WatchedButton type="movie" id={movie.id} />}
                {movie.trailer_url && (
                  <a href={movie.trailer_url} target="_blank" rel="noreferrer" className={styles.btnTrailer}>
                    Trailer
                  </a>
                )}
                <button
                  onClick={toggleList}
                  className={`${styles.btnList} ${watchlistId ? styles.btnListActive : ''}`}
                  disabled={listLoading}
                >
                  {watchlistId ? '✓ Na Lista' : '+ Minha Lista'}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </>
  );
}
