const router  = require('express').Router();
const axios   = require('axios');
const { supabase } = require('../services/supabase');
const { authMiddleware } = require('../middleware/auth');
const { castUrlFor } = require('./iptvCast');
const trial = require('../services/iptvTrial');
const { getCredential: getUserCred } = require('../services/iptvAccess');
const external = require('../services/iptvExternal');
const favorites = require('../services/iptvFavorites');

// IPTV_SERVER_URL aceita vários servidores separados por vírgula
// (ex: http://onex1.site,http://onex1.store). O primeiro é o
// principal; se ele cair, as chamadas ao painel tentam os seguintes.
function xcServers() {
  const list = (process.env.IPTV_SERVER_URL || '').split(',').map(u => u.trim().replace(/\/$/, '')).filter(Boolean);
  if (!list.length) throw new Error('IPTV_SERVER_URL não configurado no servidor');
  return list;
}
function xcServerUrl() { return xcServers()[0]; }

// mensagens do axios podem trazer o endereço, que tem usuário e senha
const safeMessage = (e) => String(e?.message || 'erro').replace(/https?:\/\/\S+/g, '[url]').slice(0, 200);

// GET na API player_api.php com failover entre os servidores.
async function xcApi(cred, action, extra = '', timeout = 12000) {
  let lastErr;
  for (const server of (cred.servers?.length ? cred.servers : xcServers())) {
    try {
      const url = `${server}/player_api.php?username=${encodeURIComponent(cred.xc_username)}&password=${encodeURIComponent(cred.xc_password)}&action=${action}${extra}`;
      const { data } = await axios.get(url, { timeout, ...(cred.external ? external.netOptions(server) : {}) });
      return data;
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

const kidCategories = (list) => (Array.isArray(list) ? list : []).filter(c => external.kidSafe(c.category_name));

// GET /iptv/plans — planos IPTV ativos (público)
router.get('/plans', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('iptv_plans')
      .select('*')
      .eq('is_active', true)
      .order('order_index')
      .order('created_at');
    if (error) throw error;
    res.json((data || []).map(({ sigma_package_id, sigma_server_id, ...pub }) => pub));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /iptv/status — estado IPTV do usuário
router.get('/status', authMiddleware, async (req, res) => {
  try {
    // fornecedor próprio cadastrado: os canais ao vivo vêm dele
    const ext = await external.getExternal(req.user.id);
    if (ext) return res.json({ status: 'active', expires_at: null, trial: null, external: { server_url: ext.server_url, username: ext.username } });

    const cred = await getUserCred(req.user.id);

    if (cred && cred.active) {
      return res.json({ status: 'active', expires_at: cred.expires_at, trial: await trial.trialInfo(req.user.id, cred) });
    }

    const { data: order } = await supabase
      .from('iptv_orders')
      .select('plan_name, amount, created_at')
      .eq('user_id', req.user.id)
      .eq('status', 'pending')
      .or(`google_play_expires_at.is.null,google_play_expires_at.gt.${new Date().toISOString()}`)
      .order('created_at', { ascending: false })
      .limit(1)
      .single();

    if (order) {
      return res.json({
        status:     'pending',
        plan_name:  order.plan_name,
        amount:     order.amount,
        ordered_at: order.created_at,
      });
    }

    res.json({ status: 'none', trial: await trial.trialInfo(req.user.id, cred) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /iptv/trial — teste grátis (uma única vez por pessoa)
router.post('/trial', authMiddleware, async (req, res) => {
  try {
    const r = await trial.startTrial(req.user.id, req);
    if (!r.ok) return res.status(r.status).json({ error: r.message, code: r.code });
    res.json({ ok: true, hours: r.hours, expires_at: r.expires_at });
  } catch (err) {
    console.error('[iptv-trial]', err.message);
    res.status(500).json({ error: 'Não foi possível iniciar o teste agora.' });
  }
});

// GET /iptv/categories — proxy para XC API
router.get('/categories', authMiddleware, async (req, res) => {
  try {
    const cred = await external.getLiveCredential(req.user.id);
    if (!cred || !cred.active) return res.status(403).json({ error: 'Sem acesso IPTV ativo' });

    const data = await xcApi(cred, 'get_live_categories', '', 10000);
    res.json((await external.forProfile(cred, req)).kids ? kidCategories(data) : data);
  } catch (err) {
    res.status(500).json({ error: safeMessage(err) });
  }
});

// GET /iptv/streams?category_id=X — proxy para XC API
router.get('/streams', authMiddleware, async (req, res) => {
  try {
    const cred = await external.getLiveCredential(req.user.id);
    if (!cred || !cred.active) return res.status(403).json({ error: 'Sem acesso IPTV ativo' });

    const data = await xcApi(cred, 'get_live_streams', req.query.category_id ? `&category_id=${encodeURIComponent(req.query.category_id)}` : '', 15000);
    if (!(await external.forProfile(cred, req)).kids) return res.json(data);
    const allowed = new Set(kidCategories(await xcApi(cred, 'get_live_categories', '', 10000)).map(c => String(c.category_id)));
    res.json((Array.isArray(data) ? data : []).filter(s => allowed.has(String(s.category_id))));
  } catch (err) {
    res.status(500).json({ error: safeMessage(err) });
  }
});

// GET /iptv/stream-url/:streamId — retorna URL de reprodução
router.get('/stream-url/:streamId', authMiddleware, async (req, res) => {
  try {
    const cred = await external.getLiveCredential(req.user.id);
    if (!cred || !cred.active) return res.status(403).json({ error: 'Sem acesso IPTV ativo' });

    const server = cred.servers?.[0] || xcServerUrl();
    const { streamId } = req.params;
    const fmt = req.query.fmt || 'm3u8';
    const url = `${server}/live/${encodeURIComponent(cred.xc_username)}/${encodeURIComponent(cred.xc_password)}/${streamId}.${fmt}`;

    res.json({ url });
  } catch (err) {
    res.status(500).json({ error: safeMessage(err) });
  }
});

// GET /iptv/cast-url/:streamId — endereço do canal pro Chromecast (passa pelo proxy com CORS/HTTPS)
router.get('/cast-url/:streamId', authMiddleware, async (req, res) => {
  try {
    const cred = await external.getLiveCredential(req.user.id);
    if (!cred || !cred.active) return res.status(403).json({ error: 'Sem acesso IPTV ativo' });
    res.json({ url: castUrlFor(req, req.user.id, req.params.streamId) });
  } catch (err) {
    res.status(500).json({ error: safeMessage(err) });
  }
});

// PUT /iptv/external — cadastra o IPTV de outro fornecedor (confere o login antes de salvar)
router.put('/external', authMiddleware, async (req, res) => {
  try {
    res.json({ ok: true, ...(await external.saveExternal(req.user.id, req.body)) });
  } catch (err) {
    if (!err.status) console.error('[iptv-externo]', safeMessage(err));
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Não foi possível salvar agora.' });
  }
});

// DELETE /iptv/external — volta para o IPTV do FlixHome
router.delete('/external', authMiddleware, async (req, res) => {
  try { await external.removeExternal(req.user.id); res.json({ ok: true }); }
  catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

// POST /iptv/subscribe - compat com apps antigos: aponta pra pagina de pagamento propria (Asaas)
router.post('/subscribe', authMiddleware, async (req, res) => {
  const { plan_id } = req.body;
  if (!plan_id) return res.status(400).json({ error: 'plan_id obrigatório' });
  const base = process.env.FRONTEND_URL || 'https://flixhome.com.br';
  res.json({ init_point: `${base}/pagamento?kind=iptv&plan_id=${encodeURIComponent(plan_id)}` });
});

// Canais favoritos da conta (por perfil)
const favRoute = (run) => async (req, res) => {
  try { const r = await run(req); res.status(r.status).json(r.body); }
  catch (err) { console.error('[iptv-favoritos]', safeMessage(err)); res.status(500).json({ error: 'Não foi possível atualizar os favoritos agora.' }); }
};
router.get('/favorites', authMiddleware, favRoute(req => favorites.list(req.user.id, req.query.profile_id)));
router.post('/favorites', authMiddleware, favRoute(req => favorites.add(req.user.id, req.body?.profile_id, req.body?.channels)));
router.delete('/favorites/:streamId', authMiddleware, favRoute(req => favorites.remove(req.user.id, req.query.profile_id, req.params.streamId)));

module.exports = router;
