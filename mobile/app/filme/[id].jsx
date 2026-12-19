import { useEffect, useState, useCallback } from 'react';
import {
  View, Text, ScrollView, StyleSheet, Image, TouchableOpacity,
  ActivityIndicator, useWindowDimensions, Alert, Linking, Share,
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
import { useDownloads } from '../../contexts/DownloadContext';
import { useParental } from '../../contexts/ParentalContext';
import { useProfile } from '../../contexts/ProfileContext';
import { useRequireLogin } from '../../lib/guest';
import { useRequirePlan } from '../../lib/plan';
import { useWatchGate } from '../../lib/ads';
import AdSlot from '../../components/AdSlot';
import AdBanner from '../../components/AdBanner';

async function checkInList(contentId) {
  try {
    const res = await api.get('/watchlist');
    return (res.data || []).find(i => i.content_id === contentId) || null;
  } catch { return null; }
}

export default function FilmeDetail() {
  const { id, startAt } = useLocalSearchParams();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [movie, setMovie] = useState(null);
  const [loading, setLoading] = useState(true);
  const [listItem, setListItem] = useState(null);
  const [listLoading, setListLoading] = useState(false);
  const [likeData, setLikeData] = useState({ likes: 0, dislikes: 0, userVote: null });
  const [likeLoading, setLikeLoading] = useState(false);
  const { getStatus, startDownload, cancelDownload, deleteDownload } = useDownloads();
  const { checkAccess } = useParental();
  const { activeProfile } = useProfile();
  const requireLogin = useRequireLogin();
  const requirePlan = useRequirePlan();
  const watchGate = useWatchGate();
  const [movieProgress, setMovieProgress] = useState(0);
  const [togetherOpen, setTogetherOpen] = useState(false);
  const [picked, setPicked] = useState(null);

  useEffect(() => {
    api.get(`/movies/${id}`)
      .then(r => { setMovie(r.data); return checkInList(id); })
      .then(async item => {
        setListItem(item);
        try { const lr = await api.get(`/likes/movie/${id}`); setLikeData(lr.data); } catch {}
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [id]);

  // Ao voltar pra tela (ex.: depois de remover na Minha Lista), confere de novo
  // se o filme ainda está na lista — senão o coração ficava vermelho.
  useFocusEffect(useCallback(() => {
    let alive = true;
    checkInList(id).then(item => { if (alive) setListItem(item); });
    return () => { alive = false; };
  }, [id]));

  // Fetch saved position for this movie (used when not coming from Continue Watching)
  useEffect(() => {
    if (!id || !activeProfile?.id) return;
    api.get('/history', { params: { limit: 50, profile_id: activeProfile.id } })
      .then(r => {
        const h = (r.data || []).find(item =>
          item.content_id === String(id) && item.content_type === 'movie' && !item.completed && item.progress > 5
        );
        if (h) setMovieProgress(h.progress);
      }).catch(() => {});
  }, [id, activeProfile?.id]);

  const handleVote = async (vote) => {
    if (!requireLogin('Entre para curtir este filme.')) return;
    if (likeLoading) return;
    setLikeLoading(true);
    try {
      await api.post(`/likes/movie/${id}`, { vote });
      const lr = await api.get(`/likes/movie/${id}`);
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
        const res = await api.post('/watchlist', { content_type: 'movie', content_id: id });
        setListItem(res.data);
      }
    } catch {}
    setListLoading(false);
  };

  const shareMovie = async () => {
    const siteUrl = process.env.EXPO_PUBLIC_SITE_URL || 'https://flixhome.com.br';
    try {
      await Share.share({
        message: `Dá uma olhada em "${movie.title}" no FlixHome! ${siteUrl}/filme/${id}`,
      });
    } catch {}
  };

  const play = async (version) => {
    if (!requireLogin('Entre ou crie sua conta para assistir.')) return;
    const urls = {
      dubbing: movie.file_dubbing,
      subtitled: movie.file_subtitled,
      cinema: movie.file_cinema,
      '4k': movie.file_4k,
    };
    const remoteUrl = urls[version];
    if (!remoteUrl) return;

    // Check parental controls
    const allowed = await checkAccess(movie);
    if (!allowed) return;
    if (!(await watchGate('movie', movie.id))) return;

    // If downloaded, use local file
    const dlStatus = getStatus(movie.id, version);
    const playUrl = dlStatus.state === 'done' ? dlStatus.filePath : remoteUrl;

    const playerParams = {
      url: playUrl,
      title: movie.title,
      id: String(movie.id),
      type: 'movie',
      currentVersion: version,
      versions: JSON.stringify({
        dubbing: dlStatus.state === 'done' && version === 'dubbing' ? dlStatus.filePath : (movie.file_dubbing || null),
        subtitled: dlStatus.state === 'done' && version === 'subtitled' ? dlStatus.filePath : (movie.file_subtitled || null),
        cinema: dlStatus.state === 'done' && version === 'cinema' ? dlStatus.filePath : (movie.file_cinema || null),
        '4k': dlStatus.state === 'done' && version === '4k' ? dlStatus.filePath : (movie.file_4k || null),
      }),
      subtitles: JSON.stringify({
        pt: movie.subtitle_pt || null,
        en: movie.subtitle_en || null,
        es: movie.subtitle_es || null,
      }),
    };
    const resumeSec = startAt ? Number(startAt) : movieProgress;
    if (resumeSec > 5) playerParams.startAt = String(Math.floor(resumeSec));
    router.push({ pathname: '/player', params: playerParams });
  };

  const handleDownload = async (version, url) => {
    if (!requireLogin('Entre para baixar e assistir sem internet.')) return;
    const st = getStatus(movie.id, version);
    if (st.state === 'done') {
      Alert.alert(
        'Baixado',
        'Já salvo no dispositivo. Deseja excluir?',
        [
          { text: 'Cancelar', style: 'cancel' },
          { text: 'Excluir', style: 'destructive', onPress: () => deleteDownload(movie.id, version) },
        ]
      );
    } else if (st.state === 'downloading') {
      Alert.alert('Cancelar download?', '', [
        { text: 'Não', style: 'cancel' },
        { text: 'Cancelar', style: 'destructive', onPress: () => cancelDownload(movie.id, version) },
      ]);
    } else {
      if (!(await requirePlan())) return;
      startDownload(movie.id, version, url, {
        title: movie.title,
        type: 'movie',
        posterUrl: movie.poster_url || movie.backdrop_url,
      });
      Alert.alert('Download iniciado', `"${movie.title}" está sendo baixado para assistir offline.`);
    }
  };

  const getFirstVersion = () => {
    if (movie.file_dubbing) return 'dubbing';
    if (movie.file_subtitled) return 'subtitled';
    if (movie.file_cinema) return 'cinema';
    if (movie.file_4k) return '4k';
    return null;
  };

  if (loading) return (
    <View style={styles.center}>
      <ActivityIndicator size="large" color="#C81D2C" />
    </View>
  );
  if (!movie) return (
    <View style={styles.center}>
      <Text style={styles.notFound}>Filme não encontrado</Text>
    </View>
  );

  const versions = [
    { key: 'dubbing', url: movie.file_dubbing, label: 'Dublado' },
    { key: 'subtitled', url: movie.file_subtitled, label: 'Legendado' },
    { key: 'cinema', url: movie.file_cinema, label: 'Original' },
    { key: '4k', url: movie.file_4k, label: '4K' },
  ].filter(v => v.url);
  const current = versions.find(v => v.key === picked) || versions.find(v => v.key === getFirstVersion());
  const dl = current ? getStatus(movie.id, current.key) : { state: 'none' };
  const dlLabel = dl.state === 'downloading' ? `${Math.round((dl.progress || 0) * 100)}%` : dl.state === 'done' ? 'Baixado' : 'Baixar';

  return (
    <ScrollView style={styles.container} showsVerticalScrollIndicator={false}>
      <View style={[styles.hero, { marginTop: insets.top + 8, height: Math.round((width - 24) * 0.86) }]}>
        <Image source={{ uri: movie.backdrop_url || movie.poster_url }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        <LinearGradient colors={['transparent', 'rgba(0,0,0,0.3)', 'rgba(0,0,0,0.88)']} style={StyleSheet.absoluteFill} />
        <TouchableOpacity accessibilityLabel="Voltar" style={styles.back} onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={22} color="#fff" />
        </TouchableOpacity>
        <View style={styles.heroText}>
          <Text style={styles.heroTitle} numberOfLines={3}>{movie.title}</Text>
          <Text style={styles.heroMeta}>{[movie.year, movie.rating > 0 ? `★ ${Number(movie.rating).toFixed(1)}` : null, movie.age_rating, movie.duration ? `${Math.floor(movie.duration / 60)}h${String(movie.duration % 60).padStart(2, '0')}` : null].filter(Boolean).join(' · ')}</Text>
        </View>
      </View>

      <View style={styles.body}>
        {!!current && (
          <TouchableOpacity accessibilityRole="button" style={styles.btnPlay} onPress={() => play(current.key)}>
            <Ionicons name="play" size={17} color="#111" />
            <Text style={styles.btnPlayText}>{(movieProgress > 5 || Number(startAt) > 5) ? 'Continuar assistindo' : 'Assistir'}</Text>
          </TouchableOpacity>
        )}

        <View style={styles.actionRow}>
          <TouchableOpacity style={styles.action} onPress={toggleList} disabled={listLoading}>
            {listLoading ? <ActivityIndicator size="small" color="#fff" /> : <><Ionicons name={listItem ? 'checkmark' : 'add'} size={15} color="#fff" /><Text style={styles.actionTxt}>{listItem ? 'Na lista' : 'Lista'}</Text></>}
          </TouchableOpacity>
          {!!current && (
            <TouchableOpacity style={styles.action} onPress={() => handleDownload(current.key, current.url)}>
              <Ionicons name={dl.state === 'done' ? 'checkmark-circle' : 'download-outline'} size={15} color="#fff" />
              <Text style={styles.actionTxt}>{dlLabel}</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={styles.action} onPress={async () => { if (requireLogin('Entre para assistir junto com os amigos.') && await checkAccess(movie)) setTogetherOpen(true); }}>
            <Ionicons name="people-outline" size={15} color="#fff" /><Text style={styles.actionTxt}>Juntos</Text>
          </TouchableOpacity>
          <WatchedButton type="movie" id={movie.id} pill />
        </View>

        <TogetherChooser
          visible={togetherOpen}
          title={movie.title}
          onClose={() => setTogetherOpen(false)}
          onCreate={() => startTogether(router, { type: 'movie', content: movie, title: movie.title })}
        />

        {versions.length > 0 && (
          <View style={styles.chipsRow}>
            {versions.map(v => (
              <TouchableOpacity key={v.key} accessibilityState={{ selected: v.key === current?.key }} style={[styles.chip, v.key === current?.key && styles.chipOn]} onPress={() => setPicked(v.key)}>
                <Text style={[styles.chipTxt, v.key === current?.key && styles.chipTxtOn]}>{v.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {!!movie.synopsis && <Text style={styles.synopsis}>{movie.synopsis}</Text>}
        <AdSlot type="movie" id={movie.id} />
        {movie.genres?.length > 0 && <Text style={styles.genreText}>{movie.genres.join(' · ')}</Text>}

        <View style={styles.extras}>
          <TouchableOpacity style={styles.extra} onPress={() => handleVote('like')} disabled={likeLoading}>
            <Ionicons name={likeData.userVote === 'like' ? 'thumbs-up' : 'thumbs-up-outline'} size={22} color={likeData.userVote === 'like' ? '#4ade80' : '#C9C5CE'} />
            <Text style={styles.extraTxt}>{likeData.likes > 0 ? likeData.likes : 'Gostei'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.extra} onPress={() => handleVote('dislike')} disabled={likeLoading}>
            <Ionicons name={likeData.userVote === 'dislike' ? 'thumbs-down' : 'thumbs-down-outline'} size={22} color={likeData.userVote === 'dislike' ? '#FF7A85' : '#C9C5CE'} />
            <Text style={styles.extraTxt}>{likeData.dislikes > 0 ? likeData.dislikes : 'Não gostei'}</Text>
          </TouchableOpacity>
          {!!movie.trailer_url && (
            <TouchableOpacity style={styles.extra} onPress={() => Linking.openURL(movie.trailer_url).catch(() => Alert.alert('Trailer', 'Não foi possível abrir o trailer.'))}>
              <Ionicons name="film-outline" size={22} color="#C9C5CE" />
              <Text style={styles.extraTxt}>Trailer</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={styles.extra} onPress={shareMovie}>
            <Ionicons name="share-social-outline" size={22} color="#C9C5CE" />
            <Text style={styles.extraTxt}>Compartilhar</Text>
          </TouchableOpacity>
        </View>

        <SimilarRow type="movie" id={movie.id} genres={movie.genres} />
        <AdBanner slot="movie" />
        <Comments type="movie" id={String(movie.id)} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0F0E11' },
  center: { flex: 1, backgroundColor: '#0F0E11', justifyContent: 'center', alignItems: 'center' },
  notFound: { color: '#666', fontSize: 16 },
  body: { paddingHorizontal: 16, paddingBottom: 48 },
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
  synopsis: { color: '#E5E5E5', fontSize: 14, lineHeight: 21, marginBottom: 8 },
  genreText: { color: '#8B8691', fontSize: 12, marginBottom: 14 },
});
