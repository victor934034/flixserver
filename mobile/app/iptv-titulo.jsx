// Detalhes de um filme ou série que vem do IPTV — com a mesma cara das telas do FlixHome
import { useEffect, useState, useCallback } from 'react';
import { View, Text, ScrollView, StyleSheet, Image, TouchableOpacity, ActivityIndicator, useWindowDimensions } from 'react-native';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import api from '../lib/api';
import { useParental } from '../contexts/ParentalContext';
import { useProfile } from '../contexts/ProfileContext';
import { loadIptvRows } from '../lib/iptvEpisodes';
import IptvEpisodeList, { playIptv } from '../components/IptvEpisodeList';

export default function IptvTitleScreen() {
  const { kind, id } = useLocalSearchParams();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { checkAccess } = useParental();
  const { activeProfile } = useProfile();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [last, setLast] = useState(null); // último ponto salvo deste título

  const load = useCallback(async () => {
    setError(''); setData(null);
    try {
      const res = await api.get(`/iptv/vod/${kind === 'series' ? 'series' : 'movies'}/${id}`, { timeout: 100000 });
      // título que passou a existir no FlixHome: abre o nosso
      if (res.data.our_id) { router.replace(kind === 'series' ? `/serie/${res.data.our_id}` : `/filme/${res.data.our_id}`); return; }
      setData(res.data);
    } catch (e) { setError(e.response?.data?.error || 'Não foi possível abrir este título.'); }
  }, [kind, id]);
  useEffect(() => { load(); }, [load]);

  // onde a pessoa parou (atualiza ao voltar do player)
  useFocusEffect(useCallback(() => {
    let alive = true;
    const read = () => loadIptvRows({ profileId: activeProfile?.id, vodId: String(id) }).then(rows => {
      const mine = rows.find(r => r.ref.startsWith(kind === 'series' ? 's:' : 'm:'));
      if (alive) setLast(mine || null);
    });
    read();
    const again = setTimeout(read, 1500);
    return () => { alive = false; clearTimeout(again); };
  }, [id, activeProfile?.id]));

  const base = (version, episode) => {
    const isSeries = kind === 'series';
    return {
      ref: isSeries ? `s:${id}:${episode.season_number}x${episode.episode_number}` : `m:${id}`,
      meta: { title: data.title, episode_title: episode?.title || '', poster_url: data.poster_url || '' },
      profileId: activeProfile?.id, vodId: String(id),
      tmdb: data.tmdb_id, kind: isSeries ? 'episode' : 'movie', season: episode?.season_number, episode: episode?.episode_number,
    };
  };

  // sem classificação de idade: o controle parental trata como 18
  const playMovie = async (version) => {
    if (!(await checkAccess({ age_rating: '18' }))) return;
    playIptv(router, data.title, data.versions, version, data.poster_url, base(version));
  };

  // série: continua do episódio em que parou (ou do seguinte, se terminou); senão, do primeiro
  const eps = data?.episodes || [];
  const pick = (() => {
    if (kind !== 'series' || !eps.length) return null;
    const ordered = [...eps].sort((a, b) => a.season_number - b.season_number || a.episode_number - b.episode_number);
    const m = last && /:(\d+)x(\d+)$/.exec(last.ref);
    if (!m) return { ep: ordered[0], resume: false };
    const i = ordered.findIndex(e => e.season_number === Number(m[1]) && e.episode_number === Number(m[2]));
    const done = last.completed || (last.duration > 0 && last.progress >= last.duration * 0.9);
    const next = i >= 0 ? (done ? ordered[i + 1] : ordered[i]) : null;
    return next ? { ep: next, resume: true } : { ep: ordered[0], resume: false };
  })();
  const playSeries = async () => {
    if (!pick || !(await checkAccess({ age_rating: '18' }))) return;
    const e = pick.ep;
    playIptv(router, `${data.title} · T${e.season_number}E${String(e.episode_number).padStart(2, '0')} · ${e.title}`,
      e.versions, e.versions.dubbing ? 'dubbing' : 'subtitled', data.poster_url, base('', e));
  };

  const movieResumes = kind !== 'series' && last && !last.completed && last.progress > 5;

  return (
    <View style={styles.root}>
      {!data ? (
        <View style={styles.center}>
          <TouchableOpacity style={[styles.back, { top: insets.top + 8 }]} onPress={() => router.back()} accessibilityLabel="Voltar">
            <Ionicons name="arrow-back" size={22} color="#fff" />
          </TouchableOpacity>
          {error ? (
            <>
              <Text style={styles.error}>{error}</Text>
              <TouchableOpacity style={styles.retry} onPress={load}><Text style={styles.retryTxt}>Tentar de novo</Text></TouchableOpacity>
            </>
          ) : <ActivityIndicator size="large" color="#E50914" />}
        </View>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}>
          <View style={{ height: height * 0.36 }}>
            {data.backdrop_url || data.poster_url ? (
              <Image source={{ uri: data.backdrop_url || data.poster_url }} style={StyleSheet.absoluteFill} resizeMode="cover" />
            ) : null}
            <LinearGradient colors={['rgba(0,0,0,0.1)', 'rgba(0,0,0,0.4)', '#0a0a0a']} locations={[0.2, 0.65, 1]} style={StyleSheet.absoluteFill} />
            <TouchableOpacity style={[styles.back, { top: insets.top + 8 }]} onPress={() => router.back()} accessibilityLabel="Voltar">
              <Ionicons name="arrow-back" size={22} color="#fff" />
            </TouchableOpacity>
          </View>

          <View style={styles.body}>
            <Text style={styles.title}>{data.title}</Text>
            <View style={styles.tags}>
              {!!data.year && <Text style={styles.tag}>{data.year}</Text>}
              {!!data.genre && <Text style={styles.tag}>{data.genre}</Text>}
              {!!data.duration && <Text style={styles.tag}>{data.duration}</Text>}
              {data.rating > 0 && <Text style={styles.rating}>★ {Number(data.rating).toFixed(1)}</Text>}
            </View>

            {kind !== 'series' ? (
              <View style={{ gap: 10, marginBottom: 16 }}>
                {Object.keys(data.versions || {}).map(version => (
                  <TouchableOpacity key={version} style={styles.btnPlay} onPress={() => playMovie(version)}>
                    <Ionicons name="play" size={18} color="#000" />
                    <Text style={styles.btnPlayText}>{movieResumes ? 'Continuar' : 'Assistir'}{version === 'subtitled' ? ' · Legendado' : ' · Dublado'}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : pick && (
              <View style={{ marginBottom: 16 }}>
                <TouchableOpacity style={styles.btnPlay} onPress={playSeries}>
                  <Ionicons name="play" size={18} color="#000" />
                  <Text style={styles.btnPlayText}>
                    {pick.resume ? `Continuar T${pick.ep.season_number} E${String(pick.ep.episode_number).padStart(2, '0')}` : 'Assistir'}
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {!!data.synopsis && <Text style={styles.synopsis}>{data.synopsis}</Text>}

            {kind === 'series' && (
              <IptvEpisodeList seriesTitle={data.title} posterUrl={data.poster_url} episodes={eps} vodId={String(id)} tmdb={data.tmdb_id} />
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
  retry: { backgroundColor: '#fff', borderRadius: 8, paddingVertical: 12, paddingHorizontal: 22 },
  retryTxt: { color: '#000', fontWeight: '700', fontSize: 15 },
  back: { position: 'absolute', left: 16, backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 20, padding: 8, zIndex: 5 },
  body: { paddingHorizontal: 16, paddingBottom: 48 },
  title: { fontSize: 22, fontWeight: '800', color: '#fff', marginBottom: 8 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 12, alignItems: 'center' },
  tag: { color: '#b3b3b3', fontSize: 13 },
  rating: { color: '#ffa500', fontSize: 13, fontWeight: '600' },
  btnPlay: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff', paddingVertical: 14, borderRadius: 8, gap: 8 },
  btnPlayText: { color: '#000', fontSize: 16, fontWeight: '700' },
  synopsis: { color: '#ccc', fontSize: 14, lineHeight: 22, marginBottom: 20 },
});
