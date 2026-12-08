import { useEffect, useState, useCallback } from 'react';
import { useFocusEffect } from 'expo-router';
import {
  View, Text, FlatList, StyleSheet, TouchableOpacity,
  Image, ActivityIndicator,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import api from '../lib/api';

export default function HistoricoScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchHistory = useCallback(() => {
    setLoading(true);
    api.get('/history?limit=50&iptv=1')
      .then(r => setItems(Array.isArray(r.data) ? r.data : []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useFocusEffect(fetchHistory);

  const navigate = (item) => {
    if (item.iptv && !item.series_id) {
      router.push({ pathname: '/iptv-titulo', params: { kind: item.iptv_kind === 'series' ? 'series' : 'movies', id: String(item.iptv_id) } });
      return;
    }
    const route = item.content_type === 'movie'
      ? `/filme/${item.content_id}`
      : `/serie/${item.series_id || item.content_id}`;
    router.push(route);
  };

  const fmtTime = (secs) => {
    const m = Math.floor((secs || 0) / 60);
    const h = Math.floor(m / 60);
    if (h > 0) return `faltam ${h} h ${m % 60} min`;
    return `faltam ${m} min`;
  };

  const dayLabel = (iso) => {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return null;
    const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((day(new Date()) - day(d)) / 86400000);
    if (diff <= 0) return 'Hoje';
    if (diff === 1) return 'Ontem';
    if (diff < 7) return ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'][d.getDay()];
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.topBar}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={22} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.header}>Histórico</Text>
      </View>

      {loading ? (
        <View style={styles.loader}><ActivityIndicator size="large" color="#C81D2C" /></View>
      ) : items.length === 0 ? (
        <View style={styles.empty}>
          <Ionicons name="time-outline" size={52} color="#26232B" />
          <Text style={styles.emptyText}>Nenhum conteúdo assistido ainda</Text>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={item => `${item.content_type}-${item.content_id}`}
          renderItem={({ item }) => {
            const pct = item.duration > 0 ? Math.min(item.progress / item.duration, 1) : 0;
            const remaining = item.duration - item.progress;
            const sub = [
              dayLabel(item.last_watched),
              item.episode_number ? `T${item.season_number}E${String(item.episode_number).padStart(2, '0')}` : null,
              item.completed ? 'Concluído' : item.duration > 0 ? fmtTime(remaining) : null,
            ].filter(Boolean).join(' · ');
            return (
              <TouchableOpacity style={styles.item} onPress={() => navigate(item)} activeOpacity={0.7}>
                <View style={styles.thumb}>
                  {item.poster_url ? <Image source={{ uri: item.poster_url }} style={styles.thumbImg} resizeMode="cover" /> : null}
                </View>
                <View style={styles.info}>
                  <Text style={styles.itemTitle} numberOfLines={1}>{item.title}</Text>
                  <Text style={styles.itemSub} numberOfLines={1}>{sub}</Text>
                  {(item.completed || item.duration > 0) && (
                    <View style={styles.progressTrack}>
                      <View style={[styles.progressFill, { width: `${item.completed ? 100 : pct * 100}%` }]} />
                    </View>
                  )}
                </View>
                <Ionicons name="play" size={16} color="#fff" />
              </TouchableOpacity>
            );
          }}
          contentContainerStyle={{ paddingBottom: 32 }}
          showsVerticalScrollIndicator={false}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0F0E11' },
  topBar: {
    flexDirection: 'row', alignItems: 'center',
    gap: 8, paddingHorizontal: 16, paddingBottom: 8,
  },
  backBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#1C1A20', alignItems: 'center', justifyContent: 'center' },
  header: { fontSize: 20, fontWeight: '700', color: '#fff', marginLeft: 4 },
  loader: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  emptyText: { color: '#444', fontSize: 15 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 7, paddingHorizontal: 16 },
  thumb: { width: 112, height: 64, borderRadius: 10, overflow: 'hidden', backgroundColor: '#222027' },
  thumbImg: { width: '100%', height: '100%' },
  info: { flex: 1 },
  itemTitle: { color: '#fff', fontSize: 13.5, fontWeight: '800' },
  itemSub: { color: '#8B8691', fontSize: 12, marginTop: 2 },
  progressTrack: { height: 3, backgroundColor: '#39353F', borderRadius: 1.5, marginTop: 7 },
  progressFill: { height: '100%', backgroundColor: '#C81D2C', borderRadius: 1.5 },
});
