// Telas de Filmes e de Séries
import { useEffect, useState } from 'react';
import { View, Text, TextInput, FlatList, StyleSheet, ActivityIndicator, TouchableOpacity, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import MovieCard from './MovieCard';
import FilterBar from './FilterBar';
import SourceChips from './SourceChips';
import api from '../lib/api';
import { useCatalog } from '../lib/catalog';

const GAP = 8;
const PAD = 12;

export default function CatalogScreen({ kind, title, searchHint, emptyText }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const cardW = (width - PAD * 2 - GAP * 2) / 3;
  const [genres, setGenres] = useState([]);
  const [genre, setGenre] = useState(null);
  const [datePreset, setDatePreset] = useState('');
  const [minRating, setMinRating] = useState(0);
  const [sortKey, setSortKey] = useState('recent');
  const [search, setSearch] = useState('');
  const [onlyIptv, setOnlyIptv] = useState(false);
  const list = useCatalog(kind, { genre, datePreset, minRating, sortKey }, search, onlyIptv);
  const { items, loading, loadingMore, available, error } = list;

  useEffect(() => {
    api.get('/genres').then(r => setGenres(Array.isArray(r.data) ? r.data : [])).catch(() => {});
  }, []);

  const type = kind === 'movies' ? 'movie' : 'series';

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <FilterBar kind={kind} title={title} countPath={available ? `/iptv/vod/browse/${kind}` : `/${kind}`}
        countExtra={available && onlyIptv ? '&source=iptv' : ''}
        minRating={minRating} onMinRating={setMinRating} sortKey={sortKey} onSort={setSortKey}
        genres={genres} genre={genre} onGenre={setGenre} dateKey={datePreset} onDate={setDatePreset} />

      <View style={styles.searchBox}>
        <Ionicons name="search" size={18} color="#888" />
        <TextInput style={styles.searchInput} placeholder={searchHint} placeholderTextColor="#666"
          value={search} onChangeText={setSearch} returnKeyType="search" autoCapitalize="none" />
        {search ? (
          <TouchableOpacity onPress={() => setSearch('')} hitSlop={10} accessibilityLabel="Limpar busca">
            <Ionicons name="close-circle" size={18} color="#888" />
          </TouchableOpacity>
        ) : null}
      </View>

      {(available || onlyIptv) && <SourceChips onlyIptv={onlyIptv} onChange={setOnlyIptv} />}

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#C81D2C" />
        </View>
      ) : items.length === 0 ? (
        <View style={styles.center}>
          <Text style={styles.empty}>{error ? 'Não foi possível carregar.' : emptyText}</Text>
          {error ? <TouchableOpacity style={styles.retry} onPress={list.reload}><Text style={styles.retryText}>Tentar de novo</Text></TouchableOpacity> : null}
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={item => (item.iptv ? `iptv-${item.id}` : String(item.id))}
          numColumns={3}
          renderItem={({ item }) => <MovieCard item={item} type={type} cardWidth={cardW} />}
          contentContainerStyle={styles.grid}
          columnWrapperStyle={{ gap: GAP }}
          ItemSeparatorComponent={() => <View style={{ height: GAP }} />}
          onEndReached={list.loadMore}
          onEndReachedThreshold={0.6}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          ListFooterComponent={loadingMore ? <ActivityIndicator color="#C81D2C" style={{ padding: 16 }} /> : null}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0F0E11' },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: PAD, marginBottom: 10, height: 46, borderRadius: 12, backgroundColor: '#18161B', borderWidth: 1, borderColor: '#2D2A33', paddingHorizontal: 12 },
  searchInput: { flex: 1, color: '#fff', fontSize: 15, padding: 0 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 14, padding: 24 },
  empty: { color: '#777', fontSize: 14, textAlign: 'center' },
  retry: { backgroundColor: '#C81D2C', borderRadius: 10, paddingHorizontal: 22, paddingVertical: 12 },
  retryText: { color: '#fff', fontWeight: '700' },
  grid: { paddingHorizontal: PAD, paddingBottom: 16 },
});
