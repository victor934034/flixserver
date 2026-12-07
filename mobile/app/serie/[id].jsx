import { useEffect, useState, useRef, useCallback } from 'react';
import {
  View, Text, ScrollView, StyleSheet, Image, TouchableOpacity,
  ActivityIndicator, useWindowDimensions, Alert, Modal, Linking, Share,
} from 'react-native';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import api from '../../lib/api';
import { startTogether } from '../../lib/togetherNav';
import TogetherChooser from '../../components/TogetherChooser';
import WatchedButton from '../../components/WatchedButton';
import Comments from '../../components/Comments';
import { resumeFrom, episodeMarks } from '../../lib/skipRules';
import { useWatched } from '../../lib/watched';
import { useDownloads } from '../../contexts/DownloadContext';
import { useParental } from '../../contexts/ParentalContext';
import { useProfile } from '../../contexts/ProfileContext';
import { useRequireLogin } from '../../lib/guest';
import { loadExtraEpisodes, loadIptvRows, keyOfRef, iptvSubtitles } from '../../lib/iptvEpisodes';

export default function SerieDetail() {
  const { id, startAt, episodeId, seasonNum } = useLocalSearchParams();
  const router = useRouter();
  const autoPlayedRef = useRef(false);
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [serie, setSerie] = useState(null);
  const [episodes, setEpisodes] = useState([]);
  const [season, setSeason] = useState(seasonNum ? Number(seasonNum) : 1);
  const [loading, setLoading] = useState(true);
  const [listItem, setListItem] = useState(null);
  const [listLoading, setListLoading] = useState(false);
  const [likeData, setLikeData] = useState({ likes: 0, dislikes: 0, userVote: null });
  const [likeLoading, setLikeLoading] = useState(false);
  const [seasonModal, setSeasonModal] = useState(false);
  const [togetherEp, setTogetherEp] = useState(null);
  const [seasonInfo, setSeasonInfo] = useState({}); // nomes das temporadas no TMDB
  const { getStatus, startDownload, cancelDownload, deleteDownload } = useDownloads();
  const { checkAccess } = useParental();
  const { activeProfile } = useProfile();
  const requireLogin = useRequireLogin();
  const [epSeconds, setEpSeconds] = useState({});
  const [epMarks, setEpMarks] = useState({}); // visto / pela metade, por episódio
  const [lastEp, setLastEp] = useState(null); // último episódio assistido desta série
  const seasonPickedRef = useRef(false);
  const watched = useWatched();

  useEffect(() => {
    Promise.all([
      api.get(`/series/${id}`),
      api.get(`/series/${id}/episodes`),
      api.get('/watchlist').catch(() => ({ data: [] })),
    ]).then(async ([sRes, eRes, wRes]) => {
      setSerie(sRes.data);
      const eps = Array.isArray(eRes.data) ? eRes.data : (eRes.data?.data ?? []);
      setEpisodes(eps);
      if (eps.length > 0) setSeason(eps[0].season_number);
      // episódios que só o IPTV tem entram na mesma lista, sem aparecer como outra fonte
      if (!activeProfile?.is_kids) {
        loadExtraEpisodes(id).then(extra => {
          if (!extra.length) return;
          const have = new Set(eps.map(e => `${e.season_number}x${e.episode_number}`));
          const fresh = extra.filter(e => !have.has(`${e.season_number}x${e.episode_number}`));
          if (fresh.length) setEpisodes(prev => [...prev, ...fresh.filter(e => !prev.some(p => p.id === e.id))]);
        });
      }
      const wl = Array.isArray(wRes.data) ? wRes.data : [];
      setListItem(wl.find(i => i.content_id === id) || null);
      try { const lr = await api.get(`/likes/series/${id}`); setLikeData(lr.data); } catch {}
    }).catch(() => {}).finally(() => setLoading(false));
  }, [id]);

  // Nomes das temporadas no TMDB (ex.: One Piece: "Saga East Blue", "Arco Alabasta")
  useEffect(() => {
    api.get(`/series/${id}/seasons`)
      .then(r => {
        const map = {};
        (Array.isArray(r.data) ? r.data : []).forEach(x => { map[x.season_number] = x; });
        setSeasonInfo(map);
      })
      .catch(() => {});
  }, [id]);

  const seasonLabel = (n) => {
    const name = seasonInfo[n]?.name;
    if (!name || /^(temporada|season)\s*\d+$/i.test(name.trim())) return n === 0 ? 'Especiais' : `Temporada ${n}`;
    return `${n > 0 ? `T${n} · ` : ''}${name}`;
  };

  // Ao voltar pra tela, confere de novo se a série ainda está na lista.
  useFocusEffect(useCallback(() => {
    let alive = true;
    api.get('/watchlist')
      .then(r => {
        if (!alive) return;
        const wl = Array.isArray(r.data) ? r.data : [];
        setListItem(wl.find(i => i.content_id === id) || null);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [id]));

  const handleVote = async (vote) => {
    if (!requireLogin('Entre para curtir esta série.')) return;
    if (likeLoading) return;
    setLikeLoading(true);
    try {
      await api.post(`/likes/series/${id}`, { vote });
      const lr = await api.get(`/likes/series/${id}`);
      setLikeData(lr.data);
    } catch {}
    setLikeLoading(false);
  };

  const toggleList = async () => {
    if (!requireLogin('Entre para salvar na sua lista.')) return;
    setListLoading(true);
    try {
      if (listItem) {
        await api.delete(`/watchlist/${listItem.watchlist_id || listItem.id}`);
        setListItem(null);
      } else {
        const res = await api.post('/watchlist', { content_type: 'series', content_id: id });
        setListItem(res.data);
      }
    } catch {}
    setListLoading(false);
  };

  const shareSeries = async () => {
    const siteUrl = process.env.EXPO_PUBLIC_SITE_URL || 'https://flixhome.com.br';
    try {
      await Share.share({
        message: `Dá uma olhada em "${serie.title}" no FlixHome! ${siteUrl}/serie/${id}`,
      });
    } catch {}
  };

  // Histórico da série: atualiza também ao voltar do player
  useFocusEffect(useCallback(() => {
    if (!id || !activeProfile?.id || episodes.length === 0) return;
    let alive = true;
    const load = () => api.get('/history', { params: { series_id: id, profile_id: activeProfile.id } })
      .then(r => {
        if (!alive) return;
        const rows = r.data || [];
        const map = {};
        rows.forEach(h => {
          const epId = String(h.episode_id || h.content_id);
          const from = resumeFrom(h.progress, h.duration, h.completed);
          if (h.content_type === 'episode' && from > 0 && !(epId in map)) map[epId] = from;
        });
        const { marks, last: lastOurs } = episodeMarks(rows, id);
        setEpSeconds(map);
        setEpMarks(marks);
        setLastEp(lastOurs);
        // o que foi visto no IPTV entra nas mesmas marcas
        if (episodes.some(e => e.iptv)) {
          loadIptvRows({ profileId: activeProfile.id, seriesId: id }).then(iptvRows => {
            if (!alive || !iptvRows.length) return;
            const m2 = { ...marks }, s2 = { ...map };
            let last = lastOurs, lastAt = rows.length ? new Date(rows[0].last_watched).getTime() : 0;
            for (const r of iptvRows) {
              const key = keyOfRef(r.ref);
              if (!key) continue;
              const done = !!r.completed || (r.duration > 0 && r.progress >= r.duration * 0.9);
              if (!m2[key]) m2[key] = { done, ratio: r.duration > 0 ? Math.min(r.progress / r.duration, 1) : 0 };
              const from = resumeFrom(r.progress, r.duration, r.completed);
              if (from > 0 && !(key in s2)) s2[key] = from;
              const at = new Date(r.last_watched).getTime();
              if (at > lastAt && (done || r.progress > 5)) { lastAt = at; last = { id: key, done, season: Number(/(\d+)x/.exec(r.ref)?.[1]) }; }
            }
            setEpSeconds(s2); setEpMarks(m2); setLastEp(last);
          });
        }
        // abre direto na temporada em que a pessoa parou (só na primeira vez)
        const found = last && episodes.find(e => String(e.id) === last.id);
        if (found && !seasonPickedRef.current && !seasonNum) setSeason(found.season_number);
        seasonPickedRef.current = true;
      }).catch(() => {});
    load();
    // o player grava a posição ao fechar, que pode chegar um pouco depois
    const again = setTimeout(load, 1500);
    return () => { alive = false; clearTimeout(again); };
  }, [id, activeProfile?.id, episodes.length]));

  // Auto-play matching episode when coming from Continue Watching
  useEffect(() => {
    if (!episodeId || autoPlayedRef.current || episodes.length === 0) return;
    const ep = episodes.find(e => String(e.id) === String(episodeId));
    if (!ep) return;
    autoPlayedRef.current = true;
    const resumeSec = startAt ? Number(startAt) : 0;
    playEp(ep, undefined, resumeSec, true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodes, episodeId]);

  const seasons = [...new Set(episodes.map(e => e.season_number))].sort((a, b) => a - b);
  const currentEps = episodes
    .filter(e => e.season_number === season)
    .sort((a, b) => a.episode_number - b.episode_number);

  const buildEpParam = (ep) => ({
    id: ep.id,
    title: ep.title || `Episódio ${ep.episode_number}`,
    episode_number: ep.episode_number,
    season_number: ep.season_number,
    thumbnail_url: ep.thumbnail_url || null,
    file_dubbing: ep.file_dubbing || null,
    file_subtitled: ep.file_subtitled || null,
    file_cinema: ep.file_cinema || null,
    file_color: ep.file_color || null,
    file_bw: ep.file_bw || null,
    subtitle_pt: ep.subtitle_pt || null,
    subtitle_en: ep.subtitle_en || null,
    subtitle_es: ep.subtitle_es || null,
    iptv: ep.iptv || undefined,
    iptvRef: ep.iptvRef || undefined,
  });

  // Baixa a temporada toda em fila (um por vez, pra nao saturar rede/disco).
  // Ja baixados/em andamento sao pulados; tocar de novo cancela a fila.
  const seasonQueueAbort = useRef(false);
  const [seasonQueueRunning, setSeasonQueueRunning] = useState(false);
  const handleSeasonDownload = async () => {
    if (!requireLogin('Entre para baixar e assistir sem internet.')) return;
    if (seasonQueueRunning) { seasonQueueAbort.current = true; return; }
    const pending = currentEps.filter(ep => {
      if (ep.iptv) return false;
      const url = ep.file_dubbing || ep.file_subtitled || ep.file_cinema || ep.file_color || ep.file_bw;
      if (!url) return false;
      const version = ep.file_dubbing ? 'dubbing' : ep.file_subtitled ? 'subtitled' : ep.file_cinema ? 'cinema' : ep.file_color ? 'color' : 'bw';
      return getStatus(ep.id, version).state === 'none';
    });
    if (pending.length === 0) { Alert.alert('Temporada', 'Todos os episódios já estão baixados ou em andamento.'); return; }
    Alert.alert(
      `Baixar temporada ${season}?`,
      `${pending.length} episódio${pending.length !== 1 ? 's' : ''} serão baixados em fila. Isso pode usar bastante espaço e dados.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Baixar', onPress: async () => {
          seasonQueueAbort.current = false;
          setSeasonQueueRunning(true);
          for (const ep of pending) {
            if (seasonQueueAbort.current) break;
            const version = ep.file_dubbing ? 'dubbing' : ep.file_subtitled ? 'subtitled' : ep.file_cinema ? 'cinema' : ep.file_color ? 'color' : 'bw';
            const url = ep.file_dubbing || ep.file_subtitled || ep.file_cinema || ep.file_color || ep.file_bw;
            const label = `T${ep.season_number}E${String(ep.episode_number).padStart(2, '0')}`;
            await startDownload(ep.id, version, url, {
              title: serie.title,
              type: 'episode',
              episodeLabel: label + (ep.title ? ` · ${ep.title}` : ''),
              thumbnailUrl: ep.thumbnail_url,
              posterUrl: serie.poster_url || serie.backdrop_url,
              seriesId: id,
            });
          }
          setSeasonQueueRunning(false);
        } },
      ],
    );
  };

  const handleEpDownload = (ep) => {
    if (ep.iptv) return;
    if (!requireLogin('Entre para baixar e assistir sem internet.')) return;
    const version = ep.file_dubbing ? 'dubbing' : ep.file_subtitled ? 'subtitled' : ep.file_cinema ? 'cinema' : ep.file_color ? 'color' : 'bw';
    const url = ep.file_dubbing || ep.file_subtitled || ep.file_cinema || ep.file_color || ep.file_bw;
    if (!url) return;
    const st = getStatus(ep.id, version);
    const label = `T${ep.season_number}E${String(ep.episode_number).padStart(2, '0')}`;
    if (st.state === 'done') {
      Alert.alert('Baixado', `"${ep.title || label}" já está salvo. Excluir?`, [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Excluir', style: 'destructive', onPress: () => deleteDownload(ep.id, version) },
      ]);
    } else if (st.state === 'downloading') {
      Alert.alert('Cancelar download?', label, [
        { text: 'Não', style: 'cancel' },
        { text: 'Cancelar', style: 'destructive', onPress: () => cancelDownload(ep.id, version) },
      ]);
    } else {
      startDownload(ep.id, version, url, {
        title: serie.title,
        type: 'episode',
        episodeLabel: label + (ep.title ? ` · ${ep.title}` : ''),
        thumbnailUrl: ep.thumbnail_url,
        posterUrl: serie.poster_url || serie.backdrop_url,
        seriesId: id,
      });
      Alert.alert('Download iniciado', `${label} sendo baixado para assistir offline.`);
    }
  };

  const playEp = async (ep, preferredVersion, resumeSec, replace = false) => {
    if (!requireLogin('Entre ou crie sua conta para assistir.')) return;
    const version = preferredVersion || (ep.file_dubbing ? 'dubbing' : ep.file_subtitled ? 'subtitled' : ep.file_cinema ? 'cinema' : ep.file_color ? 'color' : 'bw');
    const remoteUrl = ep.file_dubbing || ep.file_subtitled || ep.file_cinema || ep.file_color || ep.file_bw;
    if (!remoteUrl) return;

    // Parental check using series age rating
    const allowed = await checkAccess(serie);
    if (!allowed) return;

    // episódio do IPTV: busca a legenda em português na hora (os nossos já têm a legenda cadastrada)
    const iptvSubs = ep.iptv ? await iptvSubtitles({ tmdb: serie.tmdb_id, kind: 'episode', season: ep.season_number, episode: ep.episode_number }) : null;

    // Use downloaded file if available
    const dlStatus = getStatus(ep.id, version);
    const url = dlStatus.state === 'done' ? dlStatus.filePath : remoteUrl;

    // Encontra próximo episódio (dentro da temporada ativa, depois tenta próxima temporada)
    const allSorted = [...episodes].sort((a, b) =>
      a.season_number !== b.season_number
        ? a.season_number - b.season_number
        : a.episode_number - b.episode_number
    );
    const idx = allSorted.findIndex(e => e.id === ep.id);
    const rawNext = idx >= 0 && idx + 1 < allSorted.length ? allSorted[idx + 1] : null;
    const nextEp = rawNext && (rawNext.file_dubbing || rawNext.file_subtitled || rawNext.file_cinema || rawNext.file_color || rawNext.file_bw) ? rawNext : null;

    const playerParams = {
      url,
      title: `${serie.title} · T${ep.season_number}E${String(ep.episode_number).padStart(2, '0')}${ep.title ? ` · ${ep.title}` : ''}`,
      id: String(ep.id),
      type: 'episode',
      currentVersion: version,
      versions: JSON.stringify({
        dubbing: ep.file_dubbing || null,
        subtitled: ep.file_subtitled || null,
        cinema: ep.file_cinema || null,
        color: ep.file_color || null,
        bw: ep.file_bw || null,
      }),
      subtitles: JSON.stringify(iptvSubs && iptvSubs.pt ? iptvSubs : {
        pt: ep.subtitle_pt || null,
        en: ep.subtitle_en || null,
        es: ep.subtitle_es || null,
      }),
      seriesId: id,
    };
    if (ep.iptv) {
      playerParams.iptvRef = ep.iptvRef;
      playerParams.iptvMeta = JSON.stringify({ title: serie.title, episode_title: ep.title || '', poster_url: serie.poster_url || '' });
    }
    if (nextEp) playerParams.nextEpisode = JSON.stringify(buildEpParam(nextEp));
    if (resumeSec > 5) playerParams.startAt = String(Math.floor(resumeSec));
    if (replace) {
      router.replace({ pathname: '/player', params: playerParams });
    } else {
      router.push({ pathname: '/player', params: playerParams });
    }
  };

  if (loading) return (
    <View style={styles.center}>
      <ActivityIndicator size="large" color="#E50914" />
    </View>
  );
  if (!serie) return (
    <View style={styles.center}>
      <Text style={{ color: '#666' }}>Série não encontrada</Text>
    </View>
  );

  return (
    <ScrollView style={styles.container} showsVerticalScrollIndicator={false}>
      <View style={{ height: height * 0.36 }}>
        <Image
          source={{ uri: serie.backdrop_url || serie.poster_url }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
        />
        <LinearGradient
          colors={['rgba(0,0,0,0.1)', 'rgba(0,0,0,0.4)', '#0a0a0a']}
          locations={[0.2, 0.65, 1]}
          style={StyleSheet.absoluteFill}
        />
        <TouchableOpacity style={[styles.back, { top: insets.top + 8 }]} onPress={() => router.back()}>
          <Ionicons name="arrow-back" size={22} color="#fff" />
        </TouchableOpacity>
      </View>

      <View style={styles.body}>
        <Text style={styles.title}>{serie.title}</Text>
        <View style={styles.tags}>
          {serie.year_start && <Text style={styles.tag}>{serie.year_start}</Text>}
          {serie.total_seasons && (
            <Text style={styles.tag}>{serie.total_seasons} temp.</Text>
          )}
          {serie.rating > 0 && (
            <Text style={styles.rating}>★ {Number(serie.rating).toFixed(1)}</Text>
          )}
        </View>

        <View style={styles.actionRow}>
          {episodes.length > 0 && (() => {
            const ordered = [...episodes].sort((a, b) =>
              a.season_number !== b.season_number ? a.season_number - b.season_number : a.episode_number - b.episode_number
            );
            const firstEp = ordered[0];
            // parou no meio: continua nele; terminou: vai para o seguinte
            const lastIdx = lastEp ? ordered.findIndex(e => String(e.id) === lastEp.id) : -1;
            const resumeEp = lastIdx >= 0 ? (lastEp.done ? ordered[lastIdx + 1] : ordered[lastIdx]) || null : null;
            const target = resumeEp || firstEp;
            return (
              <TouchableOpacity style={styles.btnPlay} onPress={() => playEp(target, undefined, epSeconds[String(target.id)] || 0)}>
                <Ionicons name="play" size={18} color="#000" />
                <Text style={styles.btnPlayText}>
                  {resumeEp
                    ? `Continuar T${resumeEp.season_number} E${String(resumeEp.episode_number).padStart(2, '0')}`
                    : 'Assistir'}
                </Text>
              </TouchableOpacity>
            );
          })()}
          {!!serie.trailer_url && (
            <TouchableOpacity style={styles.btnList} onPress={() => Linking.openURL(serie.trailer_url).catch(() => Alert.alert('Trailer', 'Não foi possível abrir o trailer.'))}>
              <Ionicons name="logo-youtube" size={22} color="#fff" />
            </TouchableOpacity>
          )}
          <TouchableOpacity style={styles.btnList} onPress={toggleList} disabled={listLoading}>
            {listLoading
              ? <ActivityIndicator size="small" color="#E50914" />
              : <Ionicons name={listItem ? 'heart' : 'heart-outline'} size={22} color={listItem ? '#E50914' : '#fff'} />}
          </TouchableOpacity>
          <TouchableOpacity style={styles.btnList} onPress={shareSeries}>
            <Ionicons name="share-social-outline" size={22} color="#fff" />
          </TouchableOpacity>
        </View>

        <WatchedButton type="series" id={serie.id} />

        <View style={styles.likeRow}>
          <TouchableOpacity
            style={[styles.likeBtn, likeData.userVote === 'like' && styles.likeBtnActive]}
            onPress={() => handleVote('like')} disabled={likeLoading}
          >
            <Ionicons name={likeData.userVote === 'like' ? 'thumbs-up' : 'thumbs-up-outline'} size={20} color={likeData.userVote === 'like' ? '#46d369' : '#888'} />
            <Text style={[styles.likeCount, likeData.userVote === 'like' && { color: '#46d369' }]}>
              {likeData.likes > 0 ? likeData.likes : 'Gostei'}
            </Text>
          </TouchableOpacity>
          <View style={styles.likeSep} />
          <TouchableOpacity
            style={[styles.likeBtn, likeData.userVote === 'dislike' && styles.dislikeBtnActive]}
            onPress={() => handleVote('dislike')} disabled={likeLoading}
          >
            <Ionicons name={likeData.userVote === 'dislike' ? 'thumbs-down' : 'thumbs-down-outline'} size={20} color={likeData.userVote === 'dislike' ? '#E50914' : '#888'} />
            <Text style={[styles.likeCount, likeData.userVote === 'dislike' && { color: '#E50914' }]}>
              {likeData.dislikes > 0 ? likeData.dislikes : 'Não gostei'}
            </Text>
          </TouchableOpacity>
        </View>

        {serie.synopsis && (
          <Text style={styles.synopsis}>{serie.synopsis}</Text>
        )}

        {seasons.length > 0 && (
          <TouchableOpacity style={styles.seasonDropBtn} onPress={() => setSeasonModal(true)} activeOpacity={0.7}>
            <Text style={[styles.seasonDropTxt, { flexShrink: 1 }]} numberOfLines={1}>{seasonLabel(season)}</Text>
            <Ionicons name="chevron-down" size={15} color="#fff" />
          </TouchableOpacity>
        )}

        <Modal
          visible={seasonModal}
          transparent
          animationType="slide"
          statusBarTranslucent
          onRequestClose={() => setSeasonModal(false)}
        >
          <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => setSeasonModal(false)}>
            <View style={styles.modalSheet} onStartShouldSetResponder={() => true}>
              <View style={styles.modalHandle} />
              <Text style={styles.modalTitle}>Temporadas</Text>
              <ScrollView style={{ maxHeight: height * 0.6 }} showsVerticalScrollIndicator={false}>
                {seasons.map(s => (
                  <TouchableOpacity
                    key={s}
                    style={styles.modalItem}
                    activeOpacity={0.7}
                    onPress={() => { setSeason(s); setSeasonModal(false); }}
                  >
                    <Text style={[styles.modalItemTxt, s === season && styles.modalItemTxtActive, { flex: 1 }]} numberOfLines={2}>
                      {seasonLabel(s)}
                    </Text>
                    {s === season && <Ionicons name="checkmark" size={20} color="#E50914" />}
                  </TouchableOpacity>
                ))}
              </ScrollView>
              <View style={{ height: 28 }} />
            </View>
          </TouchableOpacity>
        </Modal>

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={styles.sectionTitle}>
            {currentEps.length} episódio{currentEps.length !== 1 ? 's' : ''}
          </Text>
          {currentEps.length > 0 && (
            <TouchableOpacity
              onPress={handleSeasonDownload}
              activeOpacity={0.7}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 16, borderWidth: 1, borderColor: '#333' }}
            >
              <Ionicons name={seasonQueueRunning ? 'close-circle-outline' : 'download-outline'} size={15} color={seasonQueueRunning ? '#E50914' : '#ccc'} />
              <Text style={{ color: seasonQueueRunning ? '#E50914' : '#ccc', fontSize: 12, fontWeight: '600' }}>
                {seasonQueueRunning ? 'Parar fila' : 'Baixar temporada'}
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {currentEps.map(ep => {
          const hasFile = ep.file_dubbing || ep.file_subtitled || ep.file_cinema || ep.file_color || ep.file_bw;
          const epVersion = ep.file_dubbing ? 'dubbing' : ep.file_subtitled ? 'subtitled' : ep.file_cinema ? 'cinema' : ep.file_color ? 'color' : 'bw';
          const dlSt = hasFile ? getStatus(ep.id, epVersion) : { state: 'none', progress: 0 };
          const mark = epMarks[String(ep.id)];
          const seen = !!mark?.done || watched.has('series', id);
          const isLast = lastEp?.id === String(ep.id);
          const minutes = Number(ep.duration) > 0 ? Math.round(ep.duration > 600 ? ep.duration / 60 : ep.duration) : 0;
          return (
            <View key={ep.id} style={styles.episodeWrap}>
              <TouchableOpacity
                style={[styles.episode, !hasFile && styles.episodeDisabled]}
                onPress={() => playEp(ep, undefined, epSeconds[String(ep.id)] || 0)}
                disabled={!hasFile}
                activeOpacity={0.7}
              >
                <View style={styles.epThumb}>
                  {ep.thumbnail_url ? (
                    <Image source={{ uri: ep.thumbnail_url }} style={styles.epThumbImg} />
                  ) : (
                    <View style={styles.epThumbPlaceholder}>
                      <Text style={styles.epNumText}>{ep.episode_number}</Text>
                    </View>
                  )}
                  {hasFile && (
                    <View style={styles.epPlayOverlay}>
                      <Ionicons name="play-circle" size={28} color="#fff" />
                    </View>
                  )}
                  {seen && (
                    <View style={styles.epSeenBadge}>
                      <Ionicons name="checkmark" size={11} color="#fff" />
                      <Text style={styles.epSeenText}>Visto</Text>
                    </View>
                  )}
                  {!seen && mark?.ratio > 0.01 && (
                    <View style={styles.epBar}>
                      <View style={[styles.epBarFill, { width: `${Math.round(mark.ratio * 100)}%` }]} />
                    </View>
                  )}
                  {dlSt.state === 'done' && (
                    <View style={styles.epDlBadge}>
                      <Ionicons name="checkmark-circle" size={14} color="#4CAF50" />
                    </View>
                  )}
                </View>
                <View style={styles.epInfo}>
                  <Text style={styles.epNum}>
                    T{ep.season_number}E{String(ep.episode_number).padStart(2, '0')}
                  </Text>
                  {isLast && <Text style={styles.epLast}>ÚLTIMO ASSISTIDO</Text>}
                  <Text style={styles.epTitle} numberOfLines={1}>
                    {ep.title || `Episódio ${ep.episode_number}`}
                  </Text>
                  {ep.synopsis && (
                    <Text style={styles.epSynopsis} numberOfLines={2}>{ep.synopsis}</Text>
                  )}
                  {minutes > 0 && (
                    <Text style={styles.epDuration}>{minutes}min</Text>
                  )}
                </View>
              </TouchableOpacity>

              {hasFile && !ep.iptv && (
                <TouchableOpacity
                  style={styles.epDlBtn}
                  onPress={() => { if (requireLogin('Entre para assistir junto com os amigos.')) setTogetherEp(ep); }}
                >
                  <Ionicons name="people-outline" size={16} color="#888" />
                </TouchableOpacity>
              )}

              {hasFile && !ep.iptv && (
                <TouchableOpacity
                  style={styles.epDlBtn}
                  onPress={() => handleEpDownload(ep)}
                >
                  {dlSt.state === 'downloading' ? (
                    <>
                      <ActivityIndicator size="small" color="#E50914" />
                      <Text style={styles.epDlPct}>{Math.round((dlSt.progress || 0) * 100)}%</Text>
                    </>
                  ) : dlSt.state === 'done' ? (
                    <Ionicons name="trash-outline" size={16} color="#E50914" />
                  ) : (
                    <Ionicons name="download-outline" size={16} color="#666" />
                  )}
                </TouchableOpacity>
              )}
            </View>
          );
        })}
      </View>
      <View style={{ paddingHorizontal: 16 }}><Comments type="series" id={String(serie.id)} /></View>
      <View style={{ paddingBottom: 32 }} />
      <TogetherChooser
        visible={!!togetherEp}
        title={togetherEp ? `${serie.title} · T${togetherEp.season_number}E${String(togetherEp.episode_number).padStart(2, '0')}` : ''}
        onClose={() => setTogetherEp(null)}
        onCreate={() => startTogether(router, { type: 'episode', content: togetherEp, seriesId: id, title: `${serie.title} · T${togetherEp.season_number}E${String(togetherEp.episode_number).padStart(2, '0')}` })}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0a0a0a' },
  center: { flex: 1, backgroundColor: '#0a0a0a', justifyContent: 'center', alignItems: 'center' },
  back: {
    position: 'absolute', left: 16,
    backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 20, padding: 8,
  },
  body: { paddingHorizontal: 16, paddingBottom: 48 },
  title: { fontSize: 22, fontWeight: '800', color: '#fff', marginBottom: 8 },
  actionRow: { flexDirection: 'row', gap: 10, marginBottom: 16, alignItems: 'center' },
  likeRow: {
    flexDirection: 'row', backgroundColor: '#111', borderRadius: 10,
    marginBottom: 16, overflow: 'hidden',
  },
  likeBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: 13, gap: 8,
  },
  likeBtnActive: { backgroundColor: '#0d2a0d' },
  dislikeBtnActive: { backgroundColor: '#2a0d0d' },
  likeSep: { width: 1, backgroundColor: '#1e1e1e', marginVertical: 8 },
  likeCount: { color: '#888', fontSize: 14, fontWeight: '600' },
  btnPlay: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#fff', paddingVertical: 14, borderRadius: 8, gap: 8,
  },
  btnPlayText: { color: '#000', fontSize: 16, fontWeight: '700' },
  btnList: {
    width: 50, height: 50, borderRadius: 8,
    backgroundColor: '#1a1a1a', justifyContent: 'center', alignItems: 'center',
    borderWidth: 1, borderColor: '#2a2a2a',
  },
  tags: { flexDirection: 'row', gap: 12, marginBottom: 12, alignItems: 'center' },
  tag: { color: '#b3b3b3', fontSize: 13 },
  rating: { color: '#ffa500', fontSize: 13, fontWeight: '600' },
  synopsis: { color: '#ccc', fontSize: 14, lineHeight: 22, marginBottom: 20 },
  seasonDropBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    alignSelf: 'flex-start', maxWidth: '100%',
    paddingHorizontal: 16, paddingVertical: 10,
    borderRadius: 6, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)',
    backgroundColor: 'rgba(255,255,255,0.07)',
    marginBottom: 16,
  },
  seasonDropTxt: { color: '#fff', fontSize: 14, fontWeight: '700' },
  modalOverlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#141414', borderTopLeftRadius: 16, borderTopRightRadius: 16,
    paddingTop: 12, paddingHorizontal: 0,
  },
  modalHandle: {
    width: 36, height: 4, borderRadius: 2, backgroundColor: '#333',
    alignSelf: 'center', marginBottom: 16,
  },
  modalTitle: {
    color: 'rgba(255,255,255,0.45)', fontSize: 12, fontWeight: '700',
    textTransform: 'uppercase', letterSpacing: 1.5,
    paddingHorizontal: 20, marginBottom: 8,
  },
  modalItem: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingVertical: 16,
    borderBottomWidth: 1, borderBottomColor: '#1e1e1e',
  },
  modalItemTxt: { color: '#b3b3b3', fontSize: 16 },
  modalItemTxtActive: { color: '#fff', fontWeight: '700' },
  sectionTitle: {
    color: '#555', fontSize: 11, marginBottom: 12,
    textTransform: 'uppercase', letterSpacing: 1,
  },
  episodeWrap: {
    flexDirection: 'row', alignItems: 'center',
    borderBottomWidth: 1, borderBottomColor: '#141414',
  },
  episode: {
    flex: 1, flexDirection: 'row', alignItems: 'flex-start',
    paddingVertical: 12, gap: 12,
  },
  episodeDisabled: { opacity: 0.45 },
  epDlBtn: {
    width: 40, alignItems: 'center', justifyContent: 'center',
    paddingRight: 4, gap: 2,
  },
  epDlPct: { color: '#E50914', fontSize: 9, fontWeight: '700' },
  epDlBadge: {
    position: 'absolute', bottom: 4, right: 4,
    backgroundColor: 'rgba(0,0,0,0.7)', borderRadius: 8, padding: 1,
  },
  epThumb: { width: 120, height: 68, borderRadius: 6, overflow: 'hidden', position: 'relative' },
  epThumbImg: { width: '100%', height: '100%' },
  epThumbPlaceholder: {
    width: '100%', height: '100%',
    backgroundColor: '#1a1a1a', justifyContent: 'center', alignItems: 'center',
  },
  epNumText: { color: '#555', fontSize: 18, fontWeight: '700' },
  epPlayOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center', alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.3)',
  },
  epInfo: { flex: 1 },
  epBar: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, backgroundColor: 'rgba(255,255,255,0.3)' },
  epBarFill: { height: '100%', backgroundColor: '#E50914' },
  epSeenBadge: { position: 'absolute', top: 4, left: 4, flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: '#16A34A', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 2 },
  epSeenText: { color: '#fff', fontSize: 10, fontWeight: '800' },
  epLast: { color: '#E50914', fontSize: 10, fontWeight: '800', letterSpacing: 0.5, marginBottom: 2 },
  epNum: { color: '#666', fontSize: 11, marginBottom: 3 },
  epTitle: { color: '#fff', fontSize: 14, fontWeight: '600', marginBottom: 4 },
  epSynopsis: { color: '#666', fontSize: 12, lineHeight: 16 },
  epDuration: { color: '#555', fontSize: 11, marginTop: 4 },
});
