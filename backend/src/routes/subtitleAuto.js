// Legendas automáticas (admin): estado, ligar/desligar, rodar agora e tentar de novo os não encontrados
const router = require('express').Router();
const { adminMiddleware } = require('../middleware/admin');
const auto = require('../services/subtitleAuto');

router.use(adminMiddleware);

const wrap = (fn) => async (req, res) => {
  try { res.json(await fn(req)); } catch (e) { res.status(500).json({ error: e.message }); }
};

router.get('/status', wrap(() => auto.status()));
router.post('/toggle', wrap(async (req) => { await auto.setEnabled(!!req.body?.enabled); return auto.status(); }));
router.post('/run', wrap(async () => { auto.runOnce().catch(() => {}); return { ok: true }; }));
router.post('/retry', wrap(async () => { await auto.retryMissing(); auto.runOnce().catch(() => {}); return { ok: true }; }));

module.exports = router;
