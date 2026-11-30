// Episódios que vêm do IPTV: na tela do título do IPTV e, nas nossas séries, os que faltam
import { useEffect, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import api from '../lib/api';
import { useParental } from '../contexts/ParentalContext';
import { useProfile } from '../contexts/ProfileContext';

// Sem id: o player não grava no histórico, que só conhece títulos do FlixHome
export function playIptv(router, title, versions, version, posterUrl) {
  const chosen = versions[version] ? version : Object.keys(versions)[0];
  router.push({
    pathname: '/player',
    params: {
      url: versions[chosen], title, type: 'iptv', currentVersion: chosen,
      versions: JSON.stringify(versions), subtitles: '{}', posterUrl: posterUrl || '',
    },
  });
}

const code = (e) => `T${e.season_number}E${String(e.episode_number).padStart(2, '0')}`;

export default function IptvEpisodeList({ episodes, seriesTitle, posterUrl, heading }) {
  const router = useRouter();
  const { checkAccess } = useParental();
  const seasons = [...new Set(episodes.map(e => e.season_number))].sort((a, b) => a - b);
  const [season, setSeason] = useState(null);
  const current = seasons.includes(season) ? season : seasons[0];
  if (!episodes.length) return null;

  const play = async (episode, version) => {
    if (!(await checkAccess({ age_rating: '18' }))) return;
    playIptv(router, `${seriesTitle} · ${code(episode)} · ${episode.title}`, episode.versions, version, posterUrl);
  };

  return (
    <View style={styles.root}>
      {!!heading && <Text style={styles.heading}>{heading}</Text>}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {seasons.map(n => (
          <TouchableOpacity key={n} style={[styles.chip, n === current && styles.chipOn]} onPress={() => setSeason(n)}>
            <Text style={[styles.chipTxt, n === current && { color: '#111' }]}>{n === 0 ? 'Especiais' : `Temporada ${n}`}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      {episodes.filter(e => e.season_number === current).map(e => (
        <View key={code(e)} style={styles.row}>
          <TouchableOpacity style={styles.main} onPress={() => play(e, e.versions.dubbing ? 'dubbing' : 'subtitled')}>
            <Ionicons name="play-circle" size={30} color="#E50914" />
            <View style={{ flex: 1 }}>
              <Text style={styles.code}>{code(e)} · IPTV</Text>
              <Text style={styles.title} numberOfLines={2}>{e.title}</Text>
            </View>
          </TouchableOpacity>
          {e.versions.dubbing && e.versions.subtitled ? (
            <TouchableOpacity style={styles.leg} onPress={() => play(e, 'subtitled')}><Text style={styles.legTxt}>LEG</Text></TouchableOpacity>
          ) : null}
        </View>
      ))}
    </View>
  );
}

// Nas séries do FlixHome: episódios que só o IPTV tem
export function IptvExtraEpisodes({ seriesId, seriesTitle, posterUrl }) {
  const { activeProfile } = useProfile();
  const [episodes, setEpisodes] = useState([]);
  useEffect(() => {
    setEpisodes([]);
    if (!seriesId || activeProfile?.is_kids) return undefined;
    let alive = true;
    api.get(`/iptv/vod/extra-episodes/${seriesId}`, { timeout: 100000 })
      .then(r => { if (alive) setEpisodes(Array.isArray(r.data) ? r.data : []); })
      .catch(() => {});
    return () => { alive = false; };
  }, [seriesId, activeProfile?.is_kids]);
  return <IptvEpisodeList heading="Mais episódios no IPTV" episodes={episodes} seriesTitle={seriesTitle} posterUrl={posterUrl} />;
}

const styles = StyleSheet.create({
  root: { gap: 10, marginTop: 14 },
  heading: { color: '#fff', fontSize: 18, fontWeight: '800' },
  chip: { paddingHorizontal: 16, height: 38, borderRadius: 999, borderWidth: 1, borderColor: '#333', justifyContent: 'center' },
  chipOn: { backgroundColor: '#E5E5E5', borderColor: '#E5E5E5' },
  chipTxt: { color: '#E5E5E5', fontWeight: '700', fontSize: 13 },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#141414', borderRadius: 12 },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 },
  code: { color: '#4ADE80', fontSize: 11, fontWeight: '800' },
  title: { color: '#fff', fontSize: 14, fontWeight: '600', marginTop: 2 },
  leg: { marginRight: 12, borderWidth: 1, borderColor: '#444', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
  legTxt: { color: '#ccc', fontWeight: '800', fontSize: 11 },
});
