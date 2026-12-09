import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api, { moviesAPI, seriesAPI, watchlistAPI, likesAPI } from '../api/index.js';
import { startTogetherWeb, joinTogetherWeb } from '../lib/together.js';
import TogetherChooser from '../components/TogetherChooser.jsx';
import { useWatched } from '../lib/watched.js';
import { resumeFrom, episodeMarks } from '../lib/skipRules.js';
import { loadExtraEpisodes, loadIptvRows, keyOfRef, iptvSubtitles } from '../lib/iptvEpisodes.js';
import { prefetchCache } from '../App.jsx';
import { KEY, useKeyDown } from '../hooks/useNav.js';
import { useAuth } from '../contexts/AuthContext.jsx';

const ACCENT = '#C81D2C';

const VERSION_META = {
  dubbing:   { label: 'Dublado',   sub: 'Áudio português' },
  subtitled: { label: 'Legendado', sub: 'Áudio original',  icon: '💬' },
  cinema:    { label: 'Cinema',    sub: null,              icon: '🎬' },
  '4k':      { label: '4K HDR',    sub: 'Ultra HD',        icon: '💎' },
  color:     { label: 'Colorido',  sub: 'Versão colorida' },
  bw:        { label: 'P&B',       sub: 'Preto e branco',  icon: '⚫' },
};

// ── Ícones ───────────────────────────────────────────────────────────────────
const PATHS = {
  play: 'M8 5v14l11-7z',
  plus: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
  check: 'M9 16.2L4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z',
  group: 'M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z',
  list: 'M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z',
  close: 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
  subs: 'M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zM4 12h4v2H4v-2zm10 6H4v-2h10v2zm6 0h-4v-2h4v2zm0-4H10v-2h10v2z',
  like: 'M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.3l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z',
  dislike: 'M15 3H6c-.83 0-1.54.5-1.84 1.22l-3.02 7.05c-.09.23-.14.47-.14.73v2c0 1.1.9 2 2 2h6.31l-.95 4.57-.03.32c0 .41.17.79.44 1.06L9.83 23l6.59-6.59c.36-.36.58-.86.58-1.41V5c0-1.1-.9-2-2-2zm4 0v12h4V3h-4z',
};
const Glyph = ({ name, size = 32 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d={PATHS[name]} /></svg>;

const RING = '0 0 0 4px #fff';
const AGE_COLORS = { 0: '#16A34A', 10: '#2563EB', 12: '#CA8A04', 14: '#F5821F', 16: '#DC2626', 18: '#18181B' };
const ageColor = a => AGE_COLORS[Number(a) || 0] || '#F5821F';
const fmtDuration = m => { m = Number(m) || 0; if (!m) return ''; const h = Math.floor(m / 60), r = m % 60; return h ? h + 'h' + String(r).padStart(2, '0') : r + ' min'; };
const TINTS = ['#1E5668', '#7A4A1E', '#3B2A6B', '#2A5A3A', '#6B2250', '#5A2A2A'];

function Chip({ children, bg = 'rgba(255,255,255,0.10)', color = '#fff', border }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', height: 44, padding: '0 20px', borderRadius: 14, background: bg, color, fontSize: 21, fontWeight: 700, border: border || 'none' }}>
      {children}
    </span>
  );
}

// Botão da fileira de ações: o principal é vermelho e largo; os outros são cartões com ícone e rótulo
function ActionCard({ act, focused, onClick }) {
  if (act.primary) {
    return (
      <div onClick={onClick} style={{
        width: 405, height: 114, borderRadius: 30, background: ACCENT, display: 'flex', alignItems: 'center', gap: 22, padding: '0 36px',
        boxShadow: focused ? RING + ', 0 0 40px rgba(200,29,44,0.55)' : '0 0 30px rgba(200,29,44,0.25)', cursor: 'pointer', flexShrink: 0, color: '#fff',
      }}>
        <Glyph name="play" size={40} />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 33, fontWeight: 800, lineHeight: 1.1 }}>{act.label}</div>
          {!!act.sub && <div style={{ fontSize: 20, fontWeight: 600, opacity: 0.9, marginTop: 2, whiteSpace: 'nowrap' }}>{act.sub}</div>}
        </div>
      </div>
    );
  }
  return (
    <div onClick={onClick} style={{
      width: 138, height: 114, borderRadius: 30, background: '#1F1D24', border: '1px solid rgba(255,255,255,0.10)',
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, cursor: 'pointer', flexShrink: 0,
      boxShadow: focused ? RING : 'none', color: act.active ? '#4ADE80' : '#fff',
    }}>
      {act.icon && <Glyph name={act.icon} size={34} />}
      <div style={{ fontSize: 19, fontWeight: 700, textAlign: 'center', lineHeight: 1.1, padding: '0 8px' }}>{act.label}</div>
    </div>
  );
}

// Cartão de episódio (fileira da página): número, miniatura, barra de progresso e título embaixo
function EpisodeCard({ ep, index, focused, mark, seen, backdrop }) {
  const hasFile = !!(ep.file_dubbing || ep.file_subtitled || ep.file_cinema || ep.file_color || ep.file_bw);
  const pct = !seen && mark && mark.ratio > 0.01 ? Math.round(mark.ratio * 100) : seen ? 100 : 0;
  const img = ep.thumbnail_url || backdrop;
  return (
    <div style={{ width: 294, flexShrink: 0, opacity: hasFile ? 1 : 0.4 }}>
      <div style={{
        position: 'relative', width: 294, height: 168, borderRadius: 24, overflow: 'hidden',
        background: 'linear-gradient(135deg, ' + TINTS[index % TINTS.length] + ', #14121A)', border: '1px solid rgba(255,255,255,0.12)',
        boxShadow: focused ? RING : 'none',
      }}>
        {img && <img src={img} alt="" decoding="async" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: ep.thumbnail_url ? 1 : 0.35 }} />}
        <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(to top, rgba(0,0,0,0.55), transparent 55%)' }} />
        <div style={{ position: 'absolute', top: 14, left: 14, minWidth: 38, height: 38, borderRadius: 11, background: 'rgba(0,0,0,0.6)', color: '#fff', fontSize: 20, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 8px' }}>{ep.episode_number}</div>
        {pct > 0 && (
          <div style={{ position: 'absolute', left: 14, right: 14, bottom: 12, height: 5, borderRadius: 3, background: 'rgba(255,255,255,0.25)' }}>
            <div style={{ height: '100%', width: pct + '%', background: ACCENT, borderRadius: 3 }} />
          </div>
        )}
      </div>
      <div style={{ marginTop: 10, fontSize: 21, fontWeight: 700, color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ep.title || 'Episódio ' + ep.episode_number}</div>
    </div>
  );
}

function MoreCard({ focused, label, icon = 'list' }) {
  return (
    <div style={{ width: 294, flexShrink: 0 }}>
      <div style={{
        width: 294, height: 168, borderRadius: 24, background: '#1F1D24', border: '1px solid rgba(255,255,255,0.10)',
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, color: '#fff',
        boxShadow: focused ? RING : 'none',
      }}>
        <Glyph name={icon} size={38} />
        <div style={{ fontSize: 21, fontWeight: 700, textAlign: 'center', padding: '0 12px' }}>{label}</div>
      </div>
    </div>
  );
}

function SimilarCard({ item, index, focused }) {
  const img = item.backdrop_url || item.poster_url;
  return (
    <div style={{
      position: 'relative', width: 297, height: 168, borderRadius: 24, overflow: 'hidden', flexShrink: 0,
      background: 'linear-gradient(135deg, ' + TINTS[index % TINTS.length] + ', #14121A)', border: '1px solid rgba(255,255,255,0.12)',
      boxShadow: focused ? RING : 'none',
    }}>
      {img && <img src={img} alt="" decoding="async" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />}
      <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(to top, rgba(0,0,0,0.9), transparent 62%)' }} />
      <div style={{ position: 'absolute', left: 18, right: 18, bottom: 14, fontSize: 23, fontWeight: 800, color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.title || item.name}</div>
    </div>
  );
}

// Fileira horizontal que rola sozinha para manter o item em foco à vista
function HRow({ index, step, children }) {
  const off = Math.max(0, (index - 3) * step);
  return (
    <div style={{ overflow: 'hidden', paddingTop: 8, paddingBottom: 6, marginLeft: -8, paddingLeft: 8 }}>
      <div style={{ display: 'flex', gap: 24, transform: 'translate3d(-' + off + 'px,0,0)', willChange: 'transform', transition: 'transform 0.2s ease' }}>{children}</div>
    </div>
  );
}

function SeasonTab({ label, selected, focused, right, full }) {
  return (
    <div style={{
      display: full ? 'flex' : 'inline-flex', width: full ? '100%' : undefined, boxSizing: 'border-box', alignItems: 'center', justifyContent: 'space-between', gap: 24, height: 54, padding: '0 28px', borderRadius: 18,
      background: selected ? '#fff' : '#1F1D24', color: selected ? '#111' : '#fff', fontSize: 23, fontWeight: 700, whiteSpace: 'nowrap',
      boxShadow: focused ? RING : 'none',
    }}>
      <span>{label}</span>
      {right && <span style={{ fontSize: 19, opacity: 0.6, fontWeight: 700 }}>{right}</span>}
    </div>
  );
}

// Linha da lista "Todos os episódios"
function EpisodeRow({ ep, focused, mark, seen, innerRef, onClick }) {
  const hasFile = !!(ep.file_dubbing || ep.file_subtitled || ep.file_cinema || ep.file_color || ep.file_bw);
  const pct = !seen && mark && mark.ratio > 0.01 ? Math.round(mark.ratio * 100) : seen ? 100 : 0;
  return (
    <div ref={innerRef} onClick={() => hasFile && onClick()} style={{
      display: 'flex', alignItems: 'center', gap: 24, padding: 14, borderRadius: 26, background: 'rgba(31,29,36,0.92)', marginBottom: 14,
      boxShadow: focused ? RING : 'none', opacity: hasFile ? 1 : 0.4,
    }}>
      <div style={{ position: 'relative', width: 255, height: 143, borderRadius: 18, overflow: 'hidden', flexShrink: 0, background: '#18161B' }}>
        {ep.thumbnail_url && <img src={ep.thumbnail_url} alt="" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
        <div style={{ position: 'absolute', left: '50%', top: '50%', marginLeft: -30, marginTop: -30, width: 60, height: 60, borderRadius: 16, background: 'rgba(0,0,0,0.65)', border: '1px solid rgba(255,255,255,0.3)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff' }}>
          <Glyph name="play" size={30} />
        </div>
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16 }}>
          <div style={{ fontSize: 30, fontWeight: 800, color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ep.episode_number}. {ep.title || 'Episódio ' + ep.episode_number}</div>
          {!!ep.duration && <div style={{ fontSize: 22, color: 'rgba(255,255,255,0.6)', flexShrink: 0 }}>{ep.duration} min</div>}
        </div>
        {!!ep.synopsis && <div style={{ fontSize: 22, color: 'rgba(255,255,255,0.7)', marginTop: 6, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{ep.synopsis}</div>}
        {!hasFile && <div style={{ fontSize: 20, color: '#6B6672', marginTop: 6 }}>Não disponível</div>}
        {pct > 0 && (
          <div style={{ marginTop: 12, height: 6, borderRadius: 3, background: 'rgba(255,255,255,0.18)' }}>
            <div style={{ height: '100%', width: pct + '%', background: ACCENT, borderRadius: 3 }} />
          </div>
        )}
      </div>
    </div>
  );
}

export default function DetailScreen() {
  const [params]          = useSearchParams();
  const navigate0         = useNavigate();
  const togetherRef       = useRef(false);
  const navigate = (path, opts) => {
    if (path === '/player' && togetherRef.current && opts && opts.state) {
      togetherRef.current = false;
      startTogetherWeb(navigate0, opts.state).catch(() => navigate0(path, opts));
      return;
    }
    navigate0(path, opts);
  };
  const { activeProfile } = useAuth();
  const watched = useWatched();
  const [chooser, setChooser] = useState(false); // "Assistir juntos": criar ou entrar
  const type = params.get('type') || 'movie';
  const id   = params.get('id');
  const startAt   = params.get('startAt') ? Number(params.get('startAt')) : null;
  const epId      = params.get('epId') || null;
  const seasonNum = params.get('seasonNum') ? Number(params.get('seasonNum')) : null;
  const isSeries  = type === 'series';

  const [detail,    setDetail]    = useState(null);
  const [oursEps,   setEpisodes]  = useState([]);
  const [extraEps,  setExtraEps]  = useState([]); // episódios que só o IPTV tem
  const [seasons,   setSeasons]   = useState([]);
  const [season,    setSeason]    = useState(seasonNum || 1);
  const [loading,   setLoading]   = useState(true);
  const [error,     setError]     = useState(null);
  // Episodios (serie) chegam de um fetch separado do "detail" - sem essa
  // trava, o botao "Assistir" podia renderizar antes de firstEp existir
  // (rotulo/subtitulo incompletos ate os episodios carregarem).
  const [episodesLoaded, setEpisodesLoaded] = useState(false);

  const [wlItem,    setWlItem]    = useState(null);
  const [likeData,  setLikeData]  = useState({ likes: 0, dislikes: 0, userVote: null });

  const [history, setHistory] = useState({ marks: {}, last: null });
  const seasonPickedRef = useRef(false);
  const [epSeconds, setEpSeconds] = useState({});
  const [movieSeconds, setMovieSeconds] = useState(0);
  const [continueId, setContinueId] = useState(null); // registro que mantém o título no "Continuar assistindo"

  const autoPlayedRef = useRef(false);
  const [oursAll, setAllEpisodes] = useState([]);
  const byEp = (x, y) => x.season_number - y.season_number || x.episode_number - y.episode_number;
  // Os do IPTV entram na mesma lista, sem aparecer como outra fonte
  const withExtra = (list, onlySeason) => {
    const have = new Set(list.map(e => e.season_number + 'x' + e.episode_number));
    const more = extraEps.filter(e => (onlySeason == null || e.season_number === onlySeason) && !have.has(e.season_number + 'x' + e.episode_number));
    return more.length ? [...list, ...more].sort(byEp) : list;
  };
  const episodes = useMemo(() => withExtra(oursEps, season), [oursEps, extraEps, season]);
  const allEpisodes = useMemo(() => withExtra(oursAll, null), [oursAll, extraEps]);
  const hasIptv = extraEps.length > 0;
  // So trava a tela inteira no spinner na PRIMEIRA carga - trocar de
  // temporada depois reseta episodesLoaded, mas nao deve voltar a tela toda
  // pro spinner, so a lista de episodios atualiza quando estiver pronta.
  const shownOnceRef = useRef(false);

  // view: 'detail' (página), 'list' (Todos os episódios) ou 'info' (Informações)
  const [view,      setView]      = useState('detail');
  const [section,   setSection]   = useState('actions'); // na página: 'actions' | 'tabs' | 'row'
  const [actIdx,    setActIdx]    = useState(0);
  const [tabIdx,    setTabIdx]    = useState(0);
  const [dropOpen,  setDropOpen]  = useState(false); // lista de temporadas aberta
  const [dropIdx,   setDropIdx]   = useState(0);
  const [rowIdx,    setRowIdx]    = useState(0);
  const [listZone,  setListZone]  = useState('right');  // na lista: 'left' (temporadas) | 'right' (episódios)
  const [leftIdx,   setLeftIdx]   = useState(0);
  const [listIdx,   setListIdx]   = useState(0);
  const [infoIdx,   setInfoIdx]   = useState(0);
  const [similar,   setSimilar]   = useState([]);

  const epRefs = useRef([]);

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    const req = isSeries ? seriesAPI.get(id) : moviesAPI.get(id);
    req.then(r => {
      setDetail(r.data);
      if (isSeries) {
        const n = r.data.total_seasons || 1;
        setSeasons(Array.from({ length: n }, (_, i) => i + 1));
      }
    }).catch(() => setError('Erro ao carregar')).finally(() => setLoading(false));

    const profileId = activeProfile && activeProfile.id;
    watchlistAPI.get(profileId).then(r => {
      const item = (r.data || []).find(i => i.content_id === id);
      setWlItem(item || null);
    }).catch(() => {});

    likesAPI.get(isSeries ? 'series' : 'movie', id).then(r => setLikeData(r.data)).catch(() => {});
  }, [id, isSeries]);

  useEffect(() => {
    if (!id || !isSeries) return;
    setEpisodesLoaded(false);
    seriesAPI.episodes(id, season)
      .then(r => setEpisodes(r.data || []))
      .catch(() => setEpisodes([]))
      .finally(() => setEpisodesLoaded(true));
  }, [id, isSeries, season]);

  // Lista completa, para o "Próximo" passar de uma temporada para a outra
  useEffect(() => {
    if (!id || !isSeries) return;
    seriesAPI.episodes(id)
      .then(r => setAllEpisodes([...(r.data || [])].sort((x, y) => x.season_number - y.season_number || x.episode_number - y.episode_number)))
      .catch(() => {});
  }, [id, isSeries]);

  useEffect(() => {
    if (!epId || !isSeries || autoPlayedRef.current) return;
    const ep = episodes.find(e => String(e.id) === String(epId));
    if (!ep) return;
    autoPlayedRef.current = true;
    playEpisode(ep, startAt);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodes, epId]);

  useEffect(() => {
    if (!id || !isSeries || (activeProfile && activeProfile.is_kids)) return;
    let alive = true;
    loadExtraEpisodes(id).then(extra => { if (alive) setExtraEps(extra); });
    return () => { alive = false; };
  }, [id, isSeries, activeProfile]);

  useEffect(() => {
    if (!id || !isSeries) return;
    const profileId = activeProfile && activeProfile.id;
    if (!profileId) return;
    api.get('/api/history', { params: { series_id: id, profile_id: profileId } })
      .then(r => {
        const secondsMap = {};
        (r.data || []).forEach(h => {
          const key = h.episode_id || h.content_id;
          if (h.duration > 0 && !(key in secondsMap)) secondsMap[key] = resumeFrom(h.progress, h.duration, h.completed);
        });
        const next = episodeMarks(r.data, id);
        setHistory(next);
        setEpSeconds(secondsMap);
        // o que foi visto no IPTV entra nas mesmas marcas
        if (hasIptv) {
          loadIptvRows({ profileId, seriesId: id }).then(iptvRows => {
            if (!iptvRows.length) return;
            const marks = Object.assign({}, next.marks), secs = Object.assign({}, secondsMap);
            let last = next.last, lastAt = (r.data && r.data[0]) ? new Date(r.data[0].last_watched).getTime() : 0;
            iptvRows.forEach(row => {
              const key = keyOfRef(row.ref);
              if (!key) return;
              const done = !!row.completed || (row.duration > 0 && row.progress >= row.duration * 0.9);
              if (!marks[key]) marks[key] = { done, ratio: row.duration > 0 ? Math.min(row.progress / row.duration, 1) : 0 };
              const from = resumeFrom(row.progress, row.duration, row.completed);
              if (from > 0 && !(key in secs)) secs[key] = from;
              const at = new Date(row.last_watched).getTime();
              if (at > lastAt && (done || row.progress > 5)) { lastAt = at; last = { id: key, done, season: Number((/(\d+)x/.exec(row.ref) || [])[1]) }; }
            });
            setHistory({ marks, last });
            setEpSeconds(secs);
          });
        }
        // abre na temporada do último episódio assistido, só na primeira vez
        if (!seasonPickedRef.current && !seasonNum && next.last && next.last.season) setSeason(next.last.season);
        seasonPickedRef.current = true;
        const open = (r.data || []).find(h => h.series_id === id && !h.completed && h.progress > 0);
        setContinueId(open ? open.id : null);
      }).catch(() => {});
  }, [id, isSeries, activeProfile, hasIptv]);

  useEffect(() => {
    if (!id || isSeries) return;
    const profileId = activeProfile && activeProfile.id;
    if (!profileId) return;
    api.get('/api/history', { params: { profile_id: profileId, limit: 50 } })
      .then(r => {
        const h = (r.data || []).find(item =>
          item.content_id === id && !item.episode_id && !item.completed && item.progress > 5
        );
        if (h) { setMovieSeconds(h.progress); setContinueId(h.id); }
      }).catch(() => {});
  }, [id, isSeries, activeProfile]);

  useEffect(() => {
    if (view !== 'list' || listZone !== 'right') return;
    const el = epRefs.current[listIdx];
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [listIdx, listZone, view]);

  // "Títulos parecidos" (filmes): quem divide gêneros com este, os de mais gêneros em comum primeiro
  useEffect(() => {
    if (!detail || isSeries) return;
    const wanted = (Array.isArray(detail.genres) ? detail.genres : []).slice(0, 3);
    if (!wanted.length) return;
    let alive = true;
    const common = i => (i.genres || []).filter(g => wanted.includes(g)).length;
    api.get('/api/movies', { params: { genre: wanted.join(','), limit: 40 } }).then(r => {
      const list = Array.isArray(r.data) ? r.data : ((r.data && r.data.data) || []);
      if (alive) setSimilar(list.filter(i => String(i.id) !== String(detail.id)).sort((x, y) => common(y) - common(x)).slice(0, 12));
    }).catch(() => {});
    return () => { alive = false; };
  }, [detail, isSeries]);

  const versions = isSeries ? [] : ['dubbing','subtitled','cinema','4k','color','bw'].filter(k => detail && detail['file_' + k]);
  const currentEps = episodes.filter(e => e.season_number === season);

  // Deixa as imagens da fileira já baixadas e decodificadas, para não "carregar" quando o foco passa
  const warmRef = useRef([]);
  useEffect(() => {
    const urls = [];
    episodes.forEach(e => { if (e.thumbnail_url) urls.push(e.thumbnail_url); });
    (allEpisodes || []).forEach(e => { if (e.season_number === season && e.thumbnail_url) urls.push(e.thumbnail_url); });
    similar.forEach(i => { const u = i.backdrop_url || i.poster_url; if (u) urls.push(u); });
    const imgs = urls.slice(0, 80).map(u => { const im = new Image(); im.decoding = 'async'; im.src = u; return im; });
    warmRef.current = imgs;
  }, [episodes, similar, allEpisodes]);
  const firstEp = currentEps[0];
  // O que o botão principal toca: de onde parou, o próximo depois de um concluído, ou o primeiro
  const epList = allEpisodes.length ? allEpisodes : currentEps;
  let targetEp = firstEp || epList[0] || null;
  if (isSeries && history.last) {
    const li = epList.findIndex(e => String(e.id) === String(history.last.id));
    if (li >= 0) targetEp = history.last.done ? (epList[li + 1] || epList[li]) : epList[li];
  }
  const resumedSeries = isSeries && !!history.last && !!targetEp;

  function buildActions() {
    const acts = [];
    if (isSeries) {
      if (targetEp) {
        acts.push({
          id: 'play', primary: true, label: resumedSeries ? 'Continuar' : 'Assistir',
          sub: 'Temporada ' + targetEp.season_number + ' · Episódio ' + targetEp.episode_number,
        });
      }
    } else {
      versions.forEach((vk, i) => {
        const vm = VERSION_META[vk] || {};
        if (i === 0) {
          const dur = fmtDuration(detail.duration);
          acts.push({ id: 'play_' + vk, primary: true, label: movieSeconds > 5 ? 'Continuar' : 'Assistir', sub: (vm.label || vk) + (dur ? ' · ' + dur : '') });
        } else {
          acts.push({ id: 'play_' + vk, label: vm.label || vk, icon: 'play' });
        }
      });
    }
    acts.push({ id: 'watchlist', label: wlItem ? 'Na lista' : 'Lista', icon: wlItem ? 'check' : 'plus', active: !!wlItem });
    if (!(isSeries && targetEp && targetEp.iptv)) acts.push({ id: 'together', label: 'Juntos', icon: 'group' });
    if (watched.enabled) {
      const seen = watched.has(isSeries ? 'series' : 'movie', id);
      acts.push({ id: 'watched', label: 'Visto', icon: 'check', active: seen });
    }
    if (continueId) acts.push({ id: 'remove_continue', label: 'Tirar do continuar', icon: 'close' });
    acts.push({ id: 'like',    label: 'Gostei' + (likeData.likes > 0 ? ' ' + likeData.likes : ''), icon: 'like', active: likeData.userVote === 'like' });
    acts.push({ id: 'dislike', label: 'Não gostei', icon: 'dislike', active: likeData.userVote === 'dislike' });
    return acts;
  }

  const actions = detail ? buildActions() : [];

  function playMovie(vk, resumeAt) {
    if (!detail) return;
    const url = detail['file_' + vk] || detail.file_dubbing || detail.file_subtitled || detail.file_cinema || detail.file_color || detail.file_bw;
    if (!url) return;
    navigate('/player', { state: {
      url, title: detail.title || detail.name || '',
      tracks: { dubbing: detail.file_dubbing || null, subtitled: detail.file_subtitled || null, cinema: detail.file_cinema || null, color: detail.file_color || null, bw: detail.file_bw || null },
      subtitles: { pt: detail.subtitle_pt || null, en: detail.subtitle_en || null, es: detail.subtitle_es || null },
      contentMeta: { content_type: 'movie', content_id: detail.id },
      ...(resumeAt > 5 ? { startAt: resumeAt } : {}),
    }});
  }

  async function playEpisode(ep, resumeAt) {
    const url = ep.file_dubbing || ep.file_subtitled || ep.file_cinema || ep.file_color || ep.file_bw;
    if (!url) return;
    const epLabel = 'T' + ep.season_number + 'E' + String(ep.episode_number).padStart(2, '0');
    // episódio do IPTV: busca a legenda em português na hora (os nossos já têm a legenda cadastrada)
    const iptvSubs = ep.iptv && !togetherRef.current ? await iptvSubtitles({ tmdb: detail && detail.tmdb_id, kind: 'episode', season: ep.season_number, episode: ep.episode_number }) : null;
    navigate('/player', { state: {
      url,
      title: (detail ? (detail.title || detail.name || '') : '') + ' · ' + epLabel + (ep.title ? ' · ' + ep.title : ''),
      tracks: { dubbing: ep.file_dubbing || null, subtitled: ep.file_subtitled || null, cinema: ep.file_cinema || null, color: ep.file_color || null, bw: ep.file_bw || null },
      subtitles: iptvSubs && iptvSubs.pt ? iptvSubs : { pt: ep.subtitle_pt || null, en: ep.subtitle_en || null, es: ep.subtitle_es || null },
      seriesContext: {
        seriesTitle: detail ? (detail.title || detail.name || '') : '',
        backdropUrl: detail ? (detail.backdrop_url || null) : null,
        episodes: allEpisodes.some(e => e.id === ep.id) ? allEpisodes : currentEps,
        currentEpId: ep.id,
      },
      contentMeta: ep.iptv ? {
        iptv_ref: ep.iptvRef,
        iptv_meta: { title: detail ? (detail.title || detail.name || '') : '', episode_title: ep.title || '', poster_url: detail ? (detail.poster_url || '') : '' },
        series_id: detail ? detail.id : null,
      } : {
        content_type: 'episode',
        content_id: ep.id,
        episode_id: ep.id,
        series_id: detail ? detail.id : null,
      },
      ...(resumeAt > 5 ? { startAt: resumeAt } : {}),
    }});
  }

  async function activateAction(act) {
    if (!act) return;
    if (act.id.startsWith('play_')) { playMovie(act.id.replace('play_', ''), startAt || movieSeconds); return; }
    if (act.id === 'play') { if (targetEp) playEpisode(targetEp, startAt || epSeconds[targetEp.id] || 0); return; }
    if (act.id === 'together') { setChooser(true); return; }
    if (act.id === 'watched') {
      try {
        const now = await watched.toggle(isSeries ? 'series' : 'movie', id);
        // marcar tira do "Continuar assistindo" no servidor: a Home e esta tela acompanham
        if (now) {
          Object.keys(prefetchCache).forEach(k => { if (k.indexOf('profile:') === 0) delete prefetchCache[k]; });
          setContinueId(null);
          setMovieSeconds(0);
        }
      } catch {}
      return;
    }
    if (act.id === 'remove_continue') {
      try {
        await api.delete('/api/history/' + continueId);
        // a Home guarda o histórico já carregado: descarta pra buscar de novo
        Object.keys(prefetchCache).forEach(k => { if (k.indexOf('profile:') === 0) delete prefetchCache[k]; });
        setContinueId(null);
        setMovieSeconds(0);
        // o que já foi concluído continua marcado como visto
        setHistory(h => ({ marks: Object.fromEntries(Object.entries(h.marks).filter(([, m]) => m.done)), last: null }));
        setEpSeconds({});
        setActIdx(i => Math.max(0, i - 1));
      } catch {}
      return;
    }
    if (act.id === 'watchlist') {
      const profileId = activeProfile && activeProfile.id;
      try {
        if (wlItem) {
          await watchlistAPI.remove(wlItem.watchlist_id || wlItem.id);
          setWlItem(null);
        } else {
          const r = await watchlistAPI.add(isSeries ? 'series' : 'movie', id, profileId);
          setWlItem(r.data);
        }
      } catch {}
      return;
    }
    if (act.id === 'like' || act.id === 'dislike') {
      try {
        await likesAPI.vote(isSeries ? 'series' : 'movie', id, act.id);
        const r = await likesAPI.get(isSeries ? 'series' : 'movie', id);
        setLikeData(r.data);
      } catch {}
    }
  }

  // Anfitrião: abre o player já numa sala nova
  function createRoom() {
    togetherRef.current = true;
    if (isSeries) { if (currentEps[0]) playEpisode(currentEps[0], 0); }
    else if (versions[0]) playMovie(versions[0], 0);
  }

  const st = useRef({});
  st.current = { view, section, actIdx, tabIdx, rowIdx, listZone, leftIdx, listIdx, infoIdx, seasons, currentEps, actions, dropOpen, dropIdx, isSeries, season, epSeconds, similar, id };

  useKeyDown(e => {
    const s = st.current;
    const k = e.keyCode;
    const back = k === KEY.BACK || k === KEY.BACKSPACE;
    const rowLen = s.isSeries ? s.currentEps.length + 1 : s.similar.length;
    const multi = s.seasons.length > 1;

    if (s.view === 'info') {
      if (back) { e.preventDefault(); setView('list'); return; }
      if (k === KEY.LEFT)  { e.preventDefault(); setInfoIdx(0); }
      if (k === KEY.RIGHT) { e.preventDefault(); setInfoIdx(1); }
      if (k === KEY.ENTER) {
        e.preventDefault();
        if (s.infoIdx === 0) { setLeftIdx(Math.max(0, s.seasons.indexOf(s.season))); setListIdx(0); setListZone('right'); setView('list'); }
      }
      return;
    }

    if (s.view === 'list') {
      if (back) { e.preventDefault(); setView('detail'); setSection('row'); setRowIdx(s.currentEps.length); return; }
      if (s.listZone === 'left') {
        const total = s.seasons.length + 1; // temporadas + "Informações"
        if (k === KEY.UP)    { e.preventDefault(); setLeftIdx(i => Math.max(0, i - 1)); }
        if (k === KEY.DOWN)  { e.preventDefault(); setLeftIdx(i => Math.min(total - 1, i + 1)); }
        if (k === KEY.RIGHT) { e.preventDefault(); setListZone('right'); }
        if (k === KEY.ENTER) {
          e.preventDefault();
          if (s.leftIdx < s.seasons.length) { setSeason(s.seasons[s.leftIdx]); setListIdx(0); setListZone('right'); }
          else { setInfoIdx(s.seasons.length); setView('info'); }
        }
      } else {
        if (k === KEY.UP)    { e.preventDefault(); setListIdx(i => Math.max(0, i - 1)); }
        if (k === KEY.DOWN)  { e.preventDefault(); setListIdx(i => Math.min(s.currentEps.length - 1, i + 1)); }
        if (k === KEY.LEFT)  { e.preventDefault(); setLeftIdx(Math.max(0, s.seasons.indexOf(s.season))); setListZone('left'); }
        if (k === KEY.ENTER) { e.preventDefault(); const ep = s.currentEps[s.listIdx]; if (ep) playEpisode(ep, s.epSeconds[ep.id] || 0); }
      }
      return;
    }

    // página do título
    if (s.dropOpen) {
      e.preventDefault();
      if (back) { setDropOpen(false); return; }
      if (k === KEY.UP)   setDropIdx(i => Math.max(0, i - 1));
      if (k === KEY.DOWN) setDropIdx(i => Math.min(s.seasons.length - 1, i + 1));
      if (k === KEY.ENTER) { setSeason(s.seasons[s.dropIdx]); setRowIdx(0); setDropOpen(false); }
      return;
    }
    if (back) { e.preventDefault(); navigate(-1); return; }
    if (s.section === 'actions') {
      if (k === KEY.LEFT)  { e.preventDefault(); setActIdx(i => Math.max(0, i - 1)); }
      if (k === KEY.RIGHT) { e.preventDefault(); setActIdx(i => Math.min(s.actions.length - 1, i + 1)); }
      if (k === KEY.DOWN) {
        e.preventDefault();
        if (s.isSeries && multi) { setSection('tabs'); setTabIdx(Math.max(0, s.seasons.indexOf(s.season))); }
        else if (rowLen > 0) { setSection('row'); setRowIdx(0); }
      }
      if (k === KEY.ENTER) { e.preventDefault(); activateAction(s.actions[s.actIdx]); }
      return;
    }
    if (s.section === 'tabs') {
      if (k === KEY.UP)    { e.preventDefault(); setSection('actions'); }
      if (k === KEY.DOWN)  { e.preventDefault(); setSection('row'); setRowIdx(0); }
      if (k === KEY.ENTER) { e.preventDefault(); setDropIdx(Math.max(0, s.seasons.indexOf(s.season))); setDropOpen(true); }
      return;
    }
    // fileira de baixo: episódios (séries) ou títulos parecidos (filmes)
    if (k === KEY.LEFT)  { e.preventDefault(); setRowIdx(i => Math.max(0, i - 1)); }
    if (k === KEY.RIGHT) { e.preventDefault(); setRowIdx(i => Math.min(rowLen - 1, i + 1)); }
    if (k === KEY.UP)    { e.preventDefault(); setSection(s.isSeries && multi ? 'tabs' : 'actions'); setTabIdx(Math.max(0, s.seasons.indexOf(s.season))); }
    if (k === KEY.ENTER) {
      e.preventDefault();
      if (s.isSeries) {
        if (s.rowIdx < s.currentEps.length) { const ep = s.currentEps[s.rowIdx]; playEpisode(ep, s.epSeconds[ep.id] || 0); }
        else { setLeftIdx(Math.max(0, s.seasons.indexOf(s.season))); setListIdx(0); setListZone('right'); setView('list'); }
      } else if (s.similar[s.rowIdx]) {
        navigate('/detail?type=movie&id=' + s.similar[s.rowIdx].id);
      }
    }
  });

  // Só mostra o conteúdo quando tudo de que os botões dependem já chegou (detalhe e, nas séries, os episódios).
  // Só vale na primeira carga: trocar de temporada não trava a tela de novo.
  const dataReady = !loading && (!isSeries || episodesLoaded);
  if (dataReady) shownOnceRef.current = true;
  if (!shownOnceRef.current) return (
    <div style={{ width: '100%', height: '100%', background: '#0F0E11', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ width: 48, height: 48, border: '4px solid rgba(255,255,255,0.1)', borderTopColor: ACCENT, borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
    </div>
  );

  if (error || !detail) return (
    <div style={{ width: '100%', height: '100%', background: '#0F0E11', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 20, color: '#fff' }}>
      <div style={{ fontSize: 24 }}>{error || 'Conteúdo não encontrado'}</div>
      <button onClick={() => navigate(-1)} style={{ padding: '14px 36px', background: ACCENT, border: 'none', borderRadius: 999, color: '#fff', fontSize: 18, fontWeight: 700, cursor: 'pointer' }}>Voltar</button>
    </div>
  );

  const title = detail.title || detail.name || '';
  const genres = Array.isArray(detail.genres) ? detail.genres : [];
  const year = detail.year || detail.year_start || (detail.release_date ? String(detail.release_date).slice(0, 4) : '');
  const badge = isSeries ? (hasIptv ? 'Série · IPTV' : 'Série') : 'Filme';
  const seasonsLabel = detail.total_seasons ? detail.total_seasons + (detail.total_seasons > 1 ? ' temporadas' : ' temporada') : '';
  const quality = !isSeries && detail.file_4k ? '4K HDR' : '';
  const markOf = ep => history.marks[String(ep.id)];
  const seenOf = ep => !!(history.marks[String(ep.id)] || {}).done || watched.has('series', id);

  const Chips = (
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
      {isSeries && !!seasonsLabel && <Chip>{seasonsLabel}</Chip>}
      {!!year && <Chip>{year}</Chip>}
      {!isSeries && !!detail.duration && <Chip>{fmtDuration(detail.duration)}</Chip>}
      {detail.rating > 0 && <Chip bg="rgba(120,90,20,0.45)" color="#FBBF24">★ {Number(detail.rating).toFixed(1).replace('.', ',')}</Chip>}
      {!!detail.age_rating && <Chip bg={ageColor(detail.age_rating)}>{detail.age_rating}</Chip>}
      {!!quality && <Chip>{quality}</Chip>}
    </div>
  );

  const Backdrop = (
    <>
      {detail.backdrop_url
        ? <img src={detail.backdrop_url} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
        : <div style={{ position: 'absolute', inset: 0, background: '#14121A' }} />}
      <div style={{ position: 'absolute', inset: 0, background: view === 'detail'
        ? 'linear-gradient(90deg, rgba(15,14,17,0.97) 0%, rgba(15,14,17,0.82) 42%, rgba(15,14,17,0.35) 100%)'
        : 'linear-gradient(90deg, rgba(15,14,17,0.97) 0%, rgba(15,14,17,0.9) 100%)' }} />
      <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(to top, #0F0E11 0%, rgba(15,14,17,0.9) 22%, rgba(15,14,17,0) 58%)' }} />
    </>
  );

  // ── Informações ─────────────────────────────────────────────────────────────
  if (view === 'info') {
    const audio = [];
    if (isSeries) { if (currentEps.some(e => e.file_dubbing)) audio.push('Português'); if (currentEps.some(e => e.file_subtitled)) audio.push('Original'); }
    else { if (detail.file_dubbing) audio.push('Português'); if (detail.file_subtitled) audio.push('Original'); }
    const subs = [];
    if (detail.subtitle_pt || currentEps.some(e => e.subtitle_pt)) subs.push('Português');
    if (detail.subtitle_en || currentEps.some(e => e.subtitle_en)) subs.push('Inglês');
    if (detail.subtitle_es || currentEps.some(e => e.subtitle_es)) subs.push('Espanhol');
    const rows = [
      ['Gêneros', genres.join(', ')],
      ['Título original', detail.original_title && detail.original_title !== title ? detail.original_title : ''],
      ['Estreia', detail.release_date ? new Date(detail.release_date + 'T12:00:00').toLocaleDateString('pt-BR') : ''],
      ['Classificação', detail.age_rating ? detail.age_rating + ' anos' : ''],
      ['Áudio', audio.join(', ')],
      ['Legendas', subs.join(', ')],
      ['Qualidade', quality],
    ].filter(r => r[1]);
    return (
      <div style={{ width: '100%', height: '100%', background: '#0F0E11', position: 'relative', overflow: 'hidden' }}>
        {Backdrop}
        <div style={{ position: 'absolute', left: 84, top: 60, display: 'flex', gap: 12 }}>
          {seasons.length > 0 && <SeasonTab label={'Temporada ' + season + ' ▾'} focused={infoIdx === 0} />}
          <SeasonTab label="Informações" selected focused={infoIdx === 1} />
        </div>
        <div style={{ position: 'absolute', left: 84, top: 180, width: 860 }}>
          <span style={{ display: 'inline-block', background: ACCENT, color: '#fff', borderRadius: 8, padding: '5px 14px', fontSize: 19, fontWeight: 800 }}>{badge}</span>
          <div style={{ fontSize: 80, fontWeight: 900, color: '#fff', lineHeight: 1.1, margin: '14px 0 18px' }}>{title}</div>
          {Chips}
          {!!detail.synopsis && <div style={{ color: '#F3F1F6', fontSize: 26, lineHeight: 1.45, marginTop: 24 }}>{detail.synopsis}</div>}
        </div>
        <div style={{ position: 'absolute', right: 84, top: 150, width: 800, borderRadius: 36, background: 'rgba(24,22,28,0.92)', border: '1px solid rgba(255,255,255,0.10)', padding: '20px 36px' }}>
          {rows.map((r, i) => (
            <div key={r[0]} style={{ display: 'flex', justifyContent: 'space-between', gap: 24, padding: '20px 0', borderTop: i ? '1px solid rgba(255,255,255,0.08)' : 'none', fontSize: 23 }}>
              <span style={{ color: 'rgba(255,255,255,0.55)' }}>{r[0]}</span>
              <span style={{ color: '#fff', fontWeight: 800, textAlign: 'right' }}>{r[1]}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // ── Todos os episódios ──────────────────────────────────────────────────────
  if (view === 'list') {
    return (
      <div style={{ width: '100%', height: '100%', background: '#0F0E11', position: 'relative', overflow: 'hidden' }}>
        {Backdrop}
        <div style={{ position: 'absolute', left: 84, top: 56, width: 390 }}>
          <div style={{ fontSize: 56, fontWeight: 900, color: '#fff', lineHeight: 1.1 }}>{title}</div>
          <div style={{ fontSize: 22, color: 'rgba(255,255,255,0.8)', marginTop: 14 }}>
            {seasonsLabel}{detail.rating > 0 ? ' · ★ ' + Number(detail.rating).toFixed(1).replace('.', ',') : ''}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 36 }}>
            {seasons.map((sv, i) => (
              <SeasonTab key={sv} full label={'Temporada ' + sv} selected={sv === season} focused={listZone === 'left' && leftIdx === i} right={sv === season ? currentEps.length + ' ep.' : ''} />
            ))}
            <SeasonTab full label="Informações" focused={listZone === 'left' && leftIdx === seasons.length} />
          </div>
        </div>
        <div style={{ position: 'absolute', left: 534, right: 84, top: 60, bottom: 40, overflowY: 'auto', scrollbarWidth: 'none', padding: '6px 6px 0' }}>
          {currentEps.length === 0 && <div style={{ color: '#8B8691', fontSize: 24, marginTop: 20 }}>Nenhum episódio encontrado.</div>}
          {currentEps.map((ep, ei) => (
            <EpisodeRow
              key={ep.id}
              innerRef={el => { epRefs.current[ei] = el; }}
              ep={ep}
              focused={listZone === 'right' && listIdx === ei}
              mark={markOf(ep)}
              seen={seenOf(ep)}
              onClick={() => playEpisode(ep, epSeconds[ep.id] || 0)}
            />
          ))}
        </div>
      </div>
    );
  }

  // ── Página do título ────────────────────────────────────────────────────────
  const showTabs = isSeries && seasons.length > 1;
  return (
    <div style={{ width: '100%', height: '100%', background: '#0F0E11', position: 'relative', overflow: 'hidden' }}>
      {chooser && (
        <TogetherChooser
          title={title}
          onCreate={createRoom}
          onJoin={code => joinTogetherWeb(navigate0, code)}
          onClose={() => setChooser(false)}
        />
      )}
      {Backdrop}

      <div style={{ position: 'absolute', left: 84, top: 84, width: 1100 }}>
        <span style={{ display: 'inline-block', background: ACCENT, color: '#fff', borderRadius: 8, padding: '5px 14px', fontSize: 19, fontWeight: 800 }}>{badge}</span>
        <div style={{ fontSize: 88, fontWeight: 900, color: '#fff', lineHeight: 1.08, margin: '10px 0 18px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</div>
        {Chips}
        {!!detail.synopsis && (
          <div style={{ width: 880, color: '#F3F1F6', fontSize: 26, lineHeight: 1.45, marginTop: 20, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical' }}>
            {detail.synopsis}
          </div>
        )}
        {genres.length > 0 && (
          <div style={{ fontSize: 20, marginTop: 16, color: 'rgba(255,255,255,0.55)' }}>
            Gêneros: <span style={{ color: '#fff' }}>{genres.slice(0, 4).join(', ')}</span>
          </div>
        )}
        <div style={{ display: 'flex', gap: 18, marginTop: 28, alignItems: 'center', flexWrap: 'nowrap', padding: '6px 6px' , marginLeft: -6 }}>
          {actions.map((act, i) => (
            <ActionCard key={act.id} act={act} focused={section === 'actions' && actIdx === i} onClick={() => activateAction(act)} />
          ))}
        </div>
      </div>

      <div style={{ position: 'absolute', left: 84, right: 0, bottom: 34 }}>
        {showTabs && (
          <div style={{ position: 'relative', display: 'flex', marginBottom: 18 }}>
            <SeasonTab label={'Temporada ' + season + '  ▾'} selected focused={section === 'tabs' && !dropOpen} />
            {dropOpen && (
              <div style={{ position: 'absolute', left: 0, bottom: 66, zIndex: 20, width: 380, maxHeight: 420, overflow: 'hidden', background: 'rgba(24,22,28,0.98)', borderRadius: 24, padding: 12, boxShadow: '0 16px 50px rgba(0,0,0,0.7)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                {(() => {
                  const vis = 6, start = Math.max(0, Math.min(dropIdx - 2, seasons.length - vis));
                  return seasons.slice(start, start + vis).map((sv, j) => (
                    <SeasonTab key={sv} full label={'Temporada ' + sv} selected={sv === season} focused={start + j === dropIdx} />
                  ));
                })()}
              </div>
            )}
          </div>
        )}
        {isSeries && !showTabs && <div style={{ fontSize: 27, fontWeight: 800, color: '#fff', marginBottom: 12 }}>Episódios · Temporada {season}</div>}
        {isSeries && (
          <HRow index={section === 'row' ? rowIdx : 0} step={318}>
            {currentEps.map((ep, i) => (
              <EpisodeCard key={ep.id} ep={ep} index={i} backdrop={detail.backdrop_url} focused={section === 'row' && rowIdx === i} mark={markOf(ep)} seen={seenOf(ep)} />
            ))}
            <MoreCard label="Ver todos os episódios" focused={section === 'row' && rowIdx === currentEps.length} />
          </HRow>
        )}
        {!isSeries && similar.length > 0 && (
          <>
            <div style={{ fontSize: 27, fontWeight: 800, color: '#fff', marginBottom: 12 }}>Títulos parecidos</div>
            <HRow index={section === 'row' ? rowIdx : 0} step={321}>
              {similar.map((it, i) => <SimilarCard key={it.id} item={it} index={i} focused={section === 'row' && rowIdx === i} />)}
            </HRow>
          </>
        )}
      </div>
    </div>
  );
}
