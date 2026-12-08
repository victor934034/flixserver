// IPTV de outro fornecedor: a pessoa usa o próprio usuário e senha (e o servidor, se precisar)
import { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, ScrollView, ActivityIndicator, StyleSheet, KeyboardAvoidingView, Platform, Alert } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import api from '../lib/api';
import { useAuth } from '../contexts/AuthContext';

export default function IptvFornecedorScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { token } = useAuth();
  const [server, setServer] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!token) return;
    api.get('/iptv/status').then(r => {
      const ext = r.data.external;
      if (ext) { setSaved(true); setServer(ext.server_url || ''); setUsername(ext.username || ''); }
    }).catch(() => {});
  }, [token]);

  const save = async () => {
    if (!token) { router.push('/(auth)/login'); return; }
    if (busy) return;
    setBusy(true); setError('');
    try {
      await api.put('/iptv/external', { server_url: server, username, password }, { timeout: 45000 });
      router.replace('/(tabs)'); // o Início recarrega com o catálogo novo
    } catch (e) { setError(e.response?.data?.error || 'Não foi possível conectar agora.'); }
    setBusy(false);
  };

  const remove = () => Alert.alert('Remover fornecedor', 'O catálogo do seu fornecedor sai do app e o do FlixHome volta. Continuar?', [
    { text: 'Cancelar', style: 'cancel' },
    { text: 'Remover', style: 'destructive', onPress: async () => {
      try { await api.delete('/iptv/external'); router.back(); }
      catch (e) { setError(e.response?.data?.error || 'Não foi possível remover.'); }
    } },
  ]);

  const ready = (username.trim() && password.trim()) || /username=.+password=/i.test(server);

  return (
    <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: insets.top + 12, paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled">
        <View style={s.top}>
          <TouchableOpacity style={s.back} onPress={() => router.back()} hitSlop={10} accessibilityLabel="Voltar">
            <Ionicons name="chevron-back" size={22} color="#fff" />
          </TouchableOpacity>
          <Text style={s.title}>Outro fornecedor</Text>
        </View>
        <Text style={s.text}>Digite os dados que o seu fornecedor te passou. O app passa a mostrar os canais, filmes e séries dele no lugar do catálogo do FlixHome, aqui, na TV e no site.</Text>

        <Text style={s.label}>Servidor (se o seu precisar)</Text>
        <TextInput style={s.input} value={server} onChangeText={setServer} placeholder="http://servidor.com:8080" placeholderTextColor="#555" autoCapitalize="none" autoCorrect={false} keyboardType="url" />
        <Text style={s.label}>Usuário</Text>
        <TextInput style={s.input} value={username} onChangeText={setUsername} placeholder="Usuário" placeholderTextColor="#555" autoCapitalize="none" autoCorrect={false} />
        <Text style={s.label}>Senha</Text>
        <View style={s.passRow}>
          <TextInput style={[s.input, { flex: 1 }]} value={password} onChangeText={setPassword} placeholder={saved ? 'Digite de novo para alterar' : 'Senha'} placeholderTextColor="#555" autoCapitalize="none" autoCorrect={false} secureTextEntry={!show} />
          <TouchableOpacity style={s.eye} onPress={() => setShow(v => !v)} accessibilityLabel="Mostrar senha">
            <Ionicons name={show ? 'eye-off-outline' : 'eye-outline'} size={22} color="#aaa" />
          </TouchableOpacity>
        </View>

        {!!error && <Text style={s.error}>{error}</Text>}
        <TouchableOpacity style={[s.primary, !ready && { opacity: 0.45 }]} onPress={save} disabled={busy || !ready}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryTxt}>{token ? 'Salvar' : 'Entrar para conectar'}</Text>}
        </TouchableOpacity>
        {saved && (
          <TouchableOpacity style={s.secondary} onPress={remove}><Text style={s.linkTxt}>Remover fornecedor</Text></TouchableOpacity>
        )}
        <Text style={s.note}>O FlixHome não vende nem responde pelo conteúdo de outros fornecedores.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0F0E11' },
  back: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#1C1A20', alignItems: 'center', justifyContent: 'center' },
  title: { color: '#fff', fontSize: 20, fontWeight: '800' },
  text: { color: '#a3a3a3', fontSize: 14, lineHeight: 20, marginBottom: 8 },
  label: { color: '#8B8691', fontSize: 12.5, marginTop: 14, marginBottom: 6 },
  input: { height: 48, backgroundColor: '#1C1A20', borderWidth: 1, borderColor: '#39353F', borderRadius: 12, color: '#fff', fontSize: 15, paddingHorizontal: 14 },
  passRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  eye: { padding: 10 },
  error: { color: '#f87171', fontSize: 13, marginTop: 14 },
  primary: { height: 48, backgroundColor: '#C81D2C', borderRadius: 999, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  secondary: { height: 48, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  primaryTxt: { color: '#fff', fontSize: 15, fontWeight: '800' },
  note: { color: '#8B8691', fontSize: 13, lineHeight: 19, marginTop: 14 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 14 },
  linkTxt: { color: '#FF7A85', fontSize: 15, fontWeight: '800' },
});
