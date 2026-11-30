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
import { IptvExtraEpisodes } from '../../../components/IptvVod';
import { resumeFrom, episodeMarks } from '../../../lib/skipRules';
import { useWatched } from '../../../lib/watched';

export default function SeriePage() {
  const { id } = useParams();
  const { activeProfile } = useProfile();
  const { checkAccess } = useParental();
  const [serie, setSerie] = useState(null);
  const [episodes, setEpisodes] = useState([]);
  const [season, setSeason] = useState(1);
  const [playing, setPlaying] = useState(null);
  const [playingResume, setPlayingResume] = useState(0);
  const [error, setError] = useState(null);
  const [watchlistId, setWatchlistId] = useState(null);
  const [history, setHistory] = useState({ marks: {}, last: null }); // visto / pela metade / último
  const watched = useWatched();
  const [epResume, setEpResume] = useState({}); // de onde retomar (0 = do começo)
  const [nextUp, setNextUp] = useState(null); // episódio sugerido pro botão "Assistir"
  const [seasonInfo, setSeasonInfo] = useState({}); // season_number -> { name, overview, poster_url }

  useEffect(() => {
    api.get(`/series/${id}`)
      .then(r => { setSerie(r.data); })
      .catch(() => setError('Série não encontrada'));
    api.get(`/series/${id}/episodes`)
      .then(r => setEpisodes(r.data || []))
      .catch(() => {});
    // Nomes das temporadas no TMDB (ex.: One Piece: "Saga East Blue", "Arco Alabasta")
    api.get(`/series/${id}/seasons`)
      .then(r => {
        const map = {};
        (r.data || []).forEach(x => { map[x.season_number] = x; });
        setSeasonInfo(map);
      })
      .catch(() => {});

    if (getToken()) {
      const params = activeProfile ? { profile_id: activeProfile.id } : undefined;
      api.get('/watchlist', { params })
        .then(r => {
          const entry = (r.data || []).find(w => w.content_id === id);
          if (entry) setWatchlistId(entry.watchlist_id || entry.id);
        })
        .catch(() => {});
      api.get('/history', { params: { ...params, series_id: id } })
        .then(r => {
          const forThisSeries = (r.data || []).filter(h => h.content_type === 'episode' && h.series_id === id);
          setEpResume(Object.fromEntries(forThisSeries.map(h => [h.content_id, resumeFrom(h.progress, h.duration, h.completed)])));
          const found = episodeMarks(forThisSeries, id);
          setHistory(found);
          if (found.last?.season) setSeason(found.last.season);
          const inProgress = forThisSeries.find(h => !h.completed && h.progress > 5);
          if (inProgress) setNextUp({ episode_id: inProgress.content_id, progress: inProgress.progress });
        })
        .catch(() => {});
    }
  // `playing` na lista: ao fechar o player as marcações são lidas de novo
  }, [id, activeProfile, playing]);

  async function toggleList() {
    if (!getToken()) { window.location.href = '/login'; return; }
    try {
      if (watchlistId) {
        await api.delete(`/watchlist/${watchlistId}`);
        setWatchlistId(null);
      } else {
        const r = await api.post('/watchlist', { content_type: 'series', content_id: id, profile_id: activeProfile?.id || null });
        setWatchlistId(r.data.id);
      }
    } catch {}
  }

  function saveProgress(current, total, ep) {
    if (!current || !total || !ep) return;
    setEpResume(m => ({ ...m, [ep.id]: resumeFrom(Math.floor(current), Math.floor(total)) }));
    api.post('/history', {
      content_type: 'episode',
      content_id: ep.id,
      series_id: id,
      progress: Math.floor(current),
      duration: Math.floor(total),
      profile_id: activeProfile?.id || null,
    }).catch(() => {});
  }

  async function playEpisode(ep) {
    const allowed = await checkAccess(serie);
    if (!allowed) return;
    setPlayingResume(epResume[ep.id] || 0);
    setPlaying(ep);
  }

  const heroEpisode = nextUp ? episodes.find(e => e.id === nextUp.episode_id) : null;

  const sortedEpisodes = [...episodes].sort((a, b) => a.season_number - b.season_number || a.episode_number - b.episode_number);
  const playingIdx = playing ? sortedEpisodes.findIndex(e => e.id === playing.id) : -1;
  const nextEpisode = playingIdx >= 0 ? sortedEpisodes[playingIdx + 1] || null : null;

  if (error) return <div className={styles.error}>{error}</div>;
  if (!serie) return <div className={styles.loading}>Carregando...</div>;

  const seasons = [...new Set(episodes.map(e => e.season_number))].sort((a, b) => a - b);
  const currentEps = episodes.filter(e => e.season_number === season);
  const seasonLabel = (n) => {
    const name = seasonInfo[n]?.name;
    if (!name || /^(temporada|season)\s*\d+$/i.test(name.trim())) return n === 0 ? 'Especiais' : `Temporada ${n}`;
    return `${n > 0 ? `T${n} · ` : ''}${name}`;
  };
  const currentSeasonInfo = seasonInfo[season];

  return (
    <>
      <Navbar />
      <div className={styles.backdrop}>
        {serie.backdrop_url && (
          <Image src={serie.backdrop_url} alt={serie.title} fill style={{ objectFit: 'cover', opacity: 0.25 }} />
        )}
        <div className={styles.backdropGrad} />
      </div>

      <main className={styles.main}>
        {playing ? (
          <div className={styles.playerWrap}>
            {getToken() && (
              <div style={{ position: 'absolute', top: 12, right: 12, zIndex: 30 }}>
                <TogetherButton contentType="episode" contentId={playing.id} title={`${serie.title} — T${playing.season_number}E${playing.episode_number}`} poster={serie.poster_url} style={{ background: '#1f1f1f', color: '#e5e5e5', border: '1px solid #2a2a2a', borderRadius: 8, padding: '12px 20px', fontWeight: 700, cursor: 'pointer', fontSize: 15 }} />
              </div>
            )}
            <VideoPlayer
              key={playing.id}
              content={playing}
              onProgress={(c, t) => saveProgress(c, t, playing)}
              startAt={playingResume}
              onClose={() => { setPlaying(null); setPlayingResume(0); }}
              overlayTitle={`${serie.title} — T${playing.season_number}E${playing.episode_number}: ${playing.title}`}
              onNextEpisode={nextEpisode ? () => playEpisode(nextEpisode) : undefined}
              nextEpisodeLabel={nextEpisode ? `T${nextEpisode.season_number}E${nextEpisode.episode_number}: ${nextEpisode.title}` : undefined}
            />
          </div>
        ) : (
          <>
            <div className={styles.hero}>
              {serie.poster_url && (
                <div className={styles.poster}>
                  <Image src={serie.poster_url} alt={serie.title} width={200} height={300} style={{ borderRadius: 8 }} />
                </div>
              )}
              <div className={styles.info}>
                <h1 className={styles.title}>{serie.title}</h1>
                {serie.original_title !== serie.title && <p className={styles.originalTitle}>{serie.original_title}</p>}
                <div className={styles.meta}>
                  {serie.year_start && <span>{serie.year_start}{serie.year_end ? `–${serie.year_end}` : ''}</span>}
                  {serie.total_seasons && <span>{serie.total_seasons} temporada{serie.total_seasons > 1 ? 's' : ''}</span>}
                  {serie.rating && <span>★ {Number(serie.rating).toFixed(1)}</span>}
                  {serie.status && <span className={styles.status}>{serie.status}</span>}
                </div>
                <div className={styles.genres}>{serie.genres?.join(' · ')}</div>
                <p className={styles.synopsis}>{serie.synopsis}</p>
                <div className={styles.actions}>
                  {(heroEpisode || currentEps[0]) && (
                    <button className={styles.btnPlay} onClick={() => playEpisode(heroEpisode || currentEps[0])}>
                      {heroEpisode
                        ? `▶ Continuar T${heroEpisode.season_number}E${heroEpisode.episode_number}`
                        : '▶ Assistir T1E1'}
                    </button>
                  )}
                  <button className={`${styles.btnList} ${watchlistId ? styles.inList : ''}`} onClick={toggleList}>
                    {watchlistId ? '✓ Na Minha Lista' : '+ Minha Lista'}
                  </button>
                  <WatchedButton type="series" id={serie.id} />
                  {serie.trailer_url && (
                    <a href={serie.trailer_url} target="_blank" rel="noreferrer" className={styles.btnTrailer}>Trailer</a>
                  )}
                </div>
              </div>
            </div>

            <div className={styles.episodesSection}>
              {seasons.length > 6 ? (
                <select
                  className={styles.seasonSelect}
                  value={season}
                  onChange={e => setSeason(Number(e.target.value))}
                >
                  {seasons.map(s => (
                    <option key={s} value={s}>
                      {seasonLabel(s)} ({episodes.filter(e => e.season_number === s).length} ep)
                    </option>
                  ))}
                </select>
              ) : (
                <div className={styles.seasonTabs}>
                  {seasons.map(s => (
                    <button
                      key={s}
                      className={`${styles.seasonTab} ${season === s ? styles.activeTab : ''}`}
                      onClick={() => setSeason(s)}
                    >
                      {seasonLabel(s)}
                    </button>
                  ))}
                </div>
              )}
              {currentSeasonInfo?.overview && seasonLabel(season) !== `Temporada ${season}` && (
                <p className={styles.seasonOverview}>{currentSeasonInfo.overview}</p>
              )}

              {currentEps.length === 0 ? (
                <p className={styles.noEps}>Nenhum episódio disponível nessa temporada.</p>
              ) : (
                <div className={styles.epList}>
                  {currentEps.map(ep => {
                    const mark = history.marks[String(ep.id)];
                    const seen = !!mark?.done || watched.has('series', id);
                    const isLast = history.last?.id === String(ep.id);
                    const pct = !seen && mark ? mark.ratio * 100 : 0;
                    return (
                    <div key={ep.id} className={styles.epCard} onClick={() => playEpisode(ep)}>
                      <div className={styles.epThumb}>
                        {ep.thumbnail_url ? (
                          <Image src={ep.thumbnail_url} alt={ep.title} fill sizes="200px" style={{ objectFit: 'cover' }} />
                        ) : (
                          <div className={styles.epThumbPlaceholder}>▶</div>
                        )}
                        <div className={styles.playOverlay}>▶</div>
                        {seen && (
                          <span style={{ position: 'absolute', top: 6, left: 6, background: '#16A34A', color: '#fff', borderRadius: 4, padding: '2px 7px', fontSize: 11, fontWeight: 800, zIndex: 2 }}>✓ Visto</span>
                        )}
                        {pct > 1 && (
                          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, background: 'rgba(255,255,255,0.25)' }}>
                            <div style={{ width: `${pct}%`, height: '100%', background: 'var(--accent)' }} />
                          </div>
                        )}
                      </div>
                      <div className={styles.epInfo}>
                        <div className={styles.epNum}>
                          E{ep.episode_number}
                          {isLast && <span style={{ color: 'var(--accent)', marginLeft: 8, fontWeight: 800 }}>ÚLTIMO ASSISTIDO</span>}
                        </div>
                        <div className={styles.epTitle}>{ep.title || `Episódio ${ep.episode_number}`}</div>
                        {ep.duration && <div className={styles.epDur}>{ep.duration} min</div>}
                        {ep.synopsis && <p className={styles.epSyn}>{ep.synopsis}</p>}
                        <div className={styles.epVersions}>
                          {ep.file_dubbing && <span className={styles.vBadge}>DUB</span>}
                          {ep.file_subtitled && <span className={styles.vBadge}>LEG</span>}
                          {ep.file_cinema && <span className={styles.vBadge}>CIN</span>}
                        </div>
                      </div>
                    </div>
                    );
                  })}
                </div>
              )}
            </div>
            <IptvExtraEpisodes seriesId={id} seriesTitle={serie.title} />
          </>
        )}
      </main>
    </>
  );
}
