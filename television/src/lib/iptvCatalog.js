// Filmes e séries do IPTV junto do catálogo na TV. Quem tem IPTV recebe do servidor os
// dois catálogos numa lista só, já buscada, filtrada e ordenada, em páginas.
import { useCallback, useEffect, useRef, useState } from 'react';
import api from './api';

const SIZE = 60;
const YEAR = new Date().getFullYear();
const SORT_PARAMS = {
  az: { sort: 'title', order: 'asc' },
  release: { sort: 'release_date', order: 'desc' },
  oldest: { sort: 'release_date', order: 'asc' },
  rating: { sort: 'rating', order: 'desc' },
};

function dateParams(key) {
  const decade = /^(\d{4})s$/.exec(key || '');
  if (decade) return { year_from: Number(decade[1]), year_to: Number(decade[1]) + 9 };
  if (key === '30d') return { released_days: 30 };
  if (key === '180d') return { released_days: 180 };
  if (key === 'year') return { year_from: YEAR, year_to: YEAR };
  return {};
}

export async function browseIptv(kind, params) {
  const { data } = await api.get(`/iptv/vod/browse/${kind}`, { params, timeout: 100000 });
  return data;
}

// Busca só no IPTV (a busca do nosso catálogo continua a de sempre)
export async function searchIptv(query, types) {
  if (query.trim().length < 2) return { movies: [], series: [] };
  const get = (kind) => (!types.includes(kind) ? Promise.resolve([])
    : browseIptv(kind, { search: query.trim(), source: 'iptv', limit: 18, sort: 'title', order: 'asc' })
      .then(d => d.data || []).catch(() => []));
  const [movies, series] = await Promise.all([get('movies'), get('series')]);
  return { movies, series };
}

// chave única: os ids do IPTV são números e podem repetir entre filme e série
export const itemKey = (it) => (it.iptv ? `iptv-${it.kind}-${it.id}` : String(it.id));

// merged = null enquanto não se sabe (ou sem IPTV): a tela usa o catálogo de sempre
export function useTvCatalog({ kind, profile, genre, date, rating, sortKey, onlyIptv }) {
  const [merged, setMerged] = useState(null);
  const [loading, setLoading] = useState(false);
  const request = useRef(0);
  const busy = useRef(false);
  const kid = !!profile?.is_kids; // títulos do IPTV não têm classificação

  const load = useCallback(async (page) => {
    if (!kind || kid) { setMerged(null); return; }
    const mine = ++request.current;
    busy.current = true;
    setLoading(true);
    const params = { page, limit: SIZE, ...(SORT_PARAMS[sortKey] || SORT_PARAMS.az), ...dateParams(date) };
    if (genre) params.genre = genre;
    if (rating > 0) params.min_rating = rating;
    if (onlyIptv) params.source = 'iptv';
    try {
      const data = await browseIptv(kind, params);
      if (mine !== request.current) return;
      setMerged(prev => ({
        kind, page, hasMore: !!data.has_more,
        items: page === 1 || !prev ? (data.data || []) : prev.items.concat(data.data || []),
      }));
    } catch {
      if (mine !== request.current) return;
      if (page === 1) setMerged(null);
    }
    busy.current = false;
    setLoading(false);
  }, [kind, kid, genre, date, rating, sortKey, onlyIptv]);

  useEffect(() => {
    request.current += 1;
    busy.current = false;
    load(1);
  }, [load]);

  const current = merged && merged.kind === kind ? merged : null;
  const loadMore = () => { if (current?.hasMore && !busy.current) load(current.page + 1); };
  return { merged: current, loading: kind ? loading : false, loadMore };
}
