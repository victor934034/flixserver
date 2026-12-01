const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { searchSubtitles, getDownloadLink, downloadContent } = require('./opensubtitles');
const { uploadFile } = require('./backblaze');
const { supabase, fetchAll } = require('./supabase');

const languages = { pt: 'pt-BR', en: 'en', es: 'es' };
const subtitleFields = 'subtitle_pt, subtitle_en, subtitle_es';
let catalogJob = null;

function convertSrtToVtt(srt) {
  const subtitle = srt.replace(/\r\n/g, '\n').trim();
  if (/^WEBVTT(?:\s|$)/.test(subtitle)) return subtitle;
  return 'WEBVTT\n\n' + subtitle.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
}

async function importSubtitle({ tmdbId, movieId, movieType, seasonNumber, episodeNumber }, dbLang, missingOnly = false) {
  const hits = await searchSubtitles({
    tmdbId, type: movieType || 'movie', lang: languages[dbLang], seasonNumber, episodeNumber,
  });
  if (!hits.length) return null;

  const sorted = hits.sort((a, b) => (b.attributes?.download_count || 0) - (a.attributes?.download_count || 0));
  const file = sorted.flatMap(hit => hit.attributes?.files || []).find(file => file?.file_id);
  if (!file) throw new Error('Arquivo indisponível');

  const link = await getDownloadLink(file.file_id);
  const content = await downloadContent(link);
  const vtt = Buffer.from(convertSrtToVtt(content.toString('utf-8')), 'utf-8');
  const table = movieType === 'episode' ? 'episodes' : 'movies';
  const field = `subtitle_${dbLang}`;
  const suffix = missingOnly ? `_${randomUUID()}` : '';
  const uploaded = await uploadFile(vtt, `subtitles/${movieId}_${dbLang}${suffix}.vtt`, 'text/vtt', 30_000)
    .catch(error => { throw new Error(`Falha ao armazenar a legenda: ${error.message}`, { cause: error }); });

  let update = supabase.from(table).update({ [field]: uploaded.cdnUrl }).eq('id', movieId);
  if (missingOnly) update = update.or(`${field}.is.null,${field}.eq.`);
  const { data, error } = await update.select('id').maybeSingle();
  if (error) throw new Error(`DB: ${error.message}`);
  return data ? uploaded.cdnUrl : '';
}

async function runCatalogJob(job) {
  try {
    const [movies, episodes] = await Promise.all([
      fetchAll(() => supabase.from('movies').select(`id, title, tmdb_id, ${subtitleFields}`).order('id')),
      fetchAll(() => supabase.from('episodes').select(
        `id, season_number, episode_number, ${subtitleFields}, series:series_id(title, tmdb_id)`
      ).order('id')),
    ]);
    const loadError = movies.error || episodes.error;
    if (loadError) throw new Error(`Falha ao carregar o catálogo: ${loadError.message}`);

    const items = [
      ...movies.data.map(row => ({ row, tmdbId: row.tmdb_id, type: 'movie', label: row.title })),
      ...episodes.data.map(row => ({
        row, tmdbId: row.series?.tmdb_id, type: 'episode',
        label: `${row.series?.title || 'Série'} · T${row.season_number} E${row.episode_number}`,
      })),
    ];
    const pending = [];
    for (const item of items) {
      const missing = Object.keys(languages).filter(lang => !item.row[`subtitle_${lang}`]);
      if (!missing.length) continue;
      if (!item.tmdbId) {
        job.noTmdb++;
        continue;
      }
      pending.push({ ...item, missing });
    }

    job.total = pending.length;
    for (const { row, tmdbId, type, label, missing } of pending) {
      job.current = label;
      for (const lang of missing) {
        try {
          const result = await importSubtitle({
            tmdbId, movieId: row.id, movieType: type,
            seasonNumber: row.season_number, episodeNumber: row.episode_number,
          }, lang, true);
          if (result) job.imported++;
          if (result === null) job.notFound++;
        } catch (error) {
          const status = error.response?.status;
          if (status === 406 || status === 429) {
            throw new Error('O OpenSubtitles atingiu o limite de requisições ou downloads. Tente novamente após a liberação do limite.');
          }
          if (status === 401 || status === 403) {
            throw new Error('O OpenSubtitles recusou o acesso. Verifique a configuração do serviço.');
          }
          job.errors++;
          job.lastError = `${label} (${lang}): ${error.message}`;
        }
        await delay(1000);
      }
      job.processed++;
    }
  } catch (error) {
    job.error = error.message;
  } finally {
    job.running = false;
  }
}

function startCatalogJob() {
  if (catalogJob?.running) return catalogJob;
  catalogJob = {
    running: true, total: null, processed: 0, imported: 0, notFound: 0, errors: 0, noTmdb: 0,
  };
  void runCatalogJob(catalogJob);
  return catalogJob;
}

module.exports = {
  convertSrtToVtt, importSubtitle, languages, startCatalogJob,
  getCatalogJob: () => catalogJob,
};
