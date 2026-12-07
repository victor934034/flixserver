'use client';
import { useEffect, useState, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Navbar from '../../components/Navbar';
import api from '../../lib/api';
import { getToken } from '../../lib/auth';
import { iptvFav, isFavorite } from '../../lib/iptvFav';
import s from './live.module.css';

const FAV = '__fav';
const RECENT = '__recent';
const COLORS = ['#1F4D32', '#7A2E14', '#2A4A7A', '#4A2A5A', '#2F6F85', '#4F7A1F', '#3F3F46', '#7A5A1F'];
const colorOf = (n) => COLORS[[...String(n || '')].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];

export default function IptvPage() {
  const router = useRouter();
  const [status, setStatus] = useState('loading'); // loading | none | pending | active
  const [pending, setPending] = useState(null);
  const [cats, setCats] = useState([]);
  const [catId, setCatId] = useState(null);
  const [chans, setChans] = useState([]);
  const [loadingCh, setLoadingCh] = useState(false);
  const [search, setSearch] = useState('');
  const [favs, setFavs] = useState([]);
  const [recents, setRecents] = useState([]);
  const [opening, setOpening] = useState(null);
  const [trial, setTrial] = useState(null);
  const [expiresAt, setExpiresAt] = useState(null);
  const [trialBusy, setTrialBusy] = useState(false);
  const [trialErr, setTrialErr] = useState('');
  const [external, setExternal] = useState(null); // fornecedor próprio
  const cache = useMemo(() => ({}), []);

  const checkStatus = useCallback(() => {
    api.get('/iptv/status').then(r => {
      setStatus(r.data.status);
      setExternal(r.data.external || null);
      setTrial(r.data.trial || null);
      setExpiresAt(r.data.expires_at || r.data.trial?.expires_at || null);
      if (r.data.status === 'pending') setPending(r.data);
      if (r.data.status === 'active') {
        api.get('/iptv/categories').then(c => { const l = Array.isArray(c.data) ? c.data : []; setCats(l); iptvFav.load().catch(() => []).then(saved => setCatId(x => x || (saved.length ? FAV : l[0]?.category_id || FAV))); }).catch(() => {});
      }
    }).catch(() => setStatus('none'));
  }, []);

  useEffect(() => {
    if (!getToken()) { router.replace('/login'); return; }
    iptvFav.load().then(setFavs).then(() => iptvFav.sync()).then(setFavs).catch(() => {});
    iptvFav.recent().then(setRecents).catch(() => {});
    checkStatus();
  }, [router, checkStatus]);

  useEffect(() => {
    if (status !== 'pending') return undefined;
    const t = setInterval(checkStatus, 30000);
    return () => clearInterval(t);
  }, [status, checkStatus]);

  // Quando o acesso vence, a tela volta para os planos.
  useEffect(() => {
    if (status !== 'active' || !expiresAt) return undefined;
    let t;
    const schedule = () => {
      const remaining = Date.parse(expiresAt) - Date.now() + 2000;
      t = remaining > 86400000 ? setTimeout(schedule, 86400000) : setTimeout(checkStatus, Math.max(1000, remaining));
    };
    schedule();
    return () => clearTimeout(t);
  }, [status, expiresAt, checkStatus]);

  async function startTrial() {
    setTrialBusy(true); setTrialErr('');
    try { await api.post('/iptv/trial'); checkStatus(); }
    catch (e) { setTrialErr(e.response?.data?.error || 'Não foi possível iniciar o teste agora.'); }
    setTrialBusy(false);
  }

  useEffect(() => {
    if (!catId || catId === FAV || catId === RECENT) return;
    if (cache[catId]) { setChans(cache[catId]); return; }
    setLoadingCh(true);
    api.get('/iptv/streams', { params: { category_id: catId } })
      .then(r => { const l = Array.isArray(r.data) ? r.data : []; cache[catId] = l; setChans(l); })
      .catch(() => setChans([])).finally(() => setLoadingCh(false));
  }, [catId, cache]);

  const base = catId === FAV ? favs : catId === RECENT ? recents : chans;
  const shown = search.trim() ? base.filter(c => (c.name || '').toLowerCase().includes(search.toLowerCase())) : base;
  const cur = catId === FAV ? { category_name: 'Favoritos' } : catId === RECENT ? { category_name: 'Vistos agora' } : cats.find(c => c.category_id === catId);

  async function toggleFav(ch, e) {
    e.stopPropagation();
    const { list, synced } = await iptvFav.toggle(ch);
    setFavs(list);
    synced.then(setFavs).catch(() => {});
  }

  async function openChannel(ch, index) {
    setOpening(ch.stream_id);
    try {
      const { data } = await api.get(`/iptv/stream-url/${ch.stream_id}`, { params: { fmt: 'm3u8' } });
      try { sessionStorage.setItem('iptv_queue', JSON.stringify({ list: shown.slice(0, 300), index, cat: cur?.category_name || '' })); } catch {}
      router.push(`/iptv/player?${new URLSearchParams({ url: data.url, name: ch.name || '', logo: ch.stream_icon || '', id: String(ch.stream_id) })}`);
    } catch { alert('Não foi possível abrir o canal.'); }
    setOpening(null);
  }

  return (
    <>
      <Navbar />
      <main className={s.main}>
        {status === 'loading' && <p className={s.msg}>Carregando…</p>}

        {status === 'none' && (
          <div className={s.center}>
            <div className={s.tile}>📺</div>
            <h1>Canais ao vivo, 24h</h1>
            <p>Esportes, notícias, filmes e infantis no mesmo app. Até 2 telas.</p>
            {trial?.available && <button className={s.btn} onClick={startTrial} disabled={trialBusy}>{trialBusy ? 'Criando seu acesso…' : `Testar grátis por ${trial.hours} ${trial.hours === 1 ? 'hora' : 'horas'}`}</button>}
            {trial?.used && <p>Seu teste grátis acabou. Assine para continuar assistindo.</p>}
            {trialErr && <p role="alert">{trialErr}</p>}
            <Link href="/iptv/planos" className={s.btn}>Ver planos a partir de R$ 11,90 · mais de 60 mil conteúdos</Link>
            <Link href="/iptv/fornecedor" style={{ marginTop: 14, textDecoration: 'underline' }}>Já tenho IPTV de outro fornecedor</Link>
          </div>
        )}

        {status === 'pending' && (
          <div className={s.center}>
            <span className={s.kicker}>AGUARDANDO ATIVAÇÃO</span>
            <h1>{pending?.plan_name || 'IPTV'} <span className={s.pend}>Pendente</span></h1>
            <p>Pagamento recebido. Estamos ligando seu acesso — a página atualiza sozinha.</p>
            <ol className={s.timeline}>
              <li className={s.done}><i>✓</i><div><b>Pagamento confirmado</b>{pending?.ordered_at && <small>{new Date(pending.ordered_at).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</small>}</div></li>
              <li className={s.doing}><i>◔</i><div><b>Ativando</b><small>Normalmente em até 30 min</small></div></li>
              <li><i>○</i><div><b>Pronto para assistir</b></div></li>
            </ol>
            <button className={s.btn} onClick={checkStatus}>Verificar agora</button>
          </div>
        )}

        {status === 'active' && (
          <>
            <div className={s.head}>
              <h1>Ao vivo</h1>
              {external && <Link href="/iptv/fornecedor">Editar fornecedor</Link>}
              <span className={s.badge}>{external ? 'Meu fornecedor' : trial?.expires_at ? `Teste grátis até ${new Date(trial.expires_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : 'IPTV ativo'}</span>
              {trial?.expires_at && <Link href="/iptv/planos">Assinar</Link>}
              <div className={s.searchBox}><span>⌕</span><input placeholder="Buscar canal ou programa" value={search} onChange={e => setSearch(e.target.value)} /></div>
            </div>
            <div className={s.layout}>
              <aside className={s.side}>
                <button className={`${s.cat} ${catId === FAV ? s.catOn : ''}`} onClick={() => setCatId(FAV)}><span>★ Favoritos</span><em>{favs.length}</em></button>
                <button className={`${s.cat} ${catId === RECENT ? s.catOn : ''}`} onClick={() => setCatId(RECENT)}><span>↺ Vistos agora</span><em>{recents.length}</em></button>
                {cats.map(c => (
                  <button key={c.category_id} className={`${s.cat} ${catId === c.category_id ? s.catOn : ''}`} onClick={() => setCatId(c.category_id)}>
                    <span>{c.category_name}</span><em>{cache[c.category_id]?.length ?? ''}</em>
                  </button>
                ))}
              </aside>
              <section>
                <div className={s.secHead}><h2>{cur?.category_name || ''}</h2><span>{loadingCh ? 'Carregando…' : `${shown.length} canais`}</span></div>
                {!loadingCh && shown.length === 0 ? (
                  <p className={s.msg}>{catId === FAV ? 'Nenhum favorito ainda. Clique na ★ de um canal.' : catId === RECENT ? 'Os canais que você assistir aparecem aqui.' : 'Nenhum canal encontrado.'}</p>
                ) : (
                  <div className={s.grid}>
                    {shown.map((ch, i) => {
                      const fav = isFavorite(favs, ch.stream_id);
                      return (
                        <div key={ch.stream_id} className={s.ch} role="button" tabIndex={0} onClick={() => openChannel(ch, i)} onKeyDown={e => { if (e.key === 'Enter') openChannel(ch, i); else if (e.key.toLowerCase() === 'f') toggleFav(ch, e); }}>
                          <div className={s.chTop}>
                            <div className={s.logo} style={{ background: colorOf(ch.name) }}>
                              {ch.stream_icon ? <img src={ch.stream_icon} alt="" onError={e => { e.target.style.display = 'none'; }} /> : String(ch.name || '?').slice(0, 5).toUpperCase()}
                            </div>
                            <button className={`${s.star} ${fav ? s.starOn : ''}`} onClick={e => toggleFav(ch, e)} aria-label="Favoritar">{fav ? '★' : '☆'}</button>
                          </div>
                          <b>{ch.name}</b>
                          <span className={s.live}>{opening === ch.stream_id ? 'ABRINDO…' : 'AO VIVO'}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </main>
    </>
  );
}
