// Testes do servidor com um Supabase em memória: não tocam no banco de verdade.
// Rodar antes de publicar:  npm test
const path = require('path'), Module = require('module'), assert = require('assert');
const BE = path.resolve(__dirname, '..').split(path.sep).join('/');
const req = Module.createRequire(path.join(BE, 'package.json'));
const db = {};
let seq = 0;
function from(table) {
  const f = []; let op = 'select', payload, opts = {}, rng, lim, one;
  const rows = () => (db[table] ||= []);
  const q = {
    select(c, o) { if (op === 'select') opts = o || {}; return q; },
    update(p) { op = 'update'; payload = p; return q; },
    upsert(p, o) { op = 'upsert'; payload = p; opts = { ...opts, key: o?.onConflict }; return q; }, insert(p) { op = 'insert'; payload = p; return q; },
    delete() { op = 'delete'; return q; },
    eq(k, v) { f.push(r => r[k] === v); return q; }, neq(k, v) { f.push(r => r[k] !== v); return q; },
    in(k, v) { f.push(r => v.includes(r[k])); return q; }, is(k, v) { f.push(r => (r[k] ?? null) === v); return q; },
    gte(k, v) { f.push(r => r[k] >= v); return q; }, gt(k, v) { f.push(r => r[k] > v); return q; },
    not(k, o, v) {
      if (o === 'is') f.push(r => (r[k] ?? null) !== v);
      else if (o === 'in') { const l = v.slice(1, -1).split(','); f.push(r => !l.includes(r[k])); }
      return q;
    },
    contains(k, v) { f.push(r => v.every(x => (r[k] || []).includes(x))); return q; },
    or(s) {
      const parts = s.split(',').map(p => p.split('.'));
      f.push(r => parts.some(p => p[1] === 'not' ? r[p[0]] != null : p[2] === 'null' ? r[p[0]] == null : String(r[p[0]]) === p[2]));
      return q;
    },
    order() { return q; }, range(a, b) { rng = [a, b]; return q; }, limit(n) { lim = n; return q; },
    single() { one = 'single'; return q; }, maybeSingle() { one = 'maybe'; return q; },
    then(res, rej) {
      let out = rows().filter(r => f.every(fn => fn(r)));
      if (op === 'update') out.forEach(r => Object.assign(r, payload));
      if (op === 'delete') db[table] = rows().filter(r => !out.includes(r));
      if (op === 'upsert') {
        const found = rows().find(r => r[opts.key] === payload[opts.key]);
        if (found) Object.assign(found, payload); else rows().push({ ...payload });
        out = [payload];
      }
      if (op === 'insert') { out = [].concat(payload).map(p => ({ id: 'n' + ++seq, ...p })); rows().push(...out); }
      const count = out.length;
      if (rng) out = out.slice(rng[0], rng[1] + 1);
      if (lim) out = out.slice(0, lim);
      let data = out.map(r => ({ ...r }));
      if (one) data = data[0] || null;
      const error = one === 'single' && !data ? { message: 'not found' } : null;
      return Promise.resolve({ data: opts.head ? null : data, count, error }).then(res, rej);
    },
  };
  return q;
}
const supabase = { from, rpc: async () => ({}) };
const fetchAll = async mk => mk();
const stub = (rel, exports) => { const p = path.resolve(BE, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
const pushes = [];
stub('src/services/supabase.js', { supabase, supabaseAnon: supabase, fetchAll });
stub('src/services/notifications.js', { sendPush: async (t, title, body) => pushes.push([t[0], title, body]) });
stub('src/services/titleSearch.js', { searchIds: async () => [], orderByIds: x => x });

process.env.JWT_SECRET = 'x'.repeat(40); process.env.FRONTEND_URL = 'https://exemplo.test';
const express = req('express'), jwt = req('jsonwebtoken');
const app = express(); app.use(express.json());
for (const name of ['movies', 'recommendations', 'history', 'referrals', 'suggestions', 'watched', 'episodes', 'auth']) app.use('/api/' + name, require(`${BE}/src/routes/${name}.js`));
const { rewardReferrer } = require(`${BE}/src/services/referrals.js`);
const alerts = require(`${BE}/src/services/suggestionAlerts.js`);
const now = new Date().toISOString(), old = '2020-01-01T00:00:00.000Z';
const U = i => `00000000-0000-0000-0000-00000000000${i}`;

(async () => {
  const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}/api`;
  const call = async (method, url, user, body, platform) => {
    const headers = { 'Content-Type': 'application/json' };
    if (platform) headers['X-Platform'] = platform;
    if (user) headers.Authorization = 'Bearer ' + jwt.sign({ id: user }, process.env.JWT_SECRET);
    const r = await fetch(base + url, { method, headers, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };

  // Surpreenda-me
  db.movies = [
    { id: U(1), title: 'A', is_active: true, genres: ['Drama'], file_dubbing: 'a', tmdb_id: 10, created_at: now },
    { id: U(2), title: 'B', is_active: true, genres: ['Terror'], file_dubbing: 'b', created_at: old },
    { id: U(3), title: 'sem video', is_active: true, genres: ['Drama'], created_at: now },
  ];
  for (let i = 0; i < 20; i++) assert.equal((await call('GET', '/movies/surprise?genre=Drama')).body.id, U(1));
  assert.equal((await call('GET', `/movies/surprise?exclude=${U(1)}`)).body.id, U(2));
  assert.equal((await call('GET', `/movies/surprise?genre=Drama&exclude=${U(1)}`)).status, 404);
  console.log('ok surpreenda-me: gênero, sem repetir, ignora filme sem vídeo');

  // Top 10
  db.series = [{ id: U(5), title: 'Serie', is_active: true, tmdb_id: 20, created_at: now }];
  const h = (user, type, id, extra = {}) => ({ id: 'h' + ++seq, user_id: user, content_type: type, content_id: id, series_id: type === 'episode' ? U(5) : null, progress: 500, completed: false, last_watched: now, profile_id: null, ...extra });
  db.watch_history = [h(U(1), 'movie', U(2)), h(U(1), 'episode', 'e1'), h(U(1), 'episode', 'e2'), h(U(2), 'episode', 'e1'), h(U(3), 'movie', U(1), { progress: 5 }), h(U(4), 'movie', U(1), { last_watched: old })];
  const top = (await call('GET', '/recommendations/top10', U(1))).body;
  assert.deepEqual(top.map(t => [t.rank, t.title]), [[1, 'Serie'], [2, 'B']]);
  console.log('ok top 10: conta contas diferentes, ignora menos de 60s e fora da semana');

  // Tirar do Continuar assistindo
  db.watch_history = [
    h(U(1), 'episode', 'e1', { completed: true }), h(U(1), 'episode', 'e2'), h(U(1), 'episode', 'e3', { completed: null }),
    h(U(2), 'episode', 'e2'), h(U(1), 'episode', 'e2', { profile_id: 'p2' }), h(U(1), 'movie', U(2)),
  ];
  db.episodes = ['e1', 'e2', 'e3'].map(id => ({ id, series_id: U(5), is_active: true, file_dubbing: 'x' }));
  const target = db.watch_history[1].id;
  assert.equal((await call('DELETE', `/history/${target}`, U(2))).status, 404);
  assert.equal((await call('DELETE', `/history/${target}`, U(1))).status, 200);
  assert.deepEqual(db.watch_history.map(r => `${r.user_id.slice(-1)}:${r.content_id.slice(-2)}:${r.profile_id}`),
    ['1:e1:null', '2:e2:null', '1:e2:p2', '1:02:null']);
  console.log('ok remover: só os pela metade da série, do próprio usuário e perfil');

  // Pedido atendido
  db.users = [{ id: U(1), push_token: 'ExponentPushToken[a]', created_at: now }];
  const sg = (id, extra) => ({ id, user_id: U(1), title: 'p', type: 'movie', tmdb_id: 10, status: 'pending', created_at: old, ...extra });
  db.suggestions = [sg('s1'), sg('s2', { type: 'series', tmdb_id: 20 }), sg('s3', { created_at: '2999-01-01T00:00:00.000Z' }), sg('s4', { tmdb_id: 999 })];
  assert.equal(await alerts.checkFulfilledSuggestions(supabase), 2);
  assert.equal(await alerts.checkFulfilledSuggestions(supabase), 0);
  assert.equal(pushes.length, 2);
  assert.deepEqual(db.suggestions.map(s => s.status), ['added', 'added', 'pending', 'pending']);
  console.log('ok pedido atendido: avisa uma vez; ignora o que já existia antes do pedido');

  db.suggestions.forEach(x => { if (x.status === 'added') x.updated_at = now; });
  db.movies[0].created_at = now;
  const arrived2 = (await call('GET', '/suggestions/arrived', U(1))).body;
  assert.deepEqual(arrived2.map(a => [a.content_type, a.content_id]), [['movie', U(1)], ['series', U(5)]]);
  assert.deepEqual((await call('GET', '/suggestions/arrived', U(2))).body, []);
  console.log('ok aviso dentro do app: só os pedidos do próprio usuário');

  // Indique um amigo
  db.system_settings = [{ key: 'referral_enabled', value: 'false' }, { key: 'referral_days', value: '7' }, { key: 'iptv_referral_enabled', value: 'false' }];
  assert.deepEqual((await call('GET', '/referrals/me', U(1))).body, { enabled: false });
  db.system_settings[0].value = 'true';
  db.users = [
    { id: U(1), created_at: old, plan: null, plan_expires_at: null, referral_code: null, push_token: 'ExponentPushToken[a]' },
    { id: U(2), created_at: now }, { id: U(3), created_at: old },
  ];
  db.referrals = []; db.payments = []; db.trial_claims = [];
  const me = (await call('GET', '/referrals/me', U(1))).body;
  assert.match(me.code, /^[A-Z2-9]{7}$/); assert.equal(me.link, `https://exemplo.test/indicar?codigo=${me.code}`);
  assert.equal((await call('POST', '/referrals/apply', U(1), { code: me.code })).status, 400);
  assert.equal((await call('POST', '/referrals/apply', U(3), { code: me.code })).status, 400);
  assert.equal((await call('POST', '/referrals/apply', U(2), { code: 'ZZZZZZZ' })).status, 404);
  assert.equal((await call('POST', '/referrals/apply', U(2), { code: me.code.toLowerCase() })).status, 200);
  assert.equal((await call('POST', '/referrals/apply', U(2), { code: me.code })).status, 400);
  const plans = async () => [{ id: 'caro', price: 30, active: true }, { id: 'barato', price: 10, active: true }];
  pushes.length = 0;
  const results = await Promise.all([rewardReferrer(supabase, U(2), plans), rewardReferrer(supabase, U(2), plans)]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(await rewardReferrer(supabase, U(2), plans), false);
  const days = (new Date(db.users[0].plan_expires_at) - Date.now()) / 86400000;
  assert.equal(db.users[0].plan, 'barato'); assert.ok(days > 6.9 && days <= 7); assert.equal(pushes.length, 1);
  console.log('ok indicação: desligada por padrão, regras de uso e prêmio uma única vez');
  // Marcar como já assistido
  const S = U(5);
  db.watched_marks = [];
  db.episodes = ['e1', 'e2'].map(id => ({ id, series_id: S }));
  db.watch_history = [h(U(1), 'episode', 'e1'), h(U(1), 'episode', 'e2', { completed: true }), h(U(2), 'episode', 'e1')];
  assert.equal((await call('PUT', '/watched', U(1), { content_type: 'x', content_id: S, watched: true })).status, 400);
  assert.equal((await call('PUT', '/watched', U(1), { content_type: 'series', content_id: S, watched: true })).status, 200);
  assert.equal(db.watched_marks.length, 1);
  assert.deepEqual(db.watch_history.map(r => `${r.user_id.slice(-1)}:${r.content_id}`), ['1:e2', '2:e1']);
  assert.deepEqual((await call('GET', '/watched', U(1))).body, { enabled: true, items: [{ content_type: 'series', content_id: S }] });
  assert.deepEqual((await call('GET', '/watched', U(2))).body.items, []);
  await call('PUT', '/watched', U(1), { content_type: 'series', content_id: S, watched: false });
  assert.equal(db.watched_marks.length, 0);
  console.log('ok já assistido: marca, desmarca e tira do Continuar só do próprio usuário');

  // Painel do que as pessoas assistem
  const { buildInsights } = require(`${BE}/src/services/insights.js`);
  const past = new Date(Date.now() - 5 * 86400000).toISOString();
  const low = { progress: 100, duration: 6000, last_watched: past };
  db.watch_history = [
    h(U(1), 'movie', U(1), low), h(U(2), 'movie', U(1), low),
    h(U(1), 'movie', U(2), { progress: 5000, duration: 6000, completed: true, last_watched: past }),
    h(U(3), 'episode', 'e1', low), h(U(3), 'episode', 'e2', { progress: 1200, duration: 1300, completed: true, last_watched: past }),
  ];
  db.suggestions = [sg('a', {}), sg('b', { user_id: U(2) }), sg('c', { user_id: U(2) }), sg('d', { tmdb_id: 7, status: 'added' })];
  const ins = await buildInsights(supabase, 30);
  assert.equal(ins.active_accounts, 3);
  assert.deepEqual(ins.abandoned.map(a => [a.title, a.accounts, a.watched_by]), [['A', 2, 2]]);
  assert.deepEqual(ins.requests.map(r => r.accounts), [2]);
  assert.deepEqual(ins.most_watched.map(m => m.accounts), [2, 1, 1]);
  console.log('ok painel: mais vistos, abandonados (sem contar quem seguiu a série) e pedidos');

  // Abertura e créditos (o IntroDB e o TMDB são simulados: o teste não sai pra internet)
  const axios = req('axios');
  const realGet = axios.get;
  let introCalls = 0, introReply;
  axios.get = async (url, cfg) => {
    if (url.includes('external_ids')) return { data: { imdb_id: 'tt0000001' } };
    introCalls++;
    assert.deepEqual(cfg.params, { imdb_id: 'tt0000001', season: 1, episode: 2 });
    if (introReply instanceof Error) throw introReply;
    return { data: introReply };
  };
  const skip = require(`${BE}/src/services/skipTimes.js`);
  const E = U(7);
  db.episodes = [{ id: E, series_id: U(5), season_number: 1, episode_number: 2 }];
  db.series = [{ id: U(5), tmdb_id: 20 }];
  db.episode_skip_times = [];
  db.users = [{ id: U(1), is_admin: true }, { id: U(2), is_admin: false }];
  const url = `/episodes/${E}/skip-times`;
  assert.equal((await call('GET', url)).status, 401);

  introReply = Object.assign(new Error('rede'), { response: { status: 500 } });
  assert.equal((await call('GET', url, U(2))).body.intro_end, null);
  assert.equal(db.episode_skip_times.length, 0); // falha não vira "não tem"

  introReply = { intro: { start_sec: 314.5, end_sec: 331 }, outro: { start_sec: 2843 } };
  const first = (await call('GET', url, U(2))).body;
  assert.deepEqual(first, { intro_start: 314.5, intro_end: 331, credits_start: 2843, source: 'introdb' });
  const callsAfterFirst = introCalls;
  await Promise.all([call('GET', url, U(2)), call('GET', url, U(1))]);
  assert.equal(introCalls, callsAfterFirst); // veio do que já estava guardado

  assert.equal((await call('PUT', url, U(2), { intro_start: 1, intro_end: 60 })).status, 403);
  assert.equal((await call('PUT', url, U(1), { intro_start: 100, intro_end: 101 })).status, 400);
  assert.equal((await call('PUT', url, U(1), { intro_start: 10, intro_end: 70, credits_start: 1200 })).status, 200);
  db.episode_skip_times[0].checked_at = '2020-01-01T00:00:00.000Z';
  assert.equal((await call('GET', url, U(2))).body.source, 'manual'); // correção nunca é sobrescrita
  assert.equal((await call('DELETE', url, U(1))).status, 200);
  assert.equal((await call('GET', url, U(2))).body.source, 'introdb');

  assert.deepEqual(skip.sanitize({ intro_start: null, intro_end: 23.7, credits_start: 1311 }), { intro_start: 0, intro_end: 23.7, credits_start: 1311 });
  assert.deepEqual(skip.sanitize({ intro_start: 0, intro_end: 900, credits_start: 0 }), { intro_start: null, intro_end: null, credits_start: null });

  skip._reset(); db.episode_skip_times = [];
  introReply = Object.assign(new Error('devagar'), { response: { status: 429 } });
  await call('GET', url, U(2));
  const callsAtBlock = introCalls;
  await call('GET', url, U(2));
  assert.equal(introCalls, callsAtBlock); // respeita o "pare" do IntroDB
  axios.get = realGet;
  console.log('ok abertura: guarda o resultado, respeita correção manual, limite e falhas');

  // Passo a passo: só conta nova, uma vez só
  const meta = {};
  supabase.auth = { admin: {
    getUserById: async id => ({ data: { user: { user_metadata: meta[id] || {} } }, error: null }),
    updateUserById: async (id, u) => { meta[id] = { ...meta[id], ...u.user_metadata }; return { data: {}, error: null }; },
  } };
  db.users = [{ id: U(1), created_at: new Date('2026-12-01').toISOString() }, { id: U(2), created_at: old }];
  assert.equal((await call('GET', '/auth/tutorial')).status, 401);
  assert.equal((await call('GET', '/auth/tutorial', U(1))).body.show, true);
  assert.equal((await call('GET', '/auth/tutorial', U(2))).body.show, false);
  assert.equal((await call('POST', '/auth/tutorial/seen', U(1))).status, 200);
  assert.equal((await call('GET', '/auth/tutorial', U(1))).body.show, false);
  console.log('ok passo a passo: abre só para conta nova e não repete');

  // Conversão de .mkv para .mp4: o arquivo dual muda no Dublado e no Legendado
  const { replaceMediaUrl } = require(`${BE}/src/services/mediaLinks.js`);
  db.movies = [{ id: U(1), file_dubbing: 'a.mkv', file_subtitled: 'a.mkv', file_cinema: 'outro.mkv' }];
  db.episodes = [{ id: 'e1', file_dubbing: 'a.mkv' }];
  await replaceMediaUrl(supabase, 'a.mkv', 'a.mp4');
  assert.deepEqual([db.movies[0].file_dubbing, db.movies[0].file_subtitled, db.movies[0].file_cinema, db.episodes[0].file_dubbing], ['a.mp4', 'a.mp4', 'outro.mkv', 'a.mp4']);
  console.log('ok conversão: atualiza todos os campos que usavam o arquivo antigo');

  // Áudio com defeito: só a faixa AAC com channelConfig 0 é convertida
  const aac = require(`${BE}/src/services/aacRepair.js`);
  assert.equal(aac.channelConfigOf('11b0'), 6); // AAC LC 48 kHz, 5.1 padrão
  assert.equal(aac.channelConfigOf('1180'), 0); // canais descritos à parte: o defeito
  const info = { duration: 100, videos: 1, audio: [
    { codec: 'aac', channels: 6, config: 0, broken: true, language: 'por' },
    { codec: 'aac', channels: 6, config: 6, broken: false, language: 'eng' },
  ] };
  const argv = aac.buildArgs('a', 'b', info).join(' ');
  assert.ok(argv.includes('-c:a:0 aac') && !argv.includes('-c:a:1') && argv.includes('-c copy') && !argv.includes('-ac '));
  const good = { ...info, audio: [{ ...info.audio[0], config: 6, broken: false }, info.audio[1]] };
  assert.equal(aac.verify(info, good), null);
  assert.match(aac.verify(info, info), /continua/);
  assert.match(aac.verify(info, { ...good, audio: [good.audio[0]] }), /faixas/);
  assert.match(aac.verify(info, { ...good, audio: [good.audio[0], { ...good.audio[1], channels: 2, config: 2 }] }), /estava boa/);
  assert.match(aac.verify(info, { ...good, audio: [{ ...good.audio[0], channels: 2, config: 2 }, good.audio[1]] }), /surround/);
  console.log('ok áudio 5.1: converte só a faixa com defeito e recusa arquivo diferente');

  // Envios novos: AAC 5.1 bom passa direto; nada vira estéreo
  const aac51 = { codec: 'aac', profile: 'LC', channels: 6, config: 6, broken: false };
  assert.equal(aac.needsAudioFix(aac51), false);
  assert.equal(aac.needsAudioFix({ ...aac51, codec: 'eac3', config: null }), true);
  assert.equal(aac.needsAudioFix({ ...aac51, config: 0, broken: true }), true);
  assert.equal(aac.needsAudioFix({ ...aac51, profile: 'HE-AAC' }), true);
  assert.equal(aac.needsAudioFix({ ...aac51, channels: 8 }), true);
  const sendArgs = aac.audioArgs([aac51, { ...aac51, codec: 'ac3' }]).join(' ');
  assert.ok(sendArgs.startsWith('-c:a copy') && sendArgs.includes('-c:a:1 aac') && !sendArgs.includes('-c:a:0') && !sendArgs.includes('-ac '));
  const uploadCode = require('fs').readFileSync(`${BE}/src/routes/upload.js`, 'utf8');
  assert.ok(!uploadCode.includes("'-ac'"));
  // toda etapa que reescreve o arquivo pede todas as faixas (faststart, otimização, correções)
  assert.equal((uploadCode.match(/mapArgs\(/g) || []).length, 5);
  assert.ok(aac.mapArgs('a.mp4').join(' ').includes('-map 0:a') && aac.mapArgs('a.mkv').includes('0:s?'));
  console.log('ok envio: mantém o 5.1, converte só a faixa que precisa');

  // Histórico da série, troca de episódio e renovação do login
  db.episodes = [{ id: 'e1', series_id: U(5) }, { id: 'e2', series_id: U(5) }, { id: 'x1', series_id: U(6) }];
  db.watch_history = [h(U(1), 'episode', 'e1', { completed: true }), h(U(1), 'episode', 'x1'), h(U(2), 'episode', 'e2')];
  const ofSeries = (await call('GET', `/history?series_id=${U(5)}`, U(1))).body;
  assert.deepEqual(ofSeries.map(r => r.episode_id), ['e1']);
  const send = (id, extra) => call('POST', '/history', U(1), { content_type: 'episode', content_id: id, episode_id: id, progress: 1, duration: 0, ...extra });
  db.watch_history = [h(U(1), 'episode', 'e1', { episode_id: 'e1', completed: true, progress: 900, last_watched: old })];
  assert.equal((await send('e1', { only_if_new: true })).status, 200);
  assert.deepEqual([db.watch_history[0].progress, db.watch_history[0].completed, db.watch_history[0].last_watched > old], [900, true, true]);
  assert.equal((await send('e2', { only_if_new: true })).status, 200);
  assert.deepEqual([db.watch_history[1].progress, db.watch_history[1].completed], [1, false]);
  console.log('ok séries: histórico completo da série e próximo episódio sem apagar o já visto');

  db.users = [{ id: U(1), email: 'a@b.c', is_admin: false }];
  const renewed = await call('POST', '/auth/refresh', U(1));
  assert.equal(jwt.verify(renewed.body.token, process.env.JWT_SECRET).id, U(1));
  assert.equal((await call('POST', '/auth/refresh', U(9))).status, 401);
  assert.equal((await call('POST', '/auth/refresh')).status, 401);
  console.log('ok login: renova só conta que ainda existe');

  const tv = await call('POST', '/auth/tv/code', null, undefined, 'tv');
  assert.equal(tv.status, 200);
  assert.match(tv.body.code, /^[A-Z0-9]{6}$/);
  const tvPath = '/auth/tv/code/' + tv.body.code;
  assert.deepEqual((await call('GET', tvPath, null, undefined, 'tv')).body, { status: 'pending' });
  assert.equal((await call('POST', tvPath + '/confirm', null, undefined, 'android')).status, 401);
  const confirmation = await call('POST', tvPath + '/confirm', U(1), undefined, 'android');
  assert.deepEqual(confirmation.body, { success: true });
  const linked = await call('GET', tvPath, null, undefined, 'tv');
  assert.equal(linked.body.status, 'authorized');
  assert.equal(jwt.verify(linked.body.token, process.env.JWT_SECRET).id, U(1));
  console.log('ok autorizar TV: app autenticado confirma o código e a TV recebe a sessão');

  const fs = require('fs');
  const original = 'https://cdn.exemplo.test/filme.mp4';
  const repaired = 'https://cdn.exemplo.test/filme.aac-ok.mp4';
  const missing = 'https://cdn.exemplo.test/indisponivel.mp4';
  const mediaWork = require(`${BE}/src/services/mediaWork.js`);
  const rateLimit = Object.assign(new Error('limite'), { status: 429 });
  const abortRetry = new AbortController();
  await assert.rejects(mediaWork.retryMediaRequest(async () => { throw rateLimit; }, {
    signal: abortRetry.signal,
    onRetry: () => abortRetry.abort(),
  }), { name: 'AbortError' });
  let attempts = 0;
  const recovered = await mediaWork.retryMediaRequest(async () => {
    if (++attempts === 1) throw Object.assign(new Error('indisponível'), { response: { status: 503 } });
    return 'disponível';
  });
  assert.equal(recovered, 'disponível');
  assert.equal(attempts, 2);

  let downloadCount = 0;
  let uploadCount = 0;
  let failVerification = true;
  stub('src/services/mediaWork.js', {
    ...mediaWork,
    cleanLeftovers: () => {},
    downloadFile: async (url, dest) => { downloadCount++; fs.writeFileSync(dest, 'mp4 de teste'); },
  });
  stub('src/services/aacRepair.js', { ...aac, convert: async () => ({ changed: true, after: good }) });
  stub('src/services/mediaInspect.js', {
    inspect: async url => {
      if (url === missing) throw Object.assign(new Error('ausente'), { status: 404 });
      if (url === repaired && failVerification) throw Object.assign(new Error('indisponível'), { status: 403 });
      return url === repaired ? good : info;
    },
  });
  stub('src/services/backblaze.js', {
    uploadFileFromPath: async () => { uploadCount++; return { cdnUrl: repaired }; },
  });
  process.env.CDN_BASE_URL = 'https://cdn.exemplo.test';
  db.system_settings = [];
  db.movies = [{ id: U(1), title: 'Filme', file_dubbing: original }, { id: U(2), title: 'Ausente', file_dubbing: missing }];
  db.episodes = [];
  app.use('/api/audio-51', require(`${BE}/src/routes/audio51.js`));
  const waitForAudio = async () => {
    for (let attempt = 0; attempt < 40; attempt++) {
      const result = await call('GET', '/audio-51/status');
      assert.equal(result.status, 200);
      if (!result.body.activity) return result.body;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.fail('O trabalho de áudio não terminou');
  };
  assert.equal((await call('POST', '/audio-51/scan')).status, 200);
  let audioReport = await waitForAudio();
  assert.deepEqual([audioReport.cursor, audioReport.total, audioReport.unreadable], [1, 2, 1]);
  const fixAudio = () => call('POST', '/audio-51/fix', null, { urls: [original] });
  assert.equal((await fixAudio()).status, 200);
  audioReport = await waitForAudio();
  assert.equal(audioReport.found[0].status, 'error');
  assert.match(audioReport.found[0].error, /Conferindo o arquivo enviado.*HTTP 403/);
  assert.equal(audioReport.found[0].canResume, true);
  assert.equal(db.movies[0].file_dubbing, original);
  failVerification = false;
  assert.equal((await fixAudio()).status, 200);
  audioReport = await waitForAudio();
  assert.equal(audioReport.found[0].status, 'fixed');
  assert.ok(audioReport.found[0].tracks.every(track => !track.broken));
  assert.equal(db.movies[0].file_dubbing, repaired);
  assert.deepEqual([downloadCount, uploadCount], [1, 1]);
  console.log('ok painel de áudio: separa leituras pendentes e retoma a conferência sem reenviar');

  srv.close(); console.log('TODOS OS TESTES PASSARAM');
})().catch(e => { console.error(e); process.exit(1); });
