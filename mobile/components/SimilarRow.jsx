import { useEffect, useState } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import MovieCard from './MovieCard';
import api from '../lib/api';

// "Parecidos": títulos que dividem algum gênero com o que está aberto,
// os que têm mais gêneros em comum primeiro.
export default function SimilarRow({ type, id, genres }) {
  const [items, setItems] = useState([]);
  const key = (genres || []).slice(0, 3).join(',');

  useEffect(() => {
    let alive = true;
    setItems([]);
    if (!key) return undefined;
    const wanted = key.split(',');
    const common = (i) => (i.genres || []).filter(g => wanted.includes(g)).length;
    api.get(`/${type === 'series' ? 'series' : 'movies'}`, { params: { genre: key, limit: 40 } })
      .then(({ data }) => {
        const list = Array.isArray(data) ? data : (data.data || []);
        if (alive) setItems(list.filter(i => String(i.id) !== String(id)).sort((a, b) => common(b) - common(a)).slice(0, 12));
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [type, id, key]);

  if (!items.length) return null;
  return (
    <View style={s.wrap}>
      <Text style={s.title}>Parecidos</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.row}>
        {items.map(i => <MovieCard key={i.id} item={i} type={type} />)}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { marginTop: 8, marginBottom: 18 },
  title: { color: '#fff', fontSize: 17, fontWeight: '800', marginBottom: 10 },
  row: { gap: 10 },
});
