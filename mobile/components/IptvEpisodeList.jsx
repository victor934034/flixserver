// Episódios e player dos títulos que vêm do IPTV, com a mesma cara dos nossos
// (miniatura, número, "Visto", barra de progresso e "Continuar assistindo").
import { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, TouchableOpacity, Image } from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useParental } from '../contexts/ParentalContext';
import { useProfile } from '../contexts/ProfileContext';
import { useRequirePlan } from '../lib/plan';
import { loadIptvRows, resumeOf, iptvSubtitles, iptvDownloadId } from '../lib/iptvEpisodes';
import { useDownloads } from '../contexts/DownloadContext';
import IptvDownloadButton from './IptvDownloadButton';

// ref: guarda onde parou ("m:<filme>" ou "s:<série>:<T>x<E>"); meta: título e capa para o "Continuar assistindo"
export async function iptvPlayerParams(title, versions, version, posterUrl, { ref, meta, profileId, vodId, tmdb, kind, season, episode } = {}) {
  const chosen = versions[version] ? version : Object.keys(versions)[0];
  const [startAt, subtitles] = await Promise.all([
    ref ? resumeOf(ref, { profileId, vodId }) : 0,
    iptvSubtitles({ tmdb, kind, season, episode }),
  ]);
  return {
    url: versions[chosen], title, type: 'iptv', currentVersion: chosen,
    versions: JSON.stringify(versions), subtitles: JSON.stringify(subtitles), posterUrl: posterUrl || '',
    ...(ref ? { iptvRef: ref, iptvMeta: JSON.stringify(meta || {}), iptvTmdb: String(tmdb || '') } : {}),
    ...(startAt > 5 ? { startAt: String(Math.floor(startAt)) } : {}),
  };
}

export async function playIptv(router, title, versions, version, posterUrl, options) {
  router.push({ pathname: '/player', params: await iptvPlayerParams(title, versions, version, posterUrl, options) });
}

const code = (e) => `T${e.season_number}E${String(e.episode_number).padStart(2, '0')}`;
const keyOf = (e) => `${e.season_number}x${e.episode_number}`;

export default function IptvEpisodeList({ episodes, seriesTitle, posterUrl, vodId, tmdb }) {
  const router = useRouter();
  const { checkAccess } = useParental();
  const requirePlan = useRequirePlan();
  const { activeProfile } = useProfile();
  const { getStatus } = useDownloads();
  const seasons = [...new Set(episodes.map(e => e.season_number))].sort((a, b) => a - b);
  const [season, setSeason] = useState(null);
  const [marks, setMarks] = useState({});
  const current = seasons.includes(season) ? season : seasons[0];

  // o que já foi visto (atualiza ao voltar do player)
  useFocusEffect(useCallback(() => {
    if (!vodId) return undefined;
    let alive = true;
    const load = () => loadIptvRows({ profileId: activeProfile?.id, vodId }).then(rows => {
      if (!alive) return;
      const m = {};
      for (const r of rows) {
        const k = /:(\d+x\d+)$/.exec(r.ref)?.[1];
        if (!k || m[k]) continue;
        const done = !!r.completed || (r.duration > 0 && r.progress >= r.duration * 0.9);
        m[k] = { done, ratio: r.duration > 0 ? Math.min(r.progress / r.duration, 1) : 0 };
      }
      setMarks(m);
    });
    load();
    const again = setTimeout(load, 1500);
    return () => { alive = false; clearTimeout(again); };
  }, [vodId, activeProfile?.id]));

  useEffect(() => { if (season !== null && !seasons.includes(season)) setSeason(null); }, [episodes.length]);
  if (!episodes.length) return null;

  const play = async (episode, version) => {
    if (!(await checkAccess({ age_rating: '18' }))) return;
    if (!(await requirePlan())) return;
    const title = `${seriesTitle} · ${code(episode)} · ${episode.title}`;
    // se já foi baixado, toca o arquivo do aparelho
    const saved = vodId ? getStatus(iptvDownloadId(`s:${vodId}:${keyOf(episode)}`), version) : null;
    const versions = saved?.state === 'done' ? { ...episode.versions, [version]: saved.filePath } : episode.versions;
    playIptv(router, title, versions, version, posterUrl, {
      ref: vodId ? `s:${vodId}:${keyOf(episode)}` : undefined,
      meta: { title: seriesTitle, episode_title: episode.title, poster_url: posterUrl || '' },
      profileId: activeProfile?.id, vodId, tmdb, kind: 'episode', season: episode.season_number, episode: episode.episode_number,
    });
  };

  return (
    <View style={styles.root}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {seasons.map(n => (
          <TouchableOpacity key={n} style={[styles.chip, n === current && styles.chipOn]} onPress={() => setSeason(n)}>
            <Text style={[styles.chipTxt, n === current && { color: '#141317' }]}>{n === 0 ? 'Especiais' : `Temporada ${n}`}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      {episodes.filter(e => e.season_number === current).map(e => {
        const mark = marks[keyOf(e)];
        return (
          <View key={code(e)} style={styles.wrap}>
            <TouchableOpacity style={styles.episode} activeOpacity={0.7} onPress={() => play(e, e.versions.dubbing ? 'dubbing' : 'subtitled')}>
              <View style={styles.thumb}>
                {e.thumbnail_url ? <Image source={{ uri: e.thumbnail_url }} style={styles.thumbImg} /> : (
                  <View style={styles.thumbEmpty}><Text style={styles.thumbNum}>{e.episode_number}</Text></View>
                )}
                <View style={styles.overlay}><Ionicons name="play-circle" size={28} color="#fff" /></View>
                {mark?.done && (
                  <View style={styles.seen}><Ionicons name="checkmark" size={11} color="#fff" /><Text style={styles.seenTxt}>Visto</Text></View>
                )}
                {!mark?.done && mark?.ratio > 0.01 && (
                  <View style={styles.bar}><View style={[styles.barFill, { width: `${Math.round(mark.ratio * 100)}%` }]} /></View>
                )}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.num}>{code(e)}</Text>
                <Text style={styles.title} numberOfLines={2}>{e.title}</Text>
              </View>
            </TouchableOpacity>
            {e.versions.dubbing && e.versions.subtitled ? (
              <TouchableOpacity style={styles.leg} onPress={() => play(e, 'subtitled')}><Text style={styles.legTxt}>LEG</Text></TouchableOpacity>
            ) : null}
            {vodId ? (() => {
              const version = e.versions.dubbing ? 'dubbing' : 'subtitled';
              return (
                <IptvDownloadButton item={{
                  ref: `s:${vodId}:${keyOf(e)}`, version, url: e.versions[version], title: seriesTitle, type: 'episode', tmdb,
                  posterUrl, thumbnailUrl: e.thumbnail_url, episodeLabel: `${code(e)} · ${e.title}`,
                  meta: { title: seriesTitle, episode_title: e.title, poster_url: posterUrl || '' },
                }} />
              );
            })() : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 10, marginTop: 4 },
  chip: { paddingHorizontal: 16, height: 38, borderRadius: 999, borderWidth: 1, borderColor: '#39353F', justifyContent: 'center' },
  chipOn: { backgroundColor: '#E5E5E5', borderColor: '#E5E5E5' },
  chipTxt: { color: '#E5E5E5', fontWeight: '700', fontSize: 13 },
  wrap: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: '#18161B' },
  episode: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 12, gap: 12 },
  thumb: { width: 120, height: 68, borderRadius: 6, overflow: 'hidden', position: 'relative' },
  thumbImg: { width: '100%', height: '100%' },
  thumbEmpty: { width: '100%', height: '100%', backgroundColor: '#1C1A20', justifyContent: 'center', alignItems: 'center' },
  thumbNum: { color: '#555', fontSize: 18, fontWeight: '700' },
  overlay: { ...StyleSheet.absoluteFillObject, justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.3)' },
  seen: { position: 'absolute', top: 4, left: 4, flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: '#16A34A', borderRadius: 4, paddingHorizontal: 5, paddingVertical: 2 },
  seenTxt: { color: '#fff', fontSize: 10, fontWeight: '800' },
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, backgroundColor: 'rgba(255,255,255,0.3)' },
  barFill: { height: '100%', backgroundColor: '#C81D2C' },
  num: { color: '#666', fontSize: 11, marginBottom: 3 },
  title: { color: '#fff', fontSize: 14, fontWeight: '600', marginBottom: 4 },
  leg: { marginRight: 4, borderWidth: 1, borderColor: '#444', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
  legTxt: { color: '#ccc', fontWeight: '800', fontSize: 11 },
});
