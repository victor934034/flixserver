// Legenda automática: regras puras + uma rodada completa com banco e OpenSubtitles simulados
const { test } = require('node:test');
const assert = require('assert');
const path = require('path');
const B = path.join(__dirname, '..', 'src') + path.sep;

// ── banco em memória (só o que o serviço usa) ──
const db = {
  movies: [
    { id: 'm1', title: 'Filme A', tmdb_id: 11, is_active: true, subtitle_pt: null },
    { id: 'm2', title: 'Filme B', tmdb_id: 22, is_active: true, subtitle_pt: 'https://cdn/x.vtt' },
    { id: 'm3', title: 'Filme Sem Legenda Lá', tmdb_id: 33, is_active: true, subtitle_pt: '' },
    { id: 'm4', title: 'Sem TMDB', tmdb_id: null, is_active: true, subtitle_pt: null },
    { id: 'm5', title: 'Inativo', tmdb_id: 55, is_active: false, subtitle_pt: null },
    { id: 'm6', title: 'Esperando', tmdb_id: 66, is_active: true, subtitle_pt: null },
  ],
  series: [{ id: 's1', title: 'Série X', tmdb_id: 900 }],
  episodes: [{ id: 'e1', series_id: 's1', season_number: 1, episode_number: 2, is_active: true, subtitle_pt: null }],
  subtitle_search: [{ kind: 'movie', content_id: 'm6', status: 'missing', attempts: 1, next_try_at: new Date(Date.now() + 86400000).toISOString() }],
  system_settings: [],
  users: [],
};
function from(table) {
  let rows = db[table], head = false, count = false, patch = null, upsert = null;
  const q = {
    select(_, o) { head = !!o?.head; count = !!o?.count; return q; },
    eq(c, v) { rows = rows.filter(r => r[c] === v); return q; },
    gt(c, v) { rows = rows.filter(r => r[c] && r[c] > v); return q; },
    in(c, v) { rows = rows.filter(r => v.includes(r[c])); return q; },
    not() { return q; },
    or(expr) { const cols = [...new Set(expr.split(',').map(x => x.split('.')[0]))][0]; rows = rows.filter(r => !r[cols]); return q; },
    order() { return q; },
    range(a, b) { rows = rows.slice(a, b + 1); return q; },
    limit() { return q; },
    maybeSingle() { return Promise.resolve({ data: rows[0] || null, error: null }); },
    update(p) { patch = p; return q; },
    upsert(p) { upsert = p; return q; },
    then(res, rej) {
      if (patch) { rows.forEach(r => Object.assign(r, patch)); return Promise.resolve({ error: null }).then(res, rej); }
      if (upsert) {
        const k = db[table].find(r => (table === 'subtitle_search' ? r.kind === upsert.kind && r.content_id === upsert.content_id : r.key === upsert.key));
        if (k) Object.assign(k, upsert); else db[table].push({ ...upsert });
        return Promise.resolve({ error: null }).then(res, rej);
      }
      return Promise.resolve({ data: head ? null : rows, count: count ? rows.length : null, error: null }).then(res, rej);
    },
  };
  return q;
}
require.cache[require.resolve(B + 'services/supabase')] = { id: 'x', filename: 'x', loaded: true, exports: { supabase: { from }, fetchAll: async (mk) => { const r = await mk().range(0, 999); return { data: r.data, error: null }; } } };

// ── OpenSubtitles simulado ──
const osReal = require(B + 'services/opensubtitles');
const hit = (id, dl, extra = {}) => ({ attributes: { download_count: dl, files: [{ file_id: id }], ...extra } });
const calls = [];
osReal.searchSubtitles = async (a) => {
  calls.push(a);
  if (a.tmdbId === 33) return [];
  if (a.tmdbId === 900) return [hit(7, 5)];
  return [hit(1, 10), hit(2, 99, { machine_translated: true }), hit(3, 50, { hearing_impaired: true })];
};
osReal.getDownloadLink = async (id) => `http://dl/${id}`;
osReal.downloadContent = async () => Buffer.from('1\n00:00:01,000 --> 00:00:02,500\nOlá, mundo! Esta legenda tem texto suficiente para passar do mínimo de duzentos caracteres do arquivo.\n\n2\n00:00:03,000 --> 00:00:04,000\nSegunda fala de teste, também com bastante texto para não ser considerada vazia pelo serviço.\n');
process.env.OPENSUBTITLES_API_KEY = 'k';

const auto = require(B + 'services/subtitleAuto');

test('pickBest prefere a mais baixada, sem tradução de máquina e sem versão para surdos', () => {
  const best = auto.pickBest([hit(1, 10), hit(2, 99, { machine_translated: true }), hit(3, 50, { hearing_impaired: true })]);
  assert.strictEqual(best.attributes.files[0].file_id, 3 - 2); // a de 10 downloads é a única "limpa"
  assert.strictEqual(auto.pickBest([hit(4, 5), hit(5, 9)]).attributes.files[0].file_id, 5);
  assert.strictEqual(auto.pickBest([]), null);
  assert.strictEqual(auto.pickBest([{ attributes: { files: [] } }]), null);
});

test('srtToVtt troca a vírgula do tempo e põe o cabeçalho', () => {
  const v = auto.srtToVtt('﻿1\r\n00:00:01,000 --> 00:00:02,500\r\nOi\r\n');
  assert.ok(v.startsWith('WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500'));
  assert.strictEqual(auto.srtToVtt('WEBVTT\n\nx'), 'WEBVTT\n\nx');
});

test('espera entre tentativas cresce e para em 30 dias', () => {
  const now = 0, d = 86400000;
  assert.strictEqual(Date.parse(auto.nextRetryAt(1, now)), 1 * d);
  assert.strictEqual(Date.parse(auto.nextRetryAt(2, now)), 3 * d);
  assert.strictEqual(Date.parse(auto.nextRetryAt(9, now)), 30 * d);
});

test('rodada: grava a legenda de quem existe, registra quem falta e respeita a espera', async () => {
  const uploaded = [];
  const next = await auto.runOnce({ uploadFile: async (buf, name) => { uploaded.push(name); return { cdnUrl: `https://cdn/${name}` }; } });
  assert.ok(next > 0);
  const m = id => db.movies.find(x => x.id === id);
  assert.strictEqual(m('m1').subtitle_pt, 'https://cdn/subtitles/m1_pt.vtt');
  assert.strictEqual(db.episodes[0].subtitle_pt, 'https://cdn/subtitles/e1_pt.vtt');
  assert.strictEqual(m('m2').subtitle_pt, 'https://cdn/x.vtt');   // já tinha: intocado
  assert.ok(!m('m5').subtitle_pt);                                  // inativo: ignorado
  const row = (id) => db.subtitle_search.find(r => r.content_id === id);
  assert.strictEqual(row('m3').status, 'missing');                  // não existe lá
  assert.strictEqual(row('m4').status, 'missing');                  // sem TMDB
  assert.match(row('m4').last_error, /TMDB/);
  assert.strictEqual(row('m1').status, 'found');
  assert.strictEqual(row('m6').attempts, 1);                        // estava esperando: nem foi procurado
  assert.ok(!calls.some(c => c.tmdbId === 66));
  // episódio é procurado pelo TMDB da série + temporada + episódio
  const ep = calls.find(c => c.type === 'episode');
  assert.deepStrictEqual([ep.tmdbId, ep.seasonNumber, ep.episodeNumber], [900, 1, 2]);
  assert.deepStrictEqual(uploaded.sort(), ['subtitles/e1_pt.vtt', 'subtitles/m1_pt.vtt']);
});

test('desligado: não procura nada', async () => {
  db.movies.push({ id: 'm9', title: 'Novo', tmdb_id: 99, is_active: true, subtitle_pt: null });
  await auto.setEnabled(false);
  const before = calls.length;
  await auto.runOnce({ uploadFile: async () => { throw new Error('não deveria subir'); } });
  assert.strictEqual(calls.length, before);
  await auto.setEnabled(true);
});
