import { useEffect, useState, useCallback } from 'react';
import {
  View, Text, ScrollView, StyleSheet, ActivityIndicator,
  TouchableOpacity, useWindowDimensions, AppState, Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import HeroBanner from '../../components/HeroBanner';
import ContentRow from '../../components/ContentRow';
import CachedImage from '../../components/CachedImage';
import SurpriseSheet from '../../components/SurpriseSheet';
import Top10Row from '../../components/Top10Row';
import AdBanner from '../../components/AdBanner';
import ArrivedNotice from '../../components/ArrivedNotice';
import api from '../../lib/api';
import { onePerTitle } from '../../lib/skipRules';
import { confirmDialog } from '../../lib/confirm';
import { useProfile } from '../../contexts/ProfileContext';
import { useWatchGate } from '../../lib/ads';

function ContinueCard({ item, onRemove }) {
  const router = useRouter();
  const [pressing, setPressing] = useState(false);
  const W = 150;
  const H = 90;
  const progress = item.duration > 0 ? Math.min(item.progress / item.duration, 1) : 0;

  const watchGate = useWatchGate();

  const handlePress = async () => {
    if (pressing) return;
    // veio do IPTV: abre a tela do título, que já oferece "Continuar" de onde parou
    if (item.iptv) {
      if (item.series_id) router.push(`/serie/${item.series_id}`);
      else router.push({ pathname: '/iptv-titulo', params: { kind: item.iptv_kind === 'series' ? 'series' : 'movies', id: String(item.iptv_id) } });
      return;
    }
    if (item.content_type === 'movie') {
      router.push({ pathname: `/filme/${item.content_id}`, params: { startAt: String(Math.floor(item.progress)) } });
      return;
    }
    // Episodes: fetch episode data and navigate directly to player
    // This avoids the intermediate serie screen in the nav stack (no gray screen on back)
    setPressing(true);
    try {
      const episodeId = item.episode_id || item.content_id;
      const { data: ep } = await api.get(`/episodes/${episodeId}`);
      const version = ep.file_dubbing ? 'dubbing' : ep.file_subtitled ? 'subtitled' : ep.file_cinema ? 'cinema' : ep.file_color ? 'color' : 'bw';
      const url = ep.file_dubbing || ep.file_subtitled || ep.file_cinema || ep.file_color || ep.file_bw;
      if (!url) { setPressing(false); return; }
      const seriesId = item.series_id || item.content_id;
      if (!(await watchGate('series', ep.series_id || seriesId))) { setPressing(false); return; }

      // Busca a lista de episodios da serie so pra achar o proximo - sem
      // isso (pulando direto do Continuar Assistindo pra o player) o botao
      // de "proximo episodio" nunca aparecia, porque nextEpisode nunca era
      // passado como parametro de navegacao (o player le nextEp so do
      // param, nao calcula sozinho a partir do seriesId).
      let nextEpisodeParam;
      try {
        const { data: allEps } = await api.get(`/series/${seriesId}/episodes`);
        const sorted = (allEps || []).sort((a, b) =>
          a.season_number !== b.season_number
            ? a.season_number - b.season_number
            : a.episode_number - b.episode_number
        );
        const idx = sorted.findIndex(e => e.id === ep.id);
        const rawNext = idx >= 0 && idx + 1 < sorted.length ? sorted[idx + 1] : null;
        const nextEp = rawNext && (rawNext.file_dubbing || rawNext.file_subtitled || rawNext.file_cinema || rawNext.file_color || rawNext.file_bw) ? rawNext : null;
        if (nextEp) {
          nextEpisodeParam = JSON.stringify({
            id: nextEp.id,
            title: nextEp.title || `Episódio ${nextEp.episode_number}`,
            episode_number: nextEp.episode_number,
            season_number: nextEp.season_number,
            thumbnail_url: nextEp.thumbnail_url || null,
            file_dubbing: nextEp.file_dubbing || null,
            file_subtitled: nextEp.file_subtitled || null,
            file_cinema: nextEp.file_cinema || null,
            file_color: nextEp.file_color || null,
            file_bw: nextEp.file_bw || null,
            subtitle_pt: nextEp.subtitle_pt || null,
            subtitle_en: nextEp.subtitle_en || null,
            subtitle_es: nextEp.subtitle_es || null,
          });
        }
      } catch {}

      const playerParams = {
        url,
        title: `${item.title || ''} · T${ep.season_number}E${String(ep.episode_number).padStart(2, '0')}${ep.title ? ` · ${ep.title}` : ''}`,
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
        subtitles: JSON.stringify({
          pt: ep.subtitle_pt || null,
          en: ep.subtitle_en || null,
          es: ep.subtitle_es || null,
        }),
        seriesId: String(seriesId),
      };
      if (item.progress > 5) playerParams.startAt = String(Math.floor(item.progress));
      if (nextEpisodeParam) playerParams.nextEpisode = nextEpisodeParam;
      router.push({ pathname: '/player', params: playerParams });
    } catch {}
    setPressing(false);
  };

  return (
    <TouchableOpacity onPress={handlePress} onLongPress={() => onRemove(item)} style={styles.continueCard} activeOpacity={0.75} disabled={pressing}>
      <View style={{ width: W, height: H }}>
        {item.poster_url ? (
          <CachedImage source={{ uri: item.poster_url }} style={{ width: W, height: H, borderRadius: 6, opacity: pressing ? 0.5 : 1 }} resizeMode="cover" />
        ) : (
          <View style={[styles.continuePlaceholder, { width: W, height: H }]} />
        )}
        <View style={styles.continueShade} pointerEvents="none">
          <Text numberOfLines={1} style={styles.continueTitle}>
            {item.title || 'Sem título'}{item.episode_number ? ` · T${item.season_number}E${String(item.episode_number).padStart(2, '0')}` : ''}
          </Text>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${progress * 100}%` }]} />
          </View>
        </View>
        <TouchableOpacity style={styles.continueRemove} onPress={() => onRemove(item)} hitSlop={10} accessibilityLabel="Tirar do Continuar assistindo">
          <Ionicons name="close" size={15} color="#fff" />
        </TouchableOpacity>
        {pressing && (
          <View style={[StyleSheet.absoluteFill, { justifyContent: 'center', alignItems: 'center', borderRadius: 6 }]}>
            <ActivityIndicator size="small" color="#C81D2C" />
          </View>
        )}
      </View>
    </TouchableOpacity>
  );
}

export default function HomeScreen() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const router = useRouter();
  const { activeProfile } = useProfile();
  const [featured, setFeatured] = useState([]);
  const [movies, setMovies] = useState([]);
  const [series, setSeries] = useState([]);
  const [continueItems, setContinueItems] = useState([]);
  const [popular, setPopular] = useState([]);
  const [collections, setCollections] = useState([]);
  const [recentEpisodes, setRecentEpisodes] = useState([]);
  const [released, setReleased] = useState([]);
  const [recommended, setRecommended] = useState([]);
  const [top10, setTop10] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchHistory = useCallback(async () => {
    // Sem perfil ativo nunca buscar — evita misturar histórico de perfis diferentes
    if (!activeProfile?.id) {
      setContinueItems([]);
      return;
    }
    try {
      const hRes = await api.get(`/history?limit=10&iptv=1&profile_id=${activeProfile.id}`);
      const history = Array.isArray(hRes.data) ? hRes.data : [];
      const filtered = history.filter(h => !h.completed && h.progress > 0 && h.title);
      setContinueItems(onePerTitle(filtered));
    } catch {}
  }, [activeProfile?.id]);

  const removeContinue = useCallback(async (item) => {
    const ok = await confirmDialog({
      title: 'Tirar de "Continuar assistindo"?',
      message: `"${item.title}" some desta lista. Você pode voltar a assistir quando quiser.`,
      confirmText: 'Tirar',
      icon: 'eye-off-outline',
    });
    if (!ok) return;
    try {
      await api.delete(`/history/${item.id}`);
      // Em série o servidor tira todos os episódios pela metade, então a tela também
      setContinueItems(list => list.filter(o => o.id !== item.id && !(item.content_type === 'episode' && item.series_id && o.series_id === item.series_id)));
    } catch {
      Alert.alert('Continuar assistindo', 'Não foi possível remover. Tente de novo.');
    }
  }, []);

  const loadHome = useCallback(() => {
    // fora do Promise.all pra não atrasar a Home
    api.get('/recommendations/top10').then(r => setTop10(Array.isArray(r.data) ? r.data : [])).catch(() => {});
    return Promise.all([
      api.get('/featured').catch(() => ({ data: [] })),
      api.get('/movies?limit=20').catch(() => ({ data: [] })),
      api.get('/series?limit=20').catch(() => ({ data: [] })),
      api.get('/movies/section/popular').catch(() => ({ data: [] })),
      api.get('/series/section/popular').catch(() => ({ data: [] })),
      api.get('/collections').catch(() => ({ data: [] })),
      api.get('/episodes/section/recent?limit=20').catch(() => ({ data: [] })),
      api.get('/movies/section/released').catch(() => ({ data: [] })),
      api.get('/series/section/released').catch(() => ({ data: [] })),
    ]).then(([fRes, mRes, sRes, popMoviesRes, popSeriesRes, colRes, recentEpRes, relMRes, relSRes]) => {
      const relM = (Array.isArray(relMRes.data) ? relMRes.data : []).map(x => ({ ...x, content_type: 'movie' }));
      const relS = (Array.isArray(relSRes.data) ? relSRes.data : []).map(x => ({ ...x, content_type: 'series' }));
      setReleased([...relM, ...relS].sort((a, b) => String(b.release_date).localeCompare(String(a.release_date))).slice(0, 20));
      setFeatured(Array.isArray(fRes.data) ? fRes.data : []);
      setMovies(Array.isArray(mRes.data) ? mRes.data : (mRes.data?.data ?? []));
      setSeries(Array.isArray(sRes.data) ? sRes.data : (sRes.data?.data ?? []));
      const popM = Array.isArray(popMoviesRes.data) ? popMoviesRes.data : [];
      const popS = Array.isArray(popSeriesRes.data) ? popSeriesRes.data : [];
      const merged = [...popM, ...popS].sort((a, b) => (b.views || 0) - (a.views || 0)).slice(0, 20);
      setPopular(merged);
      setCollections(Array.isArray(colRes.data) ? colRes.data : []);
      setRecentEpisodes(Array.isArray(recentEpRes.data) ? recentEpRes.data : []);
    }).finally(() => setLoading(false));
  }, []);

  useEffect(() => { loadHome(); }, [loadHome]);

  // Atualização automática: consulta a versão do conteúdo a cada 45s e ao voltar
  // pro app; se mudou (filme novo, banner trocado), recarrega a Home sozinha.
  useEffect(() => {
    let last = null;
    const check = async () => {
      try {
        const { data } = await api.get('/content-version');
        if (last !== null && data?.v !== last) { loadHome(); fetchRecommended?.(); }
        last = data?.v;
      } catch {}
    };
    check();
    const t = setInterval(check, 45000);
    const sub = AppState.addEventListener('change', st => { if (st === 'active') check(); });
    return () => { clearInterval(t); sub.remove(); };
  }, [loadHome]);

  // Convites do "Assistir juntos": checa ao abrir/voltar pra Home
  useFocusEffect(useCallback(() => {
    let alive = true;
    api.get('/together/invites').then(({ data }) => {
      const inv = alive && Array.isArray(data) ? data[0] : null;
      if (!inv) return;
      Alert.alert(`${inv.from} chamou você`, `Assistir "${inv.title}" juntos?`, [
        { text: 'Agora não', style: 'cancel', onPress: () => api.delete(`/together/invites/${inv.code}`).catch(() => {}) },
        { text: 'Entrar', onPress: () => { api.delete(`/together/invites/${inv.code}`).catch(() => {}); router.push({ pathname: '/juntos', params: { code: inv.code } }); } },
      ]);
    }).catch(() => {});
    return () => { alive = false; };
  }, []));

  // Recomendados: afinidade por gênero calculada no backend a partir do
  // histórico do perfil (vazio se o perfil ainda não assistiu nada).
  const fetchRecommended = useCallback(async () => {
    if (!activeProfile?.id) { setRecommended([]); return; }
    try {
      const r = await api.get(`/recommendations?profile_id=${activeProfile.id}&limit=20`);
      setRecommended(Array.isArray(r.data) ? r.data : []);
    } catch { setRecommended([]); }
  }, [activeProfile?.id]);

  useEffect(() => { fetchRecommended(); }, [fetchRecommended]);

  // Re-busca histórico quando perfil muda (mesmo que a aba já esteja focada)
  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  // Re-busca histórico ao ganhar foco (ao voltar do player)
  useFocusEffect(useCallback(() => {
    fetchHistory();
  }, [fetchHistory]));

  if (loading) {
    return (
      <View style={styles.loader}>
        <ActivityIndicator size="large" color="#C81D2C" />
      </View>
    );
  }

  const hero = featured[0] || movies[0];
  const isEmpty = !featured.length && !movies.length && !series.length;

  return (
    <ScrollView
      style={styles.container}
      showsVerticalScrollIndicator={false}
      contentInsetAdjustmentBehavior="never"
    >
      <View style={[styles.top, { paddingTop: insets.top + 10 }]}>
        <Text style={styles.brand}>FLIX<Text style={{ color: '#FF7A85' }}>HOME</Text></Text>
        <SurpriseSheet compact />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {[['Tudo', null], ['Filmes', '/(tabs)/filmes'], ['Séries', '/(tabs)/series'], ['Cronologias', '/cronologia']].map(([label, to]) => (
          <TouchableOpacity key={label} accessibilityRole="button" style={[styles.chip, !to && styles.chipOn]} onPress={() => to && router.push(to)}>
            <Text style={[styles.chipTxt, !to && styles.chipTxtOn]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      {hero && <HeroBanner items={featured.length ? featured : movies} />}

      <View style={styles.rows}>
        <ArrivedNotice />

        {continueItems.length > 0 && (
          <View style={styles.continueSection}>
            <Text style={styles.sectionTitle}>Continuar Assistindo</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.continueRow}>
              {continueItems.map(item => (
                <ContinueCard key={`${item.content_type}-${item.content_id}`} item={item} onRemove={removeContinue} />
              ))}
            </ScrollView>
          </View>
        )}

        <Top10Row items={top10} />
        <AdBanner order={0} />

        {released.length > 0 && (
          <ContentRow title="Recém lançados" items={released} type="mixed" />
        )}
        <AdBanner order={1} />

        <ContentRow title="Filmes" items={movies} type="movie" />
        <AdBanner order={2} />
        <ContentRow title="Séries" items={series} type="series" />
        <AdBanner order={3} />

        {recentEpisodes.length > 0 && (
          <View style={styles.continueSection}>
            <Text style={styles.sectionTitle}>Episódios Adicionados Recentemente</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.collectionsRow}>
              {recentEpisodes.map(ep => (
                <TouchableOpacity
                  key={ep.id}
                  style={styles.recentEpCard}
                  activeOpacity={0.8}
                  onPress={() => router.push(`/serie/${ep.series_id}`)}
                >
                  <View style={{ width: 150, height: 90 }}>
                    {ep.poster_url ? (
                      <CachedImage source={{ uri: ep.poster_url }} style={styles.recentEpThumb} resizeMode="cover" />
                    ) : (
                      <View style={[styles.recentEpThumb, styles.collectionCoverPlaceholder]} />
                    )}
                    <View style={styles.recentEpBadge}>
                      <Text style={styles.recentEpBadgeText}>T{ep.season_number}E{String(ep.episode_number).padStart(2, '0')}</Text>
                    </View>
                  </View>
                  <Text style={styles.collectionTitle} numberOfLines={1}>{ep.series_title}</Text>
                  {ep.title ? <Text style={styles.recentEpSub} numberOfLines={1}>{ep.title}</Text> : null}
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        )}

        <AdBanner order={4} />

        {recommended.length > 0 && (
          <ContentRow title="Recomendados pra você" items={recommended} type="mixed" />
        )}
        <AdBanner order={5} />

        {popular.length > 0 && (
          <ContentRow title="Mais Assistidos" items={popular} type="mixed" />
        )}
        <AdBanner order={6} />

        {collections.length > 0 && (
          <View style={styles.continueSection}>
            <Text style={styles.sectionTitle}>Cronologias</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.collectionsRow}>
              {collections.map(c => (
                <TouchableOpacity
                  key={c.id}
                  style={styles.collectionCard}
                  activeOpacity={0.8}
                  onPress={() => router.push(`/cronologia/${c.slug}`)}
                >
                  {c.cover_url ? (
                    <CachedImage source={{ uri: c.cover_url }} style={styles.collectionCover} resizeMode="cover" />
                  ) : (
                    <View style={[styles.collectionCover, styles.collectionCoverPlaceholder]}>
                      <Text style={styles.collectionCoverText}>{c.name?.[0]}</Text>
                    </View>
                  )}
                  <Text style={styles.collectionTitle} numberOfLines={1}>{c.name}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        )}

        <AdBanner order={7} />

        {isEmpty && (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>Nenhum conteúdo disponível</Text>
            <Text style={styles.emptyDesc}>Adicione filmes e séries pelo painel admin.</Text>
          </View>
        )}

      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0F0E11' },
  loader: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#0F0E11' },
  rows: { paddingBottom: 32 },
  continueSection: { marginBottom: 28 },
  sectionTitle: {
    fontSize: 17, fontWeight: '700', color: '#fff',
    paddingHorizontal: 16, marginBottom: 12,
  },
  continueRow: { paddingHorizontal: 16, gap: 10 },
  continueCard: { marginRight: 0 },
  continueRemove: { position: 'absolute', top: 4, right: 4, zIndex: 2, width: 24, height: 24, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.75)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)', alignItems: 'center', justifyContent: 'center' },
  collectionsRow: { paddingHorizontal: 16, gap: 12 },
  collectionCard: { width: 150 },
  collectionCover: { width: 150, height: 90, borderRadius: 8, backgroundColor: '#1C1A20' },
  collectionCoverPlaceholder: { justifyContent: 'center', alignItems: 'center' },
  collectionCoverText: { color: '#444', fontSize: 24, fontWeight: '700' },
  collectionTitle: { color: '#ccc', fontSize: 12.5, fontWeight: '600', marginTop: 6 },
  recentEpCard: { width: 150 },
  recentEpThumb: { width: 150, height: 90, borderRadius: 8, backgroundColor: '#1C1A20' },
  recentEpBadge: {
    position: 'absolute', bottom: 6, right: 6, backgroundColor: 'rgba(0,0,0,0.75)',
    borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2,
  },
  recentEpBadgeText: { color: '#fff', fontSize: 10, fontWeight: '700' },
  recentEpSub: { color: '#666', fontSize: 11, marginTop: 1 },
  continuePlaceholder: { borderRadius: 6, backgroundColor: '#1C1A20' },
  progressTrack: { height: 3, backgroundColor: 'rgba(255,255,255,0.3)', borderRadius: 2, marginTop: 5, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: '#C81D2C', borderRadius: 1.5 },
  continueTitle: { color: '#fff', fontSize: 12, fontWeight: '800' },
  continueEp: { color: '#666', fontSize: 10, marginTop: 1 },
  empty: { alignItems: 'center', paddingTop: 60, paddingHorizontal: 32 },
  emptyTitle: { color: '#555', fontSize: 16, fontWeight: '600', marginBottom: 8 },
  emptyDesc: { color: '#39353F', fontSize: 14, textAlign: 'center' },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingBottom: 12 },
  brand: { color: '#fff', fontSize: 19, fontWeight: '900' },
  chips: { paddingHorizontal: 16, gap: 8, paddingBottom: 14 },
  chip: { height: 34, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: '#39353F', justifyContent: 'center' },
  chipOn: { backgroundColor: '#fff', borderColor: '#fff' },
  chipTxt: { color: '#E5E5E5', fontSize: 13, fontWeight: '600' },
  chipTxtOn: { color: '#111' },
  continueShade: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 8, backgroundColor: 'rgba(0,0,0,0.55)' },
});
