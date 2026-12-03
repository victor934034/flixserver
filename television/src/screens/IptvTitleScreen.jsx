// Filme ou série que vem do IPTV
import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, Image, Pressable, ScrollView, FlatList, StyleSheet, ActivityIndicator, Dimensions } from 'react-native';
import api from '../lib/api';
import { useProfile } from '../contexts/ProfileContext';
import { loadIptvRows, resumeOf, iptvSubtitles, asVodEpisodes, iptvEpisodeId, iptvListId } from '../lib/iptvEpisodes';
import TogetherChooser from '../components/TogetherChooser';
import { startTogether, joinTogether } from '../lib/together';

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
  const { activeProfile } = useProfile();
  const [marks, setMarks] = useState({});
  const [last, setLast] = useState(null); // último ponto salvo deste título
  const [listItem, setListItem] = useState(null);
  const [chooser, setChooser] = useState(null);
  const listType = kind === 'series' ? 'series' : 'movie';

  // está na Minha Lista?
  useEffect(() => {
    api.get('/watchlist', { params: { profile_id: activeProfile?.id } })
      .then(res => setListItem((res.data || []).find(i => i.content_id === iptvListId(id) && i.content_type === listType) || null))
      .catch(() => {});
  }, [id, listType, activeProfile?.id]);

  const toggleList = async () => {
    try {
      if (listItem) { await api.delete(`/watchlist/${listItem.watchlist_id}`); setListItem(null); return; }
      const res = await api.post('/watchlist', {
        content_type: listType, content_id: iptvListId(id), profile_id: activeProfile?.id || null,
        title: data.title, poster_url: data.poster_url || null, year: data.year || null,
      });
      setListItem({ ...res.data, watchlist_id: res.data.id });
    } catch {}
  };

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

  // onde a pessoa parou (atualiza ao voltar do player)
  useEffect(() => {
    let alive = true, again;
    const read = () => loadIptvRows({ profileId: activeProfile?.id, vodId: String(id) }).then(rows => {
      if (!alive) return;
      const mine = rows.filter(r => r.ref.startsWith(kind === 'series' ? 's:' : 'm:'));
      setLast(mine[0] || null);
      const m = {};
      for (const r of mine) {
        const k = /:(\d+x\d+)$/.exec(r.ref)?.[1];
        if (!k || m[k]) continue;
        m[k] = { done: !!r.completed || (r.duration > 0 && r.progress >= r.duration * 0.9), ratio: r.duration > 0 ? Math.min(r.progress / r.duration, 1) : 0 };
      }
      setMarks(m);
    });
    read();
    const off = navigation.addListener('focus', () => { read(); again = setTimeout(read, 1500); });
    return () => { alive = false; clearTimeout(again); off(); };
  }, [id, kind, activeProfile?.id]);

  // ref guarda onde parou; legenda em português buscada na hora (o IPTV não traz legenda)
  const playerParams = async (title, tracks, version, ep) => {
    const ref = kind === 'series' ? `s:${id}:${ep.season_number}x${ep.episode_number}` : `m:${id}`;
    const [startAt, subs] = await Promise.all([
      resumeOf(ref, { profileId: activeProfile?.id, vodId: String(id) }),
      iptvSubtitles({ tmdb: data.tmdb_id, kind: ep ? 'episode' : 'movie', season: ep?.season_number, episode: ep?.episode_number }),
    ]);
    return {
      url: tracks[version], title, tracks, subtitles: subs, startAt: startAt > 5 ? startAt : null, poster: data.poster_url || null,
      // série: o player recebe a lista para o anterior e o próximo episódio
      seriesContext: ep ? { seriesTitle: data.title, episodes: asVodEpisodes(data.episodes, id), currentEpId: iptvEpisodeId(ep.season_number, ep.episode_number) } : null,
      contentMeta: { iptv_ref: ref, iptv_tmdb: data.tmdb_id || null, iptv_meta: { title: data.title, episode_title: ep?.title || '', poster_url: data.poster_url || '' } },
    };
  };
  const play = async (...args) => navigation.navigate('Player', await playerParams(...args));

  // "Assistir juntos": o filme, ou o episódio em que parou (senão o primeiro)
  const openTogether = async () => {
    let ep = null;
    if (kind === 'series') {
      const all = data.episodes || [];
      const m = last && /:(\d+)x(\d+)$/.exec(last.ref);
      ep = (m && all.find(e => e.season_number === Number(m[1]) && e.episode_number === Number(m[2]))) || all[0];
      if (!ep) return;
    }
    const tracks = ep ? ep.versions : data.versions;
    const version = tracks.dubbing ? 'dubbing' : 'subtitled';
    setChooser(await playerParams(ep ? `${data.title} · ${code(ep)} · ${ep.title}` : data.title, tracks, version, ep));
  };
  const watchTogether = async (params) => {
    if (!params) return;
    try { await startTogether(navigation, { ...params, startAt: null }); }
    catch { navigation.navigate('Player', params); }
  };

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
        <Text style={s.title} numberOfLines={2}>{data.title}</Text>
        <Text style={s.meta}>{[data.year, data.genre, data.duration].filter(Boolean).join(' · ')}</Text>
        {data.synopsis ? <Text style={s.synopsis} numberOfLines={kind === 'series' ? 2 : 7}>{data.synopsis}</Text> : null}

        <View style={s.row}>
          {kind === 'movies' && versions.map((v, i) => (
            <Btn key={v} preferred={i === 0} label={`${last && !last.completed && last.progress > 5 ? 'Continuar' : 'Assistir'} ${VERSION_LABEL[v] || v}`} onPress={() => play(data.title, data.versions, v)} />
          ))}
          <Btn label={listItem ? '✓ Na Minha Lista' : '+ Minha Lista'} onPress={toggleList} />
          <Btn label="Assistir juntos" onPress={openTogether} />
          <Btn label="Voltar" preferred={kind === 'movies' && !versions.length} onPress={() => navigation.goBack()} />
        </View>
        <TogetherChooser
          visible={!!chooser}
          title={chooser?.title}
          onCreate={() => watchTogether(chooser)}
          onJoin={room => joinTogether(navigation, room)}
          onClose={() => setChooser(null)}
        />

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
                  <Text style={s.episodeTxt} numberOfLines={1}>
                    <Text style={s.episodeCode}>{code(item)}  </Text>{item.title}
                    {marks[`${item.season_number}x${item.episode_number}`]?.done ? '  ✓ Visto' : ''}
                    {!marks[`${item.season_number}x${item.episode_number}`]?.done && marks[`${item.season_number}x${item.episode_number}`]?.ratio > 0.01 ? `  · ${Math.round(marks[`${item.season_number}x${item.episode_number}`].ratio * 100)}%` : ''}
                  </Text>
                  {Object.keys(item.versions).map(v => (
                    <Btn small key={v} label={`▶ ${VERSION_LABEL[v] || v}`} onPress={() => play(`${data.title} · ${code(item)} · ${item.title}`, item.versions, v, item)} />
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
