import api from './api';
import { createIptvFavorites } from './iptvFavorites';
export { isFavorite } from './iptvFavorites';

export const iptvFav = createIptvFavorites({
  api,
  base: '/iptv',
  legacyKey: 'iptv_favs',
  storage: {
    get: async k => localStorage.getItem(k),
    set: async (k, v) => { try { localStorage.setItem(k, v); } catch {} },
    remove: async k => localStorage.removeItem(k),
  },
  profile: async () => JSON.parse(localStorage.getItem('flixhome_active_profile') || 'null'),
});
