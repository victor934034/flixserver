const path = require('node:path');
const fs = require('node:fs');
const { spawn, execFile } = require('node:child_process');
const { createInterface } = require('node:readline');
const { promisify } = require('node:util');

const exec = promisify(execFile);
const MiB = 1024 * 1024;
const retryDelays = [30_000, 120_000, 600_000, 1_800_000];
const retryDelay = attempts => retryDelays[Math.min(attempts, retryDelays.length) - 1];
class QueueError extends Error {}

const stageText = {
  volume: 'acessando o volume da VPS',
  download: 'baixando o vídeo',
  verify: 'verificando o vídeo',
  file: 'lendo o arquivo validado',
  tmdb: 'consultando os metadados no TMDB',
  catalog: 'gravando ou consultando o catálogo no Supabase',
  backblazeLookup: 'consultando o arquivo no Backblaze',
  backblazeUpload: 'enviando o vídeo ao Backblaze',
  cleanup: 'removendo o arquivo local da fila',
};

const sourceFailures = {
  incomplete_transfer: 'a transferência terminou antes de receber o arquivo inteiro',
  conversion: 'a VPS não conseguiu converter o vídeo para MP4',
  invalid_mp4: 'a verificação encontrou um MP4 inválido ou corrompido',
  probe_timeout: 'a verificação do MP4 excedeu o tempo limite na VPS',
  probe_missing: 'o ffprobe está indisponível na VPS',
  protected: 'o arquivo está protegido',
  no_video: 'o arquivo veio sem faixa de vídeo',
  no_audio: 'o arquivo veio sem faixa de áudio',
  player_response: 'o player devolveu uma página ou mensagem em vez do vídeo',
  download_failed: 'o player não entregou o arquivo',
};

function stageFailure(error, stage, jobId) {
  const status = error?.response?.status;
  const code = error?.response?.data?.code || error?.code;
  const detail = [Number.isInteger(status) && `HTTP ${status}`,
    typeof code === 'string' && /^[a-z\d_]{1,48}$/i.test(code) && code].filter(Boolean).join(', ');
  const part = error?.b2Part;
  const location = stage === 'backblazeUpload' && Number.isSafeInteger(part?.number) && Number.isSafeInteger(part?.total)
    ? ` na parte ${part.number}/${part.total}` : '';
  const message = `Falha ${stageText[stage]}${location}${detail ? ` (${detail})` : ''}.`;
  console.warn('[goanime-vps]', jobId, message);
  return message;
}

async function verifyVideo(file, ffprobe = 'ffprobe') {
  const { stdout, stderr } = await exec(ffprobe, [
    '-v', 'error', '-count_packets', '-show_entries',
    'stream=codec_type,codec_tag_string,nb_read_packets:stream_disposition=attached_pic:format=duration,format_name',
    '-of', 'json', file,
  ], { timeout: 7 * 60_000, maxBuffer: MiB });
  const { streams, format } = JSON.parse(stdout);
  if (stderr || !format?.format_name?.split(',').includes('mp4') || !(Number(format.duration) > 0) ||
      streams?.some(s => ['encv', 'enca', 'drmi', 'drms'].includes(s.codec_tag_string)) ||
      !streams?.some(s => s.codec_type === 'video' && !s.disposition?.attached_pic && Number(s.nb_read_packets) > 0)) {
    throw new QueueError('O vídeo está incompleto, inválido ou protegido.');
  }
}

const sourceNames = ['StartFlix', 'TopCine', 'PobreFlix', 'Pluto TV'];

function workerEnv() {
  return {
    PATH: process.env.PATH, HOME: process.env.HOME, SSL_CERT_FILE: process.env.SSL_CERT_FILE,
    GOANIME_STARTFLIX_URL: process.env.GOANIME_STARTFLIX_URL,
    GOANIME_STARTFLIX_PANEL_URL: process.env.GOANIME_STARTFLIX_PANEL_URL,
    GOANIME_TOPCINE_URL: process.env.GOANIME_TOPCINE_URL,
    GOANIME_POBREFLIX_URL: process.env.GOANIME_POBREFLIX_URL,
    GOANIME_POBREFLIX_PLAYER_URL: process.env.GOANIME_POBREFLIX_PLAYER_URL,
  };
}

function workerTarget(item) {
  return {
    Titles: item.titles, Type: item.media_type, TMDB: item.tmdbId, IMDb: item.imdb, Year: item.year,
    Season: item.season, Episode: item.sourceEpisode, CatalogEpisode: item.episode,
    Version: item.version, Source: item.source, Quality: item.quality ?? (item.attempts > 0 ? -1 : undefined),
  };
}

let activeLookups = 0;
async function lookup(binary, mode, input) {
  if (activeLookups >= 4) throw new QueueError('Há consultas em andamento. Tente novamente em instantes.');
  activeLookups++;
  try {
    const task = exec(binary, [mode], { env: workerEnv(), timeout: 28_000, maxBuffer: 256 * 1024, windowsHide: true });
    task.child.stdin.on('error', () => {});
    task.child.stdin.end(JSON.stringify(input));
    const { stdout } = await task;
    return JSON.parse(stdout);
  } finally {
    activeLookups--;
  }
}

function catalogTarget(details, type, version) {
  const title = details.title || details.name;
  return {
    media_type: type, tmdbId: details.id, imdb: details.imdb_id || '',
    title, titles: [...new Set([title, details.original_title || details.original_name].filter(Boolean))],
    version, year: (details.release_date || details.first_air_date || '').slice(0, 4),
  };
}

function catalogEpisodes(data, season) {
  return (data.episodes || []).filter(row => row.id && row.season_number === season && row.episode_number > 0)
    .sort((a, b) => a.episode_number - b.episode_number)
    .map((row, index) => ({ season, episode: row.episode_number, sourceEpisode: index + 1 }));
}

function download(binary, item, file, maxBytes, workBytes, onProgress) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, [], {
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
      env: workerEnv(),
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), 2 * 60 * 60_000 + 30_000);
    const progress = createInterface({ input: child.stdout, crlfDelay: Infinity });
    let player;
    let previousFailure;
    const playerFailures = [];
    progress.on('line', line => {
      const sourceEvent = /^FLIXHOME_SOURCE (StartFlix|TopCine|PobreFlix|Pluto TV) (\d{1,5}) ([a-z0-9_]+)$/.exec(line);
      if (sourceEvent) {
        const [, source, attempt, status] = sourceEvent;
        if (status === 'trying') {
          player = { source, attempt: Number(attempt) };
          onProgress('connecting', null, { player, previousFailure });
        } else if (Object.hasOwn(sourceFailures, status)) {
          previousFailure = `Player ${attempt} · ${source} · ${sourceFailures[status]}.`;
          playerFailures.push(previousFailure);
          if (playerFailures.length > 5) playerFailures.shift();
          console.warn('[goanime-vps]', item.id, previousFailure);
          player = undefined;
          onProgress('searching', null, { previousFailure });
        }
        return;
      }
      const match = /^FLIXHOME_PROGRESS (download|converting|validating) (-1|100|\d{1,2})$/.exec(line);
      if (!match) return;
      const percent = Number(match[2]);
      onProgress(match[1], percent === -1 ? null : percent, player ? { player, previousFailure } : undefined);
    });
    let errorText = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', value => { errorText = (errorText + value).slice(-900); });
    child.stdin.on('error', () => {});
    child.on('error', () => { clearTimeout(timer); reject(new QueueError('O GoAnime da VPS não pôde ser iniciado.')); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else {
        const provided = errorText.trim().split(/\r?\n/).at(-1);
        const safe = /^(Título não confirmado|Temporada, episódio|A fonte do GoAnime|Nenhum MP4 direto|O GoAnime (?:não entregou um vídeo completo|não encontrou um player|não conseguiu abrir mídia|encontrou mídia))/.test(provided || '');
        const message = safe ? provided : 'A fonte interrompeu o download ou não entregou um arquivo completo.';
        const failure = new QueueError(previousFailure ? `${message} Última falha · ${previousFailure}` : message);
        failure.playerFailures = playerFailures.slice(0, -1);
        reject(failure);
      }
    });
    child.stdin.end(JSON.stringify({
      ...workerTarget(item), File: file, MaxBytes: maxBytes, WorkBytes: workBytes,
    }));
  });
}

const statesReady = new Set(['queued', 'retrying']);
const recoveredStates = new Set(['downloading', 'validating', 'publishing']);
const blockedForEnqueue = new Set(['published', 'already_published']);

function createQueue({ root, binary, publish, notifyPublished = () => {}, getDetails, getSeason,
  concurrency = 3, clock = Date.now,
  fetchVideo = download, verify = verifyVideo, freeSpace = directory => {
    const usage = fs.statfsSync(directory);
    return usage.bavail * usage.bsize;
  }, maxBytes = 25 * 1024 * MiB } = {}) {
  const jobs = new Map();
  const stateDir = path.join(root, 'queue');
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const activeJobs = new Set();
  const diskReservations = new Map();
  const liveProgress = new Map();
  let timer;

  const mediaPath = item => path.join(root, item.media_type === 'movie' ? 'movies' : 'series', item.id + '.mp4');

  function removeMedia(item) {
    const file = mediaPath(item);
    for (const suffix of ['', '.part', '.hls.part']) {
      fs.rmSync(file + suffix, { force: true });
    }
  }

  function cleanPublishedMedia(item) {
    try { removeMedia(item); }
    catch (error) { stageFailure(error, 'cleanup', item.id); }
  }

  function save(item) {
    const target = path.join(stateDir, item.id + '.json');
    fs.writeFileSync(target + '.tmp', JSON.stringify(item), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(target + '.tmp', target);
    jobs.set(item.id, item);
    return item;
  }

  for (const name of fs.readdirSync(stateDir)) {
    if (!/^(movie|series)-\d+-\d+-\d+-(dubbing|subtitled)\.json$/.test(name)) continue;
    const item = JSON.parse(fs.readFileSync(path.join(stateDir, name), 'utf8'));
    if (name !== item.id + '.json') throw new Error('Estado da fila GoAnime inválido.');
    jobs.set(item.id, item);
    if (blockedForEnqueue.has(item.status)) cleanPublishedMedia(item);
  }

  for (const item of jobs.values()) {
    if (recoveredStates.has(item.status)) {
      save({ ...item, status: 'retrying', nextAt: 0, message: 'Retomando após reinício da VPS.' });
    } else if (item.status === 'failed') {
      save({ ...item, status: 'retrying', nextAt: clock() + retryDelay(Math.max(1, item.attempts || 0)) });
    }
  }

  async function enqueue(input) {
    const { type, tmdbId, seasons, version, from, to, authorized, source = '', quality = 0 } = input || {};
    if (!['movie', 'series'].includes(type) || !Number.isSafeInteger(tmdbId) || tmdbId < 1 ||
        !['dubbing', 'subtitled'].includes(version) || authorized !== true ||
        !['', ...sourceNames].includes(source) || !Number.isInteger(quality) || quality < -1 || quality > 4320 ||
        (type === 'series' && (!Array.isArray(seasons) || !seasons.length || seasons.length > 25 ||
          seasons.some(n => !Number.isSafeInteger(n) || n < 1 || n > 9999))) ||
        ((from != null || to != null) && (type !== 'series' || seasons.length !== 1 ||
          !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || to < from || to > 99999))) {
      throw new QueueError('Selecione o título, a versão e episódios válidos e confirme a autorização.');
    }
    const tmdbType = type === 'movie' ? 'movie' : 'tv';
    const details = await getDetails(tmdbId, tmdbType);
    if (details?.id !== tmdbId) throw new QueueError('Título indisponível no TMDB.');
    const base = {
      ...catalogTarget(details, type, version), source, quality,
      catalog_id: 'tmdb-' + tmdbType + '-' + tmdbId,
      cover: details.poster_path ? 'https://image.tmdb.org/t/p/w185' + details.poster_path : '', createdAt: clock(),
    };
    const selection = [];
    if (type === 'movie') selection.push({ season: 0, episode: 1, sourceEpisode: 1 });
    else {
      for (const season of [...new Set(seasons)].sort((a, b) => a - b)) {
        if (!details.seasons?.some(s => s.season_number === season && s.episode_count > 0)) {
          throw new QueueError('Temporada indisponível no TMDB.');
        }
        const data = await getSeason(tmdbId, season);
        const selected = catalogEpisodes(data, season)
          .filter(row => from == null || (row.sourceEpisode >= from && row.sourceEpisode <= to));
        if (!selected.length || (from != null && selected.length !== to - from + 1)) {
          throw new QueueError('A faixa contém episódios indisponíveis no TMDB.');
        }
        selection.push(...selected);
        if (selection.length > 300) throw new QueueError('Selecione até 300 episódios por vez.');
      }
    }
    const submitted = [];
    const newItems = selection.map(numbers => {
      const id = [type, tmdbId, numbers.season, numbers.episode, version].join('-');
      return { ...base, ...numbers, id };
    });
    const active = [...jobs.values()].filter(item => statesReady.has(item.status) || recoveredStates.has(item.status)).length;
    if (active + newItems.filter(item => !jobs.has(item.id)).length > 500) {
      throw new QueueError('A fila da VPS está cheia. Aguarde a conclusão de alguns itens.');
    }
    for (const item of newItems) {
      const current = jobs.get(item.id);
      if (current && !activeJobs.has(item.id) && (statesReady.has(current.status) || current.status === 'failed') &&
          (input.source !== undefined || input.quality !== undefined) &&
          ((current.source || '') !== source || (current.quality || 0) !== quality)) {
        submitted.push(save({ ...current, source, quality, status: 'queued', nextAt: 0,
          message: 'Aguardando a VPS com as novas preferências.' }));
        continue;
      }
      submitted.push(current || save({ ...item, status: 'queued', attempts: 0, nextAt: 0, message: 'Aguardando a VPS.' }));
    }
    return submitted;
  }

  async function process(item, onStage) {
    const setProgress = (phase, percent = null, details) => liveProgress.set(item.id, { phase, percent, ...details });
    const file = mediaPath(item);
    const folder = path.dirname(file);
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const part = file + '.part';
    const hlsPart = file + '.hls.part';
    if (fs.existsSync(file)) {
      save({ ...item, status: 'validating', message: 'Verificando o arquivo da tentativa anterior.' });
      onStage('verify');
      try { await verify(file); }
      catch (error) {
        if (error instanceof QueueError || Number.isInteger(error?.code)) fs.rmSync(file, { force: true });
        throw new QueueError('O vídeo validado foi alterado ou perdeu a integridade no volume da VPS.');
      }
    } else {
      fs.rmSync(part, { force: true });
      fs.rmSync(hlsPart, { force: true });
      const reserved = [...diskReservations.values()].reduce((total, bytes) => total + bytes, 0);
      const unreserved = freeSpace(folder) - 1024 * MiB - reserved;
      const workBytes = Math.min(maxBytes * 2, Math.floor(unreserved / (concurrency - diskReservations.size)));
      const available = Math.min(maxBytes, workBytes);
      if (available < MiB) throw new QueueError('Espaço insuficiente no volume de downloads da VPS.');
      diskReservations.set(item.id, workBytes);
      try {
        save({ ...item, status: 'downloading', message: 'Baixando pelo GoAnime na VPS.' });
        onStage('download');
        await fetchVideo(binary, item, part, available, workBytes, setProgress);
        liveProgress.delete(item.id);
        save({ ...item, status: 'validating', message: 'Verificando se o vídeo está completo.' });
        onStage('verify');
        try { await verify(part); }
        catch { throw new QueueError('O arquivo baixado está incompleto, inválido ou protegido.'); }
        onStage('volume');
        fs.renameSync(part, file);
      } finally {
        diskReservations.delete(item.id);
        fs.rmSync(part, { force: true });
        fs.rmSync(hlsPart, { force: true });
      }
    }
    onStage('volume');
    const stat = fs.statSync(file);
    let lastStage;
    function publishStage(next) {
      if (next === lastStage) return;
      onStage(next);
      lastStage = next;
      if (next === 'backblazeUpload') setProgress('upload', 0);
      else liveProgress.delete(item.id);
      save({ ...item, status: 'publishing', message: `Publicação em andamento · ${stageText[next]}.` });
    }
    publishStage('file');
    const result = await publish({ ...item, root, file, size: stat.size, modified_ms: stat.mtimeMs },
      { onStage: publishStage, resumeUploads: true, onUploadProgress: (loaded, total) => {
        if (total > 0) setProgress('upload', Math.min(100, Math.floor(100 * loaded / total)));
      } });
    if (!blockedForEnqueue.has(result.status)) throw new QueueError('O envio ao catálogo não foi confirmado.');
    const published = result.status === 'published';
    const addedMessage = item.media_type === 'movie' ? 'Filme adicionado ao catálogo.' : 'Episódio adicionado ao catálogo.';
    save({ ...item, status: result.status, name: result.name, nextAt: 0, finishedAt: clock(),
      message: published ? addedMessage : 'Essa versão já existe no catálogo.' });
    cleanPublishedMedia(item);
    if (published && result.notification) {
      Promise.resolve().then(() => notifyPublished(result.notification))
        .catch(() => console.warn('[goanime-vps]', item.id, 'Falha ao notificar a publicação.'));
    }
  }

  async function run(item) {
    activeJobs.add(item.id);
    let stage = 'volume';
    try {
      await process(item, next => { stage = next; });
    } catch (error) {
      const attempts = item.attempts + 1;
      save({ ...item, attempts, status: 'retrying', nextAt: clock() + retryDelay(attempts),
        playerFailures: error instanceof QueueError ? error.playerFailures : undefined,
        message: error instanceof QueueError ? error.message : stageFailure(error, stage, item.id) });
    } finally {
      liveProgress.delete(item.id);
      activeJobs.delete(item.id);
    }
  }

  async function tick() {
    const slots = concurrency - activeJobs.size;
    if (!slots) return;
    const now = clock();
    const ready = [...jobs.values()].filter(job => statesReady.has(job.status) && job.nextAt <= now && !activeJobs.has(job.id));
    ready.sort((a, b) => Number(b.status === 'retrying') - Number(a.status === 'retrying') ||
      a.nextAt - b.nextAt || a.createdAt - b.createdAt);
    await Promise.all(ready.slice(0, slots).map(run));
  }

  function retry(id) {
    const item = jobs.get(id);
    if (!item || activeJobs.has(id) || !['retrying', 'failed'].includes(item.status)) {
      throw new QueueError('O item não está disponível para nova tentativa.');
    }
    return save({ ...item, quality: item.quality ?? -1, status: 'retrying', attempts: 0, nextAt: 0,
      message: 'Nova tentativa na fila da VPS.' });
  }

  function remove(id) {
    const item = jobs.get(id);
    if (!item) return;
    if (activeJobs.has(id) || (!statesReady.has(item.status) && item.status !== 'failed')) {
      throw new QueueError('Só é possível remover itens que estão aguardando na fila.');
    }
    removeMedia(item);
    fs.rmSync(path.join(stateDir, item.id + '.json'), { force: true });
    jobs.delete(id);
  }

  function list() {
    return [...jobs.values()].sort((a, b) => (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt)).slice(0, 500)
      .map(({ id, media_type, title, cover, season, episode, version, status, attempts, nextAt, message, name, source, quality, playerFailures }) =>
        ({ id, media_type, title, cover, season, episode, version, status, attempts, nextAt, message, name, source, quality, playerFailures,
          progress: liveProgress.get(id) }));
  }
  return { enqueue, tick, retry, remove, list, start() {
    if (!timer) timer = setInterval(() => tick().catch(() => console.error('[goanime-vps] Falha ao gravar a fila.')), 2000).unref();
  } };
}

module.exports = { createQueue, QueueError, verifyVideo, lookup, workerTarget, catalogTarget, catalogEpisodes };
