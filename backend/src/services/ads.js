// Regras da publicidade. Tudo aqui é puro (sem banco), para dar para testar e simular.
const MIN = 60000, HOUR = 3600000, DAY = 86400000;
const FORMATS = ['interstitial', 'rewarded', 'banner'];

const DEFAULTS = {
  autoNewTitles: false, // todo título adicionado depois de ligar já entra com anúncio
  autoSince: null,
  enabled: false, // só liga depois de marcar os títulos próprios e criar os blocos no AdMob
  formats: { interstitial: true, rewarded: true, banner: true },
  maxPerHour: 1,
  maxPerDay: 3,
  minGapMinutes: 45,
  graceMinutes: 5, // sem tela cheia nos primeiros minutos de quem é novo
  rewardMinutes: 60, // 30, 60 ou 120
  maxRewardsPerDay: 4,
  excludedEmails: [],
  dailyGoal: 90,
  abTest: { enabled: false, percentB: 50, b: {} },
};
const AB_KEYS = ['maxPerHour', 'maxPerDay', 'minGapMinutes', 'graceMinutes', 'rewardMinutes'];
const LIMITS = { maxPerHour: [0, 4], maxPerDay: [0, 12], minGapMinutes: [5, 1440], graceMinutes: [0, 1440], maxRewardsPerDay: [0, 12], dailyGoal: [1, 1000000] };

const clamp = (v, [lo, hi], fallback) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : fallback);
const reward = (v, fallback) => ([30, 60, 120].includes(Number(v)) ? Number(v) : fallback);

// Aceita só o que existe, dentro de limites que não deixam encher a pessoa de anúncio
function sanitize(input = {}) {
  const c = { ...DEFAULTS, enabled: input.enabled === true };
  c.autoNewTitles = input.autoNewTitles === true;
  c.autoSince = c.autoNewTitles && !Number.isNaN(Date.parse(input.autoSince)) ? new Date(input.autoSince).toISOString() : null;
  c.formats = Object.fromEntries(FORMATS.map(f => [f, input.formats?.[f] !== false]));
  for (const k of Object.keys(LIMITS)) c[k] = clamp(input[k], LIMITS[k], DEFAULTS[k]);
  c.rewardMinutes = reward(input.rewardMinutes, DEFAULTS.rewardMinutes);
  c.excludedEmails = [...new Set((Array.isArray(input.excludedEmails) ? input.excludedEmails : [])
    .map(e => String(e).trim().toLowerCase()).filter(Boolean))].slice(0, 500);
  const ab = input.abTest || {};
  const b = {};
  for (const k of AB_KEYS) {
    if (ab.b?.[k] === undefined || ab.b[k] === '') continue;
    b[k] = k === 'rewardMinutes' ? reward(ab.b[k], c[k]) : clamp(ab.b[k], LIMITS[k], c[k]);
  }
  c.abTest = { enabled: ab.enabled === true, percentB: clamp(ab.percentB, [0, 100], 50), b };
  return c;
}

// Cada conta cai sempre no mesmo grupo do teste A/B
function variantFor(userId, cfg) {
  if (!cfg.abTest?.enabled) return 'A';
  let h = 0;
  for (const ch of String(userId)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 100 < cfg.abTest.percentB ? 'B' : 'A';
}
const configFor = (userId, cfg) => (variantFor(userId, cfg) === 'B' ? { ...cfg, ...cfg.abTest.b } : cfg);

const at = e => new Date(e.created_at).getTime();

function adFreeUntil(events, now) {
  const end = events.filter(e => e.kind === 'reward').reduce((max, e) => Math.max(max, at(e) + (e.minutes || 0) * MIN), 0);
  return end > now ? end : 0;
}

// Sinal de abandono: viu o anúncio e não seguiu para o vídeo
function abandonments(events, now) {
  const went = events.filter(e => e.kind === 'continued').map(at);
  return events.filter(e => e.kind === 'impression' && e.format === 'interstitial' && now - at(e) > 5 * MIN
    && !went.some(t => t >= at(e) && t - at(e) <= 5 * MIN)).length;
}

// Pode mostrar anúncio agora? events = o que a conta fez nos últimos 7 dias.
function decide({ config, userId, premium, excluded, kids, format, events = [], now = Date.now() }) {
  const no = reason => ({ show: false, reason });
  if (premium) return no('premium');
  if (!config.enabled) return no('disabled');
  if (excluded) return no('excluded');
  if (kids) return no('kids');
  const cfg = configFor(userId, config);
  if (!cfg.formats[format]) return no('format_off');
  if (adFreeUntil(events, now)) return no('rewarded');
  if (format === 'banner') return { show: true, reason: 'ok' };
  if (format === 'rewarded') {
    const today = events.filter(e => e.kind === 'reward' && now - at(e) < DAY).length;
    return today >= cfg.maxRewardsPerDay ? no('reward_limit') : { show: true, reason: 'ok', minutes: cfg.rewardMinutes };
  }
  const first = events.reduce((min, e) => Math.min(min, at(e)), now);
  const isNew = !events.some(e => now - at(e) > DAY);
  if (isNew && now - first < cfg.graceMinutes * MIN) return no('grace');
  const full = events.filter(e => e.kind === 'impression' && (e.format === 'interstitial' || e.format === 'rewarded')).map(at);
  if (full.filter(t => now - t < HOUR).length >= cfg.maxPerHour) return no('hour_limit');
  if (full.filter(t => now - t < DAY).length >= cfg.maxPerDay) return no('day_limit');
  const gap = cfg.minGapMinutes * MIN * (abandonments(events, now) >= 2 ? 2 : 1);
  if (full.some(t => now - t < gap)) return no('gap');
  return { show: true, reason: 'ok' };
}

// Repete os pedidos reais com outra configuração: quantas telas cheias teriam saído
function simulate(requests, config) {
  const byUser = new Map();
  let shown = 0;
  for (const r of [...requests].sort((a, b) => at(a) - at(b))) {
    const events = byUser.get(r.user_id) || [];
    const d = decide({ config: { ...config, enabled: true }, userId: r.user_id, format: 'interstitial', events, now: at(r) });
    events.push({ kind: 'seen', created_at: r.created_at });
    if (d.show) { shown++; events.push({ kind: 'impression', format: 'interstitial', created_at: r.created_at }, { kind: 'continued', created_at: r.created_at }); }
    byUser.set(r.user_id, events);
  }
  return { requests: requests.length, users: byUser.size, fullScreenAds: shown };
}

// Dia no horário de Brasília
const day = t => new Date(new Date(t).getTime() - 3 * HOUR).toISOString().slice(0, 10);

function report(events, { dailyGoal = DEFAULTS.dailyGoal, now = Date.now() } = {}) {
  const paid = events.filter(e => e.kind === 'paid');
  const sum = list => Number(list.reduce((s, e) => s + Number(e.value || 0), 0).toFixed(4));
  const since = days => paid.filter(e => day(e.created_at) > day(now - days * DAY));
  const group = key => {
    const out = {};
    for (const e of since(30)) out[e[key] || 'desconhecido'] = Number(((out[e[key] || 'desconhecido'] || 0) + Number(e.value || 0)).toFixed(4));
    return out;
  };
  const impressions = events.filter(e => e.kind === 'impression');
  const asked = events.filter(e => e.kind === 'request' && e.placement === 'show').length;
  const fullImp = impressions.filter(e => e.format === 'interstitial');
  const went = events.filter(e => e.kind === 'continued').length;
  const today = sum(paid.filter(e => day(e.created_at) === day(now)));
  const yesterday = sum(paid.filter(e => day(e.created_at) === day(now - DAY)));
  const week = sum(since(7)), month = sum(since(30));
  const ecpm = impressions.length ? Number((sum(paid) / impressions.length * 1000).toFixed(2)) : null;
  const activeToday = new Set(events.filter(e => day(e.created_at) === day(now)).map(e => e.user_id)).size;
  return {
    today, yesterday, week, month,
    monthProjection: Number((week / 7 * 30).toFixed(2)),
    currencies: [...new Set(paid.map(e => e.currency).filter(Boolean))],
    byFormat: group('format'), byNetwork: group('network'), byPlatform: group('platform'), byVariant: group('variant'),
    impressions: impressions.length,
    // por que o AdMob não entregou anúncio (código do SDK), últimos 31 dias
    adErrors: events.filter(e => e.kind === 'error').reduce((o, e) => { const k = `${e.format || '?'}: ${e.placement || 'desconhecido'}`; o[k] = (o[k] || 0) + 1; return o; }, {}),
    fillRate: asked ? Math.min(100, Math.round(fullImp.length / asked * 100)) : null,
    ecpm,
    activeToday,
    revenuePerUserToday: activeToday ? Number((today / activeToday).toFixed(4)) : null,
    abandonRate: fullImp.length ? Math.max(0, Math.round((1 - went / fullImp.length) * 100)) : null,
    goal: {
      daily: dailyGoal, monthly: dailyGoal * 30,
      percent: Math.round(today / dailyGoal * 100),
      remaining: Number(Math.max(0, dailyGoal - today).toFixed(2)),
      impressionsNeeded: ecpm ? Math.ceil(dailyGoal / ecpm * 1000) : null,
      usersNeeded: activeToday && today ? Math.ceil(dailyGoal / (today / activeToday)) : null,
    },
  };
}

module.exports = { DEFAULTS, sanitize, decide, simulate, report, variantFor, configFor, adFreeUntil };
