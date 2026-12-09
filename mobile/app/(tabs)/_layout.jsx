import { useEffect } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, AppState } from 'react-native';
import { Tabs, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useAuth } from '../../contexts/AuthContext';

// Ícone de cada aba: cheio quando a aba está aberta, só contorno quando não.
const icon = (on, off) => ({ focused, color }) => (
  <Ionicons name={focused ? on : off} size={22} color={color} />
);
const ICONS = {
  index: icon('home', 'home-outline'),
  filmes: icon('film', 'film-outline'),
  series: icon('albums', 'albums-outline'),
  busca: icon('search', 'search-outline'),
  downloads: icon('download', 'download-outline'),
  iptv: icon('tv', 'tv-outline'),
  perfil: icon('person', 'person-outline'),
};

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { token, loading } = useAuth();

  // Rede de segurança: as abas principais são sempre retrato. Se o player
  // deixou a orientação travada em paisagem (ex: app morto em background),
  // força retrato aqui — tanto ao montar quanto ao voltar de background.
  useEffect(() => {
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
      }
    });
    return () => sub.remove();
  }, []);

  return (
    <View style={{ flex: 1 }}>
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarStyle: {
            backgroundColor: '#0F0E11',
            borderTopColor: '#222027',
            borderTopWidth: 1,
            height: 52 + insets.bottom,
            paddingBottom: insets.bottom + 4,
            paddingTop: 6,
          },
          tabBarActiveTintColor: '#fff',
          tabBarInactiveTintColor: '#8B8691',
          tabBarLabelStyle: { fontSize: 10, fontWeight: '600' },
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: 'Início',
            tabBarIcon: ICONS.index,
          }}
        />
        <Tabs.Screen
          name="filmes"
          options={{
            title: 'Filmes',
            tabBarIcon: ICONS.filmes,
          }}
        />
        <Tabs.Screen
          name="series"
          options={{
            title: 'Séries',
            tabBarIcon: ICONS.series,
          }}
        />
        <Tabs.Screen
          name="busca"
          options={{
            title: 'Buscar',
            tabBarIcon: ICONS.busca,
          }}
        />
        <Tabs.Screen
          name="downloads"
          options={{
            title: 'Baixados',
            tabBarIcon: ICONS.downloads,
          }}
        />
        <Tabs.Screen
          name="iptv"
          options={{
            title: 'IPTV',
            tabBarIcon: ICONS.iptv,
          }}
        />
        <Tabs.Screen
          name="perfil"
          options={{
            title: 'Perfil',
            tabBarIcon: ICONS.perfil,
          }}
        />
      </Tabs>

      {/* Visitante: atalho para entrar, sem travar a navegação */}
      {!token && !loading && (
        <TouchableOpacity
          accessibilityRole="button"
          style={[styles.guest, { bottom: 52 + insets.bottom + 22 }]}
          onPress={() => router.push('/(auth)/login')}
          activeOpacity={0.9}
        >
          <Ionicons name="person-circle-outline" size={20} color="#141317" />
          <Text style={styles.guestText}>Entrar ou criar conta</Text>
        </TouchableOpacity>
      )}

      {/* FAB de sugestão — canto inferior direito, acima da tab bar */}
      <TouchableOpacity
        style={[styles.fab, { bottom: 52 + insets.bottom + 16 }]}
        onPress={() => router.push('/sugestao')}
        activeOpacity={0.85}
      >
        <Ionicons name="chatbubble-ellipses" size={22} color="#fff" />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { width: 5, height: 5, borderRadius: 3, backgroundColor: '#5E5966' },
  markOn: { width: 20, height: 4, borderRadius: 2, backgroundColor: '#C81D2C' },
  guest: { position: 'absolute', left: 16, height: 38, paddingHorizontal: 14, borderRadius: 19, backgroundColor: '#fff', flexDirection: 'row', alignItems: 'center', gap: 7, elevation: 8 },
  guestText: { color: '#141317', fontWeight: '800', fontSize: 13 },
  fab: {
    position: 'absolute',
    right: 18,
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: '#C81D2C',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#C81D2C',
    shadowOpacity: 0.5,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
});
