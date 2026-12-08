import { useEffect, useState } from 'react';
import { View, Text, FlatList, StyleSheet, ActivityIndicator, Image, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import api from '../../lib/api';

export default function CronologiasScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [collections, setCollections] = useState(null);

  useEffect(() => {
    api.get('/collections').then(r => setCollections(r.data || [])).catch(() => setCollections([]));
  }, []);

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={22} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Cronologias</Text>
      </View>

      {collections === null ? (
        <View style={styles.loader}><ActivityIndicator size="large" color="#C81D2C" /></View>
      ) : collections.length === 0 ? (
        <View style={styles.loader}><Text style={styles.emptyText}>Nenhuma cronologia disponível ainda</Text></View>
      ) : (
        <FlatList
          data={collections}
          keyExtractor={item => item.id}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => (
            <TouchableOpacity style={styles.card} onPress={() => router.push(`/cronologia/${item.slug}`)} activeOpacity={0.85}>
              {item.cover_url ? <Image source={{ uri: item.cover_url }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
              <View style={styles.cardInfo}>
                <Text style={styles.cardTitle} numberOfLines={2}>{item.name}</Text>
                {item.description ? <Text style={styles.cardDesc} numberOfLines={2}>{item.description}</Text> : null}
              </View>
            </TouchableOpacity>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0F0E11' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 14 },
  backBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#1C1A20', alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 20, fontWeight: '700', color: '#fff' },
  loader: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyText: { color: '#555', fontSize: 14 },
  list: { paddingHorizontal: 16, paddingBottom: 32, gap: 14 },
  card: { height: 200, borderRadius: 16, overflow: 'hidden', backgroundColor: '#222027', justifyContent: 'flex-end' },
  cardInfo: { padding: 14, backgroundColor: 'rgba(0,0,0,0.45)' },
  cardTitle: { color: '#fff', fontSize: 28, fontWeight: '900' },
  cardDesc: { color: 'rgba(255,255,255,0.85)', fontSize: 12.5, marginTop: 4 },
});
