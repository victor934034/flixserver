const router = require('express').Router();
const jwt = require('jsonwebtoken');
const { supabase, supabaseAnon } = require('../services/supabase');
const { authMiddleware } = require('../middleware/auth');
const { withAppAccess } = require('../services/appAccess');

// TV device code store: code → { status, token, user, expiresAt }
const tvCodes = new Map();

function generateTvCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

// Teste grátis automático no cadastro (admin liga em Configurações -> trial_auto_signup).
async function maybeAutoTrial(user, req) {
  try {
    const { data } = await supabase.from('system_settings').select('value').eq('key', 'trial_auto_signup').maybeSingle();
    if (data?.value !== 'true') return user;
    const { grantTrial } = require('./payments');
    if (!(await grantTrial(user.id, req)).ok) return user;
    const { data: fresh } = await supabase.from('users').select('*').eq('id', user.id).single();
    return fresh || user;
  } catch (e) {
    console.error('[auth] auto trial:', e.message);
    return user;
  }
}

function signToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, is_admin: user.is_admin },
    process.env.JWT_SECRET,
    { expiresIn: '90d' }
  );
}

// POST /auth/register — cadastro com email + senha (via Supabase Auth)
router.post('/register', async (req, res) => {
  const { email, password, name } = req.body;
  if (!email || !password || !name) {
    return res.status(400).json({ error: 'Email, senha e nome são obrigatórios' });
  }
  try {
    const { data: authData, error: authError } = await supabaseAnon.auth.signUp({ email, password, options: { data: { name } } });
    if (authError) {
      const isRetryable = authError.name === 'AuthRetryableFetchError' || authError.status >= 500;
      if (isRetryable) return res.status(503).json({ error: 'Serviço temporariamente indisponível' });
      return res.status(400).json({ error: authError.message || 'Erro ao criar conta' });
    }
    if (!authData?.user) return res.status(400).json({ error: 'Não foi possível criar a conta' });

    const { data: userData, error: userError } = await supabase
      .from('users')
      .insert({ id: authData.user.id, email, name })
      .select()
      .single();
    if (userError) return res.status(400).json({ error: userError.message });

    const u1 = await maybeAutoTrial(userData, req);
    res.status(201).json({ user: u1, token: signToken(u1) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /auth/login — login com email + senha (via Supabase Auth)
router.post('/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Email e senha são obrigatórios' });
  try {
    const { data: authData, error: authError } = await supabaseAnon.auth.signInWithPassword({ email, password });
    if (authError) {
      const isRetryable = authError.name === 'AuthRetryableFetchError' || authError.status >= 500;
      if (isRetryable) return res.status(503).json({ error: 'Serviço temporariamente indisponível' });
      return res.status(401).json({ error: 'Email ou senha incorretos' });
    }
    const { data: user, error: userError } = await supabase
      .from('users').select('*').eq('id', authData.user.id).single();
    if (userError || !user) return res.status(404).json({ error: 'Usuário não encontrado' });
    res.json({ user, token: signToken(user) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /auth/send-otp — Supabase Auth dispara o email via Resend SMTP
router.post('/send-otp', async (req, res) => {
  const { email } = req.body;
  if (!email || !email.includes('@')) {
    return res.status(400).json({ error: 'Email inválido' });
  }

  const key = email.trim().toLowerCase();
  const { error } = await supabaseAnon.auth.signInWithOtp({
    email: key,
    options: { shouldCreateUser: true },
  });

  if (error) {
    console.error('[auth] send-otp error:', error.message);
    return res.status(500).json({ error: 'Erro ao enviar código. Tente novamente.' });
  }

  res.json({ ok: true });
});

// POST /auth/verify-otp — valida código via Supabase Auth e retorna JWT próprio
router.post('/verify-otp', async (req, res) => {
  const { email, code } = req.body;
  if (!email || !code) {
    return res.status(400).json({ error: 'Email e código são obrigatórios' });
  }

  const key = email.trim().toLowerCase();

  const { data: authData, error: authError } = await supabaseAnon.auth.verifyOtp({
    email: key,
    token: String(code).trim(),
    type: 'email',
  });

  if (authError || !authData?.user) {
    return res.status(400).json({ error: 'Código inválido ou expirado' });
  }

  try {
    const { data: user, error: findError } = await supabase
      .from('users')
      .select('*')
      .eq('email', key)
      .single();

    if (findError && findError.code !== 'PGRST116') throw findError;

    if (user) {
      return res.json({ user, token: signToken(user) });
    }

    // Cria usuário novo usando o ID do Supabase Auth
    const name = key.split('@')[0].replace(/[._-]+/g, ' ').trim();
    const { data: newUser, error: createError } = await supabase
      .from('users')
      .insert({ id: authData.user.id, email: key, name })
      .select()
      .single();

    if (createError) {
      console.error('[auth] verify-otp criar usuário:', createError);
      return res.status(500).json({ error: 'Erro ao criar conta. Contate o suporte.' });
    }

    const u2 = await maybeAutoTrial(newUser, req);
    res.json({ user: u2, token: signToken(u2) });
  } catch (e) {
    console.error('[auth] verify-otp error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// POST /auth/register-with-otp — verifica OTP e cria conta com senha
router.post('/register-with-otp', async (req, res) => {
  const { email, code, password, name } = req.body;
  if (!email || !code || !password || !name) {
    return res.status(400).json({ error: 'Todos os campos são obrigatórios' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Senha muito curta' });
  }

  const key = email.trim().toLowerCase();

  // Verifica o OTP via Supabase Auth
  const { data: authData, error: authError } = await supabaseAnon.auth.verifyOtp({
    email: key,
    token: String(code).trim(),
    type: 'email',
  });

  if (authError || !authData?.user) {
    return res.status(400).json({ error: 'Código inválido ou expirado' });
  }

  try {
    // Define a senha no Supabase Auth
    await supabase.auth.admin.updateUserById(authData.user.id, { password });

    // Busca ou cria o usuário na nossa tabela
    const { data: existing } = await supabase
      .from('users').select('*').eq('email', key).single();

    if (existing) {
      return res.json({ user: existing, token: signToken(existing) });
    }

    const { data: newUser, error: createError } = await supabase
      .from('users')
      .insert({ id: authData.user.id, email: key, name: name.trim() })
      .select()
      .single();

    if (createError) {
      console.error('[auth] register-with-otp criar usuário:', createError);
      return res.status(500).json({ error: 'Erro ao criar conta. Contate o suporte.' });
    }

    const u3 = await maybeAutoTrial(newUser, req);
    res.status(201).json({ user: u3, token: signToken(u3) });
  } catch (e) {
    console.error('[auth] register-with-otp error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// POST /auth/forgot-password — envia OTP pra redefinir senha (mesmo mecanismo
// do send-otp, endpoint separado só pra manter a intenção clara pro app)
router.post('/forgot-password', async (req, res) => {
  const { email } = req.body;
  if (!email || !email.includes('@')) {
    return res.status(400).json({ error: 'Email inválido' });
  }

  const key = email.trim().toLowerCase();
  const { error } = await supabaseAnon.auth.signInWithOtp({
    email: key,
    options: { shouldCreateUser: false },
  });

  if (error) {
    console.error('[auth] forgot-password error:', error.message);
    return res.status(500).json({ error: 'Erro ao enviar código. Tente novamente.' });
  }

  res.json({ ok: true });
});

// POST /auth/reset-password — valida o OTP e define uma senha nova no Supabase
// Auth. É o unico jeito de uma conta criada so por codigo (sem senha nunca
// definida) passar a ter senha, o que e obrigatorio pra login direto (TV).
router.post('/reset-password', async (req, res) => {
  const { email, code, newPassword } = req.body;
  if (!email || !code || !newPassword) {
    return res.status(400).json({ error: 'Todos os campos são obrigatórios' });
  }
  if (newPassword.length < 6) {
    return res.status(400).json({ error: 'Senha muito curta' });
  }

  const key = email.trim().toLowerCase();

  const { data: authData, error: authError } = await supabaseAnon.auth.verifyOtp({
    email: key,
    token: String(code).trim(),
    type: 'email',
  });

  if (authError || !authData?.user) {
    return res.status(400).json({ error: 'Código inválido ou expirado' });
  }

  try {
    const { error: updateError } = await supabase.auth.admin.updateUserById(authData.user.id, { password: newPassword });
    if (updateError) throw updateError;
    res.json({ ok: true });
  } catch (e) {
    console.error('[auth] reset-password error:', e.message);
    res.status(500).json({ error: 'Erro ao definir nova senha. Tente novamente.' });
  }
});

// ─── Passo a passo para novos usuários ───────────────────────────────────────
// O "já viu" fica na conta (metadados do Supabase Auth, sem migração), para não
// repetir na TV depois de visto no celular. Só abre sozinho para contas criadas
// a partir desta data; quem já usa o app reabre pelo Perfil / menu.
const TUTORIAL_SINCE = Date.parse('2026-11-26T00:00:00Z');

router.get('/tutorial', authMiddleware, async (req, res) => {
  try {
    const { data: user } = await supabase.from('users').select('created_at').eq('id', req.user.id).maybeSingle();
    if (!user || !(Date.parse(user.created_at) >= TUTORIAL_SINCE)) return res.json({ show: false });
    const { data, error } = await supabase.auth.admin.getUserById(req.user.id);
    if (error) throw error;
    res.json({ show: !data?.user?.user_metadata?.tutorial_seen_at });
  } catch (err) {
    // Na dúvida não abre: melhor do que repetir a cada entrada
    console.error('[auth] tutorial:', err.message);
    res.json({ show: false });
  }
});

router.post('/tutorial/seen', authMiddleware, async (req, res) => {
  try {
    const { error } = await supabase.auth.admin.updateUserById(req.user.id, {
      user_metadata: { tutorial_seen_at: new Date().toISOString() },
    });
    if (error) throw error;
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /auth/me
// POST /auth/refresh — os apps chamam ao abrir: quem usa não precisa entrar de
// novo quando o token vence. Lê o usuário no banco (conta apagada não renova).
router.post('/refresh', authMiddleware, async (req, res) => {
  try {
    const { data: user, error } = await supabase
      .from('users').select('id, email, is_admin').eq('id', req.user.id).maybeSingle();
    if (error) throw error;
    if (!user) return res.status(401).json({ error: 'Conta não encontrada' });
    res.json({ token: signToken(user) });
  } catch (err) {
    console.error('[auth] refresh:', err.message);
    res.status(500).json({ error: 'Não foi possível renovar o acesso' });
  }
});

router.get('/me', authMiddleware, async (req, res) => {
  try {
    let { data, error } = await supabase
      .from('users')
      .select('id, email, name, avatar_url, plan, plan_expires_at, is_admin, created_at, notification_prefs')
      .eq('id', req.user.id)
      .single();

    // Coluna notification_prefs pode ainda nao existir se a migracao
    // 20260824_notification_prefs.sql nao rodou em producao — sem esse
    // fallback, TODO login quebra (Navbar chama /me em toda pagina e
    // trata qualquer erro como deslogado).
    if (error && error.code === '42703') {
      ({ data, error } = await supabase
        .from('users')
        .select('id, email, name, avatar_url, plan, plan_expires_at, is_admin, created_at')
        .eq('id', req.user.id)
        .single());
      if (data) data.notification_prefs = { new_content: true, billing: true };
    }

    if (error || !data) return res.status(404).json({ error: 'Usuário não encontrado' });
    res.json(await withAppAccess(data));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /auth/me — exclusão de conta pelo próprio usuário (exigência da
// Play Store: precisa existir um jeito self-service de apagar a conta).
// Apaga a linha em "users" (cascateia watch_history/watchlist via FK) e o
// usuário no Supabase Auth, pra ele nem conseguir logar de novo.
router.delete('/me', authMiddleware, async (req, res) => {
  try {
    const { error: dbError } = await supabase.from('users').delete().eq('id', req.user.id);
    if (dbError) return res.status(500).json({ error: dbError.message });

    const { error: authError } = await supabase.auth.admin.deleteUser(req.user.id);
    if (authError) return res.status(500).json({ error: authError.message });

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /auth/notification-prefs — liga/desliga tipos de notificação push
router.put('/notification-prefs', authMiddleware, async (req, res) => {
  const { new_content, billing } = req.body;
  const prefs = {};
  if (new_content !== undefined) prefs.new_content = !!new_content;
  if (billing !== undefined) prefs.billing = !!billing;
  try {
    const { data: current } = await supabase.from('users').select('notification_prefs').eq('id', req.user.id).single();
    const merged = { new_content: true, billing: true, ...(current?.notification_prefs || {}), ...prefs };
    const { error } = await supabase.from('users').update({ notification_prefs: merged }).eq('id', req.user.id);
    if (error) throw error;
    res.json(merged);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /auth/push-debug — diagnóstico enviado pelo app
router.post('/push-debug', authMiddleware, async (req, res) => {
  console.log(`[push-debug] user=${req.user.id}`, JSON.stringify(req.body));
  res.json({ ok: true });
});

// POST /auth/push-token
router.post('/push-token', authMiddleware, async (req, res) => {
  const { token } = req.body;
  if (!token) return res.status(400).json({ error: 'token é obrigatório' });
  const { error } = await supabase.from('users').update({ push_token: token }).eq('id', req.user.id);
  if (error) {
    console.error('[push-token] erro ao salvar token:', error.message);
    return res.status(500).json({ error: error.message });
  }
  console.log(`[push-token] token salvo para user ${req.user.id}: ${token.slice(0, 30)}...`);
  res.json({ ok: true });
});

// ── TV Device Code Login ──────────────────────────────────────────────────────

router.post('/tv/code', (req, res) => {
  const code = generateTvCode();
  tvCodes.set(code, { status: 'pending', token: null, user: null, expiresAt: Date.now() + 600_000 });
  setTimeout(() => tvCodes.delete(code), 600_000).unref();
  res.json({ code });
});

router.get('/tv/code/:code', (req, res) => {
  const entry = tvCodes.get(req.params.code.toUpperCase());
  if (!entry || Date.now() > entry.expiresAt) {
    return res.status(404).json({ error: 'Código inválido ou expirado' });
  }
  if (entry.status === 'authorized') {
    return res.json({ status: 'authorized', token: entry.token, user: entry.user });
  }
  res.json({ status: 'pending' });
});

// Mobile confirma o código da TV via Bearer token (usuário já logado)
router.post('/tv/code/:code/confirm', async (req, res) => {
  const code = req.params.code.toUpperCase();
  const entry = tvCodes.get(code);
  if (!entry || Date.now() > entry.expiresAt) {
    return res.status(404).json({ error: 'Código inválido ou expirado' });
  }

  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Autenticação necessária' });
  }

  let user = null;
  try {
    const decoded = jwt.verify(authHeader.split(' ')[1], process.env.JWT_SECRET);
    const { data } = await supabase.from('users').select('*').eq('id', decoded.id).single();
    user = data;
  } catch {
    return res.status(401).json({ error: 'Token inválido' });
  }

  if (!user) return res.status(404).json({ error: 'Usuário não encontrado' });

  entry.status = 'authorized';
  entry.token = signToken(user);
  entry.user = { id: user.id, email: user.email, name: user.name,
    plan: user.plan, plan_expires_at: user.plan_expires_at, is_admin: user.is_admin };

  res.json({ success: true });
});

module.exports = router;
