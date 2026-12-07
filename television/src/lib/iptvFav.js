import AsyncStorage from '@react-native-async-storage/async-storage';
import api from './api';
import { createIptvFavorites } from './iptvFavorites';
export { isFavorite } from './iptvFavorites';

export const iptvFav = createIptvFavorites({
  api,
  base: '/iptv',
  legacyKey: 'iptv_favs',
  storage: { get: k => AsyncStorage.getItem(k), set: (k, v) => AsyncStorage.setItem(k, v), remove: k => AsyncStorage.removeItem(k) },
  profile: async () => JSON.parse(await AsyncStorage.getItem('active_profile') || 'null'),
});
