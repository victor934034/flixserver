import { useState, useEffect, useRef, memo } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet,
  useWindowDimensions,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import CachedImage from './CachedImage';
import api from '../lib/api';
import { useRequireLogin } from '../lib/guest';

// Substitui qualidade "original" (~1920px) por w780 (~780px) para evitar
// decode de JPEG enorme na thread JS — principal causa de queda de FPS na home.
function tmdbImg(url) {
  if (!url) return null;
  return url.replace('/t/p/original', '/t/p/w780').replace('/t/p/w1280', '/t/p/w780');
}

function HeroBanner({ items = [] }) {
  const router = useRouter();
  const requireLogin = useRequireLogin();
  const [saved, setSaved] = useState({});
  const { width } = useWindowDimensions();
  const [activeIdx, setActiveIdx] = useState(0);
  const scrollRef = useRef(null);
  const timer = useRef(null);

  const list = Array.isArray(items) ? items.slice(0, 5) : [];
  if (list.length === 0) return null;

  const item = list[activeIdx] || list[0];
  const isMovie = !item.total_seasons && !item.year_start;
  const route = item.iptv ? `/iptv-titulo?kind=${item.kind}&id=${item.id}`
    : isMovie ? `/filme/${item.id}` : `/serie/${item.id}`;
  const name = item.title || item.name || '';
  const bannerH = Math.round((width - 32) * 0.86);
  const meta = [item.genres?.[0], item.year || item.year_start, item.age_rating, item.file_dubbing ? 'Dublado' : null].filter(Boolean).join(' · ');
  const addToList = async () => {
    if (!requireLogin('Entre para salvar na sua lista.')) return;
    try {
      await api.post('/watchlist', { content_type: isMovie ? 'movie' : 'series', content_id: item.id });
      setSaved(v => ({ ...v, [item.id]: true }));
    } catch {}
  };

  useEffect(() => {
    if (list.length <= 1) return;
    clearInterval(timer.current);
    timer.current = setInterval(() => {
      setActiveIdx(i => (i + 1) % list.length);
    }, 6000);
    return () => clearInterval(timer.current);
  }, [list.length]);

  return (
    <View style={[styles.card, { width: width - 32, height: bannerH }]}>
      <CachedImage
        source={{ uri: tmdbImg(item.backdrop_url) || tmdbImg(item.poster_url) }}
        style={StyleSheet.absoluteFill}
        resizeMode="cover"
      />
      <LinearGradient
        colors={['transparent', 'rgba(0,0,0,0.35)', 'rgba(0,0,0,0.88)']}
        locations={[0.2, 0.65, 1]}
        style={StyleSheet.absoluteFill}
      />
      <View style={styles.content}>
        <Text style={styles.title} numberOfLines={2}>{name}</Text>
        {meta ? <Text style={styles.synopsis} numberOfLines={1}>{meta}</Text> : null}
        <View style={styles.buttons}>
          <TouchableOpacity accessibilityRole="button" style={styles.playBtn} onPress={() => router.push(route)}>
            <Ionicons name="play" size={17} color="#111" />
            <Text style={styles.playText}>Assistir</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" style={styles.infoBtn} onPress={item.iptv ? () => router.push(route) : addToList}>
            <Ionicons name={item.iptv ? 'information-circle-outline' : saved[item.id] ? 'checkmark' : 'add'} size={18} color="#fff" />
            <Text style={styles.infoText}>{item.iptv ? 'Detalhes' : saved[item.id] ? 'Na lista' : 'Lista'}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}

export default memo(HeroBanner);

const styles = StyleSheet.create({
  card: { marginHorizontal: 16, marginBottom: 18, borderRadius: 20, overflow: 'hidden', backgroundColor: '#1C1A20' },
  content: { ...StyleSheet.absoluteFillObject, padding: 14, justifyContent: 'flex-end' },
  title: { fontSize: 28, fontWeight: '900', color: '#fff', marginBottom: 6 },
  synopsis: { fontSize: 12.5, color: 'rgba(255,255,255,0.8)', marginBottom: 10 },
  buttons: { flexDirection: 'row', gap: 8 },
  playBtn: { flexDirection: 'row', gap: 6, flex: 3, height: 44, borderRadius: 999, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  playText: { color: '#111', fontSize: 15, fontWeight: '800' },
  infoBtn: { flexDirection: 'row', gap: 6, flex: 2, height: 44, borderRadius: 999, backgroundColor: 'rgba(40,37,46,0.92)', alignItems: 'center', justifyContent: 'center' },
  infoText: { color: '#fff', fontSize: 15, fontWeight: '700' },
});
