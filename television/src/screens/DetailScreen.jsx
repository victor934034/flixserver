import React, { useEffect, useState, useRef } from 'react';
import {
  View, Text, StyleSheet, Image, Pressable,
  FlatList, ScrollView, ActivityIndicator, Dimensions, BackHandler,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { startTogether, joinTogether } from '../lib/together';
import TogetherChooser from '../components/TogetherChooser';
import { useWatched } from '../lib/watched';
import { episodeMarks, resumeFrom } from '../lib/skipRules';
import api from '../lib/api';
import { loadExtraEpisodes, loadIptvRows, keyOfRef, iptvSubtitles } from '../lib/iptvEpisodes';
import { useProfile } from '../contexts/ProfileContext';

// ─── Scale ────────────────────────────────────────────────────────────────────
const { width: W, height: H } = Dimensions.get('window');
const S = Math.min(W / 1920, H / 1080);
const r = v => Math.max(1, Math.round(v * S));


// ─── TVPressable ──────────────────────────────────────────────────────────────
const TVPressable = React.forwardRef(function TVPressable(
  { children, style, onPress, onFocus, onBlur, hasTVPreferredFocus, nextFocusRight },
  ref
) {
  return (
    <Pressable
      ref={ref}
      focusable={true}
      hasTVPreferredFocus={hasTVPreferredFocus}
      nextFocusRight={nextFocusRight}
      onFocus={onFocus}
      onBlur={onBlur}
      onPress={onPress}
      style={style}
    >
      {children}
    </Pressable>
  );
});

// ─── Back button ──────────────────────────────────────────────────────────────
function BackBtn({ onPress }) {
  const [foc, setFoc] = useState(false);
  return (
    <TVPressable
      onPress={onPress}
      onFocus={() => setFoc(true)}
      onBlur={() => setFoc(false)}
      style={[s.backBtn, foc && s.backBtnFoc]}
    >
      <Ionicons name="arrow-back" size={r(22)} color="#fff" />
      {foc && <Text style={s.backBtnTxt}>Voltar</Text>}
    </TVPressable>
  );
}

// ─── Action button ────────────────────────────────────────────────────────────
// Pílula: principal vermelho, os outros escuros; o foco é o anel branco
function ActionBtn({ label, icon, onPress, primary, hasTVPreferredFocus }) {
  const [foc, setFoc] = useState(false);
  return (
    <TVPressable
      hasTVPreferredFocus={hasTVPreferredFocus}
      onPress={onPress}
      onFocus={() => setFoc(true)}
      onBlur={() => setFoc(false)}
      style={[s.actionBtn, primary ? s.actionBtnPri : s.actionBtnSec, foc && s.actionBtnFoc]}
    >
      <View style={s.actionBtnRow}>
        <Ionicons name={icon} size={r(17)} color="#fff" />
        <Text style={s.actionBtnTxt}>{label}</Text>
      </View>
    </TVPressable>
  );
}

// ─── Cores da classificação indicativa ────────────────────────────────────────
const AGE_COLORS = { 0: '#16A34A', 10: '#2563EB', 12: '#CA8A04', 14: '#F5821F', 16: '#DC2626', 18: '#18181B' };
const ageColor = a => AGE_COLORS[Number(a) || 0] || '#F5821F';

function Chip({ children, bg, color }) {
  return (
    <View style={[s.chip, bg && { backgroundColor: bg }]}>
      <Text style={[s.chipTxt, color && { color }]}>{children}</Text>
    </View>
  );
}

// ─── Aba (temporada / informações): selecionada = branca com texto escuro ─────
function Tab({ label, selected, onPress, full, count, preferred }) {
  const [foc, setFoc] = useState(false);
  return (
    <TVPressable
      hasTVPreferredFocus={preferred}
      onPress={onPress}
      onFocus={() => setFoc(true)}
      onBlur={() => setFoc(false)}
      style={[s.tab, full && s.tabFull, selected && s.tabSel, foc && s.tabFoc]}
    >
      <Text style={[s.tabTxt, selected && s.tabTxtSel]}>{label}</Text>
      {full && !!count && <Text style={[s.tabCount, selected && { color: '#555' }]}>{count} ep.</Text>}
    </TVPressable>
  );
}

// ─── Card de episódio (fileira horizontal) ────────────────────────────────────
function EpisodeCard({ ep, onPress, mark, seen, isLast }) {
  const [foc, setFoc] = useState(false);
  const hasFile = !!(ep.file_dubbing || ep.file_subtitled || ep.file_cinema);
  return (
    <TVPressable
      onFocus={() => setFoc(true)}
      onBlur={() => setFoc(false)}
      onPress={() => hasFile && onPress(ep)}
      style={[s.epCard, foc && s.epCardFoc, !hasFile && { opacity: 0.4 }]}
    >
      <View style={s.epCardThumb}>
        {ep.thumbnail_url
          ? <Image source={{ uri: ep.thumbnail_url }} style={StyleSheet.absoluteFill} resizeMode="cover" />
          : <View style={[StyleSheet.absoluteFill, s.center]}><Text style={s.epCardNum}>{ep.episode_number}</Text></View>}
        {seen && <View style={s.seenBadge}><Text style={s.seenTxt}>✓ Visto</Text></View>}
        {!seen && mark?.ratio > 0.01 && (
          <View style={s.epBar}><View style={[s.epBarFill, { width: `${Math.round(mark.ratio * 100)}%` }]} /></View>
        )}
      </View>
      <View style={s.epCardText}>
        {isLast && <Text style={s.lastTxt}>ÚLTIMO ASSISTIDO</Text>}
        <Text style={s.epCardTitle} numberOfLines={1}>{ep.episode_number}. {ep.title || `Episódio ${ep.episode_number}`}</Text>
        {!!ep.duration && <Text style={s.epCardMeta}>{ep.duration} min</Text>}
      </View>
    </TVPressable>
  );
}

function MoreCard({ onPress }) {
  const [foc, setFoc] = useState(false);
  return (
    <TVPressable onFocus={() => setFoc(true)} onBlur={() => setFoc(false)} onPress={onPress}
      style={[s.epCard, s.moreCard, foc && s.epCardFoc]}>
      <Ionicons name="list" size={r(34)} color="#fff" />
      <Text style={s.moreTxt}>Ver todos os episódios</Text>
    </TVPressable>
  );
}

// ─── Card de título parecido ──────────────────────────────────────────────────
function SimilarCard({ item, onPress }) {
  const [foc, setFoc] = useState(false);
  return (
    <TVPressable onFocus={() => setFoc(true)} onBlur={() => setFoc(false)} onPress={() => onPress(item)}
      style={[s.simCard, foc && s.epCardFoc]}>
      {item.poster_url
        ? <Image source={{ uri: item.poster_url }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        : <View style={[StyleSheet.absoluteFill, s.center]}><Text style={s.simTxt} numberOfLines={3}>{item.title}</Text></View>}
    </TVPressable>
  );
}

// ─── Linha de episódio (tela "Todos os episódios") ────────────────────────────
function EpisodeRow({ ep, onPress, mark, seen, isLast, preferred }) {
  const [foc, setFoc] = useState(false);
  const hasFile = !!(ep.file_dubbing || ep.file_subtitled || ep.file_cinema);
  return (
    <TVPressable
      hasTVPreferredFocus={preferred}
      onFocus={() => setFoc(true)}
      onBlur={() => setFoc(false)}
      onPress={() => hasFile && onPress(ep)}
      style={[s.row, foc && s.rowFoc, !hasFile && { opacity: 0.4 }]}
    >
      <View style={s.rowThumb}>
        {ep.thumbnail_url
          ? <Image source={{ uri: ep.thumbnail_url }} style={StyleSheet.absoluteFill} resizeMode="cover" />
          : <View style={[StyleSheet.absoluteFill, s.center]}><Ionicons name="play" size={r(22)} color="#fff" /></View>}
        {seen && <View style={s.seenBadge}><Text style={s.seenTxt}>✓ Visto</Text></View>}
        {!seen && mark?.ratio > 0.01 && (
          <View style={s.epBar}><View style={[s.epBarFill, { width: `${Math.round(mark.ratio * 100)}%` }]} /></View>
        )}
      </View>
      <View style={{ flex: 1 }}>
        {isLast && <Text style={s.lastTxt}>ÚLTIMO ASSISTIDO</Text>}
        <Text style={s.rowTitle} numberOfLines={1}>{ep.episode_number}. {ep.title || `Episódio ${ep.episode_number}`}</Text>
        {!!ep.synopsis && <Text style={s.rowSyn} numberOfLines={2}>{ep.synopsis}</Text>}
        {!hasFile && <Text style={s.rowSyn}>Não disponível</Text>}
      </View>
      {!!ep.duration && <Text style={s.rowDur}>{ep.duration} min</Text>}
    </TVPressable>
  );
}

// ─── DetailScreen ─────────────────────────────────────────────────────────────
export default function DetailScreen({ navigation, route }) {
  const { item, type } = route.params;
  const isSeries = type === 'series';

  const [detail, setDetail]     = useState(item);
  const [episodes, setEpisodes] = useState([]);
  const [season, setSeason]     = useState(null);
  const [loading, setLoading]   = useState(true);
  const [watchlistId, setWatchlistId] = useState(null);
  const [continueId, setContinueId] = useState(null); // registro que mantém o título no "Continuar assistindo"
  const [chooser, setChooser] = useState(null); // params do "Assistir juntos" enquanto a pessoa escolhe
  const watched = useWatched();
  const [history, setHistory] = useState({ marks: {}, last: null, seconds: {} });
  const seasonPickedRef = useRef(false);
  const [view, setView] = useState('detail'); // 'detail' | 'list' | 'info'
  const viewRef = useRef('detail');
  const [dropOpen, setDropOpen] = useState(false);
  const dropRef = useRef(false);
  useEffect(() => { dropRef.current = dropOpen; }, [dropOpen]);
  const listBackRef = useRef(false);
  const [similar, setSimilar] = useState([]);
  useEffect(() => { viewRef.current = view; }, [view]);
  const epListRef  = useRef(null);
  const { activeProfile } = useProfile();
  const hasIptv = episodes.some(e => e.iptv);

  useEffect(() => {
    const h = BackHandler.addEventListener('hardwareBackPress', () => {
      if (dropRef.current) { setDropOpen(false); return true; }
      const v = viewRef.current;
      if (v === 'info') { setView(listBackRef.current ? 'list' : 'detail'); return true; }
      if (v === 'list') { setView('detail'); return true; }
      navigation.goBack();
      return true;
    });
    return () => h.remove();
  }, []);

  useEffect(() => {
    const params = activeProfile?.id ? { profile_id: activeProfile.id } : undefined;
    api.get('/watchlist', { params })
      .then(r => {
        const entry = (Array.isArray(r.data) ? r.data : []).find(w => w.content_id === item.id);
        setWatchlistId(entry ? (entry.watchlist_id || entry.id) : null);
      })
      .catch(() => {});
  }, [item.id, activeProfile]);

  useEffect(() => {
    if (!activeProfile?.id) return;
    api.get('/history', { params: { profile_id: activeProfile.id } })
      .then(r => {
        const open = (Array.isArray(r.data) ? r.data : []).find(h =>
          (isSeries ? h.series_id === item.id : h.content_id === item.id) && !h.completed && h.progress > 0);
        setContinueId(open ? open.id : null);
      })
      .catch(() => {});
  }, [item.id, activeProfile]);

  async function removeContinue() {
    try {
      await api.delete(`/history/${continueId}`);
      setContinueId(null);
    } catch {}
  }

  async function toggleWatchlist() {
    try {
      if (watchlistId) {
        await api.delete(`/watchlist/${watchlistId}`);
        setWatchlistId(null);
      } else {
        const { data } = await api.post('/watchlist', {
          content_type: isSeries ? 'series' : 'movie',
          content_id: item.id,
          profile_id: activeProfile?.id || null,
        });
        setWatchlistId(data.id);
      }
    } catch {}
  }

  // "Títulos parecidos" (filmes): quem divide gêneros, os de mais gêneros em comum primeiro
  useEffect(() => {
    if (isSeries) return;
    const wanted = (Array.isArray(detail.genres) ? detail.genres : []).slice(0, 3);
    if (!wanted.length) return;
    let alive = true;
    const common = i => (i.genres || []).filter(g => wanted.includes(g)).length;
    api.get('/movies', { params: { genre: wanted.join(','), limit: 40 } }).then(r => {
      const list = Array.isArray(r.data) ? r.data : ((r.data && r.data.data) || []);
      if (alive) setSimilar(list.filter(i => String(i.id) !== String(detail.id)).sort((x, y) => common(y) - common(x)).slice(0, 12));
    }).catch(() => {});
    return () => { alive = false; };
  }, [detail.id, isSeries]);

  useEffect(() => {
    const endpoint = isSeries ? `/series/${item.id}` : `/movies/${item.id}`;
    const promises = [api.get(endpoint).catch(() => ({ data: item }))];
    if (isSeries) promises.push(api.get(`/series/${item.id}/episodes`).catch(() => ({ data: [] })));

    Promise.all(promises).then(([detRes, epRes]) => {
      setDetail(detRes.data || item);
      if (isSeries) {
        const eps = Array.isArray(epRes?.data) ? epRes.data : [];
        setEpisodes(eps);
        if (eps.length > 0) setSeason(eps[0].season_number);
        // episódios que só o IPTV tem entram na mesma lista, sem aparecer como outra fonte
        if (!activeProfile?.is_kids) {
          loadExtraEpisodes(item.id).then(extra => {
            const have = new Set(eps.map(e => `${e.season_number}x${e.episode_number}`));
            const fresh = extra.filter(e => !have.has(`${e.season_number}x${e.episode_number}`));
            if (fresh.length) setEpisodes(prev => [...prev, ...fresh.filter(e => !prev.some(p => p.id === e.id))]);
          });
        }
      }
    }).finally(() => setLoading(false));
  }, [item.id]);

  // Visto / pela metade em cada episódio; atualiza ao voltar do player
  useEffect(() => {
    if (!isSeries || !activeProfile?.id) return;
    let alive = true;
    let again;
    const load = () => api.get('/history', { params: { series_id: item.id, profile_id: activeProfile.id } })
      .then(r => {
        if (!alive) return;
        const rows = r.data || [];
        const seconds = {};
        rows.forEach(h => {
          const epId = String(h.episode_id || h.content_id);
          const from = resumeFrom(h.progress, h.duration, h.completed);
          if (from > 0 && !(epId in seconds)) seconds[epId] = from;
        });
        const base = episodeMarks(rows, item.id);
        setHistory({ ...base, seconds });
        // o que foi visto no IPTV entra nas mesmas marcas
        if (hasIptv) {
          loadIptvRows({ profileId: activeProfile.id, seriesId: item.id }).then(iptvRows => {
            if (!alive || !iptvRows.length) return;
            const marks = { ...base.marks }, secs = { ...seconds };
            let last = base.last, lastAt = rows.length ? new Date(rows[0].last_watched).getTime() : 0;
            for (const r of iptvRows) {
              const key = keyOfRef(r.ref);
              if (!key) continue;
              const done = !!r.completed || (r.duration > 0 && r.progress >= r.duration * 0.9);
              if (!marks[key]) marks[key] = { done, ratio: r.duration > 0 ? Math.min(r.progress / r.duration, 1) : 0 };
              const from = resumeFrom(r.progress, r.duration, r.completed);
              if (from > 0 && !(key in secs)) secs[key] = from;
              const at = new Date(r.last_watched).getTime();
              if (at > lastAt && (done || r.progress > 5)) { lastAt = at; last = { id: key, done, season: Number((/(\d+)x/.exec(r.ref) || [])[1]) }; }
            }
            if (alive) setHistory({ marks, last, seconds: secs });
          });
        }
      }).catch(() => {});
    load();
    const off = navigation.addListener('focus', () => { load(); again = setTimeout(load, 1500); });
    return () => { alive = false; clearTimeout(again); off(); };
  }, [item.id, activeProfile, hasIptv]);

  // Abre direto na temporada do último episódio assistido (uma vez só)
  useEffect(() => {
    if (seasonPickedRef.current || !history.last) return;
    const found = episodes.find(e => String(e.id) === history.last.id);
    if (!found) return;
    seasonPickedRef.current = true;
    setSeason(found.season_number);
  }, [history, episodes]);

  // Deixa as imagens das fileiras já baixadas, para não "carregar" quando o foco passa
  useEffect(() => {
    const urls = [];
    episodes.forEach(e => { if (e.thumbnail_url) urls.push(e.thumbnail_url); });
    similar.forEach(i => { if (i.poster_url) urls.push(i.poster_url); });
    urls.slice(0, 80).forEach(u => { try { Image.prefetch(u); } catch {} });
  }, [episodes, similar]);

  const seasons = [...new Set(episodes.map(e => e.season_number))].sort((a, b) => a - b);
  const currentEps = episodes
    .filter(e => e.season_number === season)
    .sort((a, b) => a.episode_number - b.episode_number);

  function selectSeason(n) {
    setSeason(n);
    try { epListRef.current?.scrollToOffset({ offset: 0, animated: false }); } catch {}
  }

  function buildMovieParams(version) {
    const url = detail[`file_${version}`] || detail.file_dubbing || detail.file_subtitled || detail.file_cinema;
    if (!url) return null;
    return {
      url,
      title: detail.title || detail.name,
      poster: detail.backdrop_url,
      tracks: {
        dubbing:   detail.file_dubbing   || null,
        subtitled: detail.file_subtitled || null,
        cinema:    detail.file_cinema    || null,
      },
      subtitles: {
        pt: detail.subtitle_pt || null,
        en: detail.subtitle_en || null,
        es: detail.subtitle_es || null,
      },
      contentMeta: { content_type: 'movie', content_id: detail.id },
    };
  }

  function playMovie(version) {
    const p = buildMovieParams(version);
    if (p) navigation.navigate('Player', p);
  }

  const watchedType = () => (isSeries ? 'series' : 'movie');
  async function toggleWatched() {
    try { if (await watched.toggle(watchedType(), item.id)) setContinueId(null); } catch {}
  }

  async function watchTogether(params) {
    if (!params) return;
    try { await startTogether(navigation, params); }
    catch (e) { /* sem sala: assiste sozinho */ navigation.navigate('Player', params); }
  }

  function buildEpisodeParams(ep) {
    const url = ep.file_dubbing || ep.file_subtitled || ep.file_cinema;
    if (!url) return null;
    const epLabel = `T${ep.season_number}E${String(ep.episode_number).padStart(2, '0')}`;
    const title = `${detail.title || detail.name} · ${epLabel}${ep.title ? ` · ${ep.title}` : ''}`;
    return {
      url,
      title,
      poster: ep.thumbnail_url || detail.backdrop_url,
      tracks: {
        dubbing:   ep.file_dubbing   || null,
        subtitled: ep.file_subtitled || null,
        cinema:    ep.file_cinema    || null,
      },
      subtitles: {
        pt: ep.subtitle_pt || null,
        en: ep.subtitle_en || null,
        es: ep.subtitle_es || null,
      },
      seriesContext: {
        seriesTitle: detail.title || detail.name,
        backdropUrl: detail.backdrop_url,
        episodes:    [...episodes].sort((x, y) => x.season_number - y.season_number || x.episode_number - y.episode_number),
        currentEpId: ep.id,
      },
      contentMeta: ep.iptv
        ? { iptv_ref: ep.iptvRef, iptv_meta: { title: detail.title || detail.name || '', episode_title: ep.title || '', poster_url: detail.poster_url || '' }, series_id: detail.id }
        : { content_type: 'episode', content_id: ep.id, episode_id: ep.id, series_id: detail.id },
    };
  }

  async function playEpisode(ep) {
    const p = buildEpisodeParams(ep);
    if (!p) return;
    // episódio do IPTV: busca a legenda em português na hora (os nossos já têm a legenda cadastrada)
    if (ep.iptv) {
      const subs = await iptvSubtitles({ tmdb: detail.tmdb_id, kind: 'episode', season: ep.season_number, episode: ep.episode_number });
      if (subs.pt) p.subtitles = subs;
    }
    const from = history.seconds[String(ep.id)];
    navigation.navigate('Player', from > 0 ? { ...p, startAt: from } : p);
  }

  const versions = [];
  if (detail.file_dubbing)   versions.push({ key: 'dubbing',   label: 'Dublado',   sub: 'Áudio português', icon: 'volume-high' });
  if (detail.file_subtitled) versions.push({ key: 'subtitled', label: 'Legendado',  sub: 'Áudio original',  icon: 'text-outline' });
  if (detail.file_cinema)    versions.push({ key: 'cinema',    label: 'Cinema',     sub: null,              icon: 'film-outline' });
  if (detail.file_4k)        versions.push({ key: '4k',        label: '4K HDR',     sub: 'Ultra HD',        icon: 'diamond-outline' });

  const title = detail.title || detail.name;
  const genres = Array.isArray(detail.genres) ? detail.genres : [];
  const badge = isSeries ? 'Série' : 'Filme';
  const yr = detail.year || detail.year_start;

  // Qual episódio o botão principal toca: o último em andamento, o próximo se já terminou, ou o primeiro
  const allSorted = [...episodes].sort((x, y) => x.season_number - y.season_number || x.episode_number - y.episode_number);
  let targetEp = allSorted[0];
  if (history.last) {
    const idx = allSorted.findIndex(e => String(e.id) === history.last.id);
    if (idx >= 0) targetEp = history.last.done ? (allSorted[idx + 1] || allSorted[idx]) : allSorted[idx];
  }
  const epCode = e => `T${e.season_number}E${String(e.episode_number).padStart(2, '0')}`;
  const isSeen = ep => !!history.marks[String(ep.id)]?.done || watched.has('series', item.id);

  const quality = detail.file_4k || currentEps.some(e => e.file_4k) ? '4K HDR' : (versions.length || currentEps.length ? 'Full HD' : '');

  const Backdrop = (
    <>
      {detail.backdrop_url
        ? <Image source={{ uri: detail.backdrop_url }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        : null}
      <LinearGradient colors={['rgba(15,14,17,0.55)', 'rgba(15,14,17,0.88)', '#0F0E11']} locations={[0, 0.5, 0.85]} style={StyleSheet.absoluteFill} />
      <LinearGradient colors={['rgba(15,14,17,0.95)', 'rgba(15,14,17,0.4)', 'transparent']} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={[StyleSheet.absoluteFill, { width: W * 0.6 }]} />
    </>
  );

  const Chips = (
    <View style={s.chipRow}>
      {isSeries && !!detail.total_seasons && <Chip>{detail.total_seasons} temporada{detail.total_seasons > 1 ? 's' : ''}</Chip>}
      {!!yr && <Chip>{yr}</Chip>}
      {!isSeries && !!detail.duration && <Chip>{detail.duration} min</Chip>}
      {detail.rating > 0 && <Chip bg="rgba(245,158,11,0.18)" color="#FBBF24">★ {Number(detail.rating).toFixed(1)}</Chip>}
      {!!detail.age_rating && <Chip bg={ageColor(detail.age_rating)}>{detail.age_rating}</Chip>}
    </View>
  );

  const TogetherModal = (
    <TogetherChooser
      visible={!!chooser}
      title={chooser?.title}
      onCreate={() => watchTogether(chooser)}
      onJoin={code => joinTogether(navigation, code)}
      onClose={() => setChooser(null)}
    />
  );

  // Temporadas num menu (com muitas temporadas as abas não cabiam na tela)
  const Tabs = (selectedInfo) => (
    <View style={s.tabRow}>
      {seasons.length > 1 && (
        <View>
          <Tab label={`Temporada ${season}  ▾`} selected={!selectedInfo} onPress={() => setDropOpen(o => !o)} />
          {dropOpen && (
            <View style={[s.dropPanel, selectedInfo && { bottom: undefined, top: r(60) }]}>
              <ScrollView showsVerticalScrollIndicator={false}>
                {seasons.map(sv => (
                  <Tab key={sv} full label={`Temporada ${sv}`} selected={sv === season} preferred={sv === season}
                    onPress={() => { selectSeason(sv); setDropOpen(false); setView('detail'); }} />
                ))}
              </ScrollView>
            </View>
          )}
        </View>
      )}
      {selectedInfo !== undefined && (
        <Tab label="Informações" selected={selectedInfo} onPress={() => { listBackRef.current = false; setView('info'); }} />
      )}
    </View>
  );

  // ── Informações ─────────────────────────────────────────────────────────────
  if (view === 'info') {
    const audio = [];
    if (isSeries) { if (episodes.some(e => e.file_dubbing)) audio.push('Português'); if (episodes.some(e => e.file_subtitled)) audio.push('Original'); }
    else { if (detail.file_dubbing) audio.push('Português'); if (detail.file_subtitled) audio.push('Original'); }
    const subs = [];
    const anySub = k => detail[k] || episodes.some(e => e[k]);
    if (anySub('subtitle_pt')) subs.push('Português');
    if (anySub('subtitle_en')) subs.push('Inglês');
    if (anySub('subtitle_es')) subs.push('Espanhol');
    const rows = [
      ['Gêneros', genres.join(', ')],
      ['Título original', detail.original_title && detail.original_title !== title ? detail.original_title : ''],
      ['Estreia', detail.release_date ? new Date(detail.release_date + 'T12:00:00').toLocaleDateString('pt-BR') : ''],
      ['Classificação', detail.age_rating ? detail.age_rating + ' anos' : ''],
      ['Áudio', audio.join(', ')],
      ['Legendas', subs.join(', ')],
      ['Qualidade', quality],
    ].filter(x => x[1]);
    return (
      <View style={s.root}>
        {Backdrop}
        <View style={s.infoWrap}>
          {isSeries && Tabs(true)}
          <View style={s.infoCols}>
            <View style={{ flex: 1.1 }}>
              <View style={s.badge}><Text style={s.badgeTxt}>{badge}</Text></View>
              <Text style={s.titleBig} numberOfLines={2}>{title}</Text>
              {Chips}
              {!!detail.synopsis && <Text style={s.synopsis} numberOfLines={8}>{detail.synopsis}</Text>}
              <View style={{ marginTop: r(20) }}>
                <ActionBtn label="Voltar" icon="arrow-back" hasTVPreferredFocus onPress={() => setView('detail')} />
              </View>
            </View>
            <View style={s.infoCard}>
              {rows.map(([k, v], i) => (
                <View key={k} style={[s.infoRow, i > 0 && s.infoRowLine]}>
                  <Text style={s.infoLabel}>{k}</Text>
                  <Text style={s.infoValue}>{v}</Text>
                </View>
              ))}
            </View>
          </View>
        </View>
      </View>
    );
  }

  // ── Todos os episódios ──────────────────────────────────────────────────────
  if (view === 'list') {
    return (
      <View style={s.root}>
        <View style={s.listLeft}>
          <Text style={s.listTitle} numberOfLines={2}>{title}</Text>
          <Text style={s.listSub}>{seasons.length} temporada{seasons.length > 1 ? 's' : ''}{detail.rating > 0 ? ` · ★ ${Number(detail.rating).toFixed(1)}` : ''}</Text>
          <View style={{ gap: r(10), marginTop: r(20) }}>
            {seasons.map(sv => (
              <Tab key={sv} full label={`Temporada ${sv}`} selected={sv === season}
                count={episodes.filter(e => e.season_number === sv).length}
                onPress={() => selectSeason(sv)} />
            ))}
            <Tab full label="Informações" onPress={() => { listBackRef.current = true; setView('info'); }} />
          </View>
        </View>
        <View style={s.listRight}>
          <FlatList
            ref={epListRef}
            data={currentEps}
            keyExtractor={ep => String(ep.id)}
            showsVerticalScrollIndicator={false}
            removeClippedSubviews={false}
            extraData={[history, watched]}
            contentContainerStyle={{ paddingVertical: r(30), gap: r(12) }}
            ListEmptyComponent={<Text style={s.listSub}>Nenhum episódio encontrado</Text>}
            renderItem={({ item: ep, index }) => (
              <EpisodeRow
                ep={ep}
                preferred={index === 0}
                mark={history.marks[String(ep.id)]}
                seen={isSeen(ep)}
                isLast={history.last?.id === String(ep.id)}
                onPress={playEpisode}
              />
            )}
          />
        </View>
        {TogetherModal}
      </View>
    );
  }

  // ── Página do filme / série ─────────────────────────────────────────────────
  const actions = [];
  if (!isSeries) {
    versions.forEach((v, i) => actions.push({ key: v.key, label: i === 0 ? `Assistir · ${v.label}` : v.label, icon: i === 0 ? 'play' : v.icon, primary: i === 0, onPress: () => playMovie(v.key) }));
    actions.push({ key: 'tog', label: 'Assistir juntos', icon: 'people', onPress: () => setChooser(buildMovieParams(versions[0]?.key)) });
  } else if (targetEp) {
    actions.push({ key: 'play', label: `${history.last ? 'Continuar' : 'Assistir'} ${epCode(targetEp)}`, icon: 'play', primary: true, onPress: () => playEpisode(targetEp) });
    if (!targetEp.iptv) actions.push({ key: 'tog', label: 'Assistir juntos', icon: 'people', onPress: () => setChooser(buildEpisodeParams(targetEp)) });
  }
  actions.push({ key: 'wl', label: watchlistId ? 'Na Minha Lista' : 'Minha Lista', icon: watchlistId ? 'checkmark' : 'add', onPress: toggleWatchlist });
  if (watched.enabled) actions.push({ key: 'seen', label: watched.has(watchedType(), item.id) ? 'Visto' : 'Marcar visto', icon: watched.has(watchedType(), item.id) ? 'checkmark-circle' : 'checkmark-circle-outline', onPress: toggleWatched });
  if (continueId) actions.push({ key: 'cont', label: 'Tirar do Continuar', icon: 'close', onPress: removeContinue });

  return (
    <View style={s.root}>
      {Backdrop}
      <BackBtn onPress={() => navigation.goBack()} />
      <View style={s.page}>
        <View style={s.badge}><Text style={s.badgeTxt}>{badge}</Text></View>
        <Text style={s.titleBig} numberOfLines={2}>{title}</Text>
        {Chips}
        {!!detail.synopsis && <Text style={s.synopsis} numberOfLines={3}>{detail.synopsis}</Text>}

        <View style={s.actions}>
          {actions.map((a, i) => (
            <ActionBtn key={a.key} label={a.label} icon={a.icon} primary={a.primary} hasTVPreferredFocus={i === 0} onPress={a.onPress} />
          ))}
        </View>

        {isSeries ? (
          <>
            {Tabs(false)}
            {loading ? (
              <ActivityIndicator color="#C81D2C" size="large" style={{ marginTop: r(30) }} />
            ) : (
              <FlatList
                ref={epListRef}
                horizontal
                data={[...currentEps, { more: true, id: 'more' }]}
                keyExtractor={ep => String(ep.id)}
                showsHorizontalScrollIndicator={false}
                removeClippedSubviews={false}
                initialNumToRender={20}
                windowSize={9}
                extraData={[history, watched]}
                contentContainerStyle={{ gap: r(16), paddingVertical: r(8), paddingRight: r(60) }}
                style={{ flexGrow: 0 }}
                renderItem={({ item: ep }) => ep.more ? (
                  <MoreCard onPress={() => setView('list')} />
                ) : (
                  <EpisodeCard
                    ep={ep}
                    mark={history.marks[String(ep.id)]}
                    seen={isSeen(ep)}
                    isLast={history.last?.id === String(ep.id)}
                    onPress={playEpisode}
                  />
                )}
              />
            )}
          </>
        ) : similar.length > 0 && (
          <>
            <Text style={s.sectionTitle}>Títulos parecidos</Text>
            <FlatList
              horizontal
              data={similar}
              keyExtractor={it => String(it.id)}
              showsHorizontalScrollIndicator={false}
              removeClippedSubviews={false}
              initialNumToRender={12}
              windowSize={9}
              contentContainerStyle={{ gap: r(16), paddingVertical: r(8), paddingRight: r(60) }}
              style={{ flexGrow: 0 }}
              renderItem={({ item: it }) => (
                <SimilarCard item={it} onPress={x => navigation.push('Detail', { item: x, type: 'movie' })} />
              )}
            />
          </>
        )}
      </View>
      {TogetherModal}
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0F0E11', flexDirection: 'row' },
  center: { justifyContent: 'center', alignItems: 'center' },

  backBtn: {
    position: 'absolute', top: r(20), left: r(20), zIndex: 30,
    flexDirection: 'row', alignItems: 'center', gap: r(8),
    backgroundColor: 'rgba(0,0,0,0.6)',
    borderRadius: r(30), paddingVertical: r(9), paddingHorizontal: r(14),
    borderWidth: 2, borderColor: 'transparent',
  },
  backBtnFoc: { borderColor: '#fff', backgroundColor: 'rgba(255,255,255,0.12)' },
  backBtnTxt: { color: '#fff', fontSize: r(15), fontWeight: '700' },

  page: { flex: 1, paddingTop: r(70), paddingHorizontal: r(60), paddingBottom: r(20), justifyContent: 'flex-end' },
  badge: { alignSelf: 'flex-start', backgroundColor: '#C81D2C', borderRadius: r(6), paddingHorizontal: r(12), paddingVertical: r(4) },
  badgeTxt: { color: '#fff', fontSize: r(14), fontWeight: '800' },
  titleBig: { color: '#fff', fontSize: r(56), fontWeight: '900', lineHeight: r(64), marginTop: r(10), marginBottom: r(12), maxWidth: W * 0.6 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: r(10), marginBottom: r(14) },
  chip: { backgroundColor: 'rgba(255,255,255,0.12)', borderRadius: r(8), paddingHorizontal: r(12), paddingVertical: r(5) },
  chipTxt: { color: '#fff', fontSize: r(15), fontWeight: '700' },
  synopsis: { color: '#E5E5EA', fontSize: r(17), lineHeight: r(26), maxWidth: W * 0.5, marginBottom: r(18) },

  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: r(10), marginBottom: r(20) },
  actionBtn: { height: r(48), paddingHorizontal: r(22), justifyContent: 'center', borderRadius: 999, borderWidth: r(3), borderColor: 'transparent' },
  actionBtnPri: { backgroundColor: '#C81D2C' },
  actionBtnSec: { backgroundColor: '#26232B' },
  actionBtnFoc: { borderColor: '#fff' },
  actionBtnRow: { flexDirection: 'row', alignItems: 'center', gap: r(8) },
  actionBtnTxt: { fontSize: r(16), fontWeight: '800', color: '#fff' },

  tabRow: { flexDirection: 'row', flexWrap: 'wrap', gap: r(10), marginBottom: r(10) },
  tab: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#1F1D24', borderRadius: r(12), paddingHorizontal: r(20), paddingVertical: r(10), borderWidth: r(3), borderColor: 'transparent' },
  tabFull: { width: r(300) },
  dropPanel: { position: 'absolute', bottom: r(60), left: 0, zIndex: 40, width: r(320), maxHeight: r(330), backgroundColor: 'rgba(24,22,28,0.98)', borderRadius: r(18), padding: r(8) },
  tabSel: { backgroundColor: '#fff' },
  tabFoc: { borderColor: '#FF7A85' },
  tabTxt: { color: '#fff', fontSize: r(16), fontWeight: '800' },
  tabTxtSel: { color: '#0F0E11' },
  tabCount: { color: '#9A97A3', fontSize: r(13), fontWeight: '700' },

  sectionTitle: { color: '#fff', fontSize: r(20), fontWeight: '800', marginBottom: r(6) },

  epCard: { width: r(300), borderRadius: r(14), borderWidth: r(3), borderColor: 'transparent', padding: r(4) },
  epCardFoc: { borderColor: '#fff' },
  epCardThumb: { width: '100%', aspectRatio: 16 / 9, borderRadius: r(10), overflow: 'hidden', backgroundColor: '#1F1D24' },
  epCardNum: { color: '#3A3742', fontSize: r(40), fontWeight: '900' },
  epCardText: { paddingTop: r(8), paddingHorizontal: r(4) },
  epCardTitle: { color: '#fff', fontSize: r(15), fontWeight: '800' },
  epCardMeta: { color: '#9A97A3', fontSize: r(13), marginTop: r(2) },
  moreCard: { justifyContent: 'center', alignItems: 'center', gap: r(10), backgroundColor: '#1F1D24', aspectRatio: 16 / 9 },
  moreTxt: { color: '#fff', fontSize: r(16), fontWeight: '800', textAlign: 'center' },
  simCard: { width: r(150), aspectRatio: 2 / 3, borderRadius: r(12), overflow: 'hidden', backgroundColor: '#1F1D24', borderWidth: r(3), borderColor: 'transparent' },
  simTxt: { color: '#ccc', fontSize: r(14), fontWeight: '700', textAlign: 'center', padding: r(8) },

  seenBadge: { position: 'absolute', top: r(6), left: r(6), backgroundColor: '#16A34A', borderRadius: r(4), paddingHorizontal: r(8), paddingVertical: r(3), zIndex: 2 },
  seenTxt: { color: '#fff', fontSize: r(13), fontWeight: '800' },
  epBar: { position: 'absolute', left: 0, right: 0, bottom: 0, height: r(6), backgroundColor: 'rgba(255,255,255,0.3)' },
  epBarFill: { height: '100%', backgroundColor: '#C81D2C' },
  lastTxt: { color: '#FF7A85', fontSize: r(12), fontWeight: '800', letterSpacing: 1 },

  // Todos os episódios
  listLeft: { width: r(400), paddingTop: r(50), paddingLeft: r(60) },
  listTitle: { color: '#fff', fontSize: r(40), fontWeight: '900', lineHeight: r(46) },
  listSub: { color: '#B8B5C0', fontSize: r(16), marginTop: r(8) },
  listRight: { flex: 1, paddingRight: r(60), paddingLeft: r(20) },
  row: { flexDirection: 'row', alignItems: 'center', gap: r(18), backgroundColor: '#1F1D24', borderRadius: r(18), padding: r(12), borderWidth: r(3), borderColor: 'transparent' },
  rowFoc: { borderColor: '#fff' },
  rowThumb: { width: r(200), aspectRatio: 16 / 9, borderRadius: r(10), overflow: 'hidden', backgroundColor: '#15131A' },
  rowTitle: { color: '#fff', fontSize: r(20), fontWeight: '800' },
  rowSyn: { color: '#9A97A3', fontSize: r(14), lineHeight: r(20), marginTop: r(4) },
  rowDur: { color: '#B8B5C0', fontSize: r(15), fontWeight: '600' },

  // Informações
  infoWrap: { flex: 1, paddingTop: r(40), paddingHorizontal: r(60) },
  infoCols: { flex: 1, flexDirection: 'row', gap: r(50), marginTop: r(20) },
  infoCard: { flex: 1, alignSelf: 'flex-start', backgroundColor: 'rgba(31,29,36,0.7)', borderRadius: r(24), borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)', paddingHorizontal: r(26), paddingVertical: r(10) },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', gap: r(20), paddingVertical: r(16) },
  infoRowLine: { borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.1)' },
  infoLabel: { color: '#9A97A3', fontSize: r(17) },
  infoValue: { color: '#fff', fontSize: r(17), fontWeight: '800', flexShrink: 1, textAlign: 'right' },
});
