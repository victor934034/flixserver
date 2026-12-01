// Filme ou série que vem do IPTV
import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, Image, Pressable, ScrollView, FlatList, StyleSheet, ActivityIndicator, Dimensions } from 'react-native';
import api from '../lib/api';

const { width: W, height: H } = Dimensions.get('window');
const S = Math.min(W / 1920, H / 1080);
const r = v => Math.max(1, Math.round(v * S));
const VERSION_LABEL = { dubbing: 'Dublado', subtitled: 'Legendado' };
const code = e => `T${e.season_number}E${String(e.episode_number).padStart(2, '0')}`;

function Btn({ label, onPress, active, preferred, small }) {
  const [foc, setFoc] = useState(false);
  return (
    <Pressable focusable hasTVPreferredFocus={preferred} onFocus={() => setFoc(true)} onBlur={() => setFoc(false)} onPress={onPress}
      style={[s.btn, small && s.btnSmall, active && s.btnOn, foc && s.btnFoc]}>
      <Text style={[s.btnTxt, small && { fontSize: r(22) }]}>{label}</Text>
    </Pressable>
  );
}

export default function IptvTitleScreen({ navigation, route }) {
  const kind = route.params?.kind === 'series' ? 'series' : 'movies';
  const id = route.params?.id;
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [season, setSeason] = useState(null);

  const load = useCallback(async () => {
    setData(null); setError('');
    try {
      const res = await api.get(`/iptv/vod/${kind}/${id}`, { timeout: 100000 });
      // filme que passou a existir no FlixHome: abre o nosso
      if (kind === 'movies' && res.data.our_id) {
        const ours = await api.get(`/movies/${res.data.our_id}`);
        navigation.replace('Detail', { item: ours.data, type: 'movie' });
        return;
      }
      setData(res.data);
    } catch (e) { setError(e.response?.data?.error || 'Não foi possível abrir este título.'); }
  }, [kind, id]);
  useEffect(() => { load(); }, [load]);

  const play = (title, tracks, version) => navigation.navigate('Player', {
    url: tracks[version], title, tracks, subtitles: {}, contentMeta: null,
  });

  if (!data) {
    return (
      <View style={s.center}>
        {error ? (
          <>
            <Text style={s.error}>{error}</Text>
            <Btn preferred label="Tentar de novo" onPress={load} />
            <Btn label="Voltar" onPress={() => navigation.goBack()} />
          </>
        ) : <ActivityIndicator size="large" color="#E50914" />}
      </View>
    );
  }

  const versions = Object.keys(data.versions || {});
  const episodes = data.episodes || [];
  const seasons = [...new Set(episodes.map(e => e.season_number))].sort((a, b) => a - b);
  const current = seasons.includes(season) ? season : seasons[0];

  return (
    <View style={s.root}>
      {data.poster_url ? <Image source={{ uri: data.poster_url }} style={s.poster} resizeMode="cover" /> : <View style={s.poster} />}
      <View style={{ flex: 1, gap: r(14) }}>
        <View style={s.badge}><Text style={s.badgeTxt}>IPTV</Text></View>
        <Text style={s.title} numberOfLines={2}>{data.title}</Text>
        <Text style={s.meta}>{[data.year, data.genre, data.duration].filter(Boolean).join(' · ')}</Text>
        {data.synopsis ? <Text style={s.synopsis} numberOfLines={kind === 'series' ? 2 : 7}>{data.synopsis}</Text> : null}

        <View style={s.row}>
          {kind === 'movies' && versions.map((v, i) => (
            <Btn key={v} preferred={i === 0} label={`Assistir ${VERSION_LABEL[v] || v}`} onPress={() => play(data.title, data.versions, v)} />
          ))}
          <Btn label="Voltar" preferred={kind === 'movies' && !versions.length} onPress={() => navigation.goBack()} />
        </View>

        {kind === 'series' && (
          <>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={s.seasons}>
              {seasons.map((n, i) => <Btn small key={n} preferred={i === 0} active={n === current} label={n === 0 ? 'Especiais' : `Temporada ${n}`} onPress={() => setSeason(n)} />)}
            </ScrollView>
            <FlatList
              data={episodes.filter(e => e.season_number === current)}
              keyExtractor={code}
              contentContainerStyle={{ gap: r(10), padding: r(6) }}
              renderItem={({ item }) => (
                <View style={s.episode}>
                  <Text style={s.episodeTxt} numberOfLines={1}><Text style={s.episodeCode}>{code(item)}  </Text>{item.title}</Text>
                  {Object.keys(item.versions).map(v => (
                    <Btn small key={v} label={`▶ ${VERSION_LABEL[v] || v}`} onPress={() => play(`${data.title} · ${code(item)} · ${item.title}`, item.versions, v)} />
                  ))}
                </View>
              )}
            />
          </>
        )}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, backgroundColor: '#0A0A0A', alignItems: 'center', justifyContent: 'center', gap: r(24), padding: r(80) },
  error: { color: '#F87171', fontSize: r(30), textAlign: 'center' },
  root: { flex: 1, backgroundColor: '#0A0A0A', flexDirection: 'row', padding: r(60), gap: r(50) },
  poster: { width: r(380), height: r(570), borderRadius: r(18), backgroundColor: '#1A1A1A' },
  badge: { alignSelf: 'flex-start', backgroundColor: '#14532D', borderRadius: r(8), paddingHorizontal: r(14), paddingVertical: r(5) },
  badgeTxt: { color: '#4ADE80', fontWeight: '900', fontSize: r(20) },
  title: { color: '#fff', fontSize: r(52), fontWeight: '900' },
  meta: { color: '#A3A3A3', fontSize: r(24) },
  synopsis: { color: '#ccc', fontSize: r(25), lineHeight: r(36) },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: r(18) },
  seasons: { gap: r(12), padding: r(6) },
  btn: { paddingHorizontal: r(34), paddingVertical: r(16), borderRadius: r(12), backgroundColor: '#1F1F1F', borderWidth: 3, borderColor: 'transparent' },
  btnSmall: { paddingHorizontal: r(20), paddingVertical: r(9) },
  btnOn: { backgroundColor: '#E50914' },
  btnFoc: { borderColor: '#fff', transform: [{ scale: 1.05 }] },
  btnTxt: { color: '#fff', fontSize: r(26), fontWeight: '800' },
  episode: { flexDirection: 'row', alignItems: 'center', gap: r(14), backgroundColor: '#141414', borderRadius: r(12), padding: r(14) },
  episodeTxt: { flex: 1, color: '#fff', fontSize: r(25) },
  episodeCode: { color: '#4ADE80', fontWeight: '900' },
});
