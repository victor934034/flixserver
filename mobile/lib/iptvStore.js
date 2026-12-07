import AsyncStorage from '@react-native-async-storage/async-storage';
import api from './api';
import { createIptvFavorites } from './iptvFavorites';

export { isFavorite } from './iptvFavorites';

// Lista de canais que estava na tela quando o usuário abriu o player (troca de canal por swipe/gaveta)
export const iptvQueue = { list: [], index: 0 };
export function setQueue(list, index) { iptvQueue.list = list || []; iptvQueue.index = Math.max(0, index || 0); }

// favoritos (na conta, iguais em todos os aparelhos) e canais vistos agora
export const iptvFav = createIptvFavorites({
  api,
  base: '/iptv',
  legacyKey: 'iptv_favs_v1',
  storage: { get: k => AsyncStorage.getItem(k), set: (k, v) => AsyncStorage.setItem(k, v), remove: k => AsyncStorage.removeItem(k) },
  profile: async () => JSON.parse(await AsyncStorage.getItem('active_profile') || 'null'),
});

// URL de reprodução do canal (m3u8 por padrão, ts como alternativa)
export async function streamUrl(streamId, fmt = 'm3u8') {
  const { data } = await api.get(`/iptv/stream-url/${streamId}`, { params: { fmt } });
  return data.url;
}
