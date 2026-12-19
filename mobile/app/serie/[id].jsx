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
import SimilarRow from '../../components/SimilarRow';
import { resumeFrom, episodeMarks } from '../../lib/skipRules';
import { useWatched } from '../../lib/watched';
import { useDownloads } from '../../contexts/DownloadContext';
import { useParental } from '../../contexts/ParentalContext';
import { useProfile } from '../../contexts/ProfileContext';
import { useRequireLogin } from '../../lib/guest';
import { useRequirePlan } from '../../lib/plan';
import { useWatchGate } from '../../lib/ads';
import AdSlot from '../../components/AdSlot';
import AdBanner from '../../components/AdBanner';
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
  const requirePlan = useRequirePlan();
  const watchGate = useWatchGate();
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
  const [picked, setPicked] = useState(null);
  const seasonQueueAbort = useRef(false);
  const [seasonQueueRunning, setSeasonQueueRunning] = useState(false);
  const handleSeasonDownload = async () => {
    if (!requireLogin('Entre para baixar e assistir sem internet.')) return;
    if (!(await requirePlan())) return;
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

  const handleEpDownload = async (ep) => {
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
      if (!(await requirePlan())) return;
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
    if (!(await watchGate(ep.iptv ? 'iptv' : 'series', id))) return;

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

  const ordered = [...episodes].sort((a, b) => a.season_number !== b.season_number ? a.season_number - b.season_number : a.episode_number - b.episode_number);
  // parou no meio: continua nele; terminou: vai para o seguinte
  const lastIdx = lastEp ? ordered.findIndex(e => String(e.id) === lastEp.id) : -1;
  const resumeEp = lastIdx >= 0 ? (lastEp.done ? ordered[lastIdx + 1] : ordered[lastIdx]) || null : null;
  const target = resumeEp || ordered[0];
  const versions = [['dubbing', 'file_dubbing', 'Dublado'], ['subtitled', 'file_subtitled', 'Legendado'], ['cinema', 'file_cinema', 'Original'], ['color', 'file_color', 'Colorido'], ['bw', 'file_bw', 'P&B']]
    .filter(([, file]) => currentEps.some(e => e[file]));
  const chosen = versions.find(v => v[0] === picked) || versions[0];
  const play = (ep) => playEp(ep, picked && chosen && ep[chosen[1]] ? chosen[0] : undefined, epSeconds[String(ep.id)] || 0);

  if (loading) return (
    <View style={styles.center}>
      <ActivityIndicator size="large" color="#C81D2C" />
    </View>
  );
  if (!serie) return (
    <View style={styles.center}>
      <Text style={{ color: '#666' }}>Série não encontrada</Text>
    </View>
  );

  return (
    <ScrollView style={styles.container} showsVerticalScrollIndicator={false}>
      <View style={[styles.hero, { marginTop: insets.top + 8, height: Math.round((width - 24) * 0.86) }]}>
        <Image source={{ uri: serie.backdrop_url || serie.poster_url }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        <LinearGradient colors={['transparent', 'rgba(0,0,0,0.3)', 'rgba(0,0,0,0.88)']} style={StyleSheet.absoluteFill} />
        <TouchableOpacity accessibilityLabel="Voltar" style={styles.back} onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={22} color="#fff" />
        </TouchableOpacity>
        <View style={styles.heroText}>
          <Text style={styles.heroTitle} numberOfLines={3}>{serie.title}</Text>
          <Text style={styles.heroMeta}>{[serie.year_start, serie.rating > 0 ? `★ ${Number(serie.rating).toFixed(1)}` : null, serie.age_rating, serie.total_seasons ? `${serie.total_seasons} temporada${serie.total_seasons > 1 ? 's' : ''}` : null].filter(Boolean).join(' · ')}</Text>
        </View>
      </View>

      <View style={styles.body}>
        {!!target && (
          <TouchableOpacity accessibilityRole="button" style={styles.btnPlay} onPress={() => play(target)}>
            <Ionicons name="play" size={17} color="#111" />
            <Text style={styles.btnPlayText}>{resumeEp ? `Continuar T${resumeEp.season_number}E${String(resumeEp.episode_number).padStart(2, '0')}` : 'Assistir'}</Text>
          </TouchableOpacity>
        )}

        <View style={styles.actionRow}>
          <TouchableOpacity style={styles.action} onPress={toggleList} disabled={listLoading}>
            {listLoading ? <ActivityIndicator size="small" color="#fff" /> : <><Ionicons name={listItem ? 'checkmark' : 'add'} size={15} color="#fff" /><Text style={styles.actionTxt}>{listItem ? 'Na lista' : 'Lista'}</Text></>}
          </TouchableOpacity>
          <TouchableOpacity style={styles.action} onPress={handleSeasonDownload}>
            <Ionicons name={seasonQueueRunning ? 'stop' : 'download-outline'} size={15} color="#fff" />
            <Text style={styles.actionTxt}>{seasonQueueRunning ? 'Parar' : 'Baixar'}</Text>
          </TouchableOpacity>
          {!!target && !target.iptv && (
            <TouchableOpacity style={styles.action} onPress={() => { if (requireLogin('Entre para assistir junto com os amigos.')) setTogetherEp(target); }}>
              <Ionicons name="people-outline" size={15} color="#fff" /><Text style={styles.actionTxt}>Juntos</Text>
            </TouchableOpacity>
          )}
          <WatchedButton type="series" id={serie.id} pill />
        </View>

        {versions.length > 0 && (
          <View style={styles.chipsRow}>
            {versions.map(([key, , label]) => (
              <TouchableOpacity key={key} accessibilityState={{ selected: key === chosen?.[0] }} style={[styles.chip, key === chosen?.[0] && styles.chipOn]} onPress={() => setPicked(key)}>
                <Text style={[styles.chipTxt, key === chosen?.[0] && styles.chipTxtOn]}>{label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {!!serie.synopsis && <Text style={styles.synopsis}>{serie.synopsis}</Text>}
        <AdSlot type="series" id={id} />

        <View style={styles.extras}>
          <TouchableOpacity style={styles.extra} onPress={() => handleVote('like')} disabled={likeLoading}>
            <Ionicons name={likeData.userVote === 'like' ? 'thumbs-up' : 'thumbs-up-outline'} size={22} color={likeData.userVote === 'like' ? '#4ade80' : '#C9C5CE'} />
            <Text style={styles.extraTxt}>{likeData.likes > 0 ? likeData.likes : 'Gostei'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.extra} onPress={() => handleVote('dislike')} disabled={likeLoading}>
            <Ionicons name={likeData.userVote === 'dislike' ? 'thumbs-down' : 'thumbs-down-outline'} size={22} color={likeData.userVote === 'dislike' ? '#FF7A85' : '#C9C5CE'} />
            <Text style={styles.extraTxt}>{likeData.dislikes > 0 ? likeData.dislikes : 'Não gostei'}</Text>
          </TouchableOpacity>
          {!!serie.trailer_url && (
            <TouchableOpacity style={styles.extra} onPress={() => Linking.openURL(serie.trailer_url).catch(() => Alert.alert('Trailer', 'Não foi possível abrir o trailer.'))}>
              <Ionicons name="film-outline" size={22} color="#C9C5CE" />
              <Text style={styles.extraTxt}>Trailer</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={styles.extra} onPress={shareSeries}>
            <Ionicons name="share-social-outline" size={22} color="#C9C5CE" />
            <Text style={styles.extraTxt}>Compartilhar</Text>
          </TouchableOpacity>
        </View>

        {seasons.length > 0 && (
          <TouchableOpacity style={styles.seasonDropBtn} onPress={() => setSeasonModal(true)} activeOpacity={0.7}>
            <Text style={[styles.seasonDropTxt, { flexShrink: 1 }]} numberOfLines={1}>{seasonLabel(season)}</Text>
            <Ionicons name="chevron-down" size={15} color="#111" />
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
                    {s === season && <Ionicons name="checkmark" size={20} color="#C81D2C" />}
                  </TouchableOpacity>
                ))}
              </ScrollView>
              <View style={{ height: 28 }} />
            </View>
          </TouchableOpacity>
        </Modal>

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
                onPress={() => play(ep)}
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
                  {seen && (
                    <View style={styles.epSeenBadge}>
                      <Ionicons name="checkmark" size={11} color="#fff" />
                      <Text style={styles.epSeenText}>Visto</Text>
                    </View>
                  )}
                  {dlSt.state === 'done' && (
                    <View style={styles.epDlBadge}>
                      <Ionicons name="checkmark-circle" size={14} color="#4CAF50" />
                    </View>
                  )}
                </View>
                <View style={styles.epInfo}>
                  <Text style={styles.epTitle} numberOfLines={2}>
                    {ep.episode_number}. {ep.title || `Episódio ${ep.episode_number}`}
                  </Text>
                  <Text style={styles.epDuration}>{[minutes > 0 ? `${minutes} min` : null, isLast ? 'ÚLTIMO ASSISTIDO' : null].filter(Boolean).join(' · ')}</Text>
                  {!seen && mark?.ratio > 0.01 && (
                    <View style={styles.epBar}>
                      <View style={[styles.epBarFill, { width: `${Math.round(mark.ratio * 100)}%` }]} />
                    </View>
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
                      <ActivityIndicator size="small" color="#C81D2C" />
                      <Text style={styles.epDlPct}>{Math.round((dlSt.progress || 0) * 100)}%</Text>
                    </>
                  ) : dlSt.state === 'done' ? (
                    <Ionicons name="trash-outline" size={16} color="#C81D2C" />
                  ) : (
                    <Ionicons name="download-outline" size={16} color="#666" />
                  )}
                </TouchableOpacity>
              )}
            </View>
          );
        })}
      </View>
      <View style={{ paddingHorizontal: 16 }}><SimilarRow type="series" id={serie.id} genres={serie.genres} />
        <AdBanner slot="series" />
        <Comments type="series" id={String(serie.id)} /></View>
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
  container: { flex: 1, backgroundColor: '#0F0E11' },
  center: { flex: 1, backgroundColor: '#0F0E11', justifyContent: 'center', alignItems: 'center' },
  body: { paddingHorizontal: 16, paddingBottom: 48 },
  modalOverlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#18161B', borderTopLeftRadius: 16, borderTopRightRadius: 16,
    paddingTop: 12, paddingHorizontal: 0,
  },
  modalHandle: {
    width: 36, height: 4, borderRadius: 2, backgroundColor: '#39353F',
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
  episodeDisabled: { opacity: 0.45 },
  epDlBtn: {
    width: 40, alignItems: 'center', justifyContent: 'center',
    paddingRight: 4, gap: 2,
  },
  epDlPct: { color: '#C81D2C', fontSize: 9, fontWeight: '700' },
  epDlBadge: {
    position: 'absolute', bottom: 4, right: 4,
    backgroundColor: 'rgba(0,0,0,0.7)', borderRadius: 8, padding: 1,
  },
  epNumText: { color: '#555', fontSize: 18, fontWeight: '700' },
  epPlayOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center', alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.3)',
  },
  epSeenBadge: { position: 'absolute', top: 4, left: 4, flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: '#16A34A', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 2 },
  epSeenText: { color: '#fff', fontSize: 10, fontWeight: '800' },
  epLast: { color: '#C81D2C', fontSize: 10, fontWeight: '800', letterSpacing: 0.5, marginBottom: 2 },
  epNum: { color: '#666', fontSize: 11, marginBottom: 3 },
  epSynopsis: { color: '#666', fontSize: 12, lineHeight: 16 },
  hero: { marginHorizontal: 12, borderRadius: 20, overflow: 'hidden', backgroundColor: '#222027', justifyContent: 'flex-end' },
  heroText: { padding: 14 },
  heroTitle: { color: '#fff', fontSize: 28, fontWeight: '900', marginBottom: 6 },
  heroMeta: { color: 'rgba(255,255,255,0.8)', fontSize: 12.5 },
  back: { position: 'absolute', left: 14, top: 14, width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' },
  btnPlay: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#fff', borderRadius: 999, marginTop: 12 },
  btnPlayText: { color: '#111', fontSize: 15, fontWeight: '800' },
  actionRow: { flexDirection: 'row', gap: 6, marginTop: 12, marginBottom: 12 },
  action: { flex: 1, height: 42, flexDirection: 'row', gap: 4, borderRadius: 999, backgroundColor: '#26232B', alignItems: 'center', justifyContent: 'center' },
  actionTxt: { color: '#fff', fontSize: 12, fontWeight: '800' },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  chip: { height: 34, paddingHorizontal: 15, borderRadius: 999, borderWidth: 1, borderColor: '#39353F', justifyContent: 'center' },
  chipOn: { backgroundColor: '#fff', borderColor: '#fff' },
  chipTxt: { color: '#E5E5E5', fontSize: 13, fontWeight: '600' },
  chipTxtOn: { color: '#111' },
  extras: { flexDirection: 'row', marginTop: 4, marginBottom: 18, paddingVertical: 4, borderTopWidth: 1, borderBottomWidth: 1, borderColor: '#222027' },
  extra: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10 },
  extraTxt: { color: '#8B8691', fontSize: 11.5, fontWeight: '700' },
  synopsis: { color: '#E5E5E5', fontSize: 14, lineHeight: 21, marginBottom: 12 },
  seasonDropBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', maxWidth: '100%', height: 36, paddingHorizontal: 16, borderRadius: 999, backgroundColor: '#fff', marginBottom: 12 },
  seasonDropTxt: { color: '#111', fontSize: 13, fontWeight: '800' },
  episodeWrap: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  episode: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  epThumb: { width: 104, height: 60, borderRadius: 10, overflow: 'hidden', backgroundColor: '#222027' },
  epThumbImg: { width: 104, height: 60 },
  epThumbPlaceholder: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  epInfo: { flex: 1 },
  epTitle: { color: '#fff', fontSize: 13.5, fontWeight: '800' },
  epDuration: { color: '#8B8691', fontSize: 11.5, marginTop: 3 },
  epBar: { height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.25)', marginTop: 6, overflow: 'hidden' },
  epBarFill: { height: 3, backgroundColor: '#C81D2C' },
});
