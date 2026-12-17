// Detalhes de um filme ou série que vem do IPTV — com a mesma cara das telas do FlixHome
import { useEffect, useState, useCallback } from 'react';
import { View, Text, ScrollView, StyleSheet, Image, TouchableOpacity, ActivityIndicator, useWindowDimensions, Alert } from 'react-native';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import api from '../lib/api';
import { useParental } from '../contexts/ParentalContext';
import { useProfile } from '../contexts/ProfileContext';
import { useRequirePlan } from '../lib/plan';
import { loadIptvRows, iptvListId, iptvDownloadId } from '../lib/iptvEpisodes';
import IptvEpisodeList, { playIptv, iptvPlayerParams } from '../components/IptvEpisodeList';
import IptvDownloadButton from '../components/IptvDownloadButton';
import TogetherChooser from '../components/TogetherChooser';
import { startTogetherIptv } from '../lib/togetherNav';
import { useDownloads } from '../contexts/DownloadContext';

export default function IptvTitleScreen() {
  const { kind, id } = useLocalSearchParams();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { checkAccess } = useParental();
  const requirePlan = useRequirePlan();
  const { activeProfile } = useProfile();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [last, setLast] = useState(null); // último ponto salvo deste título
  const [listItem, setListItem] = useState(null);
  const [listBusy, setListBusy] = useState(false);
  const [togetherOpen, setTogetherOpen] = useState(false);
  const { getStatus } = useDownloads();
  const listType = kind === 'series' ? 'series' : 'movie';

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

  // está na Minha Lista?
  useFocusEffect(useCallback(() => {
    let alive = true;
    api.get('/watchlist').then(r => {
      if (alive) setListItem((r.data || []).find(i => i.content_id === iptvListId(id) && i.content_type === listType) || null);
    }).catch(() => {});
    return () => { alive = false; };
  }, [id, listType]));

  const toggleList = async () => {
    if (listBusy) return;
    setListBusy(true);
    try {
      if (listItem) {
        await api.delete(`/watchlist/${listItem.watchlist_id}`);
        setListItem(null);
      } else {
        const res = await api.post('/watchlist', {
          content_type: listType, content_id: iptvListId(id),
          title: data.title, poster_url: data.poster_url || null, year: data.year || null,
        });
        setListItem({ ...res.data, watchlist_id: res.data.id });
      }
    } catch (e) { Alert.alert('Minha Lista', e.response?.data?.error || 'Não foi possível salvar agora.'); }
    setListBusy(false);
  };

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
    const isSeries = kind === 'series' && !!episode;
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
    if (!(await requirePlan())) return;
    const saved = getStatus(iptvDownloadId(`m:${id}`), version);
    const versions = saved.state === 'done' ? { ...data.versions, [version]: saved.filePath } : data.versions;
    playIptv(router, data.title, versions, version, data.poster_url, base(version));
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
    if (!(await requirePlan())) return;
    const e = pick.ep;
    playIptv(router, `${data.title} · T${e.season_number}E${String(e.episode_number).padStart(2, '0')} · ${e.title}`,
      e.versions, e.versions.dubbing ? 'dubbing' : 'subtitled', data.poster_url, base('', e));
  };

  // sala do "Assistir juntos": o filme, ou o episódio do botão Assistir
  const createRoom = async () => {
    if (!(await checkAccess({ age_rating: '18' }))) return;
    const e = kind === 'series' ? pick?.ep : null;
    const versions = e ? e.versions : data.versions;
    const title = e ? `${data.title} · T${e.season_number}E${String(e.episode_number).padStart(2, '0')} · ${e.title}` : data.title;
    const params = await iptvPlayerParams(title, versions, versions.dubbing ? 'dubbing' : 'subtitled', data.poster_url, base('', e));
    await startTogetherIptv(router, { ref: params.iptvRef, title, poster: data.poster_url, params });
  };

  const movieResumes = kind !== 'series' && last && !last.completed && last.progress > 5;

  return (
    <View style={styles.root}>
      {!data ? (
        <View style={styles.center}>
          <TouchableOpacity style={[styles.back, { top: insets.top + 8 }]} onPress={() => router.back()} accessibilityLabel="Voltar">
            <Ionicons name="chevron-back" size={22} color="#fff" />
          </TouchableOpacity>
          {error ? (
            <>
              <Text style={styles.error}>{error}</Text>
              <TouchableOpacity style={styles.retry} onPress={load}><Text style={styles.retryTxt}>Tentar de novo</Text></TouchableOpacity>
            </>
          ) : <ActivityIndicator size="large" color="#C81D2C" />}
        </View>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}>
          <View style={[styles.hero, { marginTop: insets.top + 8, height: Math.round((width - 24) * 0.92) }]}>
            {data.backdrop_url || data.poster_url ? (
              <Image source={{ uri: data.backdrop_url || data.poster_url }} style={StyleSheet.absoluteFill} resizeMode="cover" />
            ) : null}
            <LinearGradient colors={['transparent', 'rgba(0,0,0,0.3)', 'rgba(0,0,0,0.88)']} style={StyleSheet.absoluteFill} />
            <TouchableOpacity style={[styles.back, { top: 14 }]} onPress={() => router.back()} accessibilityLabel="Voltar">
              <Ionicons name="chevron-back" size={22} color="#fff" />
            </TouchableOpacity>
            <View style={{ padding: 14 }}>
              <Text style={styles.title} numberOfLines={3}>{data.title}</Text>
              <Text style={styles.meta}>{[kind === 'series' ? 'Série' : 'Filme', 'IPTV', data.year, data.genre, data.duration, data.rating > 0 ? `★ ${Number(data.rating).toFixed(1)}` : null].filter(Boolean).join(' · ')}</Text>
            </View>
          </View>

          <View style={styles.body}>
            {kind !== 'series' ? (
              <View style={{ gap: 10, marginBottom: 16 }}>
                {Object.keys(data.versions || {}).map(version => (
                  <View key={version} style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                    <TouchableOpacity style={[styles.btnPlay, { flex: 1 }]} onPress={() => playMovie(version)}>
                      <Ionicons name="play" size={18} color="#000" />
                      <Text style={styles.btnPlayText}>{movieResumes ? 'Continuar' : 'Assistir'}{version === 'subtitled' ? ' · Legendado' : ' · Dublado'}</Text>
                    </TouchableOpacity>
                    <IptvDownloadButton style={{ height: 46, minWidth: 46, borderRadius: 999 }} item={{
                      ref: `m:${id}`, version, url: data.versions[version], title: data.title, type: 'movie', tmdb: data.tmdb_id,
                      posterUrl: data.poster_url, meta: { title: data.title, episode_title: '', poster_url: data.poster_url || '' },
                    }} />
                  </View>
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

            <View style={styles.actions}>
              <TouchableOpacity style={styles.action} onPress={toggleList} disabled={listBusy}>
                {listBusy ? <ActivityIndicator size="small" color="#C81D2C" />
                  : <Ionicons name={listItem ? 'heart' : 'heart-outline'} size={20} color={listItem ? '#C81D2C' : '#fff'} />}
                <Text style={styles.actionTxt}>{listItem ? 'Na Minha Lista' : 'Minha Lista'}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.action} onPress={async () => { if (await checkAccess({ age_rating: '18' })) setTogetherOpen(true); }}>
                <Ionicons name="people-outline" size={20} color="#fff" />
                <Text style={styles.actionTxt}>Assistir juntos</Text>
              </TouchableOpacity>
            </View>
            <TogetherChooser visible={togetherOpen} title={data.title} onClose={() => setTogetherOpen(false)} onCreate={createRoom} />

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
  root: { flex: 1, backgroundColor: '#0F0E11' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 16 },
  error: { color: '#F87171', textAlign: 'center', fontSize: 15 },
  retry: { backgroundColor: '#fff', borderRadius: 999, paddingVertical: 12, paddingHorizontal: 22 },
  retryTxt: { color: '#000', fontWeight: '700', fontSize: 15 },
  back: { position: 'absolute', left: 14, width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', zIndex: 5 },
  body: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 48 },
  title: { fontSize: 28, fontWeight: '900', color: '#fff', marginBottom: 6 },
  btnPlay: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff', height: 46, borderRadius: 999, gap: 8 },
  btnPlayText: { color: '#111', fontSize: 15, fontWeight: '800' },
  actions: { flexDirection: 'row', gap: 10, marginBottom: 16 },
  action: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 44, borderRadius: 999, backgroundColor: '#26232B' },
  actionTxt: { color: '#fff', fontWeight: '800', fontSize: 13 },
  synopsis: { color: '#ccc', fontSize: 14, lineHeight: 22, marginBottom: 20 },
  hero: { marginHorizontal: 12, borderRadius: 20, overflow: 'hidden', backgroundColor: '#222027', justifyContent: 'flex-end' },
  meta: { color: 'rgba(255,255,255,0.8)', fontSize: 12.5 },
});
