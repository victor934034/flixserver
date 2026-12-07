const router = require('express').Router();
const { supabase } = require('../services/supabase');
const { authMiddleware, optionalAuth } = require('../middleware/auth');
const { adminMiddleware } = require('../middleware/admin');
const comments = require('../services/comments');

const send = (res, r) => res.status(r.status).json(r.body);
const guard = (fn) => async (req, res) => {
  try { send(res, await fn(req)); } catch { res.status(500).json({ error: 'Erro ao processar o comentário.' }); }
};

// moderação (antes das rotas com :type para não serem confundidas com elas)
router.get('/admin/hidden', adminMiddleware, guard(() => comments.hiddenQueue()));
router.post('/admin/:id/restore', adminMiddleware, guard(req => comments.restore(req.params.id)));

router.post('/:id/report', authMiddleware, guard(req => comments.report(req.user.id, req.params.id)));
router.get('/:type/:id', optionalAuth, guard(req => comments.list(req.user?.id, req.params.type, req.params.id, req.query.profile_id)));
router.post('/:type/:id', authMiddleware, guard(req => comments.add(req.user.id, req.params.type, req.params.id, req.body?.profile_id, req.body?.body)));
router.delete('/:id', authMiddleware, guard(async (req) => {
  const { data } = await supabase.from('users').select('is_admin').eq('id', req.user.id).maybeSingle();
  return comments.remove(req.user.id, !!data?.is_admin, req.params.id);
}));

module.exports = router;
