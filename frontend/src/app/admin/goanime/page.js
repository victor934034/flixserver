'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { FiDownload, FiFilm, FiSearch } from 'react-icons/fi';
import api from '../../../lib/api';
import styles from '../../downloads/downloads.module.css';

const base = '/admin/goanime';
const versionLabel = { dubbing: 'Dublado', subtitled: 'Legendado' };
const sourceNames = ['StartFlix', 'TopCine', 'PobreFlix', 'Pluto TV'];
const availabilityLabel = {
  resolved: 'Amostra de vídeo ou playlist recebida',
  unsupported: 'A VPS não reconheceu a página do player',
  verification_required: 'O player exige verificação de segurança para liberar o vídeo',
  media_error: 'Player localizado, sem resposta de vídeo válida na VPS',
  player: 'Player listado, sem mídia resolvida na VPS',
  title: 'Título listado, sem player confirmado para esta seleção',
  not_confirmed: 'Sem confirmação nesta consulta',
  incomplete: 'Consulta excedeu o tempo limite',
};
const states = {
  queued: 'Na fila', downloading: 'Baixando', validating: 'Validando arquivo', publishing: 'Publicando',
  retrying: 'Retentativa automática', failed: 'Falhou', published: 'Adicionado ao catálogo', already_published: 'Já cadastrado',
};
const processingStates = new Set(['downloading', 'validating', 'publishing']);
const queueProgress = {
  queued: { phase: 'queued', percent: 0 },
  downloading: { phase: 'download' },
  validating: { phase: 'validating' },
  publishing: { phase: 'publishing' },
  published: { phase: 'completed', percent: 100 },
  already_published: { phase: 'completed', percent: 100 },
};
const progressLabels = {
  queued: 'Aguardando', connecting: 'Abrindo player', searching: 'Buscando outro player',
  download: 'Download', converting: 'Convertendo para MP4',
  validating: 'Validando arquivo', upload: 'Envio ao Backblaze', publishing: 'Publicação', completed: 'Concluído',
};

function JobProgress({ job }) {
  const progress = job.progress || queueProgress[job.status];
  if (!progress) return null;
  const { percent } = progress;
  const label = progressLabels[progress.phase];
  return <div className={styles.progress}>
    <progress max={100} value={percent ?? undefined} aria-label={label} />
    <span>{label}{percent != null && ` · ${percent}%`}</span>
  </div>;
}

function publicationMessage(job) {
  const version = versionLabel[job.version];
  return job.media_type === 'movie'
    ? `Filme adicionado ao catálogo · ${job.title} · ${version}`
    : `Episódio adicionado ao catálogo · ${job.title} · Temporada ${job.season}, episódio ${job.episode} · ${version}`;
}

const errorMessage = error => error.response?.data?.error || 'Não foi possível conectar à fila da VPS.';

function Cover({ url }) {
  return <div className={styles.poster}>
    {url ? <img src={url} alt="" loading="lazy" /> : <FiFilm aria-hidden />}
  </div>;
}

function Selection({ item, type, busy, submit }) {
  const [seasons, setSeasons] = useState([]);
  const [chosen, setChosen] = useState([]);
  const [mode, setMode] = useState('all');
  const [seasonError, setSeasonError] = useState('');
  const [loading, setLoading] = useState(type === 'series');
  const [version, setVersion] = useState(item.sources?.some(source => source.versions.includes('dubbing')) ||
    !item.sources?.some(source => source.versions.includes('subtitled')) ? 'dubbing' : 'subtitled');
  const [availability, setAvailability] = useState([]);
  const [checking, setChecking] = useState(false);
  const [availabilityError, setAvailabilityError] = useState('');
  const [episodeToCheck, setEpisodeToCheck] = useState('1');
  const [seasonToCheck, setSeasonToCheck] = useState(null);
  const [check, setCheck] = useState(null);
  const [source, setSource] = useState('');
  const [quality, setQuality] = useState('-1');

  useEffect(() => {
    if (type === 'movie') return;
    const controller = new AbortController();
    api.get(base + '/seasons/' + item.id, { signal: controller.signal })
      .then(({ data }) => {
        setSeasons(data);
        if (data.length) setChosen([data[0].number]);
        else setSeasonError('O TMDB não listou temporadas disponíveis.');
      })
      .catch(error => { if (!controller.signal.aborted) setSeasonError(errorMessage(error)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [item.id, type]);

  const selectedSeason = seasons.find(season => season.number === chosen[0]);
  const inspectionSeason = seasons.find(season => season.number === seasonToCheck && chosen.includes(season.number)) || selectedSeason;
  const range = type === 'series' && chosen.length === 1 && mode === 'range';
  const checkSeason = check?.season;
  const checkEpisode = check?.episode;
  useEffect(() => {
    setAvailability([]);
    setAvailabilityError('');
    setChecking(false);
    if (type === 'series' && !check) return;
    const controller = new AbortController();
    setChecking(true);
    api.get(base + '/availability/' + item.id, {
      params: { type, version, season: checkSeason, episode: checkEpisode }, signal: controller.signal,
    }).then(({ data }) => { if (!controller.signal.aborted) setAvailability(data); })
      .catch(error => { if (!controller.signal.aborted) setAvailabilityError(errorMessage(error)); })
      .finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, [item.id, type, version, check, checkSeason, checkEpisode]);

  const qualities = [...new Set(availability.filter(row => !source || row.name === source)
    .flatMap(row => row.qualities))].sort((a, b) => b - a);
  const preferredQuality = qualities.includes(Number(quality)) ? quality : '-1';

  return <form className={styles.panel} onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    submit({
      type, tmdbId: item.id, seasons: chosen, version, source, quality: Number(preferredQuality),
      authorized: form.has('authorized'),
      ...(range && { from: Number(form.get('from')), to: Number(form.get('to')) }),
    });
  }}>
    <h2>Configurar download</h2>
    <div className={styles.selected}>
      <Cover url={item.cover} />
      <div><h3>{item.title}</h3><p>{item.year}</p><p>{item.synopsis}</p></div>
    </div>
    {type === 'series' && (
      <fieldset className={styles.seasonOptions}>
        <legend>Temporadas</legend>
        {loading && <p>Carregando temporadas…</p>}
        {seasonError && <p role="alert">{seasonError}</p>}
        {seasons.map(season => <label key={season.number} className={styles.checkbox}>
          <input type="checkbox" checked={chosen.includes(season.number)} onChange={event => {
            setChosen(event.target.checked ? [...chosen, season.number] : chosen.filter(n => n !== season.number));
            setMode('all');
            setEpisodeToCheck('1');
            setCheck(null);
          }} /> {season.name} · {season.count} episódios
        </label>)}
      </fieldset>
    )}
    <div className={styles.fields}>
      <label>Versão<select value={version} onChange={event => {
        setVersion(event.target.value);
        setQuality('-1');
      }}>
        {Object.entries(versionLabel).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      {type === 'series' && chosen.length === 1 && <label>Episódios
        <select value={mode} onChange={event => setMode(event.target.value)}>
          <option value="all">Temporada completa</option><option value="range">Episódio ou faixa</option>
        </select>
      </label>}
      {range && <>
        <label>Do episódio<input name="from" type="number" min="1" max={selectedSeason.count} defaultValue="1" required /></label>
        <label>Até o episódio<input name="to" type="number" min="1" max={selectedSeason.count} defaultValue="1" required /></label>
      </>}
    </div>
    <fieldset className={styles.seasonOptions}>
      <legend>Disponibilidade no GoAnime</legend>
      {type === 'series' && inspectionSeason && <div className={styles.search}>
        {chosen.length > 1 && <label>Temporada para consultar
          <select value={inspectionSeason.number} onChange={event => {
            setSeasonToCheck(Number(event.target.value));
            setEpisodeToCheck('1');
            setCheck(null);
          }}>
            {seasons.filter(season => chosen.includes(season.number)).map(season =>
              <option key={season.number} value={season.number}>{season.name}</option>)}
          </select>
        </label>}
        <label>Episódio da temporada {inspectionSeason.number}
          <input inputMode="numeric" value={episodeToCheck} onChange={event => {
            setEpisodeToCheck(event.target.value);
            setCheck(null);
          }} />
        </label>
        <button type="button" disabled={checking || !/^[1-9]\d*$/.test(episodeToCheck) ||
          Number(episodeToCheck) > inspectionSeason.count}
          onClick={() => setCheck({ season: inspectionSeason.number, episode: Number(episodeToCheck) })}>
          Consultar episódio
        </button>
      </div>}
      <div className={styles.availability} aria-live="polite">
        {checking && <p>Consultando players na VPS…</p>}
        {availabilityError && <>
          <p role="alert">{availabilityError}</p>
          {type === 'movie' && <button type="button" onClick={() => setCheck({})}>Consultar novamente</button>}
        </>}
        {!!availability.length && <>
          {type === 'series' && check && <p>Temporada {checkSeason} · Episódio {checkEpisode} · {versionLabel[version]}</p>}
          <ul>
            {availability.map(row => <li key={row.name}>
              <strong>{row.name}</strong> · {availabilityLabel[row.status]}
              {row.sharedPanel && ' · Via painel compartilhado'}
              {!!row.qualities.length && ' · ' + row.qualities.map(height => height + 'p').join(', ')}
            </li>)}
          </ul>
          {availability.some(row => row.status === 'resolved') && <p>A integridade do vídeo é verificada durante o download.</p>}
          {!availability.some(row => row.status === 'resolved') &&
            availability.some(row => row.status === 'verification_required') &&
            <p>Se você já tem o arquivo autorizado, use o <Link href="/admin/upload">envio manual</Link>.</p>}
        </>}
      </div>
    </fieldset>
    <div className={styles.fields}>
      <label>Fonte preferida<select value={source} onChange={event => { setSource(event.target.value); setQuality('-1'); }}>
        <option value="">Qualquer fonte</option>
        {sourceNames.map(name => <option key={name} value={name}>{name}</option>)}
      </select></label>
      <label>Qualidade preferida<select value={preferredQuality} onChange={event => setQuality(event.target.value)}>
        <option value="-1">Melhor disponível</option>
        {qualities.map(height => <option key={height} value={height}>{height}p</option>)}
      </select></label>
    </div>
    <label className={styles.checkbox}>
      <input type="checkbox" name="authorized" required /> Tenho autorização para baixar e publicar este conteúdo.
    </label>
    <button className={styles.primary} disabled={busy || loading || (type === 'series' && !chosen.length)}>
      <FiDownload aria-hidden /> Adicionar à fila da VPS
    </button>
  </form>;
}

export default function GoAnimeVps() {
  const [service, setService] = useState(null);
  const [type, setType] = useState('movie');
  const [results, setResults] = useState([]);
  const [selected, setSelected] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [searching, setSearching] = useState(false);
  const [sourceFilter, setSourceFilter] = useState('');
  const [versionFilter, setVersionFilter] = useState('');
  const [catalogIncomplete, setCatalogIncomplete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [alert, setAlert] = useState('');
  const [notice, setNotice] = useState('');
  const [publications, setPublications] = useState([]);
  const [pollError, setPollError] = useState('');
  const queueRevision = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    const seenPublications = new Set();
    let initialQueue = true;
    let timer;
    async function poll() {
      try {
        const { data } = await api.get(base + '/status', { signal: controller.signal });
        if (controller.signal.aborted) return;
        setService(data);
        if (data.ready) {
          const revision = queueRevision.current;
          const { data: queue } = await api.get(base + '/jobs', { signal: controller.signal });
          if (controller.signal.aborted || revision !== queueRevision.current) return;
          const added = queue.filter(job => job.status === 'published' && !seenPublications.has(job.id));
          added.forEach(job => seenPublications.add(job.id));
          if (!initialQueue && added.length) {
            setPublications(previous => [...added, ...previous].slice(0, 5));
          }
          initialQueue = false;
          setJobs(queue);
        }
        if (!controller.signal.aborted) setPollError('');
      } catch (error) {
        if (!controller.signal.aborted) setPollError(errorMessage(error));
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(poll, 3500);
      }
    }
    poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);

  async function search(event) {
    event.preventDefault();
    const q = new FormData(event.currentTarget).get('query');
    setSearching(true);
    setAlert('');
    setSelected(null);
    setResults([]);
    setNotice('');
    setCatalogIncomplete(false);
    try {
      const { data } = await api.get(base + '/search', { params: { q, type } });
      const results = Array.isArray(data) ? data : data.results;
      setResults(results);
      setCatalogIncomplete(Array.isArray(data) || data.incomplete);
      if (!results.length) setNotice('Nenhum título encontrado no TMDB.');
      else setNotice('');
    } catch (error) {
      setAlert(errorMessage(error));
    } finally { setSearching(false); }
  }

  async function update(url, data) {
    setBusy(true);
    setAlert('');
    setNotice('');
    try {
      const result = await api.post(base + url, data);
      setNotice(url === '/jobs' ? result.data.count + ' item(ns) na fila da VPS.' : 'Item recolocado na fila.');
    } catch (error) { setAlert(errorMessage(error)); }
    finally { setBusy(false); }
  }

  async function removeJob(id) {
    setBusy(true);
    setAlert('');
    setNotice('');
    try {
      await api.delete(base + '/jobs/' + id);
      queueRevision.current++;
      setJobs(previous => previous.filter(job => job.id !== id));
      setNotice('Item removido da fila.');
    } catch (error) {
      setAlert(errorMessage(error));
    } finally { setBusy(false); }
  }

  const processing = jobs.filter(job => processingStates.has(job.status)).length;
  const filteredResults = results.filter(item => (!sourceFilter && !versionFilter) ||
    item.sources?.some(source => (!sourceFilter || source.name === sourceFilter) &&
      (!versionFilter || source.versions.includes(versionFilter))));
  return <div className={styles.vpsLayout}>
    <header className={styles.heading}>
      <h1>GoAnime · Filmes e séries</h1>
      <p>A VPS baixa o vídeo e publica no catálogo depois de verificar o arquivo.</p>
    </header>
    <div className={styles.feedback} aria-live="polite">
      {notice && <p role="status">{notice}</p>}
      {(alert || pollError) && <p role="alert">{alert || pollError}</p>}
      {!pollError && service && !service.ready && <p role="alert">{service.message}</p>}
    </div>
    <div className={styles.workspace}>
      <section className={styles.panel}>
        <h2>Pesquisar títulos e fontes</h2>
        <form className={styles.search} onSubmit={search}>
          <label>Título<input name="query" minLength="2" maxLength="160" required /></label>
          <label>Tipo<select disabled={searching} value={type} onChange={event => {
            setType(event.target.value); setResults([]); setSelected(null); setNotice(''); setCatalogIncomplete(false);
          }}>
            <option value="movie">Filme</option><option value="series">Série</option>
          </select></label>
          <button className={styles.primary} disabled={searching || !service?.ready}>
            <FiSearch aria-hidden /> {searching ? 'Buscando…' : 'Pesquisar'}
          </button>
        </form>
        {!!results.length && <div className={styles.fields}>
          <label>Fonte no catálogo<select value={sourceFilter} onChange={event => setSourceFilter(event.target.value)}>
            <option value="">Todas as fontes</option>
            {sourceNames.map(name => <option key={name} value={name}>{name}</option>)}
          </select></label>
          <label>Versão no catálogo<select value={versionFilter} onChange={event => setVersionFilter(event.target.value)}>
            <option value="">Todas as versões</option>
            {Object.entries(versionLabel).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></label>
        </div>}
        {catalogIncomplete && <p role="status">Busca parcial. Algumas fontes não responderam na VPS.</p>}
        {!!results.length && !filteredResults.length && <p>Nenhum resultado tem fonte e versão listadas com esses filtros.</p>}
        <ul className={styles.results}>
          {filteredResults.map(item => <li key={item.id}>
            <button type="button" className={styles.result} aria-pressed={selected?.id === item.id} onClick={() => setSelected(item)}>
              <Cover url={item.cover} />
              <span><strong>{item.title}</strong><small>{item.year}</small>
                <small>{item.sources?.length ? item.sources.map(source => source.name +
                  (source.versions.length ? ' (' + source.versions.map(id => versionLabel[id]).join(', ') + ')' : '')).join(' · ')
                  : 'Sem fonte GoAnime confirmada na pesquisa'}</small>
                <span className={styles.synopsis}>{item.synopsis}</span>
              </span>
            </button>
          </li>)}
        </ul>
      </section>
      {selected && <Selection key={type + selected.id} item={selected} type={type} busy={busy || !service?.ready}
        submit={data => update('/jobs', data)} />}
    </div>
    <section className={styles.panel}>
      <div className={styles.sectionTitle}>
        <h2>Fila da VPS</h2>
        {service?.ready && service.concurrency && <span>{processing} de {service.concurrency} em processamento</span>}
      </div>
      <div className={styles.feedback} role="status">
        {publications.map(job => <p key={job.id}>{publicationMessage(job)}</p>)}
      </div>
      {jobs.length ? <ul className={styles.jobs}>
        {jobs.map(job => {
          const workerStage = job.progress?.phase;
          const workerPhase = job.status === 'downloading' && ['searching', 'connecting', 'converting', 'validating'].includes(workerStage);
          const player = job.progress?.player;
          return <li key={job.id} className={styles.job}>
            <Cover url={job.cover} />
            <div className={styles.jobInfo}>
              <div className={styles.jobHeading}>
                <h3>{job.title}</h3><span className={styles[job.status === 'published' ? 'completed' : job.status]}>
                  {workerPhase ? progressLabels[workerStage] : states[job.status]}
                </span>
              </div>
              <p>{job.media_type === 'movie' ? 'Filme completo' : 'Temporada ' + job.season + ' · Episódio ' + job.episode} · {versionLabel[job.version]}</p>
              {job.source && <p>Fonte preferida · {job.source}</p>}
              {!!job.quality && <p>Qualidade preferida · {job.quality < 0 ? 'Melhor disponível' : job.quality + 'p'}</p>}
              <JobProgress job={job} />
              {player && <p>Player {player.attempt} · {player.source}</p>}
              {job.progress?.previousFailure && <p>Falha anterior · {job.progress.previousFailure}</p>}
              {job.status !== 'published' && !workerPhase && !player && <p>{job.message}</p>}
              {job.status === 'retrying' && !!job.playerFailures?.length && <details>
                <summary>Outros players que falharam</summary>
                {job.playerFailures.map(failure => <p key={failure}>{failure}</p>)}
              </details>}
              {job.status === 'retrying' && <p>{job.nextAt
                ? `Próxima tentativa automática em ${new Date(job.nextAt).toLocaleString('pt-BR')} · ${job.attempts} tentativa(s) com erro`
                : 'Aguardando uma vaga para tentar novamente.'}</p>}
              {job.name && <code>{job.name}</code>}
            </div>
            {['queued', 'retrying', 'failed'].includes(job.status) && <div className={styles.jobActions}>
              {job.status !== 'queued' && <button type="button" disabled={busy}
                onClick={() => update('/jobs/' + job.id + '/retry', {})}>Tentar agora</button>}
              <button type="button" disabled={busy} onClick={() => removeJob(job.id)}>Remover da fila</button>
            </div>}
          </li>;
        })}
      </ul> : <p className={styles.muted}>Nenhum item na fila.</p>}
    </section>
  </div>;
}
