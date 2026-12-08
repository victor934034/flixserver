// Aba Perfil de quem ainda não entrou: mostra o que dá pra fazer no app
import { View, Text, ScrollView, StyleSheet, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const FREE = [
  ['film-outline', 'Ver os filmes e séries do catálogo'],
  ['search-outline', 'Buscar títulos e ver os detalhes'],
  ['albums-outline', 'Conhecer as cronologias'],
  ['tv-outline', 'Ver os planos de IPTV'],
];
const ACCOUNT = [
  ['play-circle-outline', 'Assistir e continuar de onde parou'],
  ['heart-outline', 'Salvar na Minha lista e curtir'],
  ['download-outline', 'Baixar para ver sem internet'],
  ['people-outline', 'Assistir junto com os amigos'],
  ['radio-outline', 'Usar o IPTV ao vivo'],
];

function List({ title, items }) {
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{title}</Text>
      {items.map(([icon, text]) => (
        <View key={text} style={styles.row}>
          <Ionicons name={icon} size={20} color="#C81D2C" />
          <Text style={styles.rowText}>{text}</Text>
        </View>
      ))}
    </View>
  );
}

export default function GuestProfile() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView style={styles.root} contentContainerStyle={{ padding: 20, paddingTop: insets.top + 24, paddingBottom: 100, gap: 14 }}>
      <Text style={styles.title}>Você está sem conta</Text>
      <Text style={styles.sub}>Pode explorar à vontade. Para assistir, entre ou crie sua conta.</Text>
      <TouchableOpacity accessibilityRole="button" style={styles.primary} onPress={() => router.push('/(auth)/login')}>
        <Text style={styles.primaryText}>Entrar</Text>
      </TouchableOpacity>
      <TouchableOpacity accessibilityRole="button" style={styles.outline} onPress={() => router.push('/(auth)/register')}>
        <Text style={styles.primaryText}>Criar conta</Text>
      </TouchableOpacity>
      <List title="Sem conta" items={FREE} />
      <List title="Com a sua conta" items={ACCOUNT} />
      <TouchableOpacity accessibilityRole="button" style={styles.link} onPress={() => router.push('/ajuda')}>
        <Text style={styles.linkText}>Ajuda</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0F0E11' },
  title: { color: '#fff', fontSize: 26, fontWeight: '900' },
  sub: { color: '#A3A3A3', fontSize: 15, lineHeight: 21 },
  primary: { height: 52, borderRadius: 12, backgroundColor: '#C81D2C', alignItems: 'center', justifyContent: 'center' },
  outline: { height: 52, borderRadius: 12, borderWidth: 1, borderColor: '#444', alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#fff', fontSize: 16, fontWeight: '800' },
  card: { backgroundColor: '#18161B', borderRadius: 14, padding: 16, gap: 12 },
  cardTitle: { color: '#fff', fontSize: 16, fontWeight: '800' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowText: { color: '#ccc', fontSize: 14, flex: 1 },
  link: { alignItems: 'center', padding: 10 },
  linkText: { color: '#A3A3A3', fontSize: 14 },
});
