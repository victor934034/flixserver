import { useEffect, useState, useCallback } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  Image, ActivityIndicator, TextInput, Alert, RefreshControl,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import api from '../lib/api';

const _channelCache = {};

export default function IptvChannelsScreen() {
  const { category_id, category_name } = useLocalSearchParams();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const cached = _channelCache[category_id];

  const [channels,    setChannels]    = useState(cached || []);
  const [loading,     setLoading]     = useState(!cached);
  const [refreshing,  setRefreshing]  = useState(false);
  const [error,       setError]       = useState(null);
  const [search,      setSearch]      = useState('');
  const [loadingPlay, setLoadingPlay] = useState(null);

  const fetchChannels = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const { data } = await api.get('/iptv/streams', { params: { category_id } });
      const list = Array.isArray(data) ? data : [];
      _channelCache[category_id] = list;
      setChannels(list);
    } catch (e) {
      setError(e.response?.data?.error || 'Erro ao carregar canais');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [category_id]);

  useEffect(() => {
    if (!cached) fetchChannels(false);
  }, []);

  async function openChannel(item) {
    setLoadingPlay(item.stream_id);
    try {
      const { data } = await api.get(`/iptv/stream-url/${item.stream_id}`, { params: { fmt: 'm3u8' } });
      router.push({
        pathname: '/iptv-player',
        params: { url: data.url, urlTs: data.url.replace('.m3u8', '.ts'), name: item.name, logo: item.stream_icon || '' },
      });
    } catch {
      Alert.alert('Erro', 'Não foi possível abrir o canal.');
    } finally {
      setLoadingPlay(null);
    }
  }

  const filtered = search.trim()
    ? channels.filter(c => c.name?.toLowerCase().includes(search.toLowerCase()))
    : channels;

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.back}>
          <Ionicons name="chevron-back" size={22} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>{category_name}</Text>
        {channels.length > 0 && (
          <Text style={styles.count}>{channels.length} {channels.length === 1 ? 'canal' : 'canais'}</Text>
        )}
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#C81D2C" />
          <Text style={styles.loadingText}>Carregando canais…</Text>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={() => fetchChannels(false)}>
            <Text style={styles.retryText}>Tentar novamente</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <>
          <TextInput
            style={styles.search}
            placeholder="Buscar canal"
            placeholderTextColor="#444"
            value={search}
            onChangeText={setSearch}
          />
          <FlatList
            data={filtered}
            keyExtractor={item => String(item.stream_id)}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => fetchChannels(true)}
                tintColor="#C81D2C"
                colors={['#C81D2C']}
              />
            }
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.row}
                activeOpacity={0.7}
                onPress={() => openChannel(item)}
                disabled={loadingPlay === item.stream_id}
              >
                <View style={styles.logo}>
                  {item.stream_icon
                    ? <Image source={{ uri: item.stream_icon }} style={styles.logoImg} resizeMode="contain" />
                    : <Ionicons name="tv-outline" size={22} color="#8B8691" />}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.name} numberOfLines={2}>{item.name}</Text>
                  <Text style={styles.live}>Ao vivo</Text>
                </View>
                {loadingPlay === item.stream_id
                  ? <ActivityIndicator size="small" color="#C81D2C" />
                  : <View style={styles.dot} />
                }
              </TouchableOpacity>
            )}
            ListEmptyComponent={
              <Text style={styles.empty}>Nenhum canal encontrado</Text>
            }
          />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container:   { flex: 1, backgroundColor: '#0F0E11' },
  center:      { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 },
  back: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#1C1A20', alignItems: 'center', justifyContent: 'center' },
  headerTitle: { flex: 1, color: '#fff', fontSize: 20, fontWeight: '800' },
  count: { color: '#8B8691', fontSize: 12.5 },
  loadingText: { color: '#555', fontSize: 14 },
  errorText:   { color: '#f44336', fontSize: 14, textAlign: 'center', paddingHorizontal: 24 },
  retryBtn:    { backgroundColor: '#C81D2C', paddingHorizontal: 20, paddingVertical: 10, borderRadius: 999 },
  retryText:   { color: '#fff', fontWeight: '700', fontSize: 13 },
  search: { height: 48, backgroundColor: '#1C1A20', color: '#fff', paddingHorizontal: 14, marginHorizontal: 16, marginBottom: 8, borderRadius: 12, borderWidth: 1, borderColor: '#39353F', fontSize: 15 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 7, gap: 12 },
  logo: { width: 112, height: 64, borderRadius: 10, backgroundColor: '#222027', alignItems: 'center', justifyContent: 'center' },
  name: { color: '#fff', fontSize: 13.5, fontWeight: '800' },
  empty:       { color: '#39353F', fontSize: 14, textAlign: 'center', marginTop: 40 },
  logoImg: { width: 84, height: 46 },
  live: { color: '#8B8691', fontSize: 12, marginTop: 3 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#FF7A85' },
});
