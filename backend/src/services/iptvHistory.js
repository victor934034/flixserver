// "Continuar assistindo" do IPTV: guarda o ponto onde a pessoa parou em filmes e episódios do IPTV
// e entrega no mesmo formato da lista de histórico do FlixHome.
const { supabase } = require('./supabase');

const REF = /^(m:\d+|s:\d+:\d+x\d+|o:[0-9a-f-]{36}:\d+x\d+)$/i;
const UUID = /^[0-9a-f-]{36}$/i;
const int = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : 0);
const text = (v, max = 200) => (v == null || v === '' ? null : String(v).slice(0, max));

function cleanEntry(b) {
  const ref = String(b?.ref || '');
  if (!REF.test(ref)) return null;
  const kind = ref.startsWith('m:') ? 'movie' : 'episode';
  const [, a, se] = ref.split(':');
  const m = /^(\d+)x(\d+)$/.exec(se || '');
  return {
    ref, kind,
    vod_kind: kind === 'movie' ? 'movies' : (ref.startsWith('s:') ? 'series' : null),
    vod_id: ref.startsWith('o:') ? null : a,
    our_series_id: ref.startsWith('o:') && UUID.test(a) ? a : null,
    season_number: m ? Number(m[1]) : null,
    episode_number: m ? Number(m[2]) : null,
    title: text(b.title), episode_title: text(b.episode_title),
    poster_url: /^https?:\/\//i.test(b.poster_url || '') ? String(b.poster_url).slice(0, 500) : null,
  };
}

const scope = (q, profileId) => (profileId && UUID.test(profileId) ? q.eq('profile_id', profileId) : q.is('profile_id', null));

async function saveProgress(userId, body, provider = '') {
  const entry = cleanEntry(body);
  if (!entry) { const e = new Error('ref inválido'); e.status = 400; throw e; }
  const profileId = UUID.test(body.profile_id || '') ? body.profile_id : null;
  const progress = int(body.progress), duration = int(body.duration);
  const completed = duration > 0 && progress / duration >= 0.9;
  const row = { ...entry, provider, user_id: userId, profile_id: profileId, progress, duration, completed, last_watched: new Date().toISOString() };
  const { data: found, error } = await scope(supabase.from('iptv_history').select('id').eq('user_id', userId).eq('provider', provider).eq('ref', entry.ref), profileId).maybeSingle();
  if (error) throw error;
  if (found) {
    const { user_id, profile_id, ref, kind, ...changes } = row;
    for (const k of Object.keys(changes)) if (changes[k] == null) delete changes[k]; // não apaga título/capa já guardados
    const { error: e } = await supabase.from('iptv_history').update(changes).eq('id', found.id);
    if (e) throw e;
  } else {
    const { error: e } = await supabase.from('iptv_history').insert(row);
    if (e && e.code !== '23505') throw e;
  }
  return { ok: true, completed };
}

// Pontos já salvos (para retomar e marcar o que foi visto). Filtra por título do IPTV ou por série nossa.
async function listProgress(userId, { profileId, vodId, ourSeriesId, provider = '' } = {}) {
  let q = scope(supabase.from('iptv_history').select('ref, progress, duration, completed, last_watched').eq('user_id', userId).eq('provider', provider), profileId);
  if (vodId && /^\d+$/.test(vodId)) q = q.eq('vod_id', vodId);
  else if (ourSeriesId && UUID.test(ourSeriesId)) q = q.eq('our_series_id', ourSeriesId);
  else return [];
  const { data, error } = await q.order('last_watched', { ascending: false }).limit(1000);
  if (error) throw error;
  return data || [];
}

// Linhas no formato do /history. Uma por série (a mais recente); filmes e séries juntos.
async function asHistory(userId, profileId, limit = 50, provider = '') {
  const { data, error } = await scope(supabase.from('iptv_history').select('*').eq('user_id', userId).eq('provider', provider), profileId)
    .order('last_watched', { ascending: false }).limit(300);
  if (error) throw error;
  const seen = new Set(), out = [];
  for (const r of data || []) {
    const key = r.kind === 'movie' ? r.ref : `s|${r.our_series_id || r.vod_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: r.id, content_type: r.kind, content_id: r.ref,
      title: r.title, poster_url: r.poster_url, episode_title: r.episode_title,
      season_number: r.season_number, episode_number: r.episode_number,
      series_id: r.our_series_id || null,
      progress: r.progress, duration: r.duration, completed: r.completed, last_watched: r.last_watched,
      iptv: true, iptv_kind: r.vod_kind, iptv_id: r.vod_id, iptv_ref: r.ref,
    });
    if (out.length >= limit) break;
  }
  return out;
}

// Tira do "Continuar assistindo" (só o que está pela metade; em série vale para a série toda)
async function removeFromContinue(userId, id) {
  const { data: row } = await supabase.from('iptv_history').select('*').eq('id', id).eq('user_id', userId).maybeSingle();
  if (!row) return false;
  let q = scope(supabase.from('iptv_history').delete().eq('user_id', userId), row.profile_id).eq('completed', false);
  q = q.eq('provider', row.provider || '');
  if (row.kind === 'movie') q = q.eq('ref', row.ref);
  else q = row.our_series_id ? q.eq('our_series_id', row.our_series_id) : q.eq('vod_kind', 'series').eq('vod_id', row.vod_id);
  const { error } = await q;
  if (error) throw error;
  return true;
}

module.exports = { saveProgress, listProgress, asHistory, removeFromContinue, cleanEntry };
