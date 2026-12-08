// "Tudo" ou "Só IPTV" nas telas de Filmes e Séries (aparece só para quem tem IPTV)
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';

export default function SourceChips({ onlyIptv, onChange }) {
  return (
    <View style={styles.row}>
      {[[false, 'Tudo'], [true, 'Só IPTV']].map(([value, label]) => (
        <TouchableOpacity key={label} accessibilityRole="button" style={[styles.chip, onlyIptv === value && styles.on]} onPress={() => onChange(value)}>
          <Text style={[styles.txt, onlyIptv === value && { color: '#141317' }]}>{label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingBottom: 10 },
  chip: { height: 34, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: '#39353F', justifyContent: 'center' },
  on: { backgroundColor: '#E5E5E5', borderColor: '#E5E5E5' },
  txt: { color: '#E5E5E5', fontWeight: '700', fontSize: 13 },
});
