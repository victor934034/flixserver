import React, { useState } from 'react';
import { View, Text, StyleSheet, Pressable, FlatList, Image, Dimensions } from 'react-native';
import { isFavorite } from '../lib/iptvFav';

const { width: W, height: H } = Dimensions.get('window');
const S = Math.min(W / 1920, H / 1080);
const r = v => Math.max(1, Math.round(v * S));
const ROW = r(96);

function Row({ ch, number, current, fav, onPress, onToggleFav }) {
  const [foc, setFoc] = useState(false);
  return (
    <Pressable focusable nativeID={`tvlong:${ch.stream_id}`} hasTVPreferredFocus={current} onFocus={() => setFoc(true)} onBlur={() => setFoc(false)}
      onPress={onPress} onLongPress={onToggleFav} style={[s.row, current && s.rowOn, foc && s.rowFoc]}>
      <Text style={s.num}>{number}</Text>
      {ch.stream_icon ? <Image source={{ uri: ch.stream_icon }} style={s.logo} resizeMode="contain" /> : <View style={[s.logo, s.noLogo]} />}
      <Text style={s.name} numberOfLines={1}>{ch.name}</Text>
      <Text style={s.star}>{fav ? '★' : ''}</Text>
    </Pressable>
  );
}

// Lista de canais por cima do vídeo: escolhe com OK, favorita segurando OK, fecha com Voltar
export default function LiveChannelList({ list, index, favs, numberOf, title, onSelect, onToggleFav }) {
  return (
    <View style={s.panel}>
      <Text style={s.title} numberOfLines={1}>{title || 'Canais'}</Text>
      <FlatList
        data={list} keyExtractor={c => String(c.stream_id)} extraData={favs} removeClippedSubviews={false}
        initialScrollIndex={Math.max(0, Math.min(index - 3, list.length - 1))}
        getItemLayout={(_, i) => ({ length: ROW, offset: ROW * i, index: i })}
        showsVerticalScrollIndicator={false}
        renderItem={({ item, index: i }) => (
          <View style={{ height: ROW, justifyContent: 'center' }}>
            <Row ch={item} number={numberOf(i)} current={i === index} fav={isFavorite(favs, item.stream_id)}
              onPress={() => onSelect(i)} onToggleFav={() => onToggleFav(item)} />
          </View>
        )}
      />
      <Text style={s.legend}>OK assistir · Segure OK favorita · Voltar fecha</Text>
    </View>
  );
}

const s = StyleSheet.create({
  panel: { position: 'absolute', zIndex: 35, top: 0, bottom: 0, right: 0, width: r(680), backgroundColor: 'rgba(12,12,12,0.96)', paddingHorizontal: r(28), paddingTop: r(40) },
  title: { color: '#fff', fontSize: r(36), fontWeight: '900', marginBottom: r(20) },
  row: { flexDirection: 'row', alignItems: 'center', gap: r(18), height: r(84), paddingHorizontal: r(18), borderRadius: r(14), borderWidth: 3, borderColor: 'transparent' },
  rowOn: { backgroundColor: 'rgba(200,29,44,0.14)' },
  rowFoc: { borderColor: '#fff', backgroundColor: '#2D2A33' },
  num: { color: '#9A9A9A', fontSize: r(26), fontWeight: '800', width: r(80) },
  logo: { width: r(70), height: r(46), borderRadius: r(8) },
  noLogo: { backgroundColor: '#1F3A2A' },
  name: { flex: 1, color: '#fff', fontSize: r(28), fontWeight: '700' },
  star: { color: '#FBBF24', fontSize: r(30), width: r(34) },
  legend: { color: '#8A8A8A', fontSize: r(20), paddingVertical: r(20) },
});
