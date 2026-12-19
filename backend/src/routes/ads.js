const router = require('express').Router();
const { authMiddleware } = require('../middleware/auth');
const { adminMiddleware } = require('../middleware/admin');
const { supabase, fetchAll } = require('../services/supabase');
const ads = require('../services/ads');
const { validAppPlan, googleIptvAccess } = require('../services/appAccess');

const DAY = 86400000;
const since = days => new Date(Date.now() - days * DAY).toISOString();
const TABLES = { movie: 'movies', series: 'series' };
const text = (v, max = 40) => (typeof v === 'string' && v ? v.slice(0, max) : null);

async function currentConfig() {
  const { data, error } = await supabase.from('ad_config').select('config').order('id', { ascending: false }).limit(1);
  // sem a tabela (SQL não rodado) a publicidade fica desligada
  return ads.sanitize(error ? {} : data?.[0]?.config || {});
}

async function account(id) {
  const { data } = await supabase.from('users').select('email, plan, plan_expires_at, is_admin').eq('id', id).single();
  const premium = !!(data && (data.is_admin || validAppPlan(data) || await googleIptvAccess(id)));
  return { email: String(data?.email || '').toLowerCase(), premium, known: !!data };
}

async function history(userId) {
  const { data } = await supabase.from('ad_events').select('kind, format, minutes, created_at')
    .eq('user_id', userId).gte('created_at', since(7)).order('created_at', { ascending: false }).limit(500);
  return data || [];
}

const save = row => supabase.from('ad_events').insert(row).then(() => {}, () => {});

async function ownTitle(type, id, config) {
  if (!TABLES[type] || !id) return false;
  const { data, error } = await supabase.from(TABLES[type]).select('ads_allowed, created_at').eq('id', id).single();
  if (error || !data) return false;
  if (data.ads_allowed === true) return true;
  // modo automático: o que foi adicionado depois de ligar já vale
  return !!(config?.autoNewTitles && config.autoSince && data.created_at && new Date(data.created_at) >= new Date(config.autoSince));
}

// GET /api/ads/decision?type=movie&id=…&format=interstitial&platform=android[&peek=1]
// free = este título pode ser assistido sem plano (com anúncio, quando couber)
router.get('/decision', authMiddleware, async (req, res) => {
  const nothing = { premium: false, free: false, show: false };
  try {
    const { type, id, platform, peek } = req.query;
    const format = ['interstitial', 'rewarded', 'banner'].includes(req.query.format) ? req.query.format : 'interstitial';
    const me = await account(req.user.id);
    if (me.premium) return res.json({ ...nothing, premium: true, reason: 'premium' });
    // TV e site não têm o SDK de anúncios; versões antigas do app também não
    if (platform !== 'android' || !me.known) return res.json({ ...nothing, reason: 'platform' });
    const config = await currentConfig();
    if (!config.enabled) return res.json({ ...nothing, reason: 'disabled' });
    // faixa nas páginas do app (Início etc.) não é de um título: só o banner vale
    const page = type === 'page' && format === 'banner';
    if (!page && !(await ownTitle(type, id, config))) return res.json({ ...nothing, reason: 'not_eligible' });

    const events = await history(req.user.id);
    const d = ads.decide({
      config, userId: req.user.id, format, events,
      excluded: config.excludedEmails.includes(me.email), kids: req.query.kids === '1',
    });
    const variant = ads.variantFor(req.user.id, config);
    if (!peek) await save({ user_id: req.user.id, kind: 'request', format, placement: d.show ? 'show' : d.reason, platform, variant });
    res.json({ premium: false, free: true, variant, ...d, adFreeUntil: ads.adFreeUntil(events, Date.now()) || null });
  } catch (e) {
    console.warn('[ads]', e.message);
    res.json(nothing);
  }
});

// POST /api/ads/events { kind, format, placement, network, value, currency }
router.post('/events', authMiddleware, async (req, res) => {
  const { kind, format, placement, network, value, currency } = req.body || {};
  if (!['impression', 'paid', 'continued', 'error'].includes(kind)) return res.status(400).json({ error: 'Evento inválido' });
  if ((await account(req.user.id)).premium) return res.json({ ok: true });
  const config = await currentConfig();
  const amount = Number(value);
  await save({
    user_id: req.user.id, kind, format: text(format), placement: text(placement), platform: 'android',
    network: text(network), currency: text(currency, 3),
    // um anúncio não vale mais que isso: descarta número inventado
    value: kind === 'paid' && amount >= 0 && amount < 20 ? amount : null,
    variant: ads.variantFor(req.user.id, config),
  });
  res.json({ ok: true });
});

// POST /api/ads/reward: a pessoa assistiu o anúncio opcional até o fim
router.post('/reward', authMiddleware, async (req, res) => {
  const config = await currentConfig();
  const events = await history(req.user.id);
  const d = ads.decide({ config, userId: req.user.id, format: 'rewarded', events });
  if (!d.show) return res.status(400).json({ error: 'Recompensa indisponível agora' });
  const { error } = await supabase.from('ad_events').insert({ user_id: req.user.id, kind: 'reward', format: 'rewarded', minutes: d.minutes, platform: 'android' });
  if (error) return res.status(500).json({ error: 'Não foi possível registrar a recompensa' });
  res.json({ ok: true, minutes: d.minutes, adFreeUntil: Date.now() + d.minutes * 60000 });
});

// ── Admin ──
router.get('/admin/config', adminMiddleware, async (req, res) => res.json(await currentConfig()));

async function publish(config, userId, res) {
  // a data de partida do modo automático é o momento em que ele foi ligado
  const prev = await currentConfig();
  if (config.autoNewTitles) config.autoSince = prev.autoNewTitles && prev.autoSince ? prev.autoSince : new Date().toISOString();
  else config.autoSince = null;
  const { error } = await supabase.from('ad_config').insert({ config, created_by: userId });
  if (error) return res.status(500).json({ error: 'Não foi possível salvar. Rodou o SQL 20261217_ads.sql no Supabase?' });
  res.json(config);
}
router.put('/admin/config', adminMiddleware, (req, res) => publish(ads.sanitize(req.body), req.user.id, res));

router.get('/admin/history', adminMiddleware, async (req, res) => {
  const { data } = await supabase.from('ad_config').select('id, config, created_at').order('id', { ascending: false }).limit(20);
  res.json(data || []);
});
router.post('/admin/restore/:id', adminMiddleware, async (req, res) => {
  const { data } = await supabase.from('ad_config').select('config').eq('id', req.params.id).single();
  if (!data) return res.status(404).json({ error: 'Versão não encontrada' });
  return publish(ads.sanitize(data.config), req.user.id, res);
});

const events = (columns, days) => fetchAll(() => supabase.from('ad_events').select(columns).gte('created_at', since(days)).order('id'));

router.post('/admin/simulate', adminMiddleware, async (req, res) => {
  const { data } = await events('user_id, kind, created_at', 7);
  const requests = data.filter(e => e.kind === 'request');
  res.json({ current: ads.simulate(requests, await currentConfig()), proposed: ads.simulate(requests, ads.sanitize(req.body)) });
});

router.get('/admin/report', adminMiddleware, async (req, res) => {
  const config = await currentConfig();
  const [{ data, error }, total, premium] = await Promise.all([
    events('user_id, kind, format, placement, platform, network, value, currency, variant, created_at', 31),
    supabase.from('users').select('id', { count: 'exact', head: true }),
    supabase.from('users').select('id', { count: 'exact', head: true }).gt('plan_expires_at', new Date().toISOString()).neq('plan', 'trial'),
  ]);
  if (error) return res.status(500).json({ error: 'Rodou o SQL 20261217_ads.sql no Supabase?' });
  res.json({
    ...ads.report(data, { dailyGoal: config.dailyGoal }),
    premium: premium.count || 0,
    conversion: total.count ? Number(((premium.count || 0) / total.count * 100).toFixed(1)) : null,
  });
});

// marcar quais filmes e séries são do dono (os únicos que podem ter anúncio)
router.get('/admin/titles', adminMiddleware, async (req, res) => {
  const table = TABLES[req.query.type] || 'movies';
  const q = String(req.query.q || '').replace(/[%_]/g, '').slice(0, 80);
  let query = supabase.from(table).select('id, title, ads_allowed').order('ads_allowed', { ascending: false }).order('title').limit(100);
  if (q) query = query.ilike('title', `%${q}%`);
  const { data, error } = await query;
  if (error) return res.status(500).json({ error: 'Rodou o SQL 20261217_ads.sql no Supabase?' });
  res.json(data);
});
// A confirmação no painel se aplica aos filmes e séries do catálogo local.
router.put('/admin/titles-all', adminMiddleware, async (req, res) => {
  const on = req.body?.ads_allowed;
  if (typeof on !== 'boolean') return res.status(400).json({ error: 'Informe se os anúncios devem ser ativados.' });

  const results = await Promise.all(Object.values(TABLES).map(table =>
    supabase.from(table).update({ ads_allowed: on }, { count: 'exact' }).eq('ads_allowed', !on)
  ));
  const changed = results.reduce((total, result) => total + (result.count || 0), 0);
  if (results.some(result => result.error)) {
    return res.status(500).json({ error: 'A alteração não foi concluída para todo o catálogo. Repita a operação.', changed });
  }
  res.json({ changed });
});

router.put('/admin/titles/:type/:id', adminMiddleware, async (req, res) => {
  const table = TABLES[req.params.type];
  if (!table) return res.status(400).json({ error: 'Tipo inválido' });
  const { error } = await supabase.from(table).update({ ads_allowed: req.body?.ads_allowed === true }).eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

module.exports = router;
