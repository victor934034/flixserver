// Filmes e séries do IPTV junto do catálogo na TV. Quem tem IPTV recebe do servidor os
// dois catálogos numa lista só, já buscada, filtrada e ordenada, em páginas.
import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../api/index.js';

// Pacote de LOJA: compile com VITE_LOJA=1. Os títulos do IPTV não têm classificação
// indicativa, e a loja é declarada para até 14 anos.
export const TV_VOD = !(import.meta.env && import.meta.env.VITE_LOJA === '1');

const SIZE = 60;
const YEAR = new Date().getFullYear();

function dateParams(key) {
  const decade = /^(\d{4})s$/.exec(key || '');
  if (decade) return { year_from: Number(decade[1]), year_to: Number(decade[1]) + 9 };
  if (key === '30d') return { released_days: 30 };
  if (key === '180d') return { released_days: 180 };
  if (key === 'year') return { year_from: YEAR, year_to: YEAR };
  return {};
}

export async function browseIptv(kind, params) {
  const { data } = await api.get('/api/iptv/vod/browse/' + kind, { params, timeout: 100000 });
  return data;
}

// Busca só no IPTV (a busca do nosso catálogo continua a de sempre)
export async function searchIptv(query, types) {
  if (!TV_VOD || query.trim().length < 2) return { movies: [], series: [] };
  const get = (kind) => (types.indexOf(kind) < 0 ? Promise.resolve([])
    : browseIptv(kind, { search: query.trim(), source: 'iptv', limit: 18, sort: 'title', order: 'asc' })
      .then(d => d.data || []).catch(() => []));
  const [movies, series] = await Promise.all([get('movies'), get('series')]);
  return { movies, series };
}

// merged = null enquanto não se sabe (ou sem IPTV): a tela usa o catálogo de sempre
export function useTvCatalog({ nav, profile, genre, date, rating, sortQuery, onlyIptv }) {
  const kind = nav === 'movies' || nav === 'series' ? nav : null;
  const [merged, setMerged] = useState(null);
  const [loading, setLoading] = useState(false);
  const request = useRef(0);
  const busy = useRef(false);
  const kid = !!(profile && profile.is_kids);
  const filterKey = JSON.stringify([genre, date, rating, sortQuery, onlyIptv]);

  const load = useCallback(async (page) => {
    if (!kind || !TV_VOD || kid) { setMerged(null); return; }
    const mine = ++request.current;
    busy.current = true;
    setLoading(true);
    const params = { page, limit: SIZE, ...sortQuery, ...dateParams(date) };
    if (genre) params.genre = genre;
    if (rating > 0) params.min_rating = rating;
    if (onlyIptv) params.source = 'iptv';
    try {
      const data = await browseIptv(kind, params);
      if (mine !== request.current) return;
      setMerged(prev => ({
        nav: kind, page, hasMore: !!data.has_more, total: data.total || 0,
        items: page === 1 || !prev ? (data.data || []) : prev.items.concat(data.data || []),
      }));
    } catch (e) {
      if (mine !== request.current) return;
      if (page === 1) setMerged(null);
    }
    busy.current = false;
    setLoading(false);
  }, [kind, kid, filterKey]);

  useEffect(() => {
    request.current += 1;
    busy.current = false;
    load(1);
  }, [load]);

  const current = merged && merged.nav === kind ? merged : null;
  const loadMore = () => { if (current && current.hasMore && !busy.current) load(current.page + 1); };
  return { merged: current, loading, loadMore };
}
