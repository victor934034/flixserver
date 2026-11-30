// Detalhes de um filme ou série que vem do IPTV
import { useEffect, useState, useCallback } from 'react';
import { View, Text, ScrollView, StyleSheet, Image, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import api from '../lib/api';
import { useParental } from '../contexts/ParentalContext';
import IptvEpisodeList, { playIptv } from '../components/IptvEpisodeList';

export default function IptvTitleScreen() {
  const { kind, id } = useLocalSearchParams();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { checkAccess } = useParental();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError(''); setData(null);
    try {
      const res = await api.get(`/iptv/vod/${kind === 'series' ? 'series' : 'movies'}/${id}`, { timeout: 100000 });
      // filme que passou a existir no FlixHome: abre o nosso
      if (kind !== 'series' && res.data.our_id) { router.replace(`/filme/${res.data.our_id}`); return; }
      setData(res.data);
    } catch (e) { setError(e.response?.data?.error || 'Não foi possível abrir este título.'); }
  }, [kind, id]);
  useEffect(() => { load(); }, [load]);

  // sem classificação de idade: o controle parental trata como 18
  const play = async (title, versions, version) => {
    if (!(await checkAccess({ age_rating: '18' }))) return;
    playIptv(router, title, versions, version, data.poster_url);
  };

  return (
    <View style={styles.root}>
      <TouchableOpacity style={[styles.back, { top: insets.top + 8 }]} onPress={() => router.back()} accessibilityLabel="Voltar">
        <Ionicons name="arrow-back" size={22} color="#fff" />
      </TouchableOpacity>

      {!data ? (
        <View style={styles.center}>
          {error ? (
            <>
              <Text style={styles.error}>{error}</Text>
              <TouchableOpacity style={styles.play} onPress={load}><Text style={styles.playTxt}>Tentar de novo</Text></TouchableOpacity>
            </>
          ) : <ActivityIndicator size="large" color="#E50914" />}
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 32 }} showsVerticalScrollIndicator={false}>
          {data.backdrop_url || data.poster_url ? (
            <Image source={{ uri: data.backdrop_url || data.poster_url }} style={styles.backdrop} resizeMode="cover" />
          ) : <View style={styles.backdrop} />}
          <View style={styles.body}>
            <View style={styles.badge}><Text style={styles.badgeTxt}>IPTV</Text></View>
            <Text style={styles.title}>{data.title}</Text>
            <Text style={styles.meta}>{[data.year, data.genre, data.duration].filter(Boolean).join(' · ')}</Text>

            {kind !== 'series' && Object.keys(data.versions || {}).map(version => (
              <TouchableOpacity key={version} style={styles.play} onPress={() => play(data.title, data.versions, version)}>
                <Ionicons name="play" size={18} color="#fff" />
                <Text style={styles.playTxt}>Assistir {version === 'subtitled' ? 'Legendado' : 'Dublado'}</Text>
              </TouchableOpacity>
            ))}

            {!!data.synopsis && <Text style={styles.synopsis}>{data.synopsis}</Text>}

            {kind === 'series' && (
              <>
                {!!data.our_id && (
                  <TouchableOpacity style={styles.play} onPress={() => router.replace(`/serie/${data.our_id}`)}>
                    <Text style={styles.playTxt}>Abrir no FlixHome</Text>
                  </TouchableOpacity>
                )}
                <IptvEpisodeList seriesTitle={data.title} posterUrl={data.poster_url} episodes={data.episodes || []} />
              </>
            )}
          </View>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0a0a0a' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 16 },
  error: { color: '#F87171', textAlign: 'center', fontSize: 15 },
  back: { position: 'absolute', left: 14, zIndex: 5, width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' },
  backdrop: { width: '100%', height: 250, backgroundColor: '#1a1a1a' },
  body: { padding: 16, gap: 10 },
  badge: { alignSelf: 'flex-start', backgroundColor: '#14532D', borderRadius: 6, paddingHorizontal: 10, paddingVertical: 4 },
  badgeTxt: { color: '#4ADE80', fontWeight: '900', fontSize: 11, letterSpacing: 1 },
  title: { color: '#fff', fontSize: 26, fontWeight: '900' },
  meta: { color: '#A3A3A3', fontSize: 13 },
  play: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E50914', borderRadius: 12, paddingVertical: 14, paddingHorizontal: 22 },
  playTxt: { color: '#fff', fontWeight: '800', fontSize: 15 },
  synopsis: { color: '#ccc', fontSize: 14, lineHeight: 21, marginTop: 4 },
});
