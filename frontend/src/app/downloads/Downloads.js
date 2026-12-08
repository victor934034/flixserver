'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { FiArrowLeft, FiDownload, FiFilm, FiFolder, FiHardDrive, FiSearch } from 'react-icons/fi';
import styles from './downloads.module.css';

const categories = { all: 'Todos os tipos', anime: 'Animes', movie: 'Filmes', series: 'Séries' };
const mediaFolders = { anime: 'anime', movie: 'movies', series: 'series' };
const qualities = { best: 'Melhor disponível', '1080p': '1080p', '720p': '720p', '480p': '480p', '360p': '360p', worst: 'Menor disponível' };
const audioLabels = { auto: 'Automático', 'pt-BR': 'Português (Brasil)', english: 'Inglês' };
const statuses = {
  queued: 'Na fila', starting: 'Preparando', running: 'Em andamento', completed: 'Concluído',
  partial: 'Parcial', cancelling: 'Cancelando', cancelled: 'Cancelado', failed: 'Falhou',
};
const publishStatuses = {
  pending: 'Aguardando envio', publishing: 'Publicando', published: 'Publicado',
  already_published: 'Já cadastrado', failed: 'Falha no envio',
};
const catalogVersions = { dubbing: 'Dublado', subtitled: 'Legendado' };

async function api(action, payload) {
  const response = await fetch('/local-downloads-api/' + action, {
    method: payload === undefined ? 'GET' : 'POST',
    headers: { 'X-Flixhome-Downloads': '1', 'Content-Type': 'application/json' },
    body: payload === undefined ? undefined : JSON.stringify(payload),
    cache: 'no-store',
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'A operação falhou.');
  return data;
}

function Poster({ src }) {
  return <div className={styles.poster}>
    {src ? <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <FiFilm aria-hidden />}
  </div>;
}

function NumberField({ label, name, max = 99999 }) {
  return <label>{label}<input key={max} type="number" name={name} min="1" max={max} required defaultValue="1" /></label>;
}

function DownloadForm({ item, health, destination, onQueue, busy }) {
  const movie = item.media_type === 'movie';
  const series = item.media_type === 'series';
  const sourceIds = item.media_type === 'anime' ? health?.anime_sources : health?.movie_sources;
  const [mode, setMode] = useState('episode');
  const [seasons, setSeasons] = useState([]);
  const [season, setSeason] = useState('');
  const [loadingSeasons, setLoadingSeasons] = useState(false);
  const [manualSeason, setManualSeason] = useState(false);
  const canPublish = /^tmdb-(movie|tv)-\d+$/.test(item.id || '');
  const [publish, setPublish] = useState(canPublish);

  useEffect(() => {
    if (!series || !item.id?.startsWith('tmdb-tv-')) return;
    let active = true;
    setLoadingSeasons(true);
    api('seasons', { id: item.id }).then(({ seasons }) => {
      if (!active) return;
      setSeasons(seasons);
      setSeason(String(seasons[0]?.number ?? ''));
    }).catch(() => {}).finally(() => {
      if (active) setLoadingSeasons(false);
    });
    return () => { active = false; };
  }, [series, item.id]);

  const listedSeasons = seasons.length > 0 && !manualSeason;
  const episodeLimit = listedSeasons ? seasons.find(value => value.number === Number(season))?.episode_count : undefined;

  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onQueue({
      anime: item.title, original_title: item.original_title || item.title, cover: item.image || '',
      catalog_id: item.id || '', year: String(item.year ?? ''), media_type: item.media_type,
      source: form.get('source'), quality: form.get('quality'), audio: form.get('audio') || 'auto',
      mode: movie ? 'movie' : mode, season: Number(form.get('season')),
      episode: Number(form.get('episode')), start: Number(form.get('start')), end: Number(form.get('end')),
      authorized: form.has('authorized'), publish, catalog_version: form.get('catalog_version') || 'dubbing',
    });
  }

  return <form onSubmit={submit} className={styles.panel}>
    <h2>Configurar download</h2>
    <div className={styles.selected}>
      <Poster src={item.image} />
      <div><h3>{item.title}</h3><p>{[item.type, item.year].filter(Boolean).join(' · ')}</p><p>{item.synopsis}</p></div>
    </div>
    <div className={styles.fields}>
      {series && (listedSeasons ? (
        <label>Temporada
          <select name="season" value={season} onChange={event => {
            if (event.target.value === 'manual') setManualSeason(true);
            else setSeason(event.target.value);
          }}>
            {seasons.map(option => <option key={option.number} value={option.number}>
              {option.name} ({option.episode_count} ep.)
            </option>)}
            <option value="manual">Informar número manualmente</option>
          </select>
        </label>
      ) : <NumberField label={loadingSeasons ? 'Temporada · carregando dados' : 'Temporada'} name="season" max={9999} />)}
      {!movie && <label>Seleção<select value={mode} onChange={event => setMode(event.target.value)}>
        <option value="episode">Um episódio</option><option value="range">Faixa de episódios</option>
      </select></label>}
      {!movie && (mode === 'episode' ? (
        <NumberField key={'episode-' + season} label="Episódio" name="episode" max={episodeLimit} />
      ) : <>
        <NumberField key={'start-' + season} label="Episódio inicial" name="start" max={episodeLimit} />
        <NumberField key={'end-' + season} label="Episódio final" name="end" max={episodeLimit} />
      </>)}
      <label>Fonte<select name="source">
        {sourceIds?.map(id => <option value={id} key={id}>{health.sources[id]}</option>)}
      </select></label>
      <label>Qualidade<select name="quality">
        {Object.entries(qualities).map(([id, name]) => <option value={id} key={id}>{name}</option>)}
      </select></label>
      {item.media_type !== 'anime' && <label>Áudio preferido<select name="audio">
        {Object.entries(audioLabels).map(([id, name]) => <option value={id} key={id}>{name}</option>)}
      </select></label>}
    </div>
    {destination && <p className={styles.muted}>Destino <code>{destination + '\\' + mediaFolders[item.media_type]}</code></p>}
    {canPublish ? <>
      <label className={styles.checkbox}>
        <input type="checkbox" checked={publish} onChange={event => setPublish(event.target.checked)} />
        Enviar ao Backblaze e cadastrar no catálogo
      </label>
      {publish && <label>Versão no catálogo
        <select name="catalog_version" defaultValue={item.media_type === 'anime' ? 'subtitled' : 'dubbing'}>
          {Object.entries(catalogVersions).map(([id, name]) => <option value={id} key={id}>{name}</option>)}
        </select>
      </label>}
    </> : <p className={styles.muted}>A publicação automática requer um resultado identificado pelo TMDB.</p>}
    <label className={styles.checkbox}>
      <input type="checkbox" name="authorized" required />
      {publish ? 'Tenho autorização para baixar e publicar este conteúdo no catálogo.' : 'Tenho autorização para baixar este conteúdo.'}
    </label>
    <button className={styles.primary} disabled={busy || !health?.ok || !destination || loadingSeasons}>
      <FiDownload aria-hidden /> {movie ? 'Baixar filme completo' : 'Adicionar à fila'}
    </button>
  </form>;
}

function JobList({ jobs, onAction, busy }) {
  return <section className={styles.panel} aria-labelledby="queue-title">
    <div className={styles.sectionTitle}><h2 id="queue-title">Fila de downloads</h2><span>{jobs.length} {jobs.length === 1 ? 'item' : 'itens'}</span></div>
    {jobs.length === 0 ? <div className={styles.empty}><FiDownload aria-hidden /><p>A fila está vazia.</p></div> : (
      <ul className={styles.jobs}>
        {jobs.map(job => <li key={job.id} className={styles.job}>
          <Poster src={job.cover} />
          <div className={styles.jobInfo}>
            <div className={styles.jobHeading}><h3>{job.anime}</h3><span className={styles[job.status]}>{statuses[job.status]}</span></div>
            <p>{job.media_type !== 'movie' && 'Temporada ' + job.season + ' · '}{job.label} · {job.attempt_source_label || job.source_label} · {qualities[job.quality]}{job.audio !== 'auto' && ' · ' + audioLabels[job.audio]}</p>
            <code>{job.output_dir}</code>
            <div className={styles.progress}><progress value={job.progress} max="100" aria-label={'Progresso de ' + job.anime} /><span>{job.completed_files}/{job.total}</span></div>
            {job.status === 'running' && job.current_file && <p>{job.current_file} · {(job.current_bytes / (1024 ** 2)).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB recebidos</p>}
            <p>{job.message}</p>
            {job.publication_error && <p role="alert">{job.publication_error}</p>}
          </div>
          {['queued', 'starting', 'running'].includes(job.status) &&
            <button type="button" disabled={busy} onClick={() => onAction('cancel', { id: job.id }, 'Cancelamento solicitado.')}>Cancelar</button>}
          {['failed', 'partial', 'cancelled'].includes(job.status) &&
            <button type="button" disabled={busy} onClick={() => onAction('retry', { id: job.id }, 'Item adicionado novamente à fila.')}>Tentar novamente</button>}
        </li>)}
      </ul>
    )}
  </section>;
}

function PublicationList({ items, busy, onAction }) {
  if (!items.length) return null;
  return <section className={styles.panel} aria-labelledby="publication-title">
    <div className={styles.sectionTitle}><h2 id="publication-title">Publicação no catálogo</h2><span>{items.length} {items.length === 1 ? 'arquivo' : 'arquivos'}</span></div>
    <ul className={styles.jobs}>
      {items.map(item => <li key={item.id} className={styles.job}>
        <Poster src={item.cover} />
        <div className={styles.jobInfo}>
          <div className={styles.jobHeading}><h3>{item.title}</h3><span className={styles[item.status === 'published' ? 'completed' : item.status]}>{publishStatuses[item.status]}</span></div>
          <p>{item.media_type === 'movie' ? 'Filme completo' :
            item.catalog_season ? 'T' + item.catalog_season + ' · E' + item.catalog_episode :
            item.media_type === 'anime' ? 'Episódio ' + item.episode : 'T' + item.season + ' · E' + item.episode} · {catalogVersions[item.version]}</p>
          <p>{item.message}</p>
          {item.name && <code>{item.name}</code>}
        </div>
        {item.status === 'failed' && <button type="button" disabled={busy}
          onClick={() => onAction('retry-publication', { id: item.id }, 'Envio adicionado à fila.')}>Reenviar</button>}
      </li>)}
    </ul>
  </section>;
}

export default function Downloads() {
  const [health, setHealth] = useState(null);
  const [settings, setSettings] = useState(null);
  const [drive, setDrive] = useState('');
  const [results, setResults] = useState([]);
  const [selected, setSelected] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [publications, setPublications] = useState([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [connectionError, setConnectionError] = useState('');

  useEffect(() => {
    let active = true;
    let timer;
    Promise.all([api('health'), api('settings')]).then(([healthData, settingsData]) => {
      if (!active) return;
      setHealth(healthData);
      setSettings(settingsData);
      setDrive(settingsData.drives.find(item => item.destination.toLowerCase() === settingsData.download_root.toLowerCase())?.root || '');
    }).catch(err => { if (active) setError(err.message); });
    async function poll() {
      try {
        const [data, published] = await Promise.all([api('jobs'), api('publications')]);
        if (active) {
          setJobs(data);
          setPublications(published);
          setConnectionError('');
        }
      } catch (err) {
        if (active) setConnectionError(err.message);
      } finally {
        if (active) timer = setTimeout(poll, 1800);
      }
    }
    poll();
    return () => { active = false; clearTimeout(timer); };
  }, []);

  async function search(event) {
    event.preventDefault();
    setSearching(true);
    setError('');
    setNotice('');
    const values = new FormData(event.currentTarget);
    try {
      const data = await api('search', { query: values.get('query'), category: values.get('category') });
      setResults(data.results);
      setSelected(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setSearching(false);
    }
  }

  async function act(action, payload, message) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const data = await api(action, payload);
      if (action === 'settings') setSettings(data);
      if (['jobs', 'cancel', 'retry'].includes(action)) {
        setJobs(current => [data, ...current.filter(job => job.id !== data.id)].sort((a, b) => b.created_at - a.created_at));
      }
      setNotice(message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return <div className={styles.shell}>
    <header className={styles.bar}><Link href="/" className={styles.logo}><span style={{ color: '#fff' }}>FLIX</span><span style={{ color: '#FF7A85' }}>HOME</span></Link><Link href="/"><FiArrowLeft aria-hidden /> Voltar ao catálogo</Link></header>
    <main className={styles.main}>
      <header className={styles.heading}><h1>Downloads</h1><p>Pesquise títulos e acompanhe seus downloads neste computador.</p></header>
      <section className={styles.panel} aria-labelledby="destination-title">
        <h2 id="destination-title"><FiHardDrive aria-hidden /> Destino</h2>
        <form className={styles.destination} onSubmit={event => {
          event.preventDefault();
          act('settings', { drive }, 'Disco salvo.');
        }}>
          <label>Disco<select required value={drive} onChange={event => setDrive(event.target.value)} disabled={!settings}>
            <option value="">Selecione um disco</option>
            {settings?.drives.map(item => <option key={item.root} value={item.root}>
              {item.root.slice(0, 2)} · {item.free_bytes === null ? 'espaço indisponível' : (item.free_bytes / (1024 ** 3)).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' GB livres'}
            </option>)}
          </select></label>
          <button type="submit" disabled={busy || !drive}>Salvar disco</button>
          <button type="button" disabled={busy || !settings} onClick={() => act('open-downloads', {}, 'Pasta aberta no Explorador.')}><FiFolder aria-hidden /> Abrir pasta</button>
        </form>
        {settings && <p className={styles.muted}>Destino salvo <code>{settings.download_root}</code></p>}
      </section>
      <div aria-live="polite" className={styles.feedback}>
        {notice && <p role="status">{notice}</p>}
        {(error || connectionError) && <p role="alert">{error || connectionError}</p>}
        {health && !health.ok && <p role="alert">GoAnime ou ffprobe indisponível. Execute o inicializador.</p>}
      </div>
      <div className={styles.workspace}>
        <section className={styles.panel} aria-labelledby="search-title">
          <h2 id="search-title">Pesquisar títulos</h2>
          <form className={styles.search} onSubmit={search}>
            <label>Título<input type="search" name="query" minLength={2} maxLength={120} placeholder="Digite um título" required /></label>
            <label>Tipo<select name="category">
              {Object.entries(categories).map(([id, name]) => <option value={id} key={id}>{name}</option>)}
            </select></label>
            <button type="submit" className={styles.primary} disabled={searching || !health}><FiSearch aria-hidden /> {searching ? 'Buscando…' : 'Pesquisar'}</button>
          </form>
          <ul className={styles.results} aria-busy={searching}>
            {results.map(item => <li key={item.id || item.title}>
              <button type="button" className={styles.result} aria-pressed={selected === item} onClick={() => setSelected(item)}>
                <Poster src={item.image} />
                <span><strong>{item.title}</strong><small>{[item.type, item.year].filter(Boolean).join(' · ')}</small><span className={styles.synopsis}>{item.synopsis}</span></span>
              </button>
            </li>)}
          </ul>
        </section>
        {selected && <DownloadForm key={selected.id || selected.title} item={selected} health={health}
          destination={settings?.download_root} busy={busy}
          onQueue={payload => act('jobs', payload, 'Item adicionado. Confirme o título no terminal do GoAnime.')} />}
      </div>
      <JobList jobs={jobs} onAction={act} busy={busy} />
      <PublicationList items={publications} onAction={act} busy={busy} />
    </main>
  </div>;
}
