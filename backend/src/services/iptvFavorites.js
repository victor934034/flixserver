// Canais favoritos do IPTV: ficam na conta, separados por perfil e por fornecedor (o número do
// canal só vale dentro do mesmo fornecedor).
const { supabase } = require('./supabase');
const external = require('./iptvExternal');

const UUID = /^[0-9a-f-]{36}$/i;
const STREAM = /^\d{1,18}$/;
const MAX = 200;
const profileOf = (v) => (UUID.test(String(v || '')) ? String(v) : null);
const scope = (q, profileId) => (profileId ? q.eq('profile_id', profileId) : q.is('profile_id', null));
const unavailable = () => ({ status: 503, body: { error: 'Favoritos indisponíveis agora.' } });

function clean(channel) {
  const id = String(channel?.stream_id ?? '');
  if (!STREAM.test(id)) return null;
  const icon = String(channel.stream_icon || '');
  return {
    stream_id: id,
    name: String(channel.name || '').slice(0, 200) || 'Canal',
    stream_icon: /^https?:\/\//i.test(icon) ? icon.slice(0, 500) : null,
  };
}

const shape = (r) => ({ stream_id: Number(r.stream_id), name: r.name, stream_icon: r.stream_icon || '' });

async function ownerOf(userId, profileId) {
  return { userId, profileId: profileOf(profileId), provider: await external.providerOf(userId) };
}

async function rows(owner) {
  return scope(supabase.from('iptv_favorites').select('stream_id, name, stream_icon').eq('user_id', owner.userId).eq('provider', owner.provider), owner.profileId)
    .order('added_at', { ascending: true }).limit(MAX);
}

async function list(userId, profileId) {
  const { data, error } = await rows(await ownerOf(userId, profileId));
  if (error) return unavailable(); // sem a tabela o aplicativo continua com os favoritos do aparelho
  return { status: 200, body: (data || []).map(shape) };
}

async function add(userId, profileId, channels) {
  const wanted = (Array.isArray(channels) ? channels.slice(0, MAX) : []).map(clean).filter(Boolean);
  if (!wanted.length) return { status: 400, body: { error: 'Canal inválido' } };
  const owner = await ownerOf(userId, profileId);
  const current = await rows(owner);
  if (current.error) return unavailable();
  const have = new Set((current.data || []).map(r => String(r.stream_id)));
  let added = 0;
  for (const ch of wanted) {
    if (have.has(ch.stream_id)) continue;
    if (have.size >= MAX) return { status: 409, body: { error: `Você já tem ${MAX} canais favoritos.` } };
    const { error } = await supabase.from('iptv_favorites')
      .insert({ ...ch, user_id: userId, profile_id: owner.profileId, provider: owner.provider });
    if (error && error.code !== '23505') return unavailable(); // 23505 = outro aparelho salvou antes
    have.add(ch.stream_id);
    added++;
  }
  return { status: 200, body: { ok: true, added } };
}

async function remove(userId, profileId, streamId) {
  if (!STREAM.test(String(streamId))) return { status: 400, body: { error: 'Canal inválido' } };
  const owner = await ownerOf(userId, profileId);
  const { error } = await scope(supabase.from('iptv_favorites').delete().eq('user_id', userId).eq('provider', owner.provider).eq('stream_id', String(streamId)), owner.profileId);
  if (error) return unavailable();
  return { status: 200, body: { ok: true } };
}

module.exports = { list, add, remove, clean, MAX };
