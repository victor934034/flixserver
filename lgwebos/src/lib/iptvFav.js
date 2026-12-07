import api from '../api/index.js';
import { createIptvFavorites } from './iptvFavorites.js';
export { isFavorite } from './iptvFavorites.js';

export const iptvFav = createIptvFavorites({
  api,
  base: '/api/iptv',
  legacyKey: 'iptv_favs',
  storage: {
    get: async k => localStorage.getItem(k),
    set: async (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} },
    remove: async k => localStorage.removeItem(k),
  },
  profile: async () => JSON.parse(localStorage.getItem('profile') || 'null'),
});
