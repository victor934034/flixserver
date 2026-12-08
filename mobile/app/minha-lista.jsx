import { useState, useCallback } from 'react';
import {
  View, Text, FlatList, StyleSheet, TouchableOpacity,
  Image, ActivityIndicator, Alert, useWindowDimensions, TextInput,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import api from '../lib/api';

const H_PADDING = 16;
const GAP = 10;

// ID da linha na tabela watchlist (o `id` do item é o do filme/série)
const wid = (item) => item.watchlist_id || item.id;

export default function MinhaListaScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [removing, setRemoving] = useState(null);
  const [q, setQ] = useState('');
  const norm = t => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const shown = q.trim() ? items.filter(i => norm(i.title || i.name).includes(norm(q.trim()))) : items;

  const numColumns = width >= 900 ? 5 : width >= 600 ? 4 : 3;
  const cardWidth = (width - H_PADDING * 2 - GAP * (numColumns - 1)) / numColumns;

  const load = useCallback(async () => {
    try {
      const res = await api.get('/watchlist');
      setItems(Array.isArray(res.data) ? res.data : []);
    } catch {}
    setLoading(false);
  }, []);

  // Recarrega sempre que a tela ganha foco (ex.: voltou da página do filme)
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const navigate = (item) => {
    const route = item.iptv ? `/iptv-titulo?kind=${item.kind}&id=${item.id}`
      : item.content_type === 'movie' ? `/filme/${item.content_id}`
      : `/serie/${item.content_id}`;
    router.push(route);
  };

  const remove = (item) => {
    Alert.alert('Remover da lista', `Remover "${item.title || item.name}"?`, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Remover',
        style: 'destructive',
        onPress: async () => {
          const id = wid(item);
          setRemoving(id);
          try {
            await api.delete(`/watchlist/${id}`);
            setItems(prev => prev.filter(i => wid(i) !== id));
          } catch {
            Alert.alert('Erro', 'Não foi possível remover. Tente novamente.');
          }
          setRemoving(null);
        },
      },
    ]);
  };

  const renderItem = ({ item }) => {
    const title = item.title || item.name || 'Sem título';
    const isRemoving = removing === wid(item);

    return (
      <TouchableOpacity
        style={[styles.card, { width: cardWidth }]}
        onPress={() => navigate(item)}
        activeOpacity={0.7}
      >
        <View style={[styles.posterWrap, { height: cardWidth * 1.5 }]}>
          {item.poster_url ? (
            <Image source={{ uri: item.poster_url }} style={styles.poster} />
          ) : (
            <View style={[styles.poster, styles.posterPlaceholder]}>
              <Ionicons name="film-outline" size={28} color="#444" />
            </View>
          )}
          <TouchableOpacity
            style={styles.removeBtn}
            onPress={() => remove(item)}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            {isRemoving
              ? <ActivityIndicator size="small" color="#C81D2C" />
              : <Ionicons name="heart" size={18} color="#C81D2C" />}
          </TouchableOpacity>
          <View style={styles.nameShade}>
            <Text style={styles.title} numberOfLines={2}>{title}</Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={22} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Minha lista</Text>
        <Text style={styles.count}>{items.length} {items.length === 1 ? 'título' : 'títulos'}</Text>
      </View>
      {items.length > 0 && (
        <>
          <Text style={styles.label}>Buscar nos favoritos</Text>
          <View style={styles.searchBox}>
            <TextInput style={styles.searchInput} value={q} onChangeText={setQ} accessibilityLabel="Buscar nos favoritos" returnKeyType="search" autoCorrect={false} />
            {q ? <TouchableOpacity accessibilityLabel="Limpar" onPress={() => setQ('')}><Ionicons name="close-circle" size={18} color="#8B8691" /></TouchableOpacity> : null}
          </View>
        </>
      )}

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#C81D2C" />
        </View>
      ) : items.length === 0 ? (
        <View style={styles.center}>
          <Ionicons name="heart-outline" size={48} color="#39353F" />
          <Text style={styles.emptyText}>Sua lista está vazia</Text>
          <Text style={styles.emptyHint}>
            Adicione filmes e séries tocando em "Lista" na página deles
          </Text>
        </View>
      ) : (
        <FlatList
          key={`cols-${numColumns}`}
          data={shown}
          ListEmptyComponent={<Text style={styles.emptyText}>Nenhum favorito encontrado</Text>}
          numColumns={numColumns}
          keyExtractor={item => String(wid(item))}
          renderItem={renderItem}
          columnWrapperStyle={{ gap: GAP }}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0F0E11' },
  header: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 16, paddingBottom: 12, gap: 10,
  },
  backBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#1C1A20', alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 20, fontWeight: '700', color: '#fff' },
  count: { color: '#888', fontSize: 13, fontWeight: '600', marginLeft: 'auto' },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginBottom: 14, paddingHorizontal: 14, height: 48, borderRadius: 12, backgroundColor: '#1C1A20', borderWidth: 1, borderColor: '#39353F' },
  searchInput: { flex: 1, color: '#fff', fontSize: 14, padding: 0 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 32 },
  emptyText: { color: '#555', fontSize: 16, fontWeight: '600', marginTop: 16 },
  emptyHint: { color: '#39353F', fontSize: 13, textAlign: 'center', marginTop: 8, lineHeight: 20 },
  list: { paddingHorizontal: H_PADDING, paddingBottom: 40 },
  card: { marginBottom: 10 },
  posterWrap: {
    width: '100%', borderRadius: 12, overflow: 'hidden', backgroundColor: '#1C1A20',
  },
  poster: { width: '100%', height: '100%' },
  posterPlaceholder: { justifyContent: 'center', alignItems: 'center' },
  removeBtn: {
    position: 'absolute', top: 6, right: 6,
    width: 30, height: 30, borderRadius: 15,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center', alignItems: 'center',
  },
  title: { color: '#fff', fontSize: 12, fontWeight: '800', lineHeight: 15 },
  label: { color: '#8B8691', fontSize: 12.5, marginHorizontal: 16, marginBottom: 6 },
  nameShade: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 8, paddingVertical: 7, backgroundColor: 'rgba(0,0,0,0.55)' },
});
