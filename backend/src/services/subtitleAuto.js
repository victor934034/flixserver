// Legenda automática: procura no OpenSubtitles a legenda em português de todo filme e episódio que ainda não tem.
//  - Fica LIGADA sozinha (o admin pode desligar em Configurações → Legendas automáticas).
//  - Roda em segundo plano, sem limite nosso de quantidade: segue até acabar a fila. O único teto é o que o
//    próprio OpenSubtitles permite por dia; ao bater nele, o serviço espera a renovação e continua sozinho.
//  - O que não for encontrado fica registrado (subtitle_search) com nova tentativa mais tarde, e o admin recebe um aviso.
const { supabase, fetchAll } = require('./supabase');
const os = require('./opensubtitles');

const KEY_OFF = 'subtitle_auto_enabled';       // 'false' desliga; qualquer outra coisa (ou nada) = ligado
const KEY_NOTIFY = 'subtitle_auto_last_notify';
const RETRY_DAYS = [1, 3, 7, 30];               // espera entre as tentativas de quem não tem legenda
const BATCH = 60;                               // quantos por rodada (a rodada seguinte vem logo depois)
const BUSY_MS = 20 * 1000, IDLE_MS = 30 * 60 * 1000, ERROR_MS = 10 * 60 * 1000;
const LANGS = ['pt-BR', 'pt-PT'];

const state = {
  running: false, lastRun: null, pausedUntil: null, lastError: null,
  found: 0, missing: 0, startedAt: null,
};

const day = 86400000;
function nextRetryAt(attempts, now = Date.now()) {
  return new Date(now + RETRY_DAYS[Math.min(Math.max(attempts, 1), RETRY_DAYS.length) - 1] * day).toISOString();
}

// Melhor legenda entre as encontradas: a mais baixada, sem tradução automática, e sem a versão para surdos se houver outra
function pickBest(hits) {
  const ok = (hits || []).filter(h => h?.attributes?.files?.[0]?.file_id);
  const score = (h) => {
    const a = h.attributes;
    return (a.machine_translated || a.ai_translated ? -1e9 : 0) + (a.hearing_impaired ? -1e6 : 0) + (Number(a.download_count) || 0);
  };
  return ok.sort((a, b) => score(b) - score(a))[0] || null;
}

function srtToVtt(raw) {
  const text = String(raw).replace(/^﻿/, '').replace(/\r\n/g, '\n').trim();
  if (/^WEBVTT/.test(text)) return text;
  return `WEBVTT\n\n${text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')}`;
}

async function setting(key) {
  const { data } = await supabase.from('system_settings').select('value').eq('key', key).maybeSingle();
  return data?.value ?? null;
}
const saveSetting = (key, value) =>
  supabase.from('system_settings').upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
const enabled = async () => (await setting(KEY_OFF)) !== 'false';

// ───────────── fila ─────────────
const blank = (col) => `${col}.is.null,${col}.eq.`;

// Filmes e episódios ativos sem legenda em português, já com o que a busca precisa
async function withoutSubtitle() {
  const [movies, episodes, blocked] = await Promise.all([
    fetchAll(() => supabase.from('movies').select('id, title, tmdb_id').eq('is_active', true).or(blank('subtitle_pt')).order('id')),
    fetchAll(() => supabase.from('episodes').select('id, series_id, season_number, episode_number').eq('is_active', true).or(blank('subtitle_pt')).order('id')),
    fetchAll(() => supabase.from('subtitle_search').select('kind, content_id').gt('next_try_at', new Date().toISOString()).order('content_id')),
  ]);
  for (const r of [movies, episodes, blocked]) if (r.error) throw r.error;
  const wait = new Set(blocked.data.map(b => `${b.kind}:${b.content_id}`));
  const seriesIds = [...new Set(episodes.data.map(e => e.series_id))];
  const tmdbOf = new Map();
  for (let i = 0; i < seriesIds.length; i += 100) {
    const { data, error } = await supabase.from('series').select('id, title, tmdb_id').in('id', seriesIds.slice(i, i + 100));
    if (error) throw error;
    for (const s of data || []) tmdbOf.set(s.id, s);
  }
  const queue = [
    ...movies.data.map(m => ({ kind: 'movie', id: m.id, title: m.title, tmdbId: m.tmdb_id })),
    ...episodes.data.map(e => {
      const s = tmdbOf.get(e.series_id) || {};
      return { kind: 'episode', id: e.id, title: `${s.title || 'Série'} T${e.season_number}E${e.episode_number}`, tmdbId: s.tmdb_id, season: e.season_number, episode: e.episode_number };
    }),
  ].filter(i => !wait.has(`${i.kind}:${i.id}`));
  return { queue, total: movies.data.length + episodes.data.length };
}

async function record(item, status, error, attempts) {
  const { error: dbErr } = await supabase.from('subtitle_search').upsert({
    kind: item.kind, content_id: item.id, title: item.title, status, attempts, last_error: error || null,
    next_try_at: status === 'found' ? null : status === 'error' ? new Date(Date.now() + 3600000).toISOString() : nextRetryAt(attempts),
    updated_at: new Date().toISOString(),
  }, { onConflict: 'kind,content_id' });
  if (dbErr) throw dbErr;
}

// Procura, baixa, converte e grava a legenda de um título. Devolve 'found' | 'missing'
async function work(item, attempts, { uploadFile }) {
  if (!item.tmdbId) { await record(item, 'missing', 'sem código do TMDB', attempts); return 'missing'; }
  let best = null;
  for (const lang of LANGS) {
    best = pickBest(await os.searchSubtitles({ tmdbId: item.tmdbId, type: item.kind, lang, seasonNumber: item.season, episodeNumber: item.episode }));
    if (best) break;
  }
  if (!best) { await record(item, 'missing', 'não existe no OpenSubtitles', attempts); return 'missing'; }
  const link = await os.getDownloadLink(best.attributes.files[0].file_id);
  const vtt = srtToVtt((await os.downloadContent(link)).toString('utf-8'));
  if (vtt.length < 200) { await record(item, 'missing', 'arquivo de legenda vazio', attempts); return 'missing'; }
  const up = await uploadFile(Buffer.from(vtt, 'utf-8'), `subtitles/${item.id}_pt.vtt`, 'text/vtt');
  const { error } = await supabase.from(item.kind === 'episode' ? 'episodes' : 'movies').update({ subtitle_pt: up.cdnUrl }).eq('id', item.id);
  if (error) throw new Error(`banco: ${error.message}`);
  await record(item, 'found', null, attempts);
  return 'found';
}

async function attemptsOf(items) {
  const out = new Map();
  for (let i = 0; i < items.length; i += 100) {
    const part = items.slice(i, i + 100);
    for (const kind of ['movie', 'episode']) {
      const ids = part.filter(p => p.kind === kind).map(p => p.id);
      if (!ids.length) continue;
      const { data } = await supabase.from('subtitle_search').select('kind, content_id, attempts').eq('kind', kind).in('content_id', ids);
      for (const r of data || []) out.set(`${r.kind}:${r.content_id}`, r.attempts || 0);
    }
  }
  return out;
}

// Uma rodada. Devolve em quantos ms deve rodar de novo.
async function runOnce(deps = {}) {
  const uploadFile = deps.uploadFile || require('./backblaze').uploadFile;
  if (state.running) return BUSY_MS;
  if (!process.env.OPENSUBTITLES_API_KEY) { state.lastError = 'OPENSUBTITLES_API_KEY não configurado'; return IDLE_MS; }
  if (!(await enabled())) return IDLE_MS;
  if (state.pausedUntil && Date.now() < state.pausedUntil) return Math.min(state.pausedUntil - Date.now() + 1000, IDLE_MS);
  state.running = true; state.startedAt = state.startedAt || Date.now();
  try {
    const { queue } = await withoutSubtitle();
    state.lastRun = new Date().toISOString();
    if (!queue.length) { state.startedAt = null; return IDLE_MS; }
    const batch = queue.slice(0, BATCH);
    const attempts = await attemptsOf(batch);
    let newMissing = 0;
    for (const item of batch) {
      const before = attempts.get(`${item.kind}:${item.id}`) || 0;
      try {
        const out = await work(item, before + 1, { uploadFile });
        if (out === 'found') state.found += 1; else { state.missing += 1; newMissing += 1; }
      } catch (e) {
        if (e instanceof os.OpenSubtitlesError && e.quota) {
          // acabou o limite do dia: espera a renovação e segue sozinho
          const reset = e.resetAt ? Date.parse(e.resetAt) : NaN;
          state.pausedUntil = Number.isFinite(reset) ? reset + 60000 : Date.now() + 3600000;
          state.lastError = 'Limite diário de downloads do OpenSubtitles atingido — retoma sozinho na renovação';
          console.warn('[legendas]', state.lastError);
          break;
        }
        if (e instanceof os.OpenSubtitlesError && e.status === 429) { await new Promise(r => setTimeout(r, Math.max(e.retryAfter, 5) * 1000)); continue; }
        state.lastError = e.message;
        console.warn('[legendas]', item.title, e.message);
        // falha de rede/serviço não conta como "não existe": tenta de novo em 1 hora (e não trava a fila)
        await record(item, 'error', e.message, before).catch(() => {});
      }
    }
    if (newMissing) await notifyAdmins().catch(e => console.error('[legendas] aviso:', e.message));
    return state.pausedUntil && Date.now() < state.pausedUntil ? Math.min(state.pausedUntil - Date.now() + 1000, IDLE_MS) : (queue.length > batch.length ? BUSY_MS : IDLE_MS);
  } catch (e) {
    state.lastError = e.message;
    if (/subtitle_search/.test(e.message || '')) state.lastError = 'Falta criar a tabela subtitle_search (SQL 20261202_subtitle_search.sql)';
    console.error('[legendas]', state.lastError);
    return ERROR_MS;
  } finally {
    state.running = false;
  }
}

// Avisa só os admins, no máximo uma vez por dia, quanto conteúdo ficou sem legenda
async function notifyAdmins() {
  const last = Number(await setting(KEY_NOTIFY)) || 0;
  if (Date.now() - last < day) return;
  const { count } = await supabase.from('subtitle_search').select('content_id', { count: 'exact', head: true }).eq('status', 'missing');
  if (!count) return;
  const { data: admins } = await supabase.from('users').select('push_token').eq('is_admin', true).not('push_token', 'is', null);
  const tokens = (admins || []).map(a => a.push_token).filter(Boolean);
  if (!tokens.length) return;
  await require('./notifications').sendPush(tokens, '💬 Conteúdo sem legenda',
    `${count} título(s) não têm legenda no OpenSubtitles. Veja em Configurações → Legendas automáticas.`, { screen: 'admin-configuracoes' });
  await saveSetting(KEY_NOTIFY, String(Date.now()));
}

let timer = null;
function start() {
  if (timer) return;
  const loop = async () => {
    let next = IDLE_MS;
    try { next = await runOnce(); } catch (e) { console.error('[legendas]', e.message); next = ERROR_MS; }
    timer = setTimeout(loop, next);
    timer.unref?.();
  };
  timer = setTimeout(loop, 90 * 1000);
  timer.unref?.();
}

// Painel do admin
async function status() {
  const [{ queue, total }, missing, found] = await Promise.all([
    withoutSubtitle().catch(() => ({ queue: [], total: 0 })),
    supabase.from('subtitle_search').select('kind, content_id, title, last_error, attempts, next_try_at', { count: 'exact' }).eq('status', 'missing').order('updated_at', { ascending: false }).limit(50),
    supabase.from('subtitle_search').select('content_id', { count: 'exact', head: true }).eq('status', 'found'),
  ]);
  return {
    enabled: await enabled(),
    hasKey: !!process.env.OPENSUBTITLES_API_KEY,
    hasLogin: !!(process.env.OPENSUBTITLES_USERNAME && process.env.OPENSUBTITLES_PASSWORD),
    withoutSubtitle: total,
    waiting: queue.length,
    foundTotal: found.count || 0,
    missingTotal: missing.count || 0,
    missing: missing.data || [],
    pausedUntil: state.pausedUntil && Date.now() < state.pausedUntil ? new Date(state.pausedUntil).toISOString() : null,
    running: state.running, lastRun: state.lastRun, lastError: state.lastError,
    foundSinceBoot: state.found, missingSinceBoot: state.missing,
    tableMissing: missing.error ? /subtitle_search/.test(missing.error.message || '') : false,
  };
}

async function setEnabled(on) { await saveSetting(KEY_OFF, on ? 'true' : 'false'); }
// Zera a espera de quem não foi encontrado, para tentar tudo de novo já
async function retryMissing() {
  const { error } = await supabase.from('subtitle_search').update({ next_try_at: new Date().toISOString() }).eq('status', 'missing');
  if (error) throw error;
  state.pausedUntil = null;
}

module.exports = { start, runOnce, status, setEnabled, retryMissing, enabled, pickBest, nextRetryAt, srtToVtt, RETRY_DAYS };
