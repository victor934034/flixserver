import { useEffect, useState } from 'react';
import { View, Text, FlatList, StyleSheet, ActivityIndicator, TouchableOpacity, Image } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import api from '../../lib/api';
import CountdownBanner from '../../components/CountdownBanner';
import { useWatched } from '../../lib/watched';

export default function CronologiaDetailScreen() {
  const { slug } = useLocalSearchParams();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [collection, setCollection] = useState(null);
  const [notFound, setNotFound] = useState(false);
  const watched = useWatched();

  useEffect(() => {
    api.get(`/collections/${slug}`)
      .then(r => setCollection(r.data))
      .catch(() => setNotFound(true));
  }, [slug]);

  if (notFound) {
    return (
      <View style={[styles.container, { paddingTop: insets.top }]}>
        <Header router={router} title="Cronologia" />
        <View style={styles.loader}><Text style={styles.emptyText}>Cronologia não encontrada</Text></View>
      </View>
    );
  }

  if (!collection) {
    return (
      <View style={[styles.container, { paddingTop: insets.top }]}>
        <Header router={router} title="Cronologia" />
        <View style={styles.loader}><ActivityIndicator size="large" color="#C81D2C" /></View>
      </View>
    );
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <Header router={router} title={collection.name} />
      <FlatList
        data={collection.items}
        keyExtractor={item => `${item.type}-${item.id}`}
        ListHeaderComponent={
          <View>
            <Text style={styles.desc}>{collection.description || 'Assista na ordem da história.'}</Text>
            <CountdownBanner collection={collection} />
          </View>
        }
        contentContainerStyle={styles.list}
        renderItem={({ item, index }) => {
          const year = item.year || item.year_start;
          const seen = watched.has(item.type === 'series' ? 'series' : 'movie', item.id);
          return (
            <TouchableOpacity
              style={styles.row}
              activeOpacity={0.8}
              onPress={() => router.push(item.type === 'series' ? `/serie/${item.id}` : `/filme/${item.id}`)}
            >
              <View style={styles.poster}>
                {item.poster_url ? <Image source={{ uri: item.poster_url }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle} numberOfLines={2}>{index + 1}. {item.title}</Text>
                <Text style={styles.meta}>{[item.type === 'series' ? 'Série' : 'Filme', year].filter(Boolean).join(' · ')}</Text>
                {item.note ? <Text style={styles.note} numberOfLines={2}>{item.note}</Text> : null}
              </View>
              <Ionicons name={seen ? 'checkmark' : 'play'} size={17} color="#fff" />
            </TouchableOpacity>
          );
        }}
      />
    </View>
  );
}

function Header({ router, title }) {
  return (
    <View style={styles.headerRow}>
      <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
        <Ionicons name="chevron-back" size={22} color="#fff" />
      </TouchableOpacity>
      {title ? <Text style={styles.headerTitle} numberOfLines={1}>{title}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0F0E11' },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 14 },
  backBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#1C1A20', alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 20, fontWeight: '800', color: '#fff', flex: 1 },
  loader: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyText: { color: '#8B8691', fontSize: 14 },
  desc: { color: '#8B8691', fontSize: 13.5, paddingHorizontal: 16, marginBottom: 10 },
  list: { paddingBottom: 32 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 7 },
  poster: { width: 112, height: 64, borderRadius: 10, overflow: 'hidden', backgroundColor: '#222027' },
  cardTitle: { color: '#fff', fontSize: 13.5, fontWeight: '800' },
  meta: { color: '#8B8691', fontSize: 12, marginTop: 2 },
  note: { color: '#FF7A85', fontSize: 11.5, marginTop: 2 },
});
