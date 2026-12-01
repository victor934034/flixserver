// Lista de Filmes ou Séries com busca e filtros. Quem tem IPTV recebe os dois catálogos
// juntos (o servidor busca, filtra e ordena antes de paginar); os demais, só o do FlixHome.
import { useCallback, useEffect, useRef, useState } from 'react';
import api from './api';
import { presetQuery } from './datePresets';
import { sortQuery } from '../components/FilterBar';
import { useAuth } from '../contexts/AuthContext';
import { useProfile } from '../contexts/ProfileContext';

const SIZE = 24;
// quem não tem IPTV: não pergunta de novo a cada tecla digitada
let deniedAt = 0;
let deniedFor = null;

export function filterQuery({ genre, datePreset, minRating, sortKey }) {
  let q = '';
  if (genre) q += `&genre=${encodeURIComponent(genre)}`;
  q += presetQuery(datePreset);
  if (minRating > 0) q += `&min_rating=${minRating}`;
  q += sortQuery(sortKey);
  if ((!sortKey || sortKey === 'recent') && datePreset) q += '&sort=release_date';
  return q;
}

export function useCatalog(kind, filters, search, onlyIptv) {
  const { token } = useAuth();
  const { activeProfile } = useProfile();
  const kid = !!activeProfile?.is_kids; // títulos do IPTV não têm classificação
  const [state, setState] = useState({ items: [], page: 0, hasMore: false, available: false, loading: true, loadingMore: false, error: false });
  const request = useRef(0);
  const busy = useRef(false);
  const query = filterQuery(filters);
  const term = search.trim().length >= 2 ? search.trim() : '';

  const load = useCallback(async (page) => {
    const mine = ++request.current;
    busy.current = true;
    setState(s => ({ ...s, loading: page === 1, loadingMore: page > 1, error: false }));
    const words = term ? `&search=${encodeURIComponent(term)}` : '';
    let result = null;
    const recentlyDenied = deniedFor === token && Date.now() - deniedAt < 60000;
    if (token && !kid && !recentlyDenied) {
      try {
        const { data } = await api.get(`/iptv/vod/browse/${kind}?page=${page}&limit=${SIZE}${query}${words}${onlyIptv ? '&source=iptv' : ''}`, { timeout: 100000 });
        result = { items: data.data || [], hasMore: !!data.has_more, available: true };
      } catch (e) {
        if ([401, 403, 404].includes(e.response?.status)) { deniedAt = Date.now(); deniedFor = token; }
      }
    }
    if (!result) {
      try {
        if (term) {
          // sem IPTV, a busca usa a mesma do app (acha com e sem acento)
          const type = kind === 'movies' ? 'movie' : 'series';
          const { data } = await api.get(`/search?q=${encodeURIComponent(term)}&type=${type}&limit=60`);
          result = { items: data[kind] || [], hasMore: false, available: false };
        } else {
          const { data } = await api.get(`/${kind}?page=${page}&limit=${SIZE}${query}`);
          const items = Array.isArray(data) ? data : (data.data ?? []);
          result = { items, hasMore: items.length === SIZE, available: false };
        }
      } catch {
        if (mine === request.current) {
          busy.current = false;
          setState(s => ({ ...s, items: page === 1 ? [] : s.items, loading: false, loadingMore: false, error: true }));
        }
        return;
      }
    }
    if (mine !== request.current) return;
    busy.current = false;
    setState(s => ({
      items: page === 1 ? result.items : [...s.items, ...result.items],
      page, hasMore: result.hasMore, available: result.available, loading: false, loadingMore: false, error: false,
    }));
  }, [kind, query, term, onlyIptv, token, kid]);

  // espera a pessoa parar de digitar
  useEffect(() => {
    request.current += 1;
    busy.current = true;
    const t = setTimeout(() => load(1), term ? 450 : 0);
    return () => clearTimeout(t);
  }, [load]);

  const loadMore = () => { if (!busy.current && state.hasMore) load(state.page + 1); };
  return { ...state, loadMore, reload: () => load(1) };
}
