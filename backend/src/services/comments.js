// Comentários de filmes e séries. O que tiver linguagem explícita ou link é salvo já oculto: só
// o autor vê (com aviso). Denúncias de 3 pessoas diferentes também escondem o comentário.
const { supabase } = require('./supabase');
const { check } = require('./commentFilter');

const TYPES = ['movie', 'series'];
const UUID = /^[0-9a-f-]{36}$/i;
const MAX_LEN = 500;
const PAGE = 60;
const REPORTS_TO_HIDE = 3;
const COOLDOWN_MS = 15000;
const HOURLY_LIMIT = 20;
const unavailable = () => ({ status: 503, body: { error: 'Comentários indisponíveis agora.' } });

const shape = (r, userId) => ({
  id: r.id,
  author: r.author_name || 'Alguém',
  body: r.body,
  created_at: r.created_at,
  mine: r.user_id === userId,
  hidden: r.status === 'hidden',
  hidden_reason: r.status === 'hidden' && r.user_id === userId ? r.hidden_reason : undefined,
});

async function profileOf(userId, profileId) {
  if (!UUID.test(String(profileId || ''))) return null;
  const { data } = await supabase.from('profiles').select('id, name, is_kids').eq('id', profileId).eq('user_id', userId).maybeSingle();
  return data || null;
}

const valid = (type, id) => TYPES.includes(type) && /^[\w-]{1,64}$/.test(String(id || ''));

async function list(userId, type, contentId, profileId) {
  if (!valid(type, contentId)) return { status: 400, body: { error: 'Título inválido.' } };
  if (userId) {
    const p = await profileOf(userId, profileId);
    if (p?.is_kids) return { status: 200, body: { kids: true, comments: [] } }; // perfil infantil não vê comentários
  }
  const visible = await supabase.from('comments').select('*')
    .eq('content_type', type).eq('content_id', String(contentId)).eq('status', 'visible')
    .order('created_at', { ascending: false }).limit(PAGE);
  if (visible.error) return unavailable();
  let rows = visible.data || [];
  if (userId) { // o autor continua vendo os próprios comentários ocultos, com aviso
    const mine = await supabase.from('comments').select('*')
      .eq('content_type', type).eq('content_id', String(contentId)).eq('status', 'hidden').eq('user_id', userId)
      .order('created_at', { ascending: false }).limit(20);
    rows = [...rows, ...(mine.data || [])].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  }
  return { status: 200, body: { kids: false, comments: rows.map(r => shape(r, userId)) } };
}

async function add(userId, type, contentId, profileId, rawBody) {
  if (!valid(type, contentId)) return { status: 400, body: { error: 'Título inválido.' } };
  const body = String(rawBody || '').replace(/\s+/g, ' ').trim();
  if (body.length < 2) return { status: 400, body: { error: 'Escreva um comentário.' } };
  if (body.length > MAX_LEN) return { status: 400, body: { error: `O comentário pode ter até ${MAX_LEN} letras.` } };
  const profile = await profileOf(userId, profileId);
  if (!profile) return { status: 400, body: { error: 'Escolha um perfil para comentar.' } };
  if (profile.is_kids) return { status: 403, body: { error: 'Perfis infantis não podem comentar.' } };

  const since = new Date(Date.now() - 3600 * 1000).toISOString();
  const recent = await supabase.from('comments').select('created_at').eq('user_id', userId).gte('created_at', since)
    .order('created_at', { ascending: false }).limit(HOURLY_LIMIT);
  if (recent.error) return unavailable();
  const last = recent.data?.[0]?.created_at;
  if (last && Date.now() - new Date(last).getTime() < COOLDOWN_MS) return { status: 429, body: { error: 'Calma! Espere alguns segundos para comentar de novo.' } };
  if ((recent.data || []).length >= HOURLY_LIMIT) return { status: 429, body: { error: 'Você comentou muito agora. Tente de novo mais tarde.' } };

  const reason = check(body);
  const { data, error } = await supabase.from('comments').insert({
    user_id: userId, profile_id: profile.id, content_type: type, content_id: String(contentId),
    author_name: String(profile.name || 'Alguém').slice(0, 40), body,
    status: reason ? 'hidden' : 'visible', hidden_reason: reason,
  }).select().single();
  if (error || !data) return unavailable();
  return { status: 201, body: { comment: shape(data, userId), hidden: !!reason, reason } };
}

async function remove(userId, isAdmin, id) {
  if (!UUID.test(String(id))) return { status: 400, body: { error: 'Comentário inválido.' } };
  let q = supabase.from('comments').delete().eq('id', id);
  if (!isAdmin) q = q.eq('user_id', userId);
  const { error } = await q;
  if (error) return unavailable();
  return { status: 200, body: { ok: true } };
}

async function report(userId, id) {
  if (!UUID.test(String(id))) return { status: 400, body: { error: 'Comentário inválido.' } };
  const { data: c } = await supabase.from('comments').select('id, user_id, status').eq('id', id).maybeSingle();
  if (!c) return { status: 404, body: { error: 'Comentário não encontrado.' } };
  if (c.user_id === userId) return { status: 400, body: { error: 'Você não pode denunciar o próprio comentário.' } };
  const ins = await supabase.from('comment_reports').insert({ comment_id: id, user_id: userId });
  if (ins.error) return { status: 200, body: { ok: true } }; // já tinha denunciado antes
  const { count } = await supabase.from('comment_reports').select('comment_id', { count: 'exact', head: true }).eq('comment_id', id);
  const n = count || 0;
  await supabase.from('comments').update(n >= REPORTS_TO_HIDE && c.status === 'visible'
    ? { reports: n, status: 'hidden', hidden_reason: 'reports' } : { reports: n }).eq('id', id);
  return { status: 200, body: { ok: true } };
}

async function hiddenQueue() {
  const { data, error } = await supabase.from('comments').select('*').eq('status', 'hidden').order('created_at', { ascending: false }).limit(100);
  if (error) return unavailable();
  return { status: 200, body: data || [] };
}

async function restore(id) {
  if (!UUID.test(String(id))) return { status: 400, body: { error: 'Comentário inválido.' } };
  const { error } = await supabase.from('comments').update({ status: 'visible', hidden_reason: null, reports: 0 }).eq('id', id);
  if (error) return unavailable();
  await supabase.from('comment_reports').delete().eq('comment_id', id);
  return { status: 200, body: { ok: true } };
}

module.exports = { list, add, remove, report, hiddenQueue, restore, MAX_LEN };
