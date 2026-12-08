import { useState, useRef, useEffect } from 'react';
import {
  View, Text, TextInput, FlatList, StyleSheet,
  ActivityIndicator, TouchableOpacity, ScrollView, useWindowDimensions, Image, Alert, Modal,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import MovieCard from '../../components/MovieCard';
import api from '../../lib/api';
import { useIptvVod } from '../../lib/iptvVod';

// Módulo nativo — não existe no Expo Go (só em builds com dev-client/AAB/APK).
// O require() em si não falha (só quebra quando o hook/método é realmente
// usado), então detectamos o Expo Go via expo-constants e nem tentamos
// carregar o módulo real nesse caso; o botão de busca por voz continua na
// tela mas avisa que precisa do app instalado.
const isExpoGo = require('expo-constants').default?.executionEnvironment === 'storeClient';
let ExpoSpeechRecognitionModule = null;
let useSpeechRecognitionEvent = () => {};
if (!isExpoGo) {
  try {
    const speechMod = require('expo-speech-recognition');
    ExpoSpeechRecognitionModule = speechMod.ExpoSpeechRecognitionModule;
    useSpeechRecognitionEvent = speechMod.useSpeechRecognitionEvent;
  } catch {}
}

function EpisodeRow({ item }) {
  const router = useRouter();
  const code = `T${item.season_number}E${String(item.episode_number).padStart(2, '0')}`;
  const thumb = item.thumbnail_url || item.poster_url;
  return (
    <TouchableOpacity style={styles.epRow} onPress={() => router.push(`/serie/${item.series_id}`)} activeOpacity={0.75}>
      <View style={styles.epThumb}>{!!thumb && <Image source={{ uri: thumb }} style={StyleSheet.absoluteFill} resizeMode="cover" />}</View>
      <View style={{ flex: 1 }}>
        <Text style={styles.epTitle} numberOfLines={1}>{[item.seriesTitle, code].filter(Boolean).join(' · ')}</Text>
        <Text style={styles.epSub} numberOfLines={1}>{item.title || `Episódio ${item.episode_number}`}</Text>
      </View>
      <Ionicons name="play" size={16} color="#fff" />
    </TouchableOpacity>
  );
}

export default function BuscaScreen() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState({ movies: [], series: [], episodes: [] });
  const [loading, setLoading] = useState(false);
  const [trending, setTrending] = useState([]);
  const [trendingSeries, setTrendingSeries] = useState([]);
  const [genres, setGenres] = useState([]);
  const [selectedGenre, setSelectedGenre] = useState(null);
  const [genreDropdownOpen, setGenreDropdownOpen] = useState(false);
  const [genreContent, setGenreContent] = useState([]);
  const [genreLoading, setGenreLoading] = useState(false);
  const timer = useRef(null);
  const inputRef = useRef(null);
  const [listening, setListening] = useState(false);
  const [kind, setKind] = useState(''); // '' = tudo

  const GAP = 8;
  const PAD = 16;
  const cardW = (width - PAD * 2 - GAP * 2) / 3;

  useEffect(() => {
    // carrega trending e gêneros em paralelo
    Promise.all([
      api.get('/movies?limit=9').catch(() => ({ data: [] })),
      api.get('/series?limit=9').catch(() => ({ data: [] })),
      api.get('/genres').catch(() => ({ data: [] })),
    ]).then(([trendRes, seriesRes, genresRes]) => {
      setTrending(Array.isArray(trendRes.data) ? trendRes.data : (trendRes.data?.data ?? []));
      setTrendingSeries(Array.isArray(seriesRes.data) ? seriesRes.data : (seriesRes.data?.data ?? []));
      setGenres(Array.isArray(genresRes.data) ? genresRes.data : []);
    });
  }, []);

  // Filtra por gênero (quando sem texto digitado)
  useEffect(() => {
    if (!selectedGenre || query.trim()) return;
    setGenreLoading(true);
    Promise.all([
      api.get(`/movies?genre=${encodeURIComponent(selectedGenre)}&limit=30`).catch(() => ({ data: [] })),
      api.get(`/series?genre=${encodeURIComponent(selectedGenre)}&limit=30`).catch(() => ({ data: [] })),
    ]).then(([mRes, sRes]) => {
      const movies = (Array.isArray(mRes.data) ? mRes.data : (mRes.data?.data ?? [])).map(m => ({ ...m, _type: 'movie' }));
      const series = (Array.isArray(sRes.data) ? sRes.data : (sRes.data?.data ?? [])).map(s => ({ ...s, _type: 'series' }));
      setGenreContent([...movies, ...series]);
    }).finally(() => setGenreLoading(false));
  }, [selectedGenre]);

  const search = (q) => {
    clearTimeout(timer.current);
    if (!q.trim()) { setResults({ movies: [], series: [], episodes: [] }); return; }
    timer.current = setTimeout(async () => {
      setLoading(true);
      try {
        const params = [`q=${encodeURIComponent(q)}`, 'limit=20'];
        if (selectedGenre) params.push(`genre=${encodeURIComponent(selectedGenre)}`);
        const res = await api.get(`/search?${params.join('&')}`);
        setResults({
          movies: res.data.movies || [],
          series: res.data.series || [],
          episodes: res.data.episodes || [],
        });
      } catch {}
      setLoading(false);
    }, 350);
  };

  // Busca por voz (pt-BR). O texto reconhecido cai no mesmo fluxo de busca
  // digitada, entao acento/hifen/etc sao tratados pelo backend igual.
  useSpeechRecognitionEvent('start', () => setListening(true));
  useSpeechRecognitionEvent('end', () => setListening(false));
  useSpeechRecognitionEvent('error', () => setListening(false));
  useSpeechRecognitionEvent('result', (e) => {
    const text = e.results?.[0]?.transcript?.trim();
    if (text) { setQuery(text); search(text); }
  });

  const toggleVoice = async () => {
    if (!ExpoSpeechRecognitionModule) {
      Alert.alert('Indisponível', 'A busca por voz só funciona no app instalado (não funciona no Expo Go).');
      return;
    }
    if (listening) { ExpoSpeechRecognitionModule.stop(); return; }
    const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!perm.granted) return;
    ExpoSpeechRecognitionModule.start({ lang: 'pt-BR', interimResults: true, maxAlternatives: 1 });
  };

  const clear = () => {
    setQuery('');
    setResults({ movies: [], series: [], episodes: [] });
    inputRef.current?.focus();
  };

  const toggleGenre = (g) => {
    const next = selectedGenre === g ? null : g;
    setSelectedGenre(next);
    setGenreContent([]);
    if (query.trim()) search(query);
  };

  // IPTV: pesquisa depois de a pessoa parar de digitar
  const [iptvQuery, setIptvQuery] = useState('');
  useEffect(() => { const t = setTimeout(() => setIptvQuery(query.trim()), 600); return () => clearTimeout(t); }, [query]);
  // vale com texto, com categoria escolhida ou com os dois
  const wantsIptv = iptvQuery.length >= 2 || (!!selectedGenre && !query.trim());
  const iptvMovies = useIptvVod('movies', { search: iptvQuery, genre: selectedGenre || '', enabled: wantsIptv });
  const iptvSeries = useIptvVod('series', { search: iptvQuery, genre: selectedGenre || '', enabled: wantsIptv });
  const iptvSections = query.trim().length >= 2
    ? [['Filmes no IPTV', 'movie', iptvMovies], ['Séries no IPTV', 'series', iptvSeries]].filter(x => x[2].items.length) : [];

  const hasResults = results.movies.length + results.series.length + results.episodes.length + iptvSections.length > 0;
  const iptvByGenre = !query.trim() && selectedGenre
    ? [['Filmes no IPTV', 'movie', iptvMovies], ['Séries no IPTV', 'series', iptvSeries]].filter(x => x[2].items.length) : [];
  const showGenreContent = !query.trim() && selectedGenre && (genreContent.length > 0 || iptvByGenre.length > 0);
  const genreMovies = genreContent.filter(i => i._type === 'movie' && kind !== 'series');
  const genreSeries = genreContent.filter(i => i._type === 'series' && kind !== 'movie');
  const found = [
    ...(kind !== 'series' ? results.movies.map(item => ({ item, type: 'movie' })) : []),
    ...(kind !== 'movie' ? results.series.map(item => ({ item, type: 'series' })) : []),
  ];

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <Text style={styles.label}>Buscar filmes, séries e episódios</Text>
      <View style={styles.searchBar}>
        <TextInput
          ref={inputRef}
          style={styles.input}
          value={query}
          onChangeText={(v) => { setQuery(v); search(v); }}
          returnKeyType="search"
          autoCapitalize="none"
          accessibilityLabel="Buscar filmes, séries e episódios"
        />
        {query.length > 0 && (
          <TouchableOpacity accessibilityLabel="Limpar" onPress={clear} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Ionicons name="close-circle" size={20} color="#8B8691" />
          </TouchableOpacity>
        )}
        <TouchableOpacity accessibilityLabel="Buscar por voz" onPress={toggleVoice} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} style={{ marginLeft: 10 }}>
          <Ionicons name={listening ? 'mic' : 'mic-outline'} size={22} color={listening ? '#C81D2C' : '#8B8691'} />
        </TouchableOpacity>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={styles.chips}>
        {[['', query.trim() || selectedGenre ? 'Tudo' : 'Em alta'], ['movie', 'Filmes'], ['series', 'Séries']].map(([k, label]) => (
          <TouchableOpacity key={k || 'all'} accessibilityState={{ selected: kind === k }} style={[styles.chip, kind === k && styles.chipOn]} onPress={() => setKind(k)}>
            <Text style={[styles.chipTxt, kind === k && styles.chipTxtOn]}>{label}</Text>
          </TouchableOpacity>
        ))}
        {genres.length > 0 && (
          <TouchableOpacity style={[styles.chip, styles.chipDrop, !!selectedGenre && styles.chipOn]} onPress={() => setGenreDropdownOpen(true)}>
            <Text style={[styles.chipTxt, !!selectedGenre && styles.chipTxtOn]}>{selectedGenre || 'Todas as categorias'}</Text>
            <Ionicons name="chevron-down" size={14} color={selectedGenre ? '#111' : '#E5E5E5'} />
          </TouchableOpacity>
        )}
      </ScrollView>

      <Modal visible={genreDropdownOpen} transparent animationType="fade" onRequestClose={() => setGenreDropdownOpen(false)}>
        <TouchableOpacity style={styles.genreModalOverlay} activeOpacity={1} onPress={() => setGenreDropdownOpen(false)}>
          <View style={styles.genreModalBox}>
            <Text style={styles.genreModalTitle}>Categoria</Text>
            <ScrollView style={{ maxHeight: 380 }}>
              <TouchableOpacity
                style={styles.genreModalRow}
                onPress={() => { toggleGenre(null); setGenreDropdownOpen(false); }}
              >
                <Text style={[styles.genreModalRowText, !selectedGenre && styles.genreModalRowTextActive]}>Todas as categorias</Text>
                {!selectedGenre && <Ionicons name="checkmark" size={18} color="#C81D2C" />}
              </TouchableOpacity>
              {genres.map(g => (
                <TouchableOpacity
                  key={g}
                  style={styles.genreModalRow}
                  onPress={() => { toggleGenre(g); setGenreDropdownOpen(false); }}
                >
                  <Text style={[styles.genreModalRowText, selectedGenre === g && styles.genreModalRowTextActive]}>{g}</Text>
                  {selectedGenre === g && <Ionicons name="checkmark" size={18} color="#C81D2C" />}
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>

      {loading || genreLoading ? (
        <View style={styles.loader}><ActivityIndicator size="large" color="#C81D2C" /></View>

      ) : query.length === 0 && !selectedGenre ? (
        /* Tela inicial — Em Alta */
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.emptyContent}>
          <View style={styles.grid}>
            {(kind === 'series' ? trendingSeries : trending).map(item => (
              <MovieCard key={item.id} item={item} type={kind === 'series' ? 'series' : 'movie'} cardWidth={cardW} />
            ))}
          </View>
        </ScrollView>

      ) : query.length === 0 && showGenreContent ? (
        /* Conteúdo filtrado por gênero sem texto */
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 32 }}>
          <Text style={[styles.sectionTitle, { paddingHorizontal: PAD, marginBottom: 12 }]}>{selectedGenre}</Text>
          {genreMovies.length > 0 && (
            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionLabel}>Filmes</Text>
                <View style={styles.countBadge}><Text style={styles.countText}>{genreMovies.length}</Text></View>
              </View>
              <View style={styles.grid}>
                {genreMovies.map(item => <MovieCard key={item.id} item={item} type="movie" cardWidth={cardW} />)}
              </View>
            </View>
          )}
          {genreSeries.length > 0 && (
            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionLabel}>Séries</Text>
                <View style={styles.countBadge}><Text style={styles.countText}>{genreSeries.length}</Text></View>
              </View>
              <View style={styles.grid}>
                {genreSeries.map(item => <MovieCard key={item.id} item={item} type="series" cardWidth={cardW} />)}
              </View>
            </View>
          )}
          {iptvByGenre.filter(x => !kind || x[1] === kind).map(([label, type, vod]) => (
            <View key={label} style={styles.section}>
              <View style={styles.sectionHeader}><Text style={styles.sectionLabel}>{label}</Text></View>
              <View style={styles.grid}>
                {vod.items.map(item => <MovieCard key={`iptv-${item.id}`} item={item} type={type} cardWidth={cardW} />)}
              </View>
              {vod.hasMore && (
                <TouchableOpacity onPress={vod.loadMore} style={styles.more}>
                  <Text style={styles.moreTxt}>Ver mais do IPTV</Text>
                </TouchableOpacity>
              )}
            </View>
          ))}
        </ScrollView>

      ) : !hasResults && query.length > 0 && !iptvMovies.loading && !iptvSeries.loading ? (
        /* Sem resultados */
        <View style={styles.noResults}>
          <Ionicons name="search-outline" size={52} color="#26232B" />
          <Text style={styles.noResultsText}>Sem resultados para</Text>
          <Text style={styles.noResultsQuery}>"{query}"</Text>
        </View>

      ) : (
        /* Resultados da busca */
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 32 }}>
          {found.length > 0 && (
            <View style={styles.section}>
              <View style={styles.sectionHeader}><Text style={styles.sectionLabel}>Resultados</Text></View>
              <View style={styles.grid}>
                {found.map(({ item, type }) => <MovieCard key={`${type}-${item.id}`} item={item} type={type} cardWidth={cardW} />)}
              </View>
            </View>
          )}
          {kind !== 'movie' && results.episodes.length > 0 && (
            <View style={styles.section}>
              <View style={styles.sectionHeader}><Text style={styles.sectionLabel}>Episódios</Text></View>
              {results.episodes.map(item => <EpisodeRow key={item.id} item={item} />)}
            </View>
          )}
          {iptvSections.filter(x => !kind || x[1] === kind).map(([label, type, vod]) => (
            <View key={label} style={styles.section}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionLabel}>{label}</Text>
              </View>
              <View style={styles.grid}>
                {vod.items.map(item => <MovieCard key={`iptv-${item.id}`} item={item} type={type} cardWidth={cardW} />)}
              </View>
              {vod.hasMore && (
                <TouchableOpacity onPress={vod.loadMore} style={styles.more}>
                  <Text style={styles.moreTxt}>Ver mais do IPTV</Text>
                </TouchableOpacity>
              )}
            </View>
          ))}
          {(iptvMovies.loading || iptvSeries.loading) && <ActivityIndicator color="#C81D2C" style={{ marginVertical: 20 }} />}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0F0E11' },
  label: { color: '#8B8691', fontSize: 12.5, marginHorizontal: 16, marginTop: 10, marginBottom: 6 },
  searchBar: { flexDirection: 'row', alignItems: 'center', height: 48, marginHorizontal: 16, paddingHorizontal: 14, borderRadius: 12, backgroundColor: '#1C1A20', borderWidth: 1, borderColor: '#39353F' },
  input: { flex: 1, color: '#fff', fontSize: 16 },

  genreModalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 24 },
  genreModalBox: {
    backgroundColor: '#18161B', borderRadius: 16, borderWidth: 1, borderColor: '#2D2A33',
    paddingTop: 16, paddingBottom: 8, maxHeight: '70%',
  },
  genreModalTitle: { color: '#fff', fontSize: 15, fontWeight: '700', paddingHorizontal: 20, marginBottom: 8 },
  genreModalRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingVertical: 13,
  },
  genreModalRowText: { color: '#bbb', fontSize: 15 },
  genreModalRowTextActive: { color: '#fff', fontWeight: '700' },
  loader: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyContent: { paddingHorizontal: 16, paddingBottom: 32, paddingTop: 4 },
  section: { paddingHorizontal: 16, marginBottom: 8 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12, marginTop: 16 },
  sectionLabel: { color: '#fff', fontSize: 17, fontWeight: '800' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  noResults: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 8, padding: 32 },
  noResultsText: { color: '#555', fontSize: 15, textAlign: 'center' },
  noResultsQuery: { color: '#39353F', fontSize: 14 },
  chips: { gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
  chip: { height: 34, paddingHorizontal: 15, borderRadius: 999, borderWidth: 1, borderColor: '#39353F', justifyContent: 'center' },
  chipDrop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  chipOn: { backgroundColor: '#fff', borderColor: '#fff' },
  chipTxt: { color: '#E5E5E5', fontSize: 13, fontWeight: '600' },
  chipTxtOn: { color: '#111' },
  epRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 14 },
  epThumb: { width: 112, height: 64, borderRadius: 10, overflow: 'hidden', backgroundColor: '#222027' },
  epTitle: { color: '#fff', fontSize: 13.5, fontWeight: '800' },
  epSub: { color: '#8B8691', fontSize: 12, marginTop: 3 },
  more: { height: 48, marginTop: 14, borderRadius: 999, borderWidth: 1, borderColor: '#5A5560', alignItems: 'center', justifyContent: 'center' },
  moreTxt: { color: '#fff', fontSize: 15, fontWeight: '800' },
});
