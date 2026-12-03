import { useCallback, useRef, useState } from 'react';
import { AppState, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import api from '../lib/api';

const SEEN_KEY = 'seenIptvNoticePublication';

const BENEFITS = [
  ['tv-outline', 'Canais ao vivo: esportes, notícias, filmes, infantis e muito mais'],
  ['film-outline', 'Mais de 60 mil filmes e séries direto no app, ao lado do catálogo do FlixHome'],
  ['layers-outline', 'Série incompleta? O IPTV completa os episódios que faltam'],
  ['play-forward-outline', 'Continuar assistindo: volta de onde você parou, igual ao resto do app'],
  ['chatbubble-ellipses-outline', 'Legendas em português buscadas automaticamente'],
  ['phone-portrait-outline', 'Celular, TV e computador com a mesma conta'],
  ['gift-outline', 'Convide 3 amigos que assinem o IPTV e ganhe 1 mês grátis'],
];

export default function IptvNotice() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [publication, setPublication] = useState('');
  const [trialHours, setTrialHours] = useState(0); // > 0 quando a pessoa ainda pode testar
  const dismissed = useRef('');

  useFocusEffect(useCallback(() => {
    let request;
    async function check() {
      request?.abort();
      request = new AbortController();
      const { signal } = request;
      try {
        const [{ data }, seen, iptv] = await Promise.all([
          api.get('/settings', { signal }),
          AsyncStorage.getItem(SEEN_KEY).catch(() => null),
          api.get('/iptv/status', { signal }).then(r => r.data).catch(() => null),
        ]);
        if (signal.aborted) return;

        const id = data?.iptv_notice_publication;
        // Quem já tem IPTV (ativo, em teste ou pago aguardando ativação) não vê o anúncio.
        // Sem resposta do status não mostra: a próxima abertura confere de novo.
        const hasNoIptv = iptv?.status === 'none';
        const show = hasNoIptv && typeof id === 'string' && id !== seen && id !== dismissed.current;
        setTrialHours(iptv?.trial?.available ? iptv.trial.hours : 0);
        setPublication(show ? id : '');
      } catch {}
    }

    check();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') check();
    });
    return () => {
      subscription.remove();
      request?.abort();
      setPublication('');
    };
  }, []));

  function dismiss() {
    if (!publication || dismissed.current === publication) return false;
    dismissed.current = publication;
    setPublication('');
    AsyncStorage.setItem(SEEN_KEY, publication).catch(() => {});
    return true;
  }

  return (
    <Modal
      visible={Boolean(publication)}
      transparent
      animationType="fade"
      onRequestClose={dismiss}
      statusBarTranslucent
    >
      <View style={[styles.overlay, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]}>
        <View style={styles.card} accessibilityViewIsModal>
          <ScrollView contentContainerStyle={styles.content} bounces={false}>
            <View style={styles.icon}>
              <Ionicons name="tv-outline" size={26} color="#ff6670" />
            </View>
            <Text style={styles.title} accessibilityRole="header">IPTV no FlixHome</Text>
            <Text style={styles.price}>Mais de 60 mil conteúdos por R$ 11,90 ao mês</Text>
            <View style={styles.list}>
              {BENEFITS.map(([icon, text]) => (
                <View key={text} style={styles.item}>
                  <Ionicons name={icon} size={18} color="#4ADE80" style={styles.itemIcon} />
                  <Text style={styles.itemText}>{text}</Text>
                </View>
              ))}
            </View>
            <Text style={styles.message}>
              O IPTV é a única opção paga do app. O catálogo do FlixHome continua gratuito.
            </Text>
            {trialHours > 0 && (
              <>
                <Text style={styles.trial}>🎁 Teste grátis por {trialHours} {trialHours === 1 ? 'hora' : 'horas'}, uma vez por pessoa.</Text>
                <TouchableOpacity
                  style={styles.primary}
                  accessibilityRole="button"
                  onPress={() => { if (dismiss()) router.push('/(tabs)/iptv'); }}
                >
                  <Text style={styles.primaryText}>Testar grátis por {trialHours} {trialHours === 1 ? 'hora' : 'horas'}</Text>
                </TouchableOpacity>
              </>
            )}
            <TouchableOpacity
              style={trialHours > 0 ? styles.outline : styles.primary}
              accessibilityRole="button"
              onPress={() => { if (dismiss()) router.push('/iptv-plans'); }}
            >
              <Text style={styles.primaryText}>Ver planos de IPTV</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondary} accessibilityRole="button" onPress={dismiss}>
              <Text style={styles.secondaryText}>Fechar</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1, alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: 20, backgroundColor: 'rgba(0,0,0,0.76)',
  },
  card: {
    width: '100%', maxWidth: 400, maxHeight: '100%', overflow: 'hidden',
    borderWidth: 1, borderColor: '#383033', borderRadius: 22, backgroundColor: '#181517',
  },
  content: { padding: 24, alignItems: 'center' },
  icon: {
    width: 52, height: 52, borderRadius: 16, marginBottom: 16,
    backgroundColor: '#381e23', alignItems: 'center', justifyContent: 'center',
  },
  title: { color: '#fff', fontSize: 23, fontWeight: '800', textAlign: 'center' },
  price: { color: '#ff7880', fontSize: 18, fontWeight: '700', marginTop: 8, textAlign: 'center' },
  list: { alignSelf: 'stretch', marginTop: 16, gap: 10 },
  item: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  itemIcon: { marginTop: 1 },
  itemText: { flex: 1, color: '#ded6d8', fontSize: 14, lineHeight: 20 },
  message: { color: '#a89fa2', fontSize: 13, marginTop: 16, textAlign: 'center' },
  primary: { alignSelf: 'stretch', marginTop: 24, padding: 14, borderRadius: 12, backgroundColor: '#bb1024' },
  primaryText: { color: '#fff', fontSize: 15, fontWeight: '700', textAlign: 'center' },
  trial: { color: '#4ADE80', fontSize: 16, fontWeight: '700', marginTop: 14, textAlign: 'center' },
  outline: { alignSelf: 'stretch', marginTop: 10, padding: 13, borderRadius: 12, borderWidth: 1, borderColor: '#bb1024' },
  secondary: { alignSelf: 'stretch', marginTop: 4, padding: 14 },
  secondaryText: { color: '#ded6d8', fontSize: 15, fontWeight: '600', textAlign: 'center' },
});
