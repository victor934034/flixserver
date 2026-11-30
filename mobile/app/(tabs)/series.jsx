import { useEffect, useState, useCallback } from 'react';
import {
  View, Text, FlatList, StyleSheet, ActivityIndicator, useWindowDimensions,
  TouchableOpacity, ScrollView, Modal,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import MovieCard from '../../components/MovieCard';
import api from '../../lib/api';
import FilterBar, { sortQuery } from '../../components/FilterBar';
import { presetQuery } from '../../lib/datePresets';
import { useIptvVod } from '../../lib/iptvVod';
import SourceChips from '../../components/SourceChips';

export default function SeriesScreen() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [series, setSeries] = useState([]);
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
  const iptv = useIptvVod('series', { enabled: unfiltered });
  const showIptvOnly = onlyIptv && iptv.available;
  const shown = showIptvOnly ? iptv.items
    : (!hasMore && iptv.available ? [...series, ...iptv.items] : series);

  const GAP = 8;
  const PAD = 12;
  const cardW = (width - PAD * 2 - GAP * 2) / 3;

  useEffect(() => {
    api.get('/genres').then(r => setGenres(Array.isArray(r.data) ? r.data : [])).catch(() => {});
  }, []);

  useEffect(() => { load(1); }, [selectedGenre, datePreset, minRating, sortKey]);

  const load = useCallback(async (pageNum = 1) => {
    if (pageNum === 1) setLoading(true); else setLoadingMore(true);
    try {
      let url = `/series?limit=21&page=${pageNum}`;
      if (selectedGenre) url += `&genre=${encodeURIComponent(selectedGenre)}`;
      url += presetQuery(datePreset);
      if (minRating > 0) url += `&min_rating=${minRating}`;
      url += sortQuery(sortKey);
      if (!sortKey || sortKey === 'recent') { if (datePreset) url += '&sort=release_date'; }
      const res = await api.get(url);
      const items = Array.isArray(res.data) ? res.data : (res.data.data ?? res.data.items ?? []);
      setSeries(prev => pageNum === 1 ? items : [...prev, ...items]);
      setHasMore(items.length === 21);
      setPage(pageNum);
    } catch {}
    if (pageNum === 1) setLoading(false); else setLoadingMore(false);
  }, [selectedGenre, datePreset, minRating, sortKey]);

  const loadMore = () => {
    if (loadingMore || !hasMore) return;
    load(page + 1);
  };

  const selectGenre = (g) => { setSelectedGenre(g); setGenreModal(false); };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <FilterBar kind="series" title="Séries" minRating={minRating} onMinRating={setMinRating} sortKey={sortKey} onSort={setSortKey} genres={genres} genre={selectedGenre} onGenre={setSelectedGenre} dateKey={datePreset} onDate={setDatePreset} />

      {iptv.available && <SourceChips onlyIptv={onlyIptv} onChange={setOnlyIptv} />}

      {loading ? (
        <View style={styles.loader}><ActivityIndicator size="large" color="#E50914" /></View>
      ) : shown.length === 0 ? (
        <View style={styles.loader}>
          <Text style={styles.emptyText}>Nenhuma série{selectedGenre ? ` em "${selectedGenre}"` : ''}</Text>
        </View>
      ) : (
        <FlatList
          key={showIptvOnly ? 'iptv' : 'all'}
          data={shown}
          keyExtractor={item => (item.iptv ? `iptv-${item.id}` : String(item.id))}
          numColumns={3}
          renderItem={({ item }) => <MovieCard item={item} type="series" cardWidth={cardW} />}
          contentContainerStyle={styles.grid}
          columnWrapperStyle={{ gap: GAP }}
          ItemSeparatorComponent={() => <View style={{ height: GAP }} />}
          showsVerticalScrollIndicator={false}
          onEndReached={() => { if (!showIptvOnly && hasMore) loadMore(); else iptv.loadMore(); }}
          onEndReachedThreshold={0.4}
          ListFooterComponent={loadingMore || (iptv.loading && (showIptvOnly || !hasMore)) ? <ActivityIndicator color="#E50914" style={{ marginVertical: 20 }} /> : null}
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
  emptyText: { color: '#555', fontSize: 15 },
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
