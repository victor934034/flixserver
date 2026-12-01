// Filmes e séries do IPTV mostrados junto do catálogo (só para quem tem IPTV).
import { useCallback, useEffect, useRef, useState } from 'react';
import api from './api';
import { useProfile } from '../contexts/ProfileContext';

// Lista paginada de um tipo ('movies' | 'series'). `available` fica falso para quem não
// tem IPTV, em perfil infantil (os títulos não têm classificação) ou se o servidor falhar.
export function useIptvVod(kind, { search = '', genre = '', enabled = true } = {}) {
  const { activeProfile } = useProfile();
  const on = enabled && !activeProfile?.is_kids;
  const [state, setState] = useState({ items: [], page: 0, hasMore: false, available: false, loading: false });
  const request = useRef(0);
  const busy = useRef(false);

  const fetchPage = useCallback(async (page) => {
    const mine = ++request.current;
    busy.current = true;
    setState(s => ({ ...s, loading: true }));
    try {
      // a primeira leitura do catálogo no servidor pode demorar
      const { data } = await api.get(`/iptv/vod/${kind}`, { params: { page, limit: 21, search: search || undefined, genre: genre || undefined }, timeout: 100000 });
      if (mine !== request.current) return;
      const items = (data.data || []).map(i => ({ ...i, iptv: true }));
      setState(s => ({ items: page === 1 ? items : [...s.items, ...items], page, hasMore: !!data.has_more, available: true, loading: false }));
    } catch {
      if (mine !== request.current) return;
      setState(s => (page === 1 ? { items: [], page: 0, hasMore: false, available: false, loading: false } : { ...s, loading: false }));
    }
    busy.current = false;
  }, [kind, search, genre]);

  useEffect(() => {
    if (on) { fetchPage(1); return undefined; }
    request.current += 1;
    busy.current = false;
    setState({ items: [], page: 0, hasMore: false, available: false, loading: false });
    return undefined;
  }, [on, fetchPage]);

  const loadMore = () => { if (!busy.current && state.hasMore) fetchPage(state.page + 1); };
  return { ...state, loadMore };
}
