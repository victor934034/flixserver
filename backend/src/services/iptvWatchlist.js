// Minha Lista com títulos do IPTV (não existem nas nossas tabelas). Na lista eles aparecem junto dos
// outros; o identificador do conteúdo é "iptv-<número do título>". Cada fornecedor tem a sua.
const { supabase } = require('./supabase');
const external = require('./iptvExternal');

const UUID = /^[0-9a-f-]{36}$/i;
const ID = /^iptv-(\d+)$/;
const isIptvId = (v) => ID.test(String(v || ''));
const profileOf = (v) => (UUID.test(String(v || '')) ? String(v) : null);
const scope = (q, profileId) => (profileOf(profileId) ? q.eq('profile_id', profileId) : q.is('profile_id', null));
const onlyProvider = async (userId) => !!(await external.getExternal(userId));

const shape = (r) => ({
  id: r.vod_id, content_id: `iptv-${r.vod_id}`, content_type: r.content_type, type: r.content_type,
  kind: r.content_type === 'series' ? 'series' : 'movies', iptv: true,
  title: r.title, poster_url: r.poster_url, year: r.year, year_start: r.year,
  profile_id: r.profile_id, added_at: r.added_at, watchlist_id: r.id,
});

// sem a tabela (SQL ainda não rodado) a lista de sempre continua funcionando
async function list(req, profileId) {
  const provider = await external.providerOf(req.user.id);
  const { data, error } = await scope(supabase.from('iptv_watchlist').select('*').eq('user_id', req.user.id).eq('provider', provider), profileId)
    .order('added_at', { ascending: false }).limit(500);
  if (error || !data) return [];
  const kids = provider && await external.isKidsProfile(req.user.id, req.headers['x-active-profile'] || profileId);
  // no perfil infantil só entrou o que ele mesmo pôde ver
  return data.filter(r => !kids || r.kids_ok).map(shape);
}

function clean(body) {
  const vod = ID.exec(String(body.content_id))?.[1];
  if (!vod || !['movie', 'series'].includes(body.content_type)) return null;
  const year = Number(body.year);
  return {
    vod_id: vod, content_type: body.content_type, title: String(body.title || '').slice(0, 200) || 'Título',
    poster_url: /^https?:\/\//i.test(body.poster_url || '') ? String(body.poster_url).slice(0, 500) : null,
    year: Number.isInteger(year) && year > 1800 && year < 2200 ? year : null,
    profile_id: profileOf(body.profile_id),
  };
}

async function add(userId, body, activeProfile) {
  const row = clean(body);
  if (!row) return { status: 400, body: { error: 'Título inválido' } };
  const provider = await external.providerOf(userId);
  const kids_ok = await external.isKidsProfile(userId, activeProfile || row.profile_id);
  const { data, error } = await supabase.from('iptv_watchlist')
    .insert({ ...row, user_id: userId, provider, kids_ok }).select().single();
  if (error?.code === '23505') return { status: 409, body: { error: 'Já está na lista' } };
  if (error) return { status: 500, body: { error: 'Não foi possível salvar na sua lista agora.' } };
  return { status: 201, body: { ...data, content_id: `iptv-${data.vod_id}` } };
}

// remove pelo número da linha ou pelo identificador "iptv-<n>"; false = não era do IPTV
async function remove(userId, id, profileId) {
  if (isIptvId(id)) {
    let q = supabase.from('iptv_watchlist').delete().eq('user_id', userId).eq('vod_id', ID.exec(id)[1]).eq('provider', await external.providerOf(userId));
    if (profileOf(profileId)) q = q.eq('profile_id', profileId);
    const { error } = await q;
    if (error) throw error;
    return true;
  }
  if (!UUID.test(id)) return false;
  const { data, error } = await supabase.from('iptv_watchlist').delete().eq('user_id', userId).eq('id', id).select('id');
  return !error && !!data?.length;
}

module.exports = { list, add, remove, isIptvId, onlyProvider, clean };
