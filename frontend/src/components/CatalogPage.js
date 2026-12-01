'use client';
import { useEffect, useState, useCallback, useRef, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import Navbar from './Navbar';
import MovieCard from './MovieCard';
import api from '../lib/api';
import { IptvCard } from './IptvVod';
import { useProfile } from '../contexts/ProfileContext';
import { getToken } from '../lib/auth';
import s from './CatalogPage.module.css';

const YEAR = new Date().getFullYear();
const PRESETS = [
  ['30d', 'Últimos 30 dias'], ['180d', 'Últimos 6 meses'], ['year', 'Este ano'],
  ['2010s', 'Anos 2010s'], ['2000s', 'Anos 2000s'], ['1990s', 'Anos 90'],
];
const SORTS = [['created_at', 'Mais recentes'], ['release_date', 'Lançamento'], ['rating', 'Melhor avaliados'], ['views', 'Mais assistidos'], ['title', 'A–Z']];

function dateQuery(p, key) {
  const m = /^range:(\d{4})-(\d{4})$/.exec(key || '');
  if (m) { p.set('year_from', m[1]); p.set('year_to', m[2]); return; }
  if (key === '30d') p.set('released_days', 30);
  else if (key === '180d') p.set('released_days', 180);
  else if (key === 'year') { p.set('year_from', YEAR); p.set('year_to', YEAR); }
  else if (/^\d{4}s$/.test(key)) { p.set('year_from', key.slice(0, 4)); p.set('year_to', Number(key.slice(0, 4)) + 9); }
}
const dateLabel = (k) => { const m = /^range:(\d{4})-(\d{4})$/.exec(k || ''); if (m) return `${m[1]}–${m[2]}`; const p = PRESETS.find(x => x[0] === k); return p ? p[1] : ''; };
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).replace(/\./g, '') : '');

function Content({ kind, title, base, genres }) {
  const sp = useSearchParams();
  const router = useRouter();
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [from, setFrom] = useState(2020);
  const [to, setTo] = useState(YEAR);

  const page = Number(sp.get('page') || 1);
  const genre = sp.get('genre') || '';
  const sel = genre ? genre.split(',').filter(Boolean) : [];
  const sort = sp.get('sort') || 'created_at';
  const date = sp.get('date') || '';
  const min = Number(sp.get('min') || 0);
  let totalPages = Math.ceil(total / 24);
  const term = (sp.get('q') || '').trim();
  const { activeProfile } = useProfile();
  const kid = !!activeProfile?.is_kids; // títulos do IPTV não têm classificação
  const [merged, setMerged] = useState(false); // quem tem IPTV recebe os dois catálogos juntos
  const [text, setText] = useState(term);
  const [onePage, setOnePage] = useState(false); // busca sem IPTV vem inteira, sem páginas
  const isNew = sort === 'release_date' || /^(30d|180d|year)$/.test(date);

  const onlyIptv = sp.get('src') === 'iptv';
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    const p = new URLSearchParams({ page, sort, limit: 24 });
    if (sort === 'title') p.set('order', 'asc');
    if (genre) p.set('genre', genre);
    if (min > 0) p.set('min_rating', min);
    dateQuery(p, date);
    let result = null;
    // a lista junta é do servidor: busca, filtra e ordena antes de paginar
    if (getToken() && !kid) {
      const q = new URLSearchParams(p);
      if (term.length >= 2) q.set('search', term);
      if (onlyIptv) q.set('source', 'iptv');
      try {
        const { data } = await api.get(`/iptv/vod/browse/${kind}?${q}`, { timeout: 100000 });
        result = { items: data.data || [], total: data.total || 0, merged: true };
      } catch {}
    }
    if (!result) {
      try {
        if (term.length >= 2) {
          const type = kind === 'movies' ? 'movie' : 'series';
          const { data } = await api.get(`/search?q=${encodeURIComponent(term)}&type=${type}&limit=60`);
          result = { items: data[kind] || [], total: (data[kind] || []).length, merged: false, onePage: true };
        } else {
          const { data } = await api.get(`/${kind}?${p}`);
          result = { items: data.data || [], total: data.total || 0, merged: false };
        }
      } catch { result = { items: [], total: 0, merged: false }; }
    }
    if (mine !== request.current) return;
    setItems(result.items);
    setTotal(result.total);
    setOnePage(!!result.onePage);
    setMerged(result.merged);
    setLoading(false);
  }, [page, genre, sort, date, min, kind, term, kid, onlyIptv]);
  useEffect(() => { load(); }, [load]);

  if (onePage) totalPages = 1;
  // busca enquanto digita, sem encher o histórico do navegador
  useEffect(() => { setText(term); }, [term]);
  useEffect(() => {
    if (text.trim() === term) return undefined;
    const t = setTimeout(() => {
      const p = new URLSearchParams(sp.toString());
      if (text.trim()) p.set('q', text.trim()); else p.delete('q');
      p.delete('page');
      router.replace(`${base}?${p.toString()}`, { scroll: false });
    }, 450);
    return () => clearTimeout(t);
  }, [text, term, sp, router, base]);

  const set = (obj) => {
    const p = new URLSearchParams(sp.toString());
    Object.entries(obj).forEach(([k, v]) => { if (v) p.set(k, v); else p.delete(k); });
    p.delete('page');
    router.push(`${base}?${p.toString()}`);
  };
  const goPage = (n) => { const p = new URLSearchParams(sp.toString()); p.set('page', n); router.push(`${base}?${p.toString()}`); };
  const toggleG = (g) => set({ genre: (sel.includes(g) ? sel.filter(x => x !== g) : [...sel, g]).join(',') });
  const clear = () => { setText(''); router.push(onlyIptv ? `${base}?src=iptv` : base); };
  const hasFilters = sel.length || date || min > 0 || term;
  const years = Array.from({ length: YEAR - 1949 }, (_, i) => YEAR - i);

  return (
    <main className={s.main}>
      <div className={s.head}>
        <div>
          <h1>{isNew ? 'Recém lançados' : title}</h1>
          <p>{isNew ? 'Ordenado pela data real de lançamento' : `${total} títulos`}</p>
        </div>
        <label className={s.sort}>Ordenar por
          <select value={sort} onChange={e => set({ sort: e.target.value === 'created_at' ? '' : e.target.value })}>
            {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
      </div>

      <input
        type="search" value={text} onChange={e => setText(e.target.value)}
        placeholder={kind === 'movies' ? 'Buscar filme' : 'Buscar série'} aria-label={kind === 'movies' ? 'Buscar filme' : 'Buscar série'}
        style={{ width: '100%', maxWidth: 460, background: '#141414', color: '#fff', border: '1px solid #2a2a2a', borderRadius: 10, padding: '12px 16px', fontSize: 15, marginBottom: 14 }}
      />

      <div className={s.chips}>
        {(merged || onlyIptv) && <>
          <button onClick={() => set({ src: '' })} aria-pressed={!onlyIptv}>{onlyIptv ? 'Tudo' : '✓ Tudo'}</button>
          <button onClick={() => set({ src: 'iptv' })} aria-pressed={onlyIptv}>{onlyIptv ? '✓ Só IPTV' : 'Só IPTV'}</button>
        </>}
        {sel.map(g => <button key={g} onClick={() => toggleG(g)}>{g} <i>×</i></button>)}
        {date && <button onClick={() => set({ date: '' })}>{dateLabel(date)} <i>×</i></button>}
        {min > 0 && <button onClick={() => set({ min: '' })}>Nota {min},0+ <i>×</i></button>}
        {hasFilters ? <button className={s.clear} onClick={clear}>Limpar filtros</button> : null}
        <span className={s.total}>{total} títulos</span>
      </div>

      <div className={s.layout}>
        <aside className={s.side}>
          <b className={s.sl}>Ano de lançamento</b>
          <div className={s.range}>
            <select value={from} onChange={e => { const v = +e.target.value; setFrom(v); set({ date: `range:${Math.min(v, to)}-${Math.max(v, to)}` }); }}>{years.map(y => <option key={y}>{y}</option>)}</select>
            <span>—</span>
            <select value={to} onChange={e => { const v = +e.target.value; setTo(v); set({ date: `range:${Math.min(from, v)}-${Math.max(from, v)}` }); }}>{years.map(y => <option key={y}>{y}</option>)}</select>
          </div>
          {PRESETS.map(([k, l]) => (
            <label key={k} className={s.radio}><input type="radio" name="date" checked={date === k} onChange={() => set({ date: k })} /><i />{l}</label>
          ))}

          <b className={s.sl} style={{ marginTop: 22 }}>Gênero</b>
          <div className={s.gen}>{genres.map(g => <button key={g} className={sel.includes(g) ? s.genOn : ''} onClick={() => toggleG(g)}>{g}</button>)}</div>

          <div className={s.minRow}><b className={s.sl}>Nota mínima</b><span>{min > 0 ? `${min},0+` : 'Qualquer'}</span></div>
          <input type="range" min="0" max="9" step="1" value={min} onChange={e => set({ min: Number(e.target.value) || '' })} className={s.slider} />
        </aside>

        <section>
          {loading ? <p className={s.msg}>Carregando…</p> : items.length === 0 ? <p className={s.msg}>Nada encontrado com esses filtros.</p> : (
            <div className={s.grid}>
              {items.map(m => (m.iptv ? (
                <div key={`iptv-${m.id}`} className={s.cell}><IptvCard kind={kind} item={m} /></div>
              ) : (
                <div key={m.id} className={s.cell}>
                  <div className={s.poster}>
                    {isNew && <span className={s.novo}>NOVO</span>}
                    <MovieCard item={{ ...m, type: kind === 'movies' ? 'movie' : 'series' }} />
                  </div>
                  {m.release_date && <small>Lançado em {fmtDate(m.release_date)}</small>}
                </div>
              )))}
            </div>
          )}
          {totalPages > 1 && (
            <div className={s.pager}>
              <button disabled={page <= 1} onClick={() => goPage(page - 1)}>‹ Anterior</button>
              <span>{page} / {totalPages}</span>
              <button disabled={page >= totalPages} onClick={() => goPage(page + 1)}>Próximo ›</button>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

export default function CatalogPage(props) {
  return (
    <>
      <Navbar />
      <Suspense fallback={<div style={{ padding: '8rem 3rem', color: '#888' }}>Carregando…</div>}><Content {...props} /></Suspense>
    </>
  );
}
