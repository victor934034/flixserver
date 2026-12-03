import { memo } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import CachedImage from './CachedImage';
import { useWatched } from '../lib/watched';

const DEFAULT_CARD_W = 110;
const DEFAULT_CARD_H = 165;

// Series so mostra badge quando P&B (audio DUB/LEG/CAM varia por episodio,
// nao faz sentido resumir num card so). Filme mostra a versao mais notavel
// disponivel.
function getVersionBadge(item, isSeries) {
  if (isSeries) return item.has_bw ? 'P&B' : null;
  if (item.file_bw) return 'P&B';
  if (item.file_cinema) return 'CAM';
  if (item.file_dubbing) return 'DUB';
  if (item.file_subtitled) return 'LEG';
  if (item.file_4k) return '4K';
  if (item.file_color) return 'COR';
  return null;
}

function MovieCard({ item, type, compact = false, cardWidth, progress }) {
  const router = useRouter();
  // useWindowDimensions só é necessário no modo compact — manter a chamada
  // é inofensivo, mas encapsula o motivo para não removê-la por engano.
  const { width: screenWidth } = useWindowDimensions();
  const isSeries = item.iptv && item.kind ? item.kind === 'series'
    : type === 'series' || (type === 'mixed' && (item.total_seasons != null || item.year_start != null));
  const versionBadge = getVersionBadge(item, isSeries);
  const seen = useWatched().has(isSeries ? 'series' : 'movie', item.id) && !item.iptv;
  const route = item.iptv ? `/iptv-titulo?kind=${isSeries ? 'series' : 'movies'}&id=${item.id}`
    : isSeries ? `/serie/${item.id}` : `/filme/${item.id}`;
  const name = item.title || item.name || '';

  const w = cardWidth ?? (compact ? (screenWidth - 40) / 3 : DEFAULT_CARD_W);
  const h = cardWidth ? cardWidth * 1.5 : (compact ? w * 1.5 : DEFAULT_CARD_H);

  return (
    <TouchableOpacity
      style={[styles.card, { width: w, marginHorizontal: compact ? 0 : 0, marginBottom: compact ? 8 : 4 }]}
      onPress={() => router.push(route)}
      activeOpacity={0.75}
    >
      <View style={{ width: w, height: h, borderRadius: 7, overflow: 'hidden' }}>
        {item.poster_url ? (
          <CachedImage
            source={{ uri: item.poster_url }}
            style={{ width: '100%', height: '100%' }}
            resizeMode="cover"
          />
        ) : (
          <View style={[styles.placeholder, { width: w, height: h }]}>
            <Text style={styles.placeholderText} numberOfLines={3}>{name}</Text>
          </View>
        )}

        {item.rating > 0 && !compact && (
          <View style={styles.ratingBadge}>
            <Text style={styles.ratingText}>★ {Number(item.rating).toFixed(1)}</Text>
          </View>
        )}

        {item.iptv && (
          <View style={styles.iptvBadge}>
            <Text style={styles.iptvBadgeText}>IPTV</Text>
          </View>
        )}

        {seen && (
          <View style={styles.seenBadge}>
            <Text style={styles.seenBadgeText}>✓ VISTO</Text>
          </View>
        )}

        {versionBadge && (
          <View style={styles.verBadge}>
            <Text style={styles.verBadgeText}>{versionBadge}</Text>
          </View>
        )}
      </View>

      {progress != null && (
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${Math.min(progress * 100, 100)}%` }]} />
        </View>
      )}

      {!compact && (
        <Text style={styles.label} numberOfLines={1}>{name}</Text>
      )}
    </TouchableOpacity>
  );
}

export default memo(MovieCard);

const styles = StyleSheet.create({
  card: { marginBottom: 4 },
  placeholder: {
    borderRadius: 7, backgroundColor: '#1a1a1a',
    justifyContent: 'center', alignItems: 'center', padding: 8,
  },
  placeholderText: { color: '#444', fontSize: 11, textAlign: 'center' },
  ratingBadge: {
    position: 'absolute', bottom: 6, left: 6,
    backgroundColor: 'rgba(0,0,0,0.75)',
    paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6,
  },
  ratingText: { color: '#ffa500', fontSize: 10, fontWeight: '700' },
  iptvBadge: { position: 'absolute', top: 6, left: 6, backgroundColor: '#14532D', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  iptvBadgeText: { color: '#4ADE80', fontSize: 9, fontWeight: '900' },
  verBadge: {
    position: 'absolute', top: 6, right: 6,
    backgroundColor: 'rgba(0,0,0,0.75)',
    paddingHorizontal: 6, paddingVertical: 3, borderRadius: 5,
  },
  verBadgeText: { color: '#fff', fontSize: 9, fontWeight: '700' },
  seenBadge: { position: 'absolute', bottom: 6, right: 6, backgroundColor: '#4ade80', paddingHorizontal: 5, paddingVertical: 2, borderRadius: 4 },
  seenBadgeText: { color: '#052e12', fontSize: 9, fontWeight: '800' },
  progressTrack: {
    height: 3, backgroundColor: '#222', borderRadius: 1.5, marginTop: 5,
  },
  progressFill: { height: '100%', backgroundColor: '#E50914', borderRadius: 1.5 },
  label: { color: '#888', fontSize: 11, marginTop: 5, lineHeight: 15 },
});
