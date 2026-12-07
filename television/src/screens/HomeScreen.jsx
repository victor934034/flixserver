import React, { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import {
  View, Text, StyleSheet, Pressable,
  FlatList, ScrollView, Animated, Dimensions, Image,
  ActivityIndicator, findNodeHandle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import api from '../lib/api';
import Surprise from '../components/Surprise';
import { openTutorial, onHome, onSurprise } from '../lib/tutorial';
import { useWatched } from '../lib/watched';
import ArrivedNotice from '../components/ArrivedNotice';
import { useAuth } from '../contexts/AuthContext';
import { useProfile } from '../contexts/ProfileContext';
import { useTvCatalog, searchIptv, itemKey } from '../lib/iptvCatalog';

// ─── Screen scale ─────────────────────────────────────────────────────────────
const { width: W, height: H } = Dimensions.get('window');
const S = Math.min(W / 1920, H / 1080);
const r = v => Math.max(1, Math.round(v * S));

const SIDEBAR_SM = r(72);
const SIDEBAR_LG = r(290);
// Pôster 2:3 (padrão de capa) em vez de miniatura 16:9 — a maioria dos
// títulos só tem poster_url preenchido, então cover 16:9 cortava/mostrava
// vazio boa parte do tempo.
const CARD_W     = r(180);
const CARD_H     = Math.round(CARD_W * 3 / 2);
const CARD_GAP   = r(16);
const ICON_SZ    = r(24);

const NAV = [
  { icon: 'home',          label: 'Início',      idx: 0 },
  { icon: 'film-outline',  label: 'Filmes',      idx: 1 },
  { icon: 'tv-outline',    label: 'Séries',      idx: 2 },
  { icon: 'heart-outline', label: 'Minha Lista', idx: 3 },
  { icon: 'search',        label: 'Buscar',      idx: 4 },
  { icon: 'radio-outline', label: 'IPTV',        idx: 5 },
];

// ─── TVPressable ──────────────────────────────────────────────────────────────
const TVPressable = React.forwardRef(function TVPressable(
  { children, style, onPress, onFocus, onBlur, hasTVPreferredFocus, focusable = true, nextFocusUp, nextFocusDown, nextFocusLeft, nextFocusRight }, ref
) {
  return (
    <Pressable
      ref={ref}
      focusable={focusable}
      hasTVPreferredFocus={hasTVPreferredFocus}
      onFocus={onFocus}
      onBlur={onBlur}
      onPress={onPress}
      nextFocusUp={nextFocusUp}
      nextFocusDown={nextFocusDown}
      nextFocusLeft={nextFocusLeft}
      nextFocusRight={nextFocusRight}
      style={style}
    >
      {children}
    </Pressable>
  );
});

// ─── NavItem ──────────────────────────────────────────────────────────────────
const NavItem = React.forwardRef(function NavItem(
  { icon, label, labelOp, active, danger, onFocus, onBlur, onPress, hasTVPreferredFocus, focusable = true, nextFocusUp, nextFocusDown, nextFocusRight }, ref
) {
  const [foc, setFoc] = useState(false);
  return (
    <TVPressable
      ref={ref}
      focusable={focusable}
      hasTVPreferredFocus={hasTVPreferredFocus}
      onFocus={() => { setFoc(true); onFocus?.(); }}
      onBlur={() => { setFoc(false); onBlur?.(); }}
      onPress={onPress}
      nextFocusUp={nextFocusUp}
      nextFocusDown={nextFocusDown}
      nextFocusRight={nextFocusRight}
      style={s.navItem}
    >
      <View style={[
        s.navPill,
        foc && (danger ? s.navPillDanger : s.navPillFoc),
        active && !foc && s.navPillActive,
      ]}>
        <View style={s.navIconWrap}>
          <Ionicons
            name={icon}
            size={ICON_SZ}
            color={foc ? '#fff' : active ? '#fff' : danger ? '#E50914' : '#888'}
          />
          {active && !foc && <View style={s.navActiveDot} />}
        </View>
        <Animated.Text
          style={[s.navLabel, (foc || active) && s.navLabelFoc, { opacity: labelOp }]}
          numberOfLines={1}
        >
          {label}
        </Animated.Text>
      </View>
    </TVPressable>
  );
});

// Series so mostra selo quando P&B (audio DUB/LEG/CAM varia por episodio,
// nao faz sentido resumir num card so). Filme mostra a versao mais notavel.
function getVersionBadge(item) {
  const isSeries = item.total_seasons !== undefined;
  if (isSeries) return item.has_bw ? 'P&B' : null;
  if (item.file_bw) return 'P&B';
  if (item.file_cinema) return 'CAM';
  if (item.file_dubbing) return 'DUB';
  if (item.file_subtitled) return 'LEG';
  if (item.file_4k) return '4K';
  if (item.file_color) return 'COR';
  return null;
}

// ─── ContentCard ──────────────────────────────────────────────────────────────
const ContentCard = React.forwardRef(function ContentCard({ item, onPress, onFocus: notifyRow, nextFocusUp }, ref) {
  const [foc, setFoc]   = useState(false);
  const [imgOk, setImgOk] = useState(true);

  // Poster (capa oficial) primeiro — backdrop e uma cena do meio do filme
  // (nao e o que a pessoa espera ver no card) e vem em resolucao "original"
  // do TMDB (bem mais pesada), o que tambem derrubava boa parte dos
  // carregamentos.
  const img   = item.poster_url || item.backdrop_url;
  const title = item.title || item.name || '';
  const versionBadge = getVersionBadge(item);
  const isSer = item.total_seasons !== undefined || item.content_type === 'series';
  const seen = useWatched().has(isSer ? 'series' : 'movie', item.id);

  return (
    <TVPressable
      ref={ref}
      onFocus={() => { setFoc(true); notifyRow?.(); }}
      onBlur={() => setFoc(false)}
      onPress={onPress}
      nextFocusUp={nextFocusUp}
      style={{ marginRight: CARD_GAP }}
    >
      <View style={[s.cardFrame, foc && s.cardFrameFoc]}>
        <View style={s.cardImgWrap}>
          {img && imgOk
            ? <Image source={{ uri: img }} style={StyleSheet.absoluteFill} resizeMode="cover" onError={() => setImgOk(false)} />
            : (
              <View style={[StyleSheet.absoluteFill, s.cardFallback]}>
                <Ionicons name={isSer ? 'tv-outline' : 'film-outline'} size={r(36)} color="#3a3a3a" />
              </View>
            )
          }
          {!!item.rank && <Text style={s.cardRank}>{item.rank}</Text>}
          {seen && <Text style={{ position: 'absolute', right: r(10), bottom: r(10), zIndex: 2, backgroundColor: '#4ade80', color: '#052e12', fontSize: r(20), fontWeight: '900', paddingHorizontal: r(10), paddingVertical: r(4), borderRadius: r(8) }}>✓ VISTO</Text>}
          {versionBadge && (
            <View style={s.cardVerBadge}>
              <Text style={s.cardVerBadgeTxt}>{versionBadge}</Text>
            </View>
          )}
          {foc && (
            <View style={s.cardOverlay}>
              <Ionicons name="play-circle" size={r(46)} color="rgba(255,255,255,0.95)" />
            </View>
          )}
        </View>
      </View>
      <Text style={[s.cardTitle, foc && s.cardTitleFoc]} numberOfLines={1}>{title}</Text>
    </TVPressable>
  );
});

// ─── ContentRow ───────────────────────────────────────────────────────────────
function ContentRow({ title, data, onSelect, onFocus, firstItemRef, upRef, onLayout }) {
  const listRef = useRef(null);

  if (!data?.length) return null;

  return (
    <View style={s.row} onLayout={onLayout}>
      <Text style={s.rowTitle}>{title}</Text>
      <View style={s.rowListWrap}>
        <FlatList
          ref={listRef}
          data={data}
          horizontal
          keyExtractor={it => String(it.id)}
          showsHorizontalScrollIndicator={false}
          removeClippedSubviews={false}
          keyboardShouldPersistTaps="always"
          contentContainerStyle={{ paddingRight: r(40) }}
          getItemLayout={(_, i) => ({ length: CARD_W + CARD_GAP, offset: (CARD_W + CARD_GAP) * i, index: i })}
          onScrollToIndexFailed={() => {}}
          renderItem={({ item, index }) => (
            <ContentCard
              ref={index === 0 ? firstItemRef : undefined}
              item={item}
              onPress={() => onSelect(item)}
              nextFocusUp={index === 0 ? findNodeHandle(upRef?.current) : undefined}
              onFocus={() => {
                onFocus?.();
                try { listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.15 }); } catch {}
              }}
            />
          )}
        />
        <LinearGradient
          colors={['transparent', 'rgba(0,0,0,0.85)']}
          start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
          style={s.rowFade}
          pointerEvents="none"
        />
      </View>
    </View>
  );
}

// ─── HeroBtn ──────────────────────────────────────────────────────────────────
const HeroBtn = React.forwardRef(function HeroBtn(
  { icon, label, primary, onPress, onFocus, hasTVPreferredFocus, nextFocusDown, nextFocusUp }, ref
) {
  const [foc, setFoc] = useState(false);
  return (
    <TVPressable
      ref={ref}
      hasTVPreferredFocus={hasTVPreferredFocus}
      onPress={onPress}
      onFocus={() => { setFoc(true); onFocus?.(); }}
      onBlur={() => setFoc(false)}
      nextFocusDown={nextFocusDown}
      nextFocusUp={nextFocusUp}
      style={[s.heroBtn, primary ? s.heroBtnPri : s.heroBtnSec, foc && s.heroBtnFoc]}
    >
      <View style={s.heroBtnRow}>
        <Ionicons name={icon} size={r(20)} color={primary && !foc ? '#000' : '#fff'} />
        <Text style={[s.heroBtnTxt, primary && !foc && { color: '#000' }]}>{label}</Text>
      </View>
    </TVPressable>
  );
});

// ─── Keyboard key ─────────────────────────────────────────────────────────────
function KeyBtn({ label, onPress, wide, hasTVPreferredFocus }) {
  const [foc, setFoc] = useState(false);
  const isSpc = label === 'SPC';
  const isDel = label === '⌫';
  return (
    <TVPressable
      hasTVPreferredFocus={hasTVPreferredFocus}
      onPress={onPress}
      onFocus={() => setFoc(true)}
      onBlur={() => setFoc(false)}
      style={[s.kbKey, foc && s.kbKeyFoc, isSpc && s.kbKeySpc, isDel && s.kbKeyDel]}
    >
      <Text style={[s.kbKeyTxt, foc && s.kbKeyTxtFoc]}>
        {isSpc ? 'ESPAÇO' : label}
      </Text>
    </TVPressable>
  );
}

// ─── Suggestion row ───────────────────────────────────────────────────────────
function SugItem({ item, onPress }) {
  const [foc, setFoc] = useState(false);
  const isS = item.total_seasons !== undefined;
  return (
    <TVPressable
      onPress={onPress}
      onFocus={() => setFoc(true)}
      onBlur={() => setFoc(false)}
      style={[s.sugItem, foc && s.sugItemFoc]}
    >
      <Ionicons name={isS ? 'tv-outline' : 'film-outline'} size={r(15)} color={foc ? '#E50914' : '#484848'} />
      <Text style={[s.sugTxt, foc && s.sugTxtFoc]} numberOfLines={1}>
        {item.title || item.name}
      </Text>
      <Ionicons name="chevron-forward" size={r(13)} color={foc ? '#666' : '#2a2a2a'} />
    </TVPressable>
  );
}

const KB_ROWS = [
  ['SPC','⌫'],
  ['a','b','c','d','e','f'],
  ['g','h','i','j','k','l'],
  ['m','n','o','p','q','r'],
  ['s','t','u','v','w','x'],
  ['y','z','1','2','3','4'],
  ['5','6','7','8','9','0'],
];

const LEFT_W   = r(370);
const GRID_COLS = 3;
const GRID_GAP  = r(10);
const CATALOG_COLS = 6; // grade de catalogo completo (Filmes/Series) usa a tela toda

// ─── Grid card (search results) ───────────────────────────────────────────────
const GridCard = React.forwardRef(function GridCard({ item, onPress, onFocus: notifyRow, nextFocusUp }, ref) {
  const [foc, setFoc] = useState(false);
  const [imgOk, setImgOk] = useState(true);
  const img   = item.poster_url || item.backdrop_url;
  const title = item.title || item.name || '';
  const versionBadge = getVersionBadge(item);
  const isSer = item.total_seasons !== undefined || item.content_type === 'series';
  return (
    <TVPressable
      ref={ref}
      onFocus={() => { setFoc(true); notifyRow?.(); }}
      onBlur={() => setFoc(false)}
      onPress={onPress}
      nextFocusUp={nextFocusUp}
      style={s.gridItem}
    >
      <View style={[s.gridFrame, foc && s.gridFrameFoc]}>
        <View style={s.gridImgWrap}>
          {img && imgOk
            ? <Image source={{ uri: img }} style={StyleSheet.absoluteFill} resizeMode="cover" onError={() => setImgOk(false)} />
            : (
              <View style={[StyleSheet.absoluteFill, s.cardFallback]}>
                <Ionicons name={isSer ? 'tv-outline' : 'film-outline'} size={r(30)} color="#3a3a3a" />
              </View>
            )
          }
          {item.iptv && (
            <View style={s.iptvBadge}>
              <Text style={s.iptvBadgeTxt}>IPTV</Text>
            </View>
          )}
          {versionBadge && (
            <View style={s.cardVerBadge}>
              <Text style={s.cardVerBadgeTxt}>{versionBadge}</Text>
            </View>
          )}
          {foc && (
            <View style={s.cardOverlay}>
              <Ionicons name="play-circle" size={r(42)} color="rgba(255,255,255,0.95)" />
            </View>
          )}
        </View>
      </View>
      <Text style={[s.gridTitle, foc && s.gridTitleFoc]} numberOfLines={1}>{title}</Text>
    </TVPressable>
  );
});

// ─── Netflix-style search panel ───────────────────────────────────────────────
function SearchPanel({ query, onKey, results, defaultItems = [], placeholder, loading, onSelect, onFocus: notifyFocus }) {
  const searchItems = [...results.movies, ...results.series];
  const allItems    = query ? searchItems : defaultItems;
  const suggestions = allItems.slice(0, 8);

  return (
    <View style={s.spRoot}>
      {/* Top: query display */}
      <View style={s.spHeader}>
        <Ionicons name="search" size={r(20)} color="#E50914" />
        {query ? (
          <Text style={s.spQueryTxt} numberOfLines={1}>
            {query}<Text style={s.spCursor}> |</Text>
          </Text>
        ) : (
          <Text style={s.spQueryPh} numberOfLines={1}>{placeholder || 'Digite para buscar…'}</Text>
        )}
        {loading && <ActivityIndicator color="#E50914" size="small" style={{ marginLeft: r(10) }} />}
      </View>

      {/* Body */}
      <View style={s.spBody}>
        {/* LEFT — keyboard + sugestões abaixo */}
        <View style={s.spLeft}>
          {/* Keyboard */}
          <View>
            {KB_ROWS.map((row, ri) => (
              <View key={ri} style={s.spKbRow}>
                {row.map((key, ki) => (
                  <KeyBtn
                    key={key}
                    label={key}
                    onPress={() => { onKey(key); notifyFocus?.(); }}
                    wide={key === 'SPC'}
                    hasTVPreferredFocus={ri === 1 && ki === 0}
                  />
                ))}
              </View>
            ))}
          </View>

          {/* Sugestões abaixo do teclado */}
          {suggestions.length > 0 && (
            <View style={s.spSugWrap}>
              <Text style={s.spSugLabel}>Sugestões</Text>
              {suggestions.map(item => (
                <SugItem
                  key={itemKey(item)}
                  item={item}
                  onPress={() => { onSelect(item); notifyFocus?.(); }}
                />
              ))}
            </View>
          )}
          {!loading && !!query && searchItems.length === 0 && (
            <Text style={s.spSugEmpty}>Nenhum resultado para "{query}"</Text>
          )}
        </View>

        {/* RIGHT — grid 3 colunas */}
        <View style={s.spRight}>
          <Text style={s.spGridLabel}>
            {query
              ? (allItems.length > 0
                  ? `${allItems.length} resultado${allItems.length !== 1 ? 's' : ''}`
                  : (!loading ? `Sem resultados para "${query}"` : ''))
              : 'Catálogo'}
          </Text>
          <FlatList
            key="grid"
            data={allItems}
            numColumns={GRID_COLS}
            keyExtractor={itemKey}
            showsVerticalScrollIndicator={false}
            removeClippedSubviews={false}
            columnWrapperStyle={{ gap: GRID_GAP, marginBottom: GRID_GAP }}
            contentContainerStyle={{ paddingBottom: r(32) }}
            renderItem={({ item }) => (
              <GridCard
                item={item}
                onPress={() => { onSelect(item); notifyFocus?.(); }}
                onFocus={notifyFocus}
              />
            )}
          />
        </View>
      </View>
    </View>
  );
}

// ─── Filtros do catálogo (iguais ao app): data de lançamento, nota mínima e ordem
const YEAR = new Date().getFullYear();
const DATE_PRESETS = [
  { key: '',      label: 'Qualquer data' },
  { key: '30d',   label: 'Últimos 30 dias' },
  { key: '180d',  label: 'Últimos 6 meses' },
  { key: 'year',  label: `Este ano (${YEAR})` },
  { key: '2020s', label: 'Anos 2020' },
  { key: '2010s', label: 'Anos 2010' },
  { key: '2000s', label: 'Anos 2000' },
  { key: '1990s', label: 'Anos 90' },
];
const RATINGS = [0, 5, 6, 7, 8, 9];
const SORTS = [
  { key: 'az',      label: 'A–Z' },
  { key: 'release', label: 'Lançamento' },
  { key: 'oldest',  label: 'Mais antigos' },
  { key: 'rating',  label: 'Melhor avaliados' },
];
const nextOf = (list, cur, keyOf) => list[(list.findIndex(x => keyOf(x) === cur) + 1) % list.length];
const yearOf = it => Number(it.year ?? it.year_start) || 0;
function matchDate(it, key) {
  if (!key) return true;
  if (key === '30d' || key === '180d') {
    if (!it.release_date) return false;
    const from = new Date(Date.now() - (key === '30d' ? 30 : 180) * 86400000).toISOString().slice(0, 10);
    const today = new Date().toISOString().slice(0, 10);
    return it.release_date >= from && it.release_date <= today;
  }
  const y = yearOf(it);
  if (key === 'year') return y === YEAR;
  const start = Number(key.slice(0, 4));
  return y >= start && y <= start + 9;
}

const FilterBtn = React.forwardRef(function FilterBtn({ label, active, onPress, onFocus, nextFocusUp, nextFocusDown, nextFocusLeft, nextFocusRight }, ref) {
  const [foc, setFoc] = useState(false);
  return (
    <TVPressable
      ref={ref}
      onPress={onPress}
      onFocus={() => { setFoc(true); onFocus?.(); }}
      onBlur={() => setFoc(false)}
      nextFocusUp={nextFocusUp}
      nextFocusDown={nextFocusDown}
      nextFocusLeft={nextFocusLeft}
      nextFocusRight={nextFocusRight}
      style={[s.genreBtn, active && s.filterBtnOn, foc && s.genreBtnFoc]}
    >
      <Text style={[s.genreBtnTxt, foc && s.genreBtnTxtFoc]} numberOfLines={1}>{label}</Text>
    </TVPressable>
  );
});

// ─── Genre filter dropdown (Filmes/Series) ────────────────────────────────────
const GenreButton = React.forwardRef(function GenreButton(
  { label, open, onPress, onFocus, nextFocusUp, nextFocusDown, nextFocusRight }, ref
) {
  const [foc, setFoc] = useState(false);
  return (
    <TVPressable
      ref={ref}
      onPress={onPress}
      onFocus={() => { setFoc(true); onFocus?.(); }}
      onBlur={() => setFoc(false)}
      nextFocusUp={nextFocusUp}
      nextFocusDown={nextFocusDown}
      nextFocusRight={nextFocusRight}
      style={[s.genreBtn, foc && s.genreBtnFoc]}
    >
      <Ionicons name="options-outline" size={r(16)} color={foc ? '#fff' : '#ccc'} />
      <Text style={[s.genreBtnTxt, foc && s.genreBtnTxtFoc]} numberOfLines={1}>
        Categoria: {label}
      </Text>
      <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={r(14)} color={foc ? '#fff' : '#888'} />
    </TVPressable>
  );
});

const SectionSearchBtn = React.forwardRef(function SectionSearchBtn(
  { onPress, onFocus, nextFocusUp, nextFocusDown, nextFocusLeft }, ref
) {
  const [foc, setFoc] = useState(false);
  return (
    <TVPressable
      ref={ref}
      onPress={onPress}
      onFocus={() => { setFoc(true); onFocus?.(); }}
      onBlur={() => setFoc(false)}
      nextFocusUp={nextFocusUp}
      nextFocusDown={nextFocusDown}
      nextFocusLeft={nextFocusLeft}
      style={[s.sectionSearchBtn, foc && s.sectionSearchBtnFoc]}
    >
      <Ionicons name="search" size={r(20)} color={foc ? '#fff' : '#ccc'} />
    </TVPressable>
  );
});

function GenreOption({ label, selected, onPress, hasTVPreferredFocus }) {
  const [foc, setFoc] = useState(false);
  return (
    <TVPressable
      hasTVPreferredFocus={hasTVPreferredFocus}
      onPress={onPress}
      onFocus={() => setFoc(true)}
      onBlur={() => setFoc(false)}
      style={[s.genreOption, foc && s.genreOptionFoc]}
    >
      <Text style={[s.genreOptionTxt, (foc || selected) && s.genreOptionTxtFoc]} numberOfLines={1}>
        {label}
      </Text>
      {selected && <Ionicons name="checkmark" size={r(15)} color={foc ? '#fff' : '#E50914'} />}
    </TVPressable>
  );
}

// ─── EmptyState ───────────────────────────────────────────────────────────────
function EmptyState({ icon, title, desc }) {
  return (
    <View style={s.emptyState}>
      <Ionicons name={icon} size={r(54)} color="#2a2a2a" />
      <Text style={s.emptyTitle}>{title}</Text>
      {!!desc && <Text style={s.emptyDesc}>{desc}</Text>}
    </View>
  );
}

// ─── HomeScreen ───────────────────────────────────────────────────────────────
export default function HomeScreen({ navigation }) {
  const { logout, user } = useAuth();
  const { activeProfile, clearProfile } = useProfile();

  const [activeNav, setActiveNav]       = useState(0);
  const [featured, setFeatured]         = useState(null);
  const [sections, setSections]         = useState([]);
  const [watchlist, setWatchlist]       = useState([]);
  const [watchLoading, setWatchLoading] = useState(false);
  const [searchQuery, setSearchQuery]   = useState('');
  const [searchResults, setSearchResults] = useState({ movies: [], series: [] });
  const [searchLoading, setSearchLoading] = useState(false);
  const [sidebarOpen, setSidebarOpen]   = useState(false);
  // Catalogo completo pras abas Filmes/Series — sem secoes de
  // "Lançamentos"/"Populares", só a listagem inteira (igual LG/Tizen).
  const [catalogMovies, setCatalogMovies] = useState(null);
  const [catalogSeries, setCatalogSeries] = useState(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogGenre, setCatalogGenre]   = useState(null); // filtro ativo (Filmes/Series)
  const [dateKey, setDateKey]         = useState('');
  const [minRating, setMinRating]     = useState(0);
  const [sortKey, setSortKey]         = useState('az');
  const [genreOpen, setGenreOpen]         = useState(false);
  const [onlyIptv, setOnlyIptv]           = useState(false);
  // Quem tem IPTV: os dois catálogos juntos, vindos do servidor
  const vod = useTvCatalog({
    kind: activeNav === 1 ? 'movies' : activeNav === 2 ? 'series' : null, profile: activeProfile,
    genre: catalogGenre, date: dateKey, rating: minRating, sortKey, onlyIptv,
  });
  const hasVod = !!vod.merged || onlyIptv;
  const sourceBtnRef = useRef(null);
  const [searchTypeFilter, setSearchTypeFilter] = useState(null); // 'movie' | 'series' | null
  const [recommendations, setRecommendations] = useState([]);
  const [surprise, setSurprise] = useState(false);

  const sidebarW  = useRef(new Animated.Value(SIDEBAR_SM)).current;
  const overlayOp = useRef(new Animated.Value(0)).current;
  const labelOp   = useRef(new Animated.Value(0)).current;
  const [grabContentFocus,  setGrabContentFocus]  = useState(false);
  const [grabFirstNavFocus, setGrabFirstNavFocus] = useState(false);
  const sidebarVisited = useRef(false);
  const blurTimer = useRef(null);
  const searchTimer = useRef(null);
  const latestSearch = useRef('');

  // Refs da barra lateral — cadeia de foco explicita (nextFocusUp/Down/Right).
  // Sem isso o algoritmo automatico do Android TV se perde nessa lista vertical
  // (a mesma classe de bug corrigida no login e no player): descer passava do
  // "Sair" de um jeito estranho e so soltava o foco pro conteudo depois de um
  // segundo "baixo" extra.
  const navRefs = useRef(NAV.map(() => React.createRef())).current;
  const sairRef = useRef(null);
  const trocarRef = useRef(null);
  const ajudaRef = useRef(null);
  const contentLandingRef = useRef(null);
  // Primeiro card focável abaixo do herói (linha 0 do carrossel, ou primeiro
  // item da grade de catálogo) — o botão "Assistir" aponta pra ele
  // explicitamente, senão o algoritmo espacial do Android escolhia o item
  // "Início" da sidebar ao apertar BAIXO (os dois ficam perto do topo).
  // Refs de foco pra travar CIMA/BAIXO dentro do conteúdo, sem nunca vazar
  // pra sidebar: os botões do herói se auto-travam no CIMA (fica no mesmo
  // lugar) e cada fileira (ou a grade de catálogo) aponta CIMA pro primeiro
  // item da fileira anterior — ou pro herói, na primeira. getRowRef(0)
  // também é o alvo do BAIXO a partir do herói.
  const assistirRef = useRef(null);
  const maisInfoRef = useRef(null);
  const genreBtnRef = useRef(null);
  const dateBtnRef = useRef(null);
  const ratingBtnRef = useRef(null);
  const sortBtnRef = useRef(null);
  const searchBtnRef = useRef(null);
  const rowRefsMap = useRef({}).current;
  function getRowRef(i) {
    if (!rowRefsMap[i]) rowRefsMap[i] = { current: null };
    return rowRefsMap[i];
  }
  // Alvo do BAIXO a partir do herói: nas telas de Filmes/Series existe uma
  // barra de categoria/busca ENTRE o herói e a grade — sem isso o BAIXO do
  // herói pulava direto pra grade, tornando os dois botões da barra
  // inalcançáveis (nunca recebiam foco vindo de lugar nenhum).
  function catalogFirstFocusRef() {
    if (activeNav === 1 || activeNav === 2) {
      return (catalogGenres.length > 0 ? genreBtnRef.current : searchBtnRef.current) || getRowRef(0).current;
    }
    return getRowRef(0).current;
  }
  // Scroll manual das fileiras (home/Minha Lista): o auto-scroll padrão do
  // Android só rola o mínimo pra deixar o card focado visível, cortando a
  // fileira ao meio (título fica escondido acima da borda). Guarda o Y de
  // cada fileira no layout e rola até ela inteira sempre que algum card dela
  // ganha foco.
  const homeScrollRef = useRef(null);
  const rowYRef = useRef({});
  function scrollToRow(i) {
    const y = rowYRef.current[i];
    if (y == null) return;
    homeScrollRef.current?.scrollTo({ y: Math.max(0, y - r(16)), animated: true });
  }
  const [, forceFocusRewire] = useState(0);

  // Sidebar animation
  useEffect(() => {
    Animated.parallel([
      Animated.timing(sidebarW,  { toValue: sidebarOpen ? SIDEBAR_LG : SIDEBAR_SM, duration: 220, useNativeDriver: false }),
      Animated.timing(overlayOp, { toValue: sidebarOpen ? 1 : 0, duration: 220, useNativeDriver: false }),
      Animated.timing(labelOp,   { toValue: sidebarOpen ? 1 : 0, duration: sidebarOpen ? 140 : 60, delay: sidebarOpen ? 90 : 0, useNativeDriver: true }),
    ]).start();
  }, [sidebarOpen]);

  // Search debounce
  useEffect(() => {
    if (activeNav !== 4) return;
    clearTimeout(searchTimer.current);
    latestSearch.current = ''; // descarta o IPTV de uma busca anterior
    if (!searchQuery.trim()) {
      setSearchResults({ movies: [], series: [] });
      setSearchLoading(false);
      return;
    }
    setSearchLoading(true);
    searchTimer.current = setTimeout(async () => {
      try {
        const q = encodeURIComponent(searchQuery.trim());
        // Se aberta pelo botão de busca do Filmes/Series, busca só naquele tipo.
        const [mr, sr] = await Promise.all([
          searchTypeFilter === 'series' ? { data: [] } : api.get(`/movies/search?q=${q}`).catch(() => ({ data: [] })),
          searchTypeFilter === 'movie' ? { data: [] } : api.get(`/series/search?q=${q}`).catch(() => ({ data: [] })),
        ]);
        const own = { movies: Array.isArray(mr.data) ? mr.data : [], series: Array.isArray(sr.data) ? sr.data : [] };
        setSearchResults(own);
        const asked = searchQuery;
        latestSearch.current = asked;
        searchIptv(asked, searchTypeFilter === 'movie' ? ['movies'] : searchTypeFilter === 'series' ? ['series'] : ['movies', 'series'])
          .then(extra => {
            if (latestSearch.current !== asked) return;
            setSearchResults({ movies: own.movies.concat(extra.movies), series: own.series.concat(extra.series) });
          });
      } finally {
        setSearchLoading(false);
      }
    }, 500);
    return () => clearTimeout(searchTimer.current);
  }, [searchQuery, activeNav, searchTypeFilter]);

  // Load watchlist when tab selected
  useEffect(() => {
    if (activeNav === 3 && watchlist.length === 0) loadWatchlist();
  }, [activeNav]);

  // Carrega o catalogo completo (sem secoes) na primeira vez que a aba
  // Filmes ou Series e aberta.
  useEffect(() => {
    if (activeNav === 1 && catalogMovies === null) loadCatalog('movie');
    if (activeNav === 2 && catalogSeries === null) loadCatalog('series');
  }, [activeNav]); // eslint-disable-line react-hooks/exhaustive-deps

  async function loadCatalog(type) {
    setCatalogLoading(true);
    try {
      const endpoint = type === 'movie' ? '/movies' : '/series';
      const { data } = await api.get(endpoint, { params: { limit: 500, sort: 'title', order: 'asc' } });
      const list = Array.isArray(data?.data) ? data.data : [];
      if (type === 'movie') setCatalogMovies(list);
      else setCatalogSeries(list);
    } catch {
      if (type === 'movie') setCatalogMovies([]);
      else setCatalogSeries([]);
    } finally {
      setCatalogLoading(false);
    }
  }

  // Called when "Início" (idx 0) receives focus
  const onHomeNavFoc = useCallback(() => {
    clearTimeout(blurTimer.current);
    setSidebarOpen(true);
    sidebarVisited.current = true;
    setGrabFirstNavFocus(false); // already on correct item
  }, []);

  // Called when any other nav item receives focus
  const onOtherNavFoc = useCallback(() => {
    clearTimeout(blurTimer.current);
    setSidebarOpen(true);
    if (!sidebarVisited.current) {
      sidebarVisited.current = true;
      setGrabFirstNavFocus(true); // redirect to Início
    }
  }, []);

  const onSidebarBlur = useCallback(() => { blurTimer.current = setTimeout(() => setSidebarOpen(false), 160); }, []);
  const onContentFoc  = useCallback(() => {
    clearTimeout(blurTimer.current);
    setSidebarOpen(false);
  }, []);

  // Subscription gate
  useEffect(() => {
    api.get('/settings').then(({ data }) => {
      if (data.subscription_enabled !== 'true') return;
      api.get('/auth/me').then(({ data: me }) => {
        const valid = me?.plan && me?.plan_expires_at && new Date(me.plan_expires_at).getTime() > Date.now();
        if (!valid) navigation.replace('Subscription');
      }).catch(() => {});
    }).catch(() => {});
  }, []);

  // Atualização automática: confere a versão do catálogo e recarrega sozinho
  const loadDataRef = useRef(null);
  useEffect(() => {
    let last = null;
    const check = async () => {
      try {
        const { data } = await api.get('/content-version');
        if (last !== null && data?.v !== last) loadDataRef.current?.();
        if (data) last = data.v;
      } catch {}
    };
    check();
    const t = setInterval(check, 45000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    loadDataRef.current = loadData;
    loadData();
    return () => { clearTimeout(blurTimer.current); clearTimeout(searchTimer.current); };
  }, [activeProfile]);

  async function loadData() {
    try {
      const profileParams = activeProfile?.id ? { profile_id: activeProfile.id } : undefined;
      const historyReq = activeProfile?.id
        ? api.get('/history', { params: { ...profileParams, iptv: 1 } }).catch(() => ({ data: [] }))
        : Promise.resolve({ data: [] });
      const recsReq = api.get('/recommendations', { params: profileParams }).catch(() => ({ data: [] }));
      const [feat, nm, ns, pm, ps, hist, recs, relM, relS, top] = await Promise.all([
        api.get('/featured').catch(() => ({ data: [] })),
        api.get('/movies/section/new').catch(() => ({ data: [] })),
        api.get('/series/section/new').catch(() => ({ data: [] })),
        api.get('/movies/section/popular').catch(() => ({ data: [] })),
        api.get('/series/section/popular').catch(() => ({ data: [] })),
        historyReq,
        recsReq,
        api.get('/movies/section/released').catch(() => ({ data: [] })),
        api.get('/series/section/released').catch(() => ({ data: [] })),
        api.get('/recommendations/top10').catch(() => ({ data: [] })),
      ]);
      const a = d => (Array.isArray(d.data) ? d.data : []);
      const top10 = a(top);
      const [fl, nm2, ns2, pm2, ps2, hist2, recs2, relM2, relS2] = [feat, nm, ns, pm, ps, hist, recs, relM, relS].map(a);
      // Recém lançados: pela data real de lançamento (filmes + séries misturados)
      const released2 = [...relM2, ...relS2]
        .sort((x, y) => String(y.release_date || '').localeCompare(String(x.release_date || '')))
        .slice(0, 20);
      setFeatured(fl[0] || nm2[0] || pm2[0] || null);
      setRecommendations(recs2);

      const continuing = hist2
        .filter(h => !h.completed && h.progress > 0 && h.title)
        .map(h => h.iptv && !h.series_id ? ({
          // filme ou série do IPTV (sem equivalente nosso): abre a tela do título do IPTV
          id: h.iptv_id, kind: h.iptv_kind, iptv: true, title: h.title, poster_url: h.poster_url,
          content_type: h.iptv_kind === 'series' ? 'series' : 'movie',
        }) : ({
          // Pra episódio, content_id é o ID do EPISÓDIO, não da série — a tela
          // de detalhes espera o ID da série (busca em /series/:id). Usar o
          // content_id aqui direto abria a tela de detalhes em branco/cinza,
          // já que /series/{id_do_episodio} não existe.
          id: h.content_type === 'episode' ? h.series_id : h.content_id,
          title: h.title, poster_url: h.poster_url,
          content_type: h.content_type === 'episode' ? 'series' : 'movie',
        }))
        .filter(it => it.id != null)
        // Duas séries diferentes com episódios em andamento agora colidem no
        // mesmo id (o da série) — sem isso, a FlatList reclamava de key
        // duplicada. hist2 já vem ordenado por mais recente primeiro, então
        // o primeiro que aparece de cada série é o que fica.
        .filter((it, idx, arr) => arr.findIndex(o => o.id === it.id && o.content_type === it.content_type) === idx);

      setSections([
        ...(continuing.length > 0 ? [{ title: 'Continuar Assistindo', data: continuing, type: 'mixed' }] : []),
        // com menos de 3 a lista não diz nada
        ...(top10.length >= 3 ? [{ title: 'Top 10 da semana', data: top10, type: 'mixed' }] : []),
        ...(released2.length > 0 ? [{ title: 'Recém lançados', data: released2, type: 'mixed' }] : []),
        ...(recs2.length > 0 ? [{ title: 'Recomendados pra você', data: recs2, type: 'mixed' }] : []),
        { title: 'Lançamentos — Filmes', data: nm2, type: 'movie'  },
        { title: 'Lançamentos — Séries', data: ns2, type: 'series' },
        { title: 'Populares — Filmes',   data: pm2, type: 'movie'  },
        { title: 'Populares — Séries',   data: ps2, type: 'series' },
      ]);
    } catch {}
  }

  async function loadWatchlist() {
    setWatchLoading(true);
    try {
      const params = activeProfile?.id ? { profile_id: activeProfile.id } : undefined;
      const { data } = await api.get('/watchlist', { params });
      setWatchlist(Array.isArray(data) ? data : []);
    } catch {
      setWatchlist([]);
    } finally {
      setWatchLoading(false);
    }
  }

  // Computed sections & hero based on active nav
  const visibleSections = useMemo(() => {
    if (activeNav === 0) return sections;
    // activeNav 1/2 (Filmes/Series) usam a grade de catalogo completo, nao
    // secoes — ver renderizacao de catalogGrid mais abaixo.
    if (activeNav === 3) return watchlist.length > 0 ? [{ title: `Minha Lista (${watchlist.length})`, data: watchlist, type: null }] : [];
    if (activeNav === 4) return [
      ...(searchResults.movies.length > 0 ? [{ title: 'Filmes', data: searchResults.movies, type: 'movie' }] : []),
      ...(searchResults.series.length > 0 ? [{ title: 'Séries', data: searchResults.series, type: 'series' }] : []),
    ];
    return [];
  }, [activeNav, sections, watchlist, searchResults]);

  // Gêneros disponíveis no catálogo atual (Filmes ou Series) — derivado do
  // catálogo completo já carregado, sem endpoint novo.
  const catalogGenres = useMemo(() => {
    const list = activeNav === 1 ? catalogMovies : activeNav === 2 ? catalogSeries : null;
    if (!list) return [];
    const set = new Set();
    list.forEach(it => (it.genres || []).forEach(g => set.add(g)));
    return [...set].sort();
  }, [activeNav, catalogMovies, catalogSeries]);

  const filteredCatalog = useMemo(() => {
    const list = activeNav === 1 ? catalogMovies : activeNav === 2 ? catalogSeries : null;
    if (!list) return [];
    let out = list.filter(it =>
      (!catalogGenre || (it.genres || []).includes(catalogGenre)) &&
      matchDate(it, dateKey) &&
      (!minRating || Number(it.rating) >= minRating));
    if (sortKey === 'release') out = [...out].sort((a, b) => String(b.release_date || '').localeCompare(String(a.release_date || '')));
    else if (sortKey === 'oldest') out = [...out].sort((a, b) => String(a.release_date || '9999').localeCompare(String(b.release_date || '9999')));
    else if (sortKey === 'rating') out = [...out].sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0));
    else if (sortKey === 'az') out = [...out].sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'pt'));
    return out;
  }, [activeNav, catalogMovies, catalogSeries, catalogGenre, dateKey, minRating, sortKey]);

  // defaultItems da busca, já filtrados por tipo quando aberta via botão de
  // seção (Filmes/Series) — prioriza recomendações antes do catálogo geral.
  const searchDefaultItems = useMemo(() => {
    const seen = new Set();
    const pool = [
      ...recommendations,
      ...sections.filter(s => s.title !== 'Continuar Assistindo' && s.title !== 'Recomendados pra você').flatMap(s => s.data),
    ];
    return pool
      .filter(it => {
        if (searchTypeFilter) {
          const t = it.content_type || (it.total_seasons !== undefined ? 'series' : 'movie');
          if (t !== searchTypeFilter) return false;
        }
        if (seen.has(it.id)) return false;
        seen.add(it.id); return true;
      })
      .slice(0, 20);
  }, [recommendations, sections, searchTypeFilter]);

  const heroItem = useMemo(() => {
    if (activeNav === 4) return null;
    if (activeNav === 3) return watchlist[0] || null;
    if (activeNav === 1) return catalogMovies?.[0] || null;
    if (activeNav === 2) return catalogSeries?.[0] || null;
    return featured;
  }, [activeNav, featured, watchlist, catalogMovies, catalogSeries]);

  // Atalhos do último passo do passo a passo (a ref evita usar uma versão antiga de selectNav)
  const homeRef = useRef(null);
  homeRef.current = () => selectNav(0);
  useEffect(() => onHome(() => homeRef.current()), []);
  useEffect(() => onSurprise(() => setSurprise(true)), []);

  function openDetail(item, type) {
    if (item?.iptv) { navigation.navigate('IptvTitle', { kind: item.kind, id: item.id }); return; }
    navigation.navigate('Detail', { item, type: type || item.content_type || 'movie' });
  }

  // Herói e primeira fileira/grade aparecem juntos no MESMO commit (quando os
  // dados terminam de carregar) — nesse commit, o ref do primeiro card ainda
  // é null no momento em que o nextFocusDown/Up do herói é calculado (o ref só
  // é preenchido DEPOIS, na fase de commit dos filhos). Sem um re-render
  // seguinte, essa prop fica presa em null pra sempre. Esse effect força um
  // re-render extra assim que o conteúdo aparece, garantindo que os refs já
  // estejam preenchidos na hora de calcular o wiring de foco.
  useEffect(() => {
    if (heroItem) forceFocusRewire(v => v + 1);
  }, [heroItem, sections, filteredCatalog, catalogGenres, vod.merged]);

  function playFeatured() {
    if (!heroItem) return;
    if (heroItem.iptv) { openDetail(heroItem); return; } // do IPTV: os endereços vêm na tela do título
    const url = heroItem.file_dubbing || heroItem.file_subtitled || heroItem.file_cinema || heroItem.file_4k;
    if (url) {
      navigation.navigate('Player', {
        url,
        title: heroItem.title || heroItem.name,
        poster: heroItem.backdrop_url,
        contentMeta: { content_type: 'movie', content_id: heroItem.id },
      });
    }
  }

  const isSeries = item => item?.total_seasons !== undefined || item?.content_type === 'series';

  function selectNav(idx) {
    if (idx === 5) { navigation.navigate('Iptv'); return; }
    setActiveNav(idx);
    if (idx !== 4) { setSearchQuery(''); setSearchTypeFilter(null); }
    setCatalogGenre(null);
    setDateKey(''); setMinRating(0); setSortKey('az');
    setGenreOpen(false);
    setSidebarOpen(false);
    setGrabContentFocus(true);
  }

  // Abre a busca já filtrada por tipo (chamado pelo botão de busca no topo
  // das telas Filmes/Series, em vez de misturar filme+serie nos resultados).
  function openSectionSearch(type) {
    setSearchTypeFilter(type);
    setSearchQuery('');
    setActiveNav(4);
    setSidebarOpen(false);
    setGrabContentFocus(true);
  }

  function handleSearchKey(key) {
    if (key === '⌫') {
      setSearchQuery(q => q.slice(0, -1));
    } else if (key === 'SPC') {
      setSearchQuery(q => (q.endsWith(' ') ? q : q + ' '));
    } else {
      setSearchQuery(q => q + key);
    }
  }

  return (
    <View style={s.root}>
      {heroItem?.backdrop_url
        ? <Image source={{ uri: heroItem.backdrop_url }} style={StyleSheet.absoluteFill} resizeMode="cover" blurRadius={3} />
        : <View style={[StyleSheet.absoluteFill, { backgroundColor: '#0d0d0d' }]} />
      }
      <LinearGradient
        colors={['rgba(0,0,0,0.1)', 'rgba(0,0,0,0.55)', '#000']}
        style={StyleSheet.absoluteFill}
        start={{ x: 0.5, y: 0 }} end={{ x: 0.5, y: 1 }}
      />

      <View style={s.layout}>
        {/* ── Sidebar ── */}
        <View style={[s.sidebarSlot, { width: SIDEBAR_SM }]}>
          <Animated.View style={[s.sidebarPanel, { width: sidebarW }]}>
            <LinearGradient
              colors={['#161619', '#0e0e11', '#0b0b0d']}
              style={StyleSheet.absoluteFill}
              start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }}
            />

            <View style={s.logoBox}>
              <View style={s.logoIconBox}>
                <Text style={s.logoIconTxt}>F</Text>
              </View>
              <Animated.Text style={[s.logoWordmark, { opacity: labelOp }]} numberOfLines={1}>
                LIXHOME
              </Animated.Text>
            </View>

            {/* Profile section */}
            <View style={s.profileBox}>
              <View style={s.profileAvatar}>
                {user?.avatar_url
                  ? <Image source={{ uri: user.avatar_url }} style={s.profileAvatarImg} />
                  : <Text style={s.profileAvatarLetter}>{(user?.name || 'U')[0].toUpperCase()}</Text>
                }
              </View>
              <Animated.View style={[s.profileInfo, { opacity: labelOp }]}>
                <Text style={s.profileName} numberOfLines={1}>{user?.name || 'Usuário'}</Text>
                <Text style={s.profileSub} numberOfLines={1}>Perfil</Text>
              </Animated.View>
            </View>

            <View style={s.navDividerTop} />

            {NAV.map((n, i) => (
              <NavItem
                key={n.idx}
                ref={navRefs[i]}
                icon={n.icon}
                label={n.label}
                labelOp={labelOp}
                active={activeNav === n.idx}
                // Só o item ativo fica focável com a sidebar fechada — é o
                // unico alvo garantido do LEFT vindo do conteudo (contentLandingRef
                // aponta pra ele). Os outros só viram focáveis quando a sidebar
                // já está aberta. Sem isso, o algoritmo automatico de foco do
                // Android TV as vezes escolhia um item da sidebar como "mais
                // proximo" ao apertar BAIXO numa fileira de conteudo, abrindo a
                // sidebar sozinha sem o usuario ter ido pra esquerda.
                focusable={sidebarOpen || activeNav === n.idx}
                hasTVPreferredFocus={n.idx === 0 && grabFirstNavFocus}
                onFocus={n.idx === 0 ? onHomeNavFoc : onOtherNavFoc}
                onBlur={onSidebarBlur}
                onPress={() => selectNav(n.idx)}
                nextFocusUp={i > 0 ? findNodeHandle(navRefs[i - 1].current) : undefined}
                nextFocusDown={findNodeHandle(i < NAV.length - 1 ? navRefs[i + 1].current : trocarRef.current)}
                nextFocusRight={findNodeHandle(contentLandingRef.current)}
              />
            ))}

            <View style={{ height: r(8) }} />
            <View style={s.navDivider} />

            <NavItem
              ref={trocarRef}
              icon="people-outline"
              label="Trocar perfil"
              labelOp={labelOp}
              focusable={sidebarOpen}
              onFocus={onOtherNavFoc}
              onBlur={onSidebarBlur}
              onPress={clearProfile}
              nextFocusUp={findNodeHandle(navRefs[NAV.length - 1].current)}
              nextFocusDown={findNodeHandle(ajudaRef.current)}
              nextFocusRight={findNodeHandle(contentLandingRef.current)}
            />
            <NavItem
              ref={ajudaRef}
              icon="help-circle-outline"
              label="Como usar o FlixHome"
              labelOp={labelOp}
              focusable={sidebarOpen}
              onFocus={onOtherNavFoc}
              onBlur={onSidebarBlur}
              onPress={() => { setSidebarOpen(false); openTutorial(); }}
              nextFocusUp={findNodeHandle(trocarRef.current)}
              nextFocusDown={findNodeHandle(sairRef.current)}
              nextFocusRight={findNodeHandle(contentLandingRef.current)}
            />

            <NavItem
              ref={sairRef}
              icon="log-out-outline"
              label="Sair"
              labelOp={labelOp}
              danger
              focusable={sidebarOpen}
              onFocus={onOtherNavFoc}
              onBlur={onSidebarBlur}
              onPress={logout}
              nextFocusUp={findNodeHandle(ajudaRef.current)}
              nextFocusRight={findNodeHandle(contentLandingRef.current)}
            />
            <View style={{ height: r(16) }} />
          </Animated.View>
        </View>

        <Surprise visible={surprise} onClose={() => setSurprise(false)} onPick={m => openDetail(m, 'movie')} />
        <ArrivedNotice profileId={activeProfile?.id} onOpen={openDetail} />

        {/* ── Content ── */}
        <View style={s.content}>
          {/* Invisible focus landing — grabs focus when a sidebar item is pressed */}
          <Pressable
            ref={contentLandingRef}
            focusable
            hasTVPreferredFocus={grabContentFocus}
            onFocus={() => setGrabContentFocus(false)}
            nextFocusLeft={findNodeHandle(navRefs[activeNav >= 0 && activeNav < NAV.length ? activeNav : 0]?.current)}
            style={s.focusLanding}
          />

          {activeNav === 4 ? (
            <SearchPanel
              query={searchQuery}
              onKey={handleSearchKey}
              results={searchResults}
              defaultItems={searchDefaultItems}
              placeholder={
                searchTypeFilter === 'movie' ? 'Buscar filmes…'
                : searchTypeFilter === 'series' ? 'Buscar séries…'
                : undefined
              }
              loading={searchLoading}
              onSelect={item => openDetail(item, item.total_seasons !== undefined || item.kind === 'series' ? 'series' : 'movie')}
              onFocus={onContentFoc}
            />
          ) : (
            <>
              <View style={[s.hero, { height: Math.round(H * 0.50) }]}>
                {heroItem && (
                  <>
                    <View style={s.heroBadges}>
                      {!!heroItem.age_rating && (
                        <View style={s.ageBadge}>
                          <Text style={s.ageBadgeTxt}>{heroItem.age_rating}+</Text>
                        </View>
                      )}
                      {!!(heroItem.year || heroItem.release_year || heroItem.year_start) && (
                        <Text style={s.heroMeta}>{heroItem.year || heroItem.release_year || heroItem.year_start}</Text>
                      )}
                      {heroItem.rating > 0 && (
                        <Text style={s.heroMeta}>★ {Number(heroItem.rating).toFixed(1)}</Text>
                      )}
                    </View>
                    <Text style={s.heroTitle} numberOfLines={2}>
                      {heroItem.title || heroItem.name}
                    </Text>
                    <Text style={s.heroSyn} numberOfLines={3}>
                      {heroItem.synopsis}
                    </Text>
                    <View style={s.heroActions}>
                      <HeroBtn
                        ref={assistirRef}
                        icon="play" label="Assistir" primary hasTVPreferredFocus
                        onPress={playFeatured} onFocus={() => { onContentFoc(); homeScrollRef.current?.scrollTo({ y: 0, animated: true }); }}
                        nextFocusDown={findNodeHandle(catalogFirstFocusRef())}
                        nextFocusUp={findNodeHandle(assistirRef.current)}
                      />
                      <HeroBtn
                        ref={maisInfoRef}
                        icon="information-circle-outline" label="Mais Info"
                        onPress={() => openDetail(heroItem, isSeries(heroItem) ? 'series' : 'movie')} onFocus={() => { onContentFoc(); homeScrollRef.current?.scrollTo({ y: 0, animated: true }); }}
                        nextFocusDown={findNodeHandle(catalogFirstFocusRef())}
                        nextFocusUp={findNodeHandle(maisInfoRef.current)}
                      />
                      <HeroBtn
                        icon="dice-outline" label="Surpreenda-me"
                        onPress={() => setSurprise(true)} onFocus={() => { onContentFoc(); homeScrollRef.current?.scrollTo({ y: 0, animated: true }); }}
                        nextFocusDown={findNodeHandle(catalogFirstFocusRef())}
                      />
                    </View>
                  </>
                )}
              </View>

              {activeNav === 3 && !watchLoading && watchlist.length === 0 && (
                <EmptyState icon="heart-outline" title="Lista vazia" desc="Adicione filmes e séries pelo celular para assistir aqui." />
              )}
              {activeNav === 3 && watchLoading && (
                <View style={s.emptyState}>
                  <ActivityIndicator color="#E50914" size="large" />
                </View>
              )}

              {(activeNav === 1 || activeNav === 2) ? (
                <View style={{ flex: 1 }}>
                  <View style={s.catalogToolbar}>
                    {catalogGenres.length > 0 ? (
                      <View style={s.genreDropdownWrap}>
                        <GenreButton
                          ref={genreBtnRef}
                          label={catalogGenre || 'Todas'}
                          open={genreOpen}
                          onFocus={onContentFoc}
                          onPress={() => setGenreOpen(o => !o)}
                          nextFocusUp={findNodeHandle(assistirRef.current)}
                          nextFocusDown={findNodeHandle(getRowRef(0).current)}
                          nextFocusRight={findNodeHandle(hasVod ? sourceBtnRef.current : dateBtnRef.current)}
                        />

                        {genreOpen && (
                          <View style={s.genreMenu}>
                            <ScrollView style={{ maxHeight: r(320) }} showsVerticalScrollIndicator={false}>
                              <GenreOption label="Todas" selected={!catalogGenre} onPress={() => { setCatalogGenre(null); setGenreOpen(false); }} hasTVPreferredFocus />
                              {catalogGenres.map(g => (
                                <GenreOption key={g} label={g} selected={catalogGenre === g} onPress={() => { setCatalogGenre(g); setGenreOpen(false); }} />
                              ))}
                            </ScrollView>
                          </View>
                        )}
                      </View>
                    ) : <View />}

                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: r(10) }}>
                    {hasVod && (
                      <FilterBtn
                        ref={sourceBtnRef}
                        label={'Mostrar: ' + (onlyIptv ? 'Só IPTV' : 'Tudo')}
                        active={onlyIptv}
                        onPress={() => setOnlyIptv(v => !v)}
                        onFocus={onContentFoc}
                        nextFocusUp={findNodeHandle(assistirRef.current)}
                        nextFocusDown={findNodeHandle(getRowRef(0).current)}
                        nextFocusLeft={catalogGenres.length > 0 ? findNodeHandle(genreBtnRef.current) : undefined}
                        nextFocusRight={findNodeHandle(dateBtnRef.current)}
                      />
                    )}
                    <FilterBtn
                      ref={dateBtnRef}
                      label={'Data: ' + (DATE_PRESETS.find(p => p.key === dateKey) || DATE_PRESETS[0]).label}
                      active={!!dateKey}
                      onPress={() => setDateKey(k => nextOf(DATE_PRESETS, k, p => p.key).key)}
                      onFocus={onContentFoc}
                      nextFocusUp={findNodeHandle(assistirRef.current)}
                      nextFocusDown={findNodeHandle(getRowRef(0).current)}
                      nextFocusLeft={hasVod ? findNodeHandle(sourceBtnRef.current) : catalogGenres.length > 0 ? findNodeHandle(genreBtnRef.current) : undefined}
                      nextFocusRight={findNodeHandle(ratingBtnRef.current)}
                    />
                    <FilterBtn
                      ref={ratingBtnRef}
                      label={'Nota: ' + (minRating > 0 ? `★ ${minRating}+` : 'Todas')}
                      active={minRating > 0}
                      onPress={() => setMinRating(v => nextOf(RATINGS, v, x => x))}
                      onFocus={onContentFoc}
                      nextFocusUp={findNodeHandle(assistirRef.current)}
                      nextFocusDown={findNodeHandle(getRowRef(0).current)}
                      nextFocusLeft={findNodeHandle(dateBtnRef.current)}
                      nextFocusRight={findNodeHandle(sortBtnRef.current)}
                    />
                    <FilterBtn
                      ref={sortBtnRef}
                      label={'Ordem: ' + (SORTS.find(p => p.key === sortKey) || SORTS[0]).label}
                      active={sortKey !== 'az'}
                      onPress={() => setSortKey(k => nextOf(SORTS, k, p => p.key).key)}
                      onFocus={onContentFoc}
                      nextFocusUp={findNodeHandle(assistirRef.current)}
                      nextFocusDown={findNodeHandle(getRowRef(0).current)}
                      nextFocusLeft={findNodeHandle(ratingBtnRef.current)}
                      nextFocusRight={findNodeHandle(searchBtnRef.current)}
                    />

                    <SectionSearchBtn
                      ref={searchBtnRef}
                      onPress={() => openSectionSearch(activeNav === 1 ? 'movie' : 'series')}
                      onFocus={onContentFoc}
                      nextFocusUp={findNodeHandle(assistirRef.current)}
                      nextFocusDown={findNodeHandle(getRowRef(0).current)}
                      nextFocusLeft={findNodeHandle(sortBtnRef.current)}
                    />
                    </View>
                  </View>

                  {catalogLoading && !(activeNav === 1 ? catalogMovies : catalogSeries)?.length ? (
                    <View style={s.emptyState}>
                      <ActivityIndicator color="#E50914" size="large" />
                    </View>
                  ) : (
                    <FlatList
                      key={`catalog-${activeNav}`}
                      data={vod.merged ? vod.merged.items : filteredCatalog}
                      numColumns={CATALOG_COLS}
                      keyExtractor={itemKey}
                      onEndReached={vod.loadMore}
                      onEndReachedThreshold={1.5}
                      initialNumToRender={CATALOG_COLS * 3}
                      showsVerticalScrollIndicator={false}
                      removeClippedSubviews={false}
                      columnWrapperStyle={{ gap: GRID_GAP }}
                      contentContainerStyle={{ paddingBottom: r(40), gap: GRID_GAP }}
                      ListFooterComponent={vod.loading && vod.merged ? <ActivityIndicator color="#E50914" style={{ margin: r(20) }} /> : null}
                      ListEmptyComponent={!catalogLoading && !vod.loading ? (
                        <EmptyState
                          icon={activeNav === 1 ? 'film-outline' : 'tv-outline'}
                          title={activeNav === 1 ? 'Nenhum filme encontrado' : 'Nenhuma série encontrada'}
                        />
                      ) : null}
                      renderItem={({ item, index }) => (
                        <GridCard
                          ref={index === 0 ? getRowRef(0) : undefined}
                          item={item}
                          onPress={() => openDetail(item, activeNav === 1 ? 'movie' : 'series')}
                          onFocus={onContentFoc}
                          nextFocusUp={index < CATALOG_COLS ? findNodeHandle(catalogGenres.length > 0 ? genreBtnRef.current : dateBtnRef.current) : undefined}
                        />
                      )}
                    />
                  )}
                </View>
              ) : (
                <ScrollView ref={homeScrollRef} style={{ flex: 1 }} showsVerticalScrollIndicator={false}>
                  {visibleSections.map((sec, i) => (
                    <ContentRow
                      key={i}
                      title={sec.title}
                      data={sec.data}
                      onSelect={item => openDetail(item, item.content_type || sec.type || 'movie')}
                      onFocus={() => { onContentFoc(); scrollToRow(i); }}
                      firstItemRef={getRowRef(i)}
                      upRef={i === 0 ? assistirRef : getRowRef(i - 1)}
                      onLayout={e => { rowYRef.current[i] = e.nativeEvent.layout.y; }}
                    />
                  ))}
                  <View style={{ height: r(40) }} />
                </ScrollView>
              )}
            </>
          )}

          {/* Dark overlay when sidebar open */}
          <Animated.View style={[s.contentOverlay, { opacity: overlayOp }]} pointerEvents="none" />
        </View>
      </View>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  focusLanding: { width: 0, height: 0, opacity: 0 },
  layout: { flex: 1, flexDirection: 'row' },

  sidebarSlot: { zIndex: 20, overflow: 'visible' },
  sidebarPanel: {
    position: 'absolute', left: 0, top: 0, bottom: 0,
    zIndex: 20,
    borderRightWidth: 1, borderRightColor: 'rgba(255,255,255,0.07)',
    overflow: 'hidden',
  },

  logoBox: {
    flexDirection: 'row', alignItems: 'center',
    height: r(72), paddingHorizontal: r(10), gap: r(10), overflow: 'hidden',
  },
  logoIconBox: {
    width: r(38), height: r(38), borderRadius: r(9),
    backgroundColor: '#E50914', justifyContent: 'center', alignItems: 'center', flexShrink: 0,
  },
  logoIconTxt: { fontSize: r(22), fontWeight: '900', color: '#fff' },
  logoWordmark: { fontSize: r(17), fontWeight: '900', color: '#E50914', letterSpacing: r(2), flexShrink: 1 },

  profileBox: {
    flexDirection: 'row', alignItems: 'center', gap: r(10),
    paddingHorizontal: r(10), paddingVertical: r(8), overflow: 'hidden',
  },
  profileAvatar: {
    width: r(38), height: r(38), borderRadius: r(9), flexShrink: 0,
    backgroundColor: '#E50914', justifyContent: 'center', alignItems: 'center', overflow: 'hidden',
  },
  profileAvatarImg: { width: r(38), height: r(38) },
  profileAvatarLetter: { fontSize: r(18), fontWeight: '900', color: '#fff' },
  profileInfo: { flex: 1, overflow: 'hidden' },
  profileName: { fontSize: r(13), fontWeight: '700', color: '#fff' },
  profileSub: { fontSize: r(11), color: 'rgba(255,255,255,0.4)', marginTop: r(1) },

  navDividerTop: { height: 1, backgroundColor: 'rgba(255,255,255,0.06)', marginHorizontal: r(10), marginBottom: r(6) },
  navDivider:    { height: 1, backgroundColor: 'rgba(255,255,255,0.06)', marginHorizontal: r(10), marginTop: r(4), marginBottom: r(6) },

  navItem: { paddingHorizontal: r(8), marginVertical: r(2) },
  navPill: {
    flexDirection: 'row', alignItems: 'center',
    borderRadius: r(10), paddingVertical: r(10), paddingHorizontal: r(8),
    gap: r(12), minHeight: r(46),
  },
  navPillFoc:    { backgroundColor: '#E50914' },
  navPillDanger: { backgroundColor: 'rgba(229,9,20,0.25)' },
  navPillActive: { backgroundColor: 'rgba(255,255,255,0.07)' },
  navIconWrap: {
    width: r(34), height: r(34), borderRadius: r(8),
    justifyContent: 'center', alignItems: 'center', flexShrink: 0,
  },
  navActiveDot: {
    position: 'absolute', bottom: r(2), right: r(2),
    width: r(6), height: r(6), borderRadius: r(3), backgroundColor: '#E50914',
  },
  navLabel:    { fontSize: r(15), color: '#ccc', fontWeight: '600', flexShrink: 1, letterSpacing: 0.2 },
  navLabelFoc: { color: '#fff', fontWeight: '800' },

  content: { flex: 1, overflow: 'hidden' },
  contentOverlay: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.65)', zIndex: 10 },

  // ── Netflix-style search panel ────────────────────────────────────────────
  spRoot: {
    flex: 1,
    paddingLeft: r(36), paddingRight: r(24), paddingTop: r(20), paddingBottom: r(12),
  },
  spHeader: {
    flexDirection: 'row', alignItems: 'center', gap: r(12),
    borderBottomWidth: 2, borderBottomColor: 'rgba(229,9,20,0.45)',
    paddingBottom: r(12), marginBottom: r(16),
  },
  spQueryTxt: { flex: 1, fontSize: r(26), fontWeight: '800', color: '#fff', letterSpacing: 0.5 },
  spQueryPh:  { flex: 1, fontSize: r(26), fontWeight: '400', color: '#282828' },
  spCursor:   { color: '#E50914' },

  spBody: { flex: 1, flexDirection: 'row', gap: r(20) },

  // LEFT panel: keyboard + sugestões
  spLeft: { width: LEFT_W, flexShrink: 0 },

  // Keyboard
  spKbRow: { flexDirection: 'row', gap: r(6), marginBottom: r(6) },
  kbKey: {
    width: r(50), height: r(44),
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderRadius: r(8), borderWidth: 2, borderColor: 'transparent',
    justifyContent: 'center', alignItems: 'center',
  },
  kbKeyFoc:  { backgroundColor: '#E50914', borderColor: '#E50914' },
  kbKeySpc:  { flex: 1, width: undefined },
  kbKeyDel:  { width: r(90) },
  kbKeyTxt:  { fontSize: r(14), fontWeight: '700', color: '#555' },
  kbKeyTxtFoc: { color: '#fff' },

  // Sugestões (abaixo do teclado)
  spSugWrap: {
    marginTop: r(14),
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.06)',
    paddingTop: r(10),
  },
  spSugLabel: {
    color: '#3a3a3a', fontSize: r(10), fontWeight: '700',
    letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: r(8),
  },
  sugItem: {
    flexDirection: 'row', alignItems: 'center', gap: r(10),
    paddingVertical: r(9), paddingHorizontal: r(10),
    borderRadius: r(8), borderWidth: 2, borderColor: 'transparent',
    marginBottom: r(2),
  },
  sugItemFoc: {
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderColor: 'rgba(255,255,255,0.13)',
  },
  sugTxt:    { flex: 1, fontSize: r(14), color: '#555', fontWeight: '500' },
  sugTxtFoc: { color: '#fff', fontWeight: '700' },
  spSugEmpty: { color: '#2a2a2a', fontSize: r(12), fontStyle: 'italic', marginTop: r(8) },

  // RIGHT panel: 3-column card grid
  spRight: { flex: 1 },
  spGridLabel: {
    color: '#3a3a3a', fontSize: r(10), fontWeight: '700',
    letterSpacing: 0.8, textTransform: 'uppercase',
    marginBottom: r(12),
  },
  gridItem: { flex: 1 },
  gridFrame:    { borderWidth: r(3), borderColor: 'transparent', borderRadius: r(9), marginBottom: r(4) },
  gridFrameFoc: { borderColor: '#fff' },
  gridImgWrap:  { aspectRatio: 2 / 3, borderRadius: r(6), overflow: 'hidden', backgroundColor: '#1a1a1a' },
  cardFallback: { backgroundColor: '#1a1a1a', justifyContent: 'center', alignItems: 'center' },
  gridTitle:    { fontSize: r(12), color: '#666', fontWeight: '500', paddingHorizontal: r(2) },
  gridTitleFoc: { color: '#fff', fontWeight: '700' },

  // Catálogo: barra de categoria + busca (Filmes/Series)
  catalogToolbar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: r(40), marginBottom: r(16), zIndex: 5,
  },
  genreDropdownWrap: { position: 'relative' },
  genreBtn: {
    flexDirection: 'row', alignItems: 'center', gap: r(8),
    backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: r(8),
    borderWidth: r(2), borderColor: 'transparent',
    paddingHorizontal: r(14), paddingVertical: r(9),
  },
  filterBtnOn: { backgroundColor: 'rgba(229,9,20,0.25)' },
  genreBtnFoc: { backgroundColor: '#E50914', borderColor: '#fff' },
  genreBtnTxt: { color: '#ccc', fontSize: r(14), fontWeight: '700' },
  genreBtnTxtFoc: { color: '#fff' },
  genreMenu: {
    position: 'absolute', top: '100%', left: 0, marginTop: r(6),
    backgroundColor: '#1a1a1a', borderRadius: r(8), borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)',
    minWidth: r(220), paddingVertical: r(6), zIndex: 10,
  },
  genreOption: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: r(14), paddingVertical: r(10),
  },
  genreOptionFoc: { backgroundColor: 'rgba(229,9,20,0.25)' },
  genreOptionTxt: { color: '#aaa', fontSize: r(14), fontWeight: '600' },
  genreOptionTxtFoc: { color: '#fff' },
  sectionSearchBtn: {
    width: r(40), height: r(40), borderRadius: r(8),
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: r(2), borderColor: 'transparent',
    justifyContent: 'center', alignItems: 'center',
  },
  sectionSearchBtnFoc: { backgroundColor: '#E50914', borderColor: '#fff' },

  // Empty state
  emptyState: { alignItems: 'center', justifyContent: 'center', paddingVertical: r(60) },
  emptyTitle: { color: '#444', fontSize: r(19), fontWeight: '700', marginTop: r(14), marginBottom: r(6) },
  emptyDesc:  { color: '#2e2e2e', fontSize: r(14), textAlign: 'center', maxWidth: W * 0.38 },

  // Hero
  hero: { justifyContent: 'flex-end', paddingHorizontal: r(40), paddingBottom: r(20) },
  heroBadges: { flexDirection: 'row', alignItems: 'center', gap: r(10), marginBottom: r(8) },
  ageBadge: { backgroundColor: '#E50914', paddingHorizontal: r(7), paddingVertical: r(2), borderRadius: r(4) },
  ageBadgeTxt: { color: '#fff', fontSize: r(13), fontWeight: '800' },
  heroMeta: { color: '#bbb', fontSize: r(15) },
  heroTitle: {
    fontSize: r(46), fontWeight: '900', color: '#fff',
    marginBottom: r(10), maxWidth: W * 0.5,
    textShadowColor: 'rgba(0,0,0,0.9)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: r(8),
  },
  heroSyn: {
    fontSize: r(15), color: '#ddd', lineHeight: r(22),
    maxWidth: W * 0.44, marginBottom: r(22),
    textShadowColor: 'rgba(0,0,0,0.8)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: r(4),
  },
  heroActions: { flexDirection: 'row', gap: r(12) },
  heroBtn: { paddingHorizontal: r(26), paddingVertical: r(13), borderRadius: r(7), borderWidth: r(3), borderColor: 'transparent' },
  heroBtnPri: { backgroundColor: '#fff' },
  heroBtnSec: { backgroundColor: 'rgba(80,80,80,0.75)' },
  heroBtnFoc: { borderColor: '#fff', backgroundColor: 'rgba(255,255,255,0.2)' },
  heroBtnRow: { flexDirection: 'row', alignItems: 'center', gap: r(10) },
  heroBtnTxt: { fontSize: r(16), fontWeight: '700', color: '#fff' },

  // Rows
  row: { marginBottom: r(22), paddingLeft: r(40) },
  rowTitle: { fontSize: r(19), fontWeight: '700', color: '#e5e5e5', marginBottom: r(10) },
  rowListWrap: { position: 'relative' },
  rowFade: { position: 'absolute', right: 0, top: 0, width: r(80), height: CARD_H, pointerEvents: 'none' },

  // Card
  cardFrame:    { borderWidth: r(3), borderColor: 'transparent', borderRadius: r(9) },
  cardFrameFoc: { borderColor: '#fff' },
  cardImgWrap: {
    width: CARD_W - r(6), height: CARD_H - r(6),
    borderRadius: r(6), overflow: 'hidden', backgroundColor: '#1a1a1a',
  },
  cardOverlay: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', alignItems: 'center' },
  cardRank: { position: 'absolute', left: r(8), bottom: r(2), color: '#fff', fontSize: r(72), fontWeight: '900', textShadowColor: '#000', textShadowOffset: { width: 2, height: 2 }, textShadowRadius: 10, zIndex: 2 },
  iptvBadge: { position: 'absolute', top: r(6), left: r(6), backgroundColor: '#14532D', borderRadius: r(5), paddingHorizontal: r(7), paddingVertical: r(2) },
  iptvBadgeTxt: { color: '#4ADE80', fontSize: r(11), fontWeight: '900' },
  cardVerBadge: {
    position: 'absolute', top: r(6), right: r(6),
    backgroundColor: 'rgba(0,0,0,0.75)', borderRadius: r(4),
    paddingHorizontal: r(6), paddingVertical: r(3), zIndex: 2,
  },
  cardVerBadgeTxt: { color: '#fff', fontSize: r(10), fontWeight: '800' },
  cardTitle:    { marginTop: r(5), fontSize: r(13), color: '#999', fontWeight: '500', width: CARD_W - r(6), paddingHorizontal: r(2) },
  cardTitleFoc: { color: '#fff', fontWeight: '700' },
});
