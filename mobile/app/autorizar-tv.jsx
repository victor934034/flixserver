import { useRef, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity,
  StyleSheet, ActivityIndicator, Keyboard, KeyboardAvoidingView, Platform, ScrollView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import api from '../lib/api';

export default function AutorizarTv() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const submitting = useRef(false);
  const canConfirm = code.length === 6 && !loading;

  function back() {
    if (router.canGoBack()) router.back();
    else router.replace('/profile-select');
  }

  async function confirm() {
    if (!canConfirm || submitting.current || done) return;
    submitting.current = true;
    setLoading(true);
    setError('');
    Keyboard.dismiss();
    try {
      const { data } = await api.post(`/auth/tv/code/${code}/confirm`);
      if (!data?.success) throw new Error('Confirmação inesperada');
      setDone(true);
    } catch (e) {
      const status = e.response?.status;
      setError(status === 404 ? 'Código inválido ou expirado. Gere outro código na TV e tente novamente.'
        : status === 429 ? 'Muitas tentativas. Aguarde um minuto e tente novamente.'
          : !e.response ? 'Não foi possível confirmar. Confira a conexão e tente novamente.'
            : e.response.data?.error || 'Não foi possível autorizar a TV agora.');
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.container, { paddingTop: insets.top + 12 }]}>
      <TouchableOpacity accessibilityRole="button" style={styles.back} onPress={back}>
        <Ionicons name="chevron-back" size={22} color="#fff" />
        <Text style={styles.backText}>Voltar</Text>
      </TouchableOpacity>

      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
        <Ionicons name={done ? 'checkmark-circle-outline' : 'tv-outline'} size={56}
          color={done ? '#4ADE80' : '#C81D2C'} style={{ marginBottom: 20 }} />
        <Text accessibilityRole="header" style={styles.title}>{done ? 'TV autorizada' : 'Autorizar TV'}</Text>
        {done ? (
          <>
            <Text style={styles.desc}>A TV entrará automaticamente em alguns segundos.</Text>
            <TouchableOpacity accessibilityRole="button" style={styles.btn} onPress={back}>
              <Text style={styles.btnText}>Concluir</Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            <Text style={styles.desc}>
              Abra o FlixHome na TV, selecione Login via Código e digite aqui as seis letras ou números que aparecem na tela.
            </Text>
            <TextInput
              accessibilityLabel="Código de seis caracteres da TV"
              style={styles.input}
              placeholder="K2Q7FX"
              placeholderTextColor="#757575"
              value={code}
              onChangeText={value => {
                setCode(value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6));
                setError('');
              }}
              autoCapitalize="characters"
              autoCorrect={false}
              editable={!loading}
              returnKeyType="go"
              onSubmitEditing={confirm}
            />
            {!!error && <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
            <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: !canConfirm, busy: loading }}
              style={[styles.btn, !canConfirm && styles.btnDisabled]} onPress={confirm} disabled={!canConfirm}>
              {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Conectar TV</Text>}
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0F0E11' },
  back: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#1C1A20', alignItems: 'center', justifyContent: 'center' },
  backText: { color: '#fff', fontSize: 16 },
  content: {
    flexGrow: 1, alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: 24, paddingVertical: 24,
  },
  title: {
    fontSize: 26, fontWeight: '800', color: '#fff',
    marginBottom: 12, textAlign: 'center',
  },
  desc: {
    fontSize: 15, color: '#aaa', textAlign: 'center',
    lineHeight: 22, marginBottom: 24, maxWidth: 420,
  },
  input: {
    width: '100%', maxWidth: 420, backgroundColor: '#141317',
    borderWidth: 2, borderColor: '#222027',
    borderRadius: 10, paddingHorizontal: 20, paddingVertical: 16,
    fontSize: 28, fontWeight: '700', color: '#fff',
    textAlign: 'center', letterSpacing: 8, marginBottom: 20,
  },
  btn: {
    width: '100%', maxWidth: 420, backgroundColor: '#C81D2C',
    borderRadius: 999, paddingVertical: 16, alignItems: 'center',
  },
  btnDisabled: { opacity: 0.4 },
  btnText: { color: '#fff', fontSize: 17, fontWeight: '700' },
  error: { color: '#FCA5A5', marginBottom: 16, textAlign: 'center', maxWidth: 420 },
});
