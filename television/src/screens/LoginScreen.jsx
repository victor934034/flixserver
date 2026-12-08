import React, { useState, useRef, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableHighlight, Image,
  StyleSheet, ActivityIndicator, findNodeHandle,
} from 'react-native';
import { dp, px } from '../lib/screen';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../contexts/AuthContext';
import api from '../lib/api';

// ── Tab button ────────────────────────────────────────────────────────────────
function TabBtn({ label, active, onPress, onFocus, onBlur, hasTVPreferredFocus }) {
  const [focused, setFocused] = useState(false);
  return (
    <TouchableHighlight
      underlayColor="transparent"
      onPress={onPress}
      onFocus={() => { setFocused(true); onFocus?.(); }}
      onBlur={() => { setFocused(false); onBlur?.(); }}
      hasTVPreferredFocus={hasTVPreferredFocus}
      style={[styles.tabBtn, active && styles.tabBtnActive, focused && styles.tabBtnFocused]}
    >
      <Text style={[styles.tabText, active && styles.tabTextActive]}>{label}</Text>
    </TouchableHighlight>
  );
}

// ── Direct login ──────────────────────────────────────────────────────────────
function DirectLogin({ onSuccess }) {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [focused, setFocused] = useState('email');
  const [showPassword, setShowPassword] = useState(false);
  const emailRef = useRef(null);
  const passwordRef = useRef(null);
  const eyeRef = useRef(null);
  const btnRef = useRef(null);

  async function handleLogin() {
    if (!email.trim() || !password.trim()) {
      setError('Preencha email e senha.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      await login(email.trim(), password);
      onSuccess();
    } catch (e) {
      setError(e.response?.data?.error || 'Email ou senha incorretos.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <View>
      <TextInput
        ref={emailRef}
        style={[styles.input, focused === 'email' && styles.inputFocused]}
        placeholder="Email"
        placeholderTextColor="#444"
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
        autoCapitalize="none"
        returnKeyType="next"
        onFocus={() => setFocused('email')}
        onBlur={() => setFocused('')}
        onSubmitEditing={() => passwordRef.current?.focus()}
        nextFocusDown={findNodeHandle(passwordRef.current)}
        hasTVPreferredFocus
      />

      <View style={styles.passwordWrap}>
        <TextInput
          ref={passwordRef}
          style={[styles.input, styles.passwordInput, focused === 'password' && styles.inputFocused]}
          placeholder="Senha"
          placeholderTextColor="#444"
          value={password}
          onChangeText={setPassword}
          secureTextEntry={!showPassword}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          onFocus={() => setFocused('password')}
          onBlur={() => setFocused('')}
          onSubmitEditing={handleLogin}
          // Em alguns teclados virtuais de Android TV, o botao "Enter" do
          // controle manda um KEYCODE_ENTER cru em vez da acao de IME que
          // onSubmitEditing escuta - sem isso, digitar e apertar Enter na
          // senha parecia nao fazer nada.
          onKeyPress={({ nativeEvent }) => { if (nativeEvent.key === 'Enter') handleLogin(); }}
          nextFocusUp={findNodeHandle(emailRef.current)}
          nextFocusDown={findNodeHandle(btnRef.current)}
          nextFocusRight={findNodeHandle(eyeRef.current)}
        />
        <TouchableHighlight
          ref={eyeRef}
          onPress={() => setShowPassword(v => !v)}
          underlayColor="transparent"
          style={[styles.eyeBtn, focused === 'eye' && styles.eyeBtnFocused]}
          onFocus={() => setFocused('eye')}
          onBlur={() => setFocused('')}
          nextFocusLeft={findNodeHandle(passwordRef.current)}
          nextFocusDown={findNodeHandle(btnRef.current)}
        >
          <Ionicons name={showPassword ? 'eye-off' : 'eye'} size={dp(20)} color={focused === 'eye' ? '#C81D2C' : '#666'} />
        </TouchableHighlight>
      </View>

      {error ? <Text style={styles.error}>{error}</Text> : null}

      <TouchableHighlight
        ref={btnRef}
        onPress={handleLogin}
        underlayColor="#c50911"
        style={[styles.btn, focused === 'btn' && styles.btnFocused]}
        onFocus={() => setFocused('btn')}
        onBlur={() => setFocused('')}
        nextFocusUp={findNodeHandle(passwordRef.current)}
        disabled={loading}
      >
        {loading
          ? <ActivityIndicator color="#fff" />
          : <Text style={styles.btnText}>Entrar</Text>
        }
      </TouchableHighlight>
    </View>
  );
}

// ── Remote login (code) ───────────────────────────────────────────────────────
function RemoteLogin({ onSuccess, onSwitch }) {
  const { loginWithToken } = useAuth();
  const [code, setCode] = useState('');
  const [status, setStatus] = useState('loading'); // loading | waiting | error
  const codeRef = useRef('');
  const intervalRef = useRef(null);

  useEffect(() => {
    requestCode();
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, []);

  // Retry automatico em erro de rede (sem resposta do servidor) - TV as
  // vezes tem uma falha de conexao passageira logo ao ligar/trocar de Wi-Fi,
  // nao precisa jogar o usuario pra tela de erro por isso.
  async function requestCode(attempt = 0) {
    setStatus('loading');
    try {
      const { data } = await api.post('/auth/tv/code');
      codeRef.current = data.code;
      setCode(data.code);
      setStatus('waiting');
      startPolling();
    } catch (e) {
      const isNetworkError = !e.response;
      if (isNetworkError && attempt < 2) {
        setTimeout(() => requestCode(attempt + 1), 1500);
        return;
      }
      setStatus('error');
    }
  }

  function startPolling() {
    if (intervalRef.current) clearInterval(intervalRef.current);
    intervalRef.current = setInterval(async () => {
      if (!codeRef.current) return;
      try {
        const { data } = await api.get(`/auth/tv/code/${codeRef.current}`);
        if (data.status === 'authorized') {
          clearInterval(intervalRef.current);
          await loginWithToken(data.token, data.user);
          onSuccess();
        }
      } catch {}
    }, 3000);
  }

  const origin = String(api.defaults.baseURL || '').replace(/\/api\/?$/, '');
  const site = origin.replace(/^https?:\/\//, '');
  const qrUri = origin + '/api/payments/qr?text=' + encodeURIComponent(origin + '/autorizar-tv?code=' + code);
  // Format code as pairs: "AB 1C 2D"
  const formatted = code
    ? code.replace(/(.{2})/g, '$1 ').trim()
    : '';

  return (
    <View style={styles.codeBox}>
      {status === 'loading' && (
        <ActivityIndicator color="#C81D2C" size="large" style={{ marginVertical: dp(32) }} />
      )}

      {status === 'error' && (
        <>
          <Text style={styles.codeError}>Não foi possível gerar o código.</Text>
          <TouchableHighlight
            onPress={requestCode}
            underlayColor="#c50911"
            style={styles.btn}
            hasTVPreferredFocus
          >
            <Text style={styles.btnText}>Tentar novamente</Text>
          </TouchableHighlight>
        </>
      )}

      {status === 'waiting' && (
        <View style={styles.dWrap}>
          <View style={{ flex: 1 }}>
            <Text style={styles.dLogo}><Text style={{ color: '#fff' }}>FLIX</Text><Text style={{ color: '#FF7A85' }}>HOME</Text></Text>
            <Text style={styles.dTitle}>Entre com o celular</Text>
            {[['Escaneie o QR code ou acesse ', site + '/autorizar-tv'], ['Entre com seu e-mail e o código que enviamos', ''], ['Confirme o código da TV abaixo', '']].map(([t, b2], i) => (
              <View key={i} style={styles.dStep}>
                <View style={styles.dNum}><Text style={styles.dNumTxt}>{i + 1}</Text></View>
                <Text style={styles.dStepTxt}>{t}<Text style={{ color: '#fff', fontWeight: '800' }}>{b2}</Text></Text>
              </View>
            ))}
            <View style={styles.dBoxes}>
              {code.split('').map((c, i) => <View key={i} style={styles.dBox}><Text style={styles.dBoxTxt}>{c}</Text></View>)}
            </View>
            <View style={styles.dCallout}>
              <Ionicons name="mail-outline" size={px(28)} color="#FBBF24" />
              <Text style={styles.dCalloutTxt}>O código do e-mail não chegou? Olhe também a caixa de <Text style={{ color: '#FBBF24', fontWeight: '900' }}>spam / lixo eletrônico</Text> no celular.</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: px(20), marginTop: px(28) }}>
              <TouchableHighlight onPress={requestCode} underlayColor="rgba(255,255,255,0.1)" style={styles.dBtn} hasTVPreferredFocus>
                <Text style={styles.dBtnTxt}>Gerar novo código</Text>
              </TouchableHighlight>
              <TouchableHighlight onPress={onSwitch} underlayColor="rgba(255,255,255,0.1)" style={styles.dBtn}>
                <Text style={styles.dBtnTxt}>E-mail e senha</Text>
              </TouchableHighlight>
            </View>
          </View>
          <View style={styles.dQrCol}>
            <View style={styles.dQr}>
              <Image source={{ uri: qrUri }} style={{ width: px(360), height: px(360) }} />
            </View>
            <Text style={styles.dExpire}>Código expira em 10 min</Text>
          </View>
        </View>
      )}
    </View>
  );
}

// ── Main screen ───────────────────────────────────────────────────────────────
export default function LoginScreen({ navigation }) {
  // "remote" (codigo) e o padrao — digitar email/senha com controle remoto
  // é sempre ruim, o LG nem oferece essa opcao, so o login por codigo.
  const [tab, setTab] = useState('remote'); // 'direct' | 'remote'

  function onSuccess() {
    navigation.replace('Home');
  }

  if (tab === 'remote') {
    return (
      <View style={[styles.container, { alignItems: 'stretch', justifyContent: 'center', padding: px(70) }]}>
        <LinearGradient colors={['#1a0606', '#0F0E11', '#0F0E11']} style={StyleSheet.absoluteFill} start={{ x: 1, y: 0.4 }} end={{ x: 0, y: 0.6 }} />
        <RemoteLogin onSuccess={onSuccess} onSwitch={() => setTab('direct')} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={['#1a0000', '#0d0000', '#000']}
        style={StyleSheet.absoluteFill}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
      />

      <View style={styles.card}>
        <Text style={styles.logo}><Text style={{ color: '#fff' }}>FLIX</Text><Text style={{ color: '#FF7A85' }}>HOME</Text></Text>

        {/* Tabs */}
        <View style={styles.tabs}>
          <TabBtn
            label="Login via Código"
            active={tab === 'remote'}
            onPress={() => setTab('remote')}
            hasTVPreferredFocus
          />
          <TabBtn
            label="Email e Senha"
            active={tab === 'direct'}
            onPress={() => setTab('direct')}
          />
        </View>

        {tab === 'direct'
          ? <DirectLogin onSuccess={onSuccess} />
          : <RemoteLogin onSuccess={onSuccess} />
        }
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dWrap: { flexDirection: 'row', gap: px(60), alignItems: 'center' },
  dLogo: { color: '#C81D2C', fontSize: px(22), fontWeight: '900', letterSpacing: px(10), marginBottom: px(26) },
  dTitle: { color: '#fff', fontSize: px(62), fontWeight: '900', marginBottom: px(24) },
  dStep: { flexDirection: 'row', alignItems: 'center', gap: px(18), marginBottom: px(14) },
  dNum: { width: px(40), height: px(40), borderRadius: px(20), backgroundColor: '#2D2A33', alignItems: 'center', justifyContent: 'center' },
  dNumTxt: { color: '#fff', fontWeight: '800', fontSize: px(22) },
  dStepTxt: { color: '#CFCFCF', fontSize: px(28) },
  dBoxes: { flexDirection: 'row', gap: px(14), marginVertical: px(24) },
  dBox: { width: px(84), height: px(94), borderRadius: px(14), backgroundColor: '#222027', borderWidth: 1, borderColor: '#2D2A33', alignItems: 'center', justifyContent: 'center' },
  dBoxTxt: { color: '#fff', fontSize: px(54), fontWeight: '900' },
  dCallout: { flexDirection: 'row', alignItems: 'center', gap: px(16), padding: px(22), borderRadius: px(16), backgroundColor: 'rgba(251,191,36,0.08)', borderWidth: 1, borderColor: 'rgba(251,191,36,0.35)' },
  dCalloutTxt: { flex: 1, color: '#FDE68A', fontSize: px(26) },
  dBtn: { paddingHorizontal: px(34), paddingVertical: px(18), borderRadius: 999, backgroundColor: '#26232B', borderWidth: 3, borderColor: 'transparent' },
  dBtnTxt: { color: '#fff', fontSize: px(26), fontWeight: '800' },
  dQrCol: { alignItems: 'center', gap: px(20) },
  dQr: { width: px(400), height: px(400), borderRadius: px(24), backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  dExpire: { color: '#A3A3A3', fontSize: px(24) },
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#000',
  },
  card: {
    width: dp(480),
    backgroundColor: 'rgba(15,15,15,0.96)',
    borderRadius: dp(14),
    padding: dp(44),
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
  },
  logo: {
    fontSize: dp(34),
    fontWeight: '900',
    color: '#C81D2C',
    textAlign: 'center',
    letterSpacing: dp(5),
    marginBottom: dp(24),
  },

  // Tabs
  tabs: {
    flexDirection: 'row',
    gap: dp(8),
    marginBottom: dp(24),
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
    paddingBottom: dp(16),
  },
  tabBtn: {
    flex: 1,
    paddingVertical: dp(10),
    borderRadius: dp(6),
    alignItems: 'center',
  },
  tabBtnActive: { backgroundColor: 'rgba(200,29,44,0.15)' },
  tabBtnFocused: { backgroundColor: 'rgba(255,255,255,0.1)' },
  tabText: { color: '#555', fontSize: dp(15), fontWeight: '600' },
  tabTextActive: { color: '#C81D2C' },

  // Direct login
  input: {
    backgroundColor: '#141317',
    borderWidth: 2,
    borderColor: '#222027',
    borderRadius: dp(7),
    paddingHorizontal: dp(16),
    paddingVertical: dp(14),
    fontSize: dp(17),
    color: '#fff',
    marginBottom: dp(14),
  },
  inputFocused: {
    borderColor: '#C81D2C',
    backgroundColor: '#1C1A20',
  },
  passwordWrap: { position: 'relative', justifyContent: 'center', marginBottom: dp(14) },
  passwordInput: { paddingRight: dp(52), marginBottom: 0 },
  eyeBtn: {
    position: 'absolute', right: dp(4), top: 0, bottom: 0,
    width: dp(44),
    justifyContent: 'center', alignItems: 'center', borderRadius: dp(6),
  },
  eyeBtnFocused: { backgroundColor: 'rgba(200,29,44,0.15)' },
  error: {
    color: '#ff6b6b',
    fontSize: dp(14),
    textAlign: 'center',
    marginBottom: dp(10),
  },
  btn: {
    backgroundColor: '#C81D2C',
    borderRadius: 999,
    paddingVertical: dp(16),
    alignItems: 'center',
    marginTop: dp(6),
  },
  btnFocused: { backgroundColor: '#c50911' },
  btnText: { color: '#fff', fontSize: dp(17), fontWeight: '700' },
  btnOutline: {
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    borderRadius: dp(7),
    paddingVertical: dp(13),
    alignItems: 'center',
    marginTop: dp(16),
  },
  btnOutlineText: { color: '#aaa', fontSize: dp(15) },

  // Remote login
  codeBox: { alignItems: 'center', paddingTop: dp(8) },
  codeLabel: {
    fontSize: dp(14),
    color: '#888',
    marginBottom: dp(12),
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  code: {
    fontSize: dp(46),
    fontWeight: '900',
    color: '#fff',
    letterSpacing: dp(8),
    textAlign: 'center',
    marginBottom: dp(28),
    backgroundColor: 'rgba(200,29,44,0.12)',
    paddingHorizontal: dp(24),
    paddingVertical: dp(12),
    borderRadius: dp(10),
    borderWidth: 2,
    borderColor: 'rgba(200,29,44,0.3)',
    overflow: 'hidden',
  },
  codeSteps: { width: '100%', gap: dp(12), marginBottom: dp(24) },
  codeStep: { flexDirection: 'row', alignItems: 'flex-start', gap: dp(12) },
  codeStepNum: {
    width: dp(24),
    height: dp(24),
    borderRadius: dp(12),
    backgroundColor: '#C81D2C',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: dp(1),
  },
  codeStepNumText: { color: '#fff', fontSize: dp(13), fontWeight: '800' },
  codeStepText: { flex: 1, color: '#bbb', fontSize: dp(15), lineHeight: dp(22) },
  codeExpiry: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: dp(16),
  },
  codeExpiryText: { color: '#666', fontSize: dp(13) },
  codeError: { color: '#ff6b6b', fontSize: dp(15), marginBottom: dp(20), textAlign: 'center' },
});
