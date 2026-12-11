// Escolhe uma foto da galeria, recorta quadrada e envia pro servidor.
// Devolve o endereço da foto (ou null se a pessoa desistiu / deu erro, já avisado na tela).
import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import api from './api';

export async function pickProfilePhoto() {
  try {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { Alert.alert('Permissão', 'Permita o acesso às fotos para escolher uma imagem.'); return null; }
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.5 });
    if (res.canceled || !res.assets?.[0]) return null;
    const a = res.assets[0];
    const form = new FormData();
    form.append('file', { uri: a.uri, name: a.fileName || 'foto.jpg', type: a.mimeType || 'image/jpeg' });
    const { data } = await api.post('/profiles/photo', form, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 60000 });
    return data?.url || null;
  } catch (e) {
    Alert.alert('Foto', e.response?.data?.error || 'Não foi possível enviar a foto. Tente de novo.');
    return null;
  }
}
