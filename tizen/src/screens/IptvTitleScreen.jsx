// Filme ou série que vem do IPTV (navegação por controle remoto)
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../api/index.js';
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
  // zona: 'buttons' (filme), 'seasons' ou 'episodes' (série)
  const [zone, setZone] = useState(kind === 'series' ? 'seasons' : 'buttons');
  const [button, setButton] = useState(0);
  const [seasonIdx, setSeasonIdx] = useState(0);
  const [epIdx, setEpIdx] = useState(0);
  const [verIdx, setVerIdx] = useState(0);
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

  const versions = data && data.versions ? Object.keys(data.versions) : [];
  const episodes = (data && data.episodes) || [];
  const seasons = episodes.map(e => e.season_number).filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b);
  const season = seasons[Math.min(seasonIdx, Math.max(0, seasons.length - 1))];
  const list = episodes.filter(e => e.season_number === season);
  const episode = list[Math.min(epIdx, Math.max(0, list.length - 1))];
  const epVersions = episode ? Object.keys(episode.versions) : [];

  function play(title, tracks, key) {
    if (!tracks[key]) return;
    navigate('/player', { state: { url: tracks[key], title, tracks, subtitles: {}, contentMeta: null } });
  }

  st.current = { data, error, zone, button, versions, seasons, seasonIdx, list, epIdx, episode, epVersions, verIdx };

  useKeyDown(e => {
    const s = st.current;
    const k = e.keyCode;
    if (k === KEY.BACK || k === KEY.BACKSPACE || k === 461) { e.preventDefault(); navigate(-1); return; }
    if (!s.data) { if (s.error && k === KEY.ENTER) { e.preventDefault(); setAttempt(a => a + 1); } return; }
    if ([KEY.UP, KEY.DOWN, KEY.LEFT, KEY.RIGHT, KEY.ENTER].indexOf(k) >= 0) e.preventDefault();

    if (s.zone === 'buttons') {
      if (k === KEY.LEFT) setButton(b => Math.max(0, b - 1));
      if (k === KEY.RIGHT) setButton(b => Math.min(s.versions.length - 1, b + 1));
      if (k === KEY.ENTER) play(s.data.title, s.data.versions, s.versions[s.button]);
      return;
    }
    if (s.zone === 'seasons') {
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
      play(s.data.title + ' · ' + code(s.episode) + ' · ' + s.episode.title, s.episode.versions, s.epVersions[s.verIdx] || s.epVersions[0]);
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
        <div><span style={{ background: '#14532D', color: '#4ADE80', fontWeight: 900, fontSize: 18, padding: '4px 12px', borderRadius: 6 }}>IPTV</span></div>
        <div style={{ fontSize: 46, fontWeight: 900, lineHeight: 1.1 }}>{data.title}</div>
        <div style={{ fontSize: 22, color: '#A3A3A3' }}>{[data.year, data.genre, data.duration].filter(Boolean).join(' · ')}</div>
        {data.synopsis ? <div style={{ fontSize: 22, color: '#ccc', lineHeight: 1.5, maxHeight: kind === 'series' ? 68 : 200, overflow: 'hidden' }}>{data.synopsis}</div> : null}

        {kind === 'movies' && (
          <div style={{ display: 'flex', gap: 20 }}>
            {versions.map((v, i) => (
              <div key={v} style={chip(i === button, i === button)} onClick={() => play(data.title, data.versions, v)}>▶ Assistir {VERSION_LABEL[v] || v}</div>
            ))}
          </div>
        )}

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
                    <div style={{ flex: 1, minWidth: 0, fontSize: 23, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}><b style={{ color: '#4ADE80', marginRight: 14 }}>{code(e)}</b>{e.title}</div>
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
