import { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ActivityIndicator, Alert, ScrollView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, Link } from 'expo-router';
import { useAuth } from '../../contexts/AuthContext';

export default function LoginScreen() {
  const { login, sendOTP } = useAuth();
  const router = useRouter();
  const [tab, setTab] = useState('password');

  const [pwEmail, setPwEmail] = useState('');
  const [pwPassword, setPwPassword] = useState('');
  const [pwLoading, setPwLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const [otpEmail, setOtpEmail] = useState('');
  const [otpLoading, setOtpLoading] = useState(false);

  const handlePasswordLogin = async () => {
    if (!pwEmail || !pwPassword) return Alert.alert('Preencha todos os campos');
    setPwLoading(true);
    try {
      await login(pwEmail.trim(), pwPassword);
      router.replace('/(tabs)');
    } catch (e) {
      Alert.alert('Erro', e.response?.data?.error || 'Email ou senha incorretos');
    } finally {
      setPwLoading(false);
    }
  };

  const handleSendOTP = async () => {
    const trimmed = otpEmail.trim().toLowerCase();
    if (!trimmed || !trimmed.includes('@')) {
      return Alert.alert('Email inválido', 'Digite um email válido.');
    }
    setOtpLoading(true);
    try {
      await sendOTP(trimmed);
      router.push({ pathname: '/(auth)/otp', params: { email: trimmed } });
    } catch (e) {
      Alert.alert('Erro', e.response?.data?.error || 'Não foi possível enviar o código.');
    } finally {
      setOtpLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.logo}><Text style={{ color: '#fff' }}>FLIX</Text><Text style={{ color: '#FF7A85' }}>HOME</Text></Text>

        <Text style={styles.title}>Entrar</Text>

        <View style={styles.tabRow}>
          <TouchableOpacity
            style={[styles.tab, tab === 'password' && styles.tabActive]}
            onPress={() => setTab('password')}
          >
            <Text style={[styles.tabText, tab === 'password' && styles.tabTextActive]}>Email e senha</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tab, tab === 'otp' && styles.tabActive]}
            onPress={() => setTab('otp')}
          >
            <Text style={[styles.tabText, tab === 'otp' && styles.tabTextActive]}>Código por email</Text>
          </TouchableOpacity>
        </View>

        {tab === 'password' ? (
          <View>
            <TextInput
              style={styles.input}
              placeholder="Email"
              placeholderTextColor="#666"
              value={pwEmail}
              onChangeText={setPwEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              autoComplete="email"
            />
            <View style={styles.passwordWrap}>
              <TextInput
                style={styles.passwordInput}
                placeholder="Senha"
                placeholderTextColor="#666"
                value={pwPassword}
                onChangeText={setPwPassword}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="password"
                returnKeyType="done"
                onSubmitEditing={handlePasswordLogin}
              />
              <TouchableOpacity
                style={styles.eyeBtn}
                onPress={() => setShowPassword(v => !v)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Ionicons name={showPassword ? 'eye-off' : 'eye'} size={20} color="#888" />
              </TouchableOpacity>
            </View>
            <TouchableOpacity style={styles.button} onPress={handlePasswordLogin} disabled={pwLoading}>
              {pwLoading
                ? <ActivityIndicator color="#fff" />
                : <Text style={styles.buttonText}>Entrar</Text>}
            </TouchableOpacity>

            <Link href="/(auth)/forgot-password" asChild>
              <TouchableOpacity style={styles.linkBtn}>
                <Text style={styles.linkText}>Esqueceu a senha?</Text>
              </TouchableOpacity>
            </Link>

            <Link href="/(auth)/register" asChild>
              <TouchableOpacity style={styles.linkBtn}>
                <Text style={styles.linkText}>
                  Não tem conta? <Text style={styles.linkHighlight}>Cadastre-se</Text>
                </Text>
              </TouchableOpacity>
            </Link>
          </View>
        ) : (
          <View>
            <Text style={styles.hint}>Enviamos um código de 6 dígitos para o seu email.</Text>
            <TextInput
              style={styles.input}
              placeholder="seu@email.com"
              placeholderTextColor="#666"
              value={otpEmail}
              onChangeText={setOtpEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              autoComplete="email"
              returnKeyType="send"
              onSubmitEditing={handleSendOTP}
            />
            <TouchableOpacity style={styles.button} onPress={handleSendOTP} disabled={otpLoading}>
              {otpLoading
                ? <ActivityIndicator color="#fff" />
                : <Text style={styles.buttonText}>Enviar código</Text>}
            </TouchableOpacity>
          </View>
        )}

        <TouchableOpacity
          accessibilityRole="button"
          style={styles.ghost}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
        >
          <Text style={styles.ghostText}>Continuar sem entrar</Text>
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0F0E11' },
  content: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  logo: { fontSize: 18, fontWeight: '900', marginBottom: 24 },
  title: { fontSize: 24, fontWeight: '900', color: '#fff', marginBottom: 16 },
  ghost: { height: 48, borderRadius: 999, borderWidth: 1, borderColor: '#39353F', alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  ghostText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  tabRow: { flexDirection: 'row', gap: 8, marginBottom: 20 },
  tab: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 999, borderWidth: 1, borderColor: '#39353F' },
  tabActive: { backgroundColor: '#fff', borderColor: '#fff' },
  tabText: { color: '#C9C5CE', fontWeight: '700', fontSize: 13 },
  tabTextActive: { color: '#111' },
  hint: { color: '#555', fontSize: 13, textAlign: 'center', marginBottom: 20, lineHeight: 18 },
  input: {
    backgroundColor: '#222027', color: '#fff', padding: 16,
    borderRadius: 12, marginBottom: 14, fontSize: 16,
    borderWidth: 1, borderColor: '#2D2A33',
  },
  passwordWrap: {
    position: 'relative', justifyContent: 'center', marginBottom: 14,
  },
  passwordInput: {
    backgroundColor: '#222027', color: '#fff', padding: 16, paddingRight: 48,
    borderRadius: 12, fontSize: 16,
    borderWidth: 1, borderColor: '#2D2A33',
  },
  eyeBtn: {
    position: 'absolute', right: 4, top: 0, bottom: 0,
    width: 44, alignItems: 'center', justifyContent: 'center',
  },
  button: {
    backgroundColor: '#C81D2C', padding: 16,
    borderRadius: 999, alignItems: 'center', marginBottom: 16,
  },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  linkBtn: { alignItems: 'center', padding: 8 },
  linkText: { color: '#b3b3b3', fontSize: 14 },
  linkHighlight: { color: '#C81D2C', fontWeight: '600' },
});
