import { useEffect, useState, useCallback } from 'react';
import { View, Text, FlatList, StyleSheet, ActivityIndicator, useWindowDimensions, TouchableOpacity, Modal, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import MovieCard from '../../components/MovieCard';
import api from '../../lib/api';
import FilterBar, { sortQuery } from '../../components/FilterBar';
import { presetQuery } from '../../lib/datePresets';
import { useIptvVod } from '../../lib/iptvVod';
import SourceChips from '../../components/SourceChips';

export default function FilmesScreen() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const GAP = 8;
  const PAD = 12;
  const cardW = (width - PAD * 2 - GAP * 2) / 3;
  const [movies, setMovies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [genres, setGenres] = useState([]);
  const [selectedGenre, setSelectedGenre] = useState(null);
  const [genreModal, setGenreModal] = useState(false);
  const [datePreset, setDatePreset] = useState('');
  const [minRating, setMinRating] = useState(0);
  const [sortKey, setSortKey] = useState('recent');
  const [onlyIptv, setOnlyIptv] = useState(false);
  // os filtros são do nosso catálogo: com eles ligados o IPTV sai da lista
  const unfiltered = !selectedGenre && !datePreset && !(minRating > 0) && sortKey === 'recent';
  const iptv = useIptvVod('movies', { enabled: unfiltered });
  const showIptvOnly = onlyIptv && iptv.available;
  const shown = showIptvOnly ? iptv.items
    : (!hasMore && iptv.available ? [...movies, ...iptv.items] : movies);

  useEffect(() => {
    api.get('/genres').then(r => setGenres(Array.isArray(r.data) ? r.data : [])).catch(() => {});
  }, []);

  useEffect(() => { load(1, true); }, [selectedGenre, datePreset, minRating, sortKey]);

  const load = async (p, reset = false) => {
    if (reset) setLoading(true); else setLoadingMore(true);
    try {
      let url = `/movies?page=${p}&limit=21`;
      if (selectedGenre) url += `&genre=${encodeURIComponent(selectedGenre)}`;
      url += presetQuery(datePreset);
      if (minRating > 0) url += `&min_rating=${minRating}`;
      url += sortQuery(sortKey);
      if (!sortKey || sortKey === 'recent') { if (datePreset) url += '&sort=release_date'; }
      const res = await api.get(url);
      const data = Array.isArray(res.data) ? res.data : (res.data.data ?? res.data.items ?? []);
      setMovies(prev => reset ? data : [...prev, ...data]);
      setHasMore(data.length === 21);
      setPage(p);
    } catch {}
    setLoading(false);
    setLoadingMore(false);
  };

  const loadMore = () => {
    if (!hasMore || loadingMore) return;
    load(page + 1);
  };

  const selectGenre = (g) => { setSelectedGenre(g); setGenreModal(false); };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <FilterBar kind="movies" title="Filmes" minRating={minRating} onMinRating={setMinRating} sortKey={sortKey} onSort={setSortKey} genres={genres} genre={selectedGenre} onGenre={setSelectedGenre} dateKey={datePreset} onDate={setDatePreset} />

      {iptv.available && <SourceChips onlyIptv={onlyIptv} onChange={setOnlyIptv} />}

      {loading ? (
        <View style={styles.loader}><ActivityIndicator size="large" color="#E50914" /></View>
      ) : shown.length === 0 ? (
        <View style={styles.loader}><Text style={{ color: '#444', fontSize: 14 }}>Nenhum filme{selectedGenre ? ` em "${selectedGenre}"` : ''}</Text></View>
      ) : (
        <FlatList
          key={showIptvOnly ? 'iptv' : 'all'}
          data={shown}
          keyExtractor={item => (item.iptv ? `iptv-${item.id}` : String(item.id))}
          numColumns={3}
          renderItem={({ item }) => <MovieCard item={item} type="movie" cardWidth={cardW} />}
          contentContainerStyle={styles.grid}
          columnWrapperStyle={{ gap: GAP }}
          ItemSeparatorComponent={() => <View style={{ height: GAP }} />}
          onEndReached={() => { if (!showIptvOnly && hasMore) loadMore(); else iptv.loadMore(); }}
          onEndReachedThreshold={0.4}
          showsVerticalScrollIndicator={false}
          ListFooterComponent={loadingMore || (iptv.loading && (showIptvOnly || !hasMore)) ? <ActivityIndicator color="#E50914" style={{ padding: 16 }} /> : null}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0a0a0a' },
  headerRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingBottom: 12, gap: 10,
  },
  header: { fontSize: 24, fontWeight: '700', color: '#fff' },
  loader: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  genreDropBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    maxWidth: 170,
    paddingHorizontal: 14, paddingVertical: 8,
    borderRadius: 20, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)',
    backgroundColor: 'rgba(255,255,255,0.07)',
  },
  genreDropTxt: { color: '#fff', fontSize: 12.5, fontWeight: '700', flexShrink: 1 },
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
  grid: { paddingHorizontal: 12, paddingBottom: 16 },
});
