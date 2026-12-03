// Filme ou série que vem do IPTV (navegação por controle remoto)
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../api/index.js';
import { useAuth } from '../contexts/AuthContext.jsx';
import { loadIptvRows, resumeOf, iptvSubtitles, asVodEpisodes, iptvEpisodeId, iptvListId } from '../lib/iptvEpisodes.js';
import TogetherChooser from '../components/TogetherChooser.jsx';
import { startTogetherWeb, joinTogetherWeb } from '../lib/together.js';
import { KEY, useKeyDown } from '../hooks/useNav.js';

const ACCENT = '#E50914';
const VERSION_LABEL = { dubbing: 'Dublado', subtitled: 'Legendado' };
const code = (e) => 'T' + e.season_number + 'E' + ('0' + e.episode_number).slice(-2);

export default function IptvTitleScreen() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const kind = params.get('kind') === 'series' ? 'series' : 'movies';
  const id = params.get('id');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const { activeProfile } = useAuth();
  const [marks, setMarks] = useState({});
  const [last, setLast] = useState(null); // último ponto salvo deste título
  // zona: 'buttons' (filme), 'seasons' ou 'episodes' (série)
  const [zone, setZone] = useState(kind === 'series' ? 'seasons' : 'buttons');
  const [button, setButton] = useState(0);
  const [seasonIdx, setSeasonIdx] = useState(0);
  const [epIdx, setEpIdx] = useState(0);
  const [verIdx, setVerIdx] = useState(0);
  const [listItem, setListItem] = useState(null);
  const [chooser, setChooser] = useState(null); // dados do player enquanto o "Assistir juntos" está aberto
  const listType = kind === 'series' ? 'series' : 'movie';
  const rows = useRef([]);
  const st = useRef({});

  useEffect(() => {
    let alive = true;
    setData(null); setError('');
    api.get('/api/iptv/vod/' + kind + '/' + id, { timeout: 100000 })
      .then(r => {
        if (!alive) return;
        // filme que passou a existir no FlixHome: abre o nosso
        if (kind === 'movies' && r.data.our_id) navigate('/detail?type=movie&id=' + r.data.our_id, { replace: true });
        else setData(r.data);
      })
      .catch(e => { if (alive) setError((e.response && e.response.data && e.response.data.error) || 'Não foi possível abrir este título.'); });
    return () => { alive = false; };
  }, [kind, id, attempt]);

  // onde a pessoa parou
  useEffect(() => {
    let alive = true;
    loadIptvRows({ profileId: activeProfile && activeProfile.id, vodId: String(id) }).then(rows => {
      if (!alive) return;
      const mine = rows.filter(r => r.ref.indexOf(kind === 'series' ? 's:' : 'm:') === 0);
      setLast(mine[0] || null);
      const m = {};
      mine.forEach(r => {
        const k = (/:(\d+x\d+)$/.exec(r.ref) || [])[1];
        if (!k || m[k]) return;
        m[k] = { done: !!r.completed || (r.duration > 0 && r.progress >= r.duration * 0.9), ratio: r.duration > 0 ? Math.min(r.progress / r.duration, 1) : 0 };
      });
      setMarks(m);
    });
    return () => { alive = false; };
  }, [id, kind, activeProfile]);

  // está na Minha Lista?
  useEffect(() => {
    api.get('/api/watchlist', { params: { profile_id: (activeProfile && activeProfile.id) || undefined } })
      .then(r => setListItem((Array.isArray(r.data) ? r.data : []).find(i => i.content_id === iptvListId(id) && i.content_type === listType) || null))
      .catch(() => {});
  }, [id, listType, activeProfile]);

  async function toggleList() {
    try {
      if (listItem) { await api.delete('/api/watchlist/' + listItem.watchlist_id); setListItem(null); return; }
      const r = await api.post('/api/watchlist', {
        content_type: listType, content_id: iptvListId(id), profile_id: (activeProfile && activeProfile.id) || null,
        title: data.title, poster_url: data.poster_url || null, year: data.year || null,
      });
      setListItem(Object.assign({}, r.data, { watchlist_id: r.data.id }));
    } catch {}
  }

  const versions = data && data.versions ? Object.keys(data.versions) : [];
  // botões do topo: as versões do filme (em série não há) + Minha Lista + Assistir juntos
  const actions = (kind === 'movies' ? versions : []).concat(['list', 'together']);
  const episodes = (data && data.episodes) || [];
  const seasons = episodes.map(e => e.season_number).filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b);
  const season = seasons[Math.min(seasonIdx, Math.max(0, seasons.length - 1))];
  const list = episodes.filter(e => e.season_number === season);
  const episode = list[Math.min(epIdx, Math.max(0, list.length - 1))];
  const epVersions = episode ? Object.keys(episode.versions) : [];

  // ref guarda onde parou; legenda em português buscada na hora (o IPTV não traz legenda)
  async function playerState(title, tracks, key, ep) {
    const ref = kind === 'series' ? 's:' + id + ':' + ep.season_number + 'x' + ep.episode_number : 'm:' + id;
    const pid = activeProfile && activeProfile.id;
    const [startAt, subs] = await Promise.all([
      resumeOf(ref, { profileId: pid, vodId: String(id) }),
      iptvSubtitles({ tmdb: data.tmdb_id, kind: ep ? 'episode' : 'movie', season: ep && ep.season_number, episode: ep && ep.episode_number }),
    ]);
    return {
      url: tracks[key], title, tracks, subtitles: subs, ...(startAt > 5 ? { startAt } : {}),
      // série: o player recebe a lista para o anterior e o próximo episódio
      seriesContext: ep ? { seriesTitle: data.title, episodes: asVodEpisodes(data.episodes, id), currentEpId: iptvEpisodeId(ep.season_number, ep.episode_number) } : null,
      contentMeta: { iptv_ref: ref, iptv_tmdb: data.tmdb_id || null, iptv_meta: { title: data.title, episode_title: (ep && ep.title) || '', poster_url: data.poster_url || '' } },
    };
  }
  async function play(title, tracks, key, ep) {
    if (tracks[key]) navigate('/player', { state: await playerState(title, tracks, key, ep) });
  }
  // "Assistir juntos": o filme, ou o episódio em que parou (senão o primeiro)
  async function openTogether() {
    let ep = null;
    if (kind === 'series') {
      const m = last && /:(\d+)x(\d+)$/.exec(last.ref);
      ep = (m && episodes.find(e => e.season_number === Number(m[1]) && e.episode_number === Number(m[2]))) || episodes[0];
      if (!ep) return;
    }
    const tracks = ep ? ep.versions : data.versions;
    const state = await playerState(ep ? data.title + ' · ' + code(ep) + ' · ' + ep.title : data.title, tracks, tracks.dubbing ? 'dubbing' : 'subtitled', ep);
    delete state.startAt;
    setChooser(state);
  }
  async function createRoom() {
    const state = chooser;
    if (!state) return;
    try { await startTogetherWeb(navigate, state); }
    catch { navigate('/player', { state }); }
  }
  function runAction(key) {
    if (key === 'list') toggleList();
    else if (key === 'together') openTogether();
    else play(data.title, data.versions, key);
  }

  st.current = { data, error, zone, button, actions, seasons, seasonIdx, list, epIdx, episode, epVersions, verIdx, run: runAction, busy: !!chooser };

  useKeyDown(e => {
    const s = st.current;
    const k = e.keyCode;
    if (s.busy) return; // o painel do "Assistir juntos" cuida do controle
    if (k === KEY.BACK || k === KEY.BACKSPACE || k === 461) { e.preventDefault(); navigate(-1); return; }
    if (!s.data) { if (s.error && k === KEY.ENTER) { e.preventDefault(); setAttempt(a => a + 1); } return; }
    if ([KEY.UP, KEY.DOWN, KEY.LEFT, KEY.RIGHT, KEY.ENTER].indexOf(k) >= 0) e.preventDefault();

    if (s.zone === 'buttons') {
      if (k === KEY.LEFT) setButton(b => Math.max(0, b - 1));
      if (k === KEY.RIGHT) setButton(b => Math.min(s.actions.length - 1, b + 1));
      if (k === KEY.DOWN && s.seasons.length) setZone('seasons');
      if (k === KEY.ENTER) s.run(s.actions[s.button]);
      return;
    }
    if (s.zone === 'seasons') {
      if (k === KEY.UP) setZone('buttons');
      if (k === KEY.LEFT) { setSeasonIdx(i => Math.max(0, i - 1)); setEpIdx(0); }
      if (k === KEY.RIGHT) { setSeasonIdx(i => Math.min(s.seasons.length - 1, i + 1)); setEpIdx(0); }
      if ((k === KEY.DOWN || k === KEY.ENTER) && s.list.length) { setZone('episodes'); setVerIdx(0); }
      return;
    }
    if (k === KEY.UP) { if (s.epIdx === 0) setZone('seasons'); else { setEpIdx(i => i - 1); setVerIdx(0); } }
    if (k === KEY.DOWN) { setEpIdx(i => Math.min(s.list.length - 1, i + 1)); setVerIdx(0); }
    if (k === KEY.LEFT) setVerIdx(i => Math.max(0, i - 1));
    if (k === KEY.RIGHT) setVerIdx(i => Math.min(s.epVersions.length - 1, i + 1));
    if (k === KEY.ENTER && s.episode) {
      play(s.data.title + ' · ' + code(s.episode) + ' · ' + s.episode.title, s.episode.versions, s.epVersions[s.verIdx] || s.epVersions[0], s.episode);
    }
  });

  useEffect(() => {
    const el = rows.current[epIdx];
    if (zone === 'episodes' && el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  }, [epIdx, zone]);

  const page = { width: '100%', height: '100%', background: '#0A0A0A', color: '#E5E5E5', boxSizing: 'border-box', padding: '50px 70px', overflow: 'hidden', display: 'flex', gap: 50 };
  const chip = (on, focused) => ({
    padding: '14px 30px', borderRadius: 12, fontSize: 24, fontWeight: 800, color: '#fff', cursor: 'pointer',
    background: on ? ACCENT : '#1F1F1F', border: '3px solid ' + (focused ? '#fff' : 'transparent'),
  });

  if (!data) {
    return (
      <div style={{ ...page, alignItems: 'center', justifyContent: 'center', flexDirection: 'column' }}>
        {error
          ? <><div style={{ fontSize: 30 }}>{error}</div><div style={{ fontSize: 22, color: '#aaa' }}>OK para tentar de novo · Voltar para sair</div></>
          : <div style={{ fontSize: 26, color: '#aaa' }}>Carregando…</div>}
      </div>
    );
  }

  return (
    <div style={page}>
      <div style={{ width: 300, flexShrink: 0 }}>
        {data.poster_url ? <img src={data.poster_url} alt="" style={{ width: 300, borderRadius: 14 }} onError={e => { e.target.style.display = 'none'; }} /> : null}
      </div>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ fontSize: 46, fontWeight: 900, lineHeight: 1.1 }}>{data.title}</div>
        <div style={{ fontSize: 22, color: '#A3A3A3' }}>{[data.year, data.genre, data.duration].filter(Boolean).join(' · ')}</div>
        {data.synopsis ? <div style={{ fontSize: 22, color: '#ccc', lineHeight: 1.5, maxHeight: kind === 'series' ? 68 : 200, overflow: 'hidden' }}>{data.synopsis}</div> : null}

        <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
          {actions.map((v, i) => {
            const on = zone === 'buttons' && i === button;
            return (
              <div key={v} style={chip(on, on)} onClick={() => runAction(v)}>
                {v === 'list' ? (listItem ? '✓ Na Minha Lista' : '+ Minha Lista') : v === 'together' ? '👥 Assistir juntos'
                  : '▶ ' + (last && !last.completed && last.progress > 5 ? 'Continuar' : 'Assistir') + ' ' + (VERSION_LABEL[v] || v)}
              </div>
            );
          })}
        </div>
        {chooser && <TogetherChooser title={chooser.title} onCreate={createRoom} onJoin={room => joinTogetherWeb(navigate, room)} onClose={() => setChooser(null)} />}

        {kind === 'series' && (
          <>
            <div style={{ display: 'flex', gap: 12, overflow: 'hidden' }}>
              {seasons.slice(Math.max(0, seasonIdx - 4), Math.max(0, seasonIdx - 4) + 7).map(n => (
                <div key={n} style={{ ...chip(n === season, zone === 'seasons' && n === season), fontSize: 20, padding: '10px 20px', flexShrink: 0 }}>{n === 0 ? 'Especiais' : 'Temporada ' + n}</div>
              ))}
            </div>
            <div style={{ flex: 1, overflowY: 'auto' }}>
              {list.map((e, i) => {
                const focused = zone === 'episodes' && i === epIdx;
                return (
                  <div key={code(e)} ref={el => { rows.current[i] = el; }} style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '14px 18px', marginBottom: 8, borderRadius: 12, background: focused ? '#262626' : '#141414', border: '3px solid ' + (focused ? '#fff' : 'transparent') }}>
                    <div style={{ flex: 1, minWidth: 0, fontSize: 23, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}><b style={{ color: '#4ADE80', marginRight: 14 }}>{code(e)}</b>{e.title}
                      {marks[e.season_number + 'x' + e.episode_number] && marks[e.season_number + 'x' + e.episode_number].done ? <span style={{ color: '#4ADE80', marginLeft: 14, fontSize: 18 }}>✓ Visto</span> : null}
                      {marks[e.season_number + 'x' + e.episode_number] && !marks[e.season_number + 'x' + e.episode_number].done && marks[e.season_number + 'x' + e.episode_number].ratio > 0.01 ? <span style={{ color: '#aaa', marginLeft: 14, fontSize: 18 }}>{Math.round(marks[e.season_number + 'x' + e.episode_number].ratio * 100)}%</span> : null}
                    </div>
                    {Object.keys(e.versions).map((v, j) => (
                      <div key={v} style={{ fontSize: 18, fontWeight: 800, padding: '8px 16px', borderRadius: 8, background: focused && j === verIdx ? ACCENT : '#1F1F1F' }}>{VERSION_LABEL[v] || v}</div>
                    ))}
                  </div>
                );
              })}
            </div>
          </>
        )}
        <div style={{ fontSize: 20, color: '#777' }}>OK assistir · Voltar sair{kind === 'series' ? ' · ◀ ▶ dublado ou legendado' : ''}</div>
      </div>
    </div>
  );
}
