// IPTV de outro fornecedor: a pessoa usa o próprio usuário e senha (e o servidor, se o dela
// precisar). Vale para os canais ao vivo, em todos os aparelhos da conta.
const crypto = require('crypto');
const axios = require('axios');
const { supabase } = require('./supabase');
const { getCredential } = require('./iptvAccess');
const { safeOptions } = require('./safeHttp');

const ourServers = () => (process.env.IPTV_SERVER_URL || '').split(',').map(u => u.trim().replace(/\/+$/, '')).filter(Boolean);
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

const key = () => crypto.createHash('sha256').update(`iptv-external|${process.env.JWT_SECRET}`).digest();
function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map(b => b.toString('base64url')).join('.');
}
function decrypt(value) {
  const [iv, tag, data] = String(value).split('.').map(p => Buffer.from(p, 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString('utf8');
}

// Aceita "dominio.com:8080", "http://dominio.com" ou o link M3U inteiro (get.php?username=..&password=..)
function parseInput({ server_url, username, password } = {}) {
  let server = String(server_url || '').trim();
  let user = String(username || '').trim();
  let pass = String(password || '').trim();
  if (server) {
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(server)) server = `http://${server}`;
    let url;
    try { url = new URL(server); } catch { throw fail('Endereço do servidor inválido.'); }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw fail('Endereço do servidor inválido.');
    user = user || url.searchParams.get('username') || '';
    pass = pass || url.searchParams.get('password') || '';
    const path = url.pathname.replace(/\/(get|player_api|xmltv)\.php$/i, '').replace(/\/+$/, '');
    server = `${url.protocol}//${url.host}${path}`;
  }
  if (!user || !pass) throw fail('Digite o usuário e a senha.');
  if (server.length > 300 || user.length > 100 || pass.length > 100) throw fail('Dados longos demais.');
  return { server_url: server || null, username: user, password: pass };
}

// opções de rede: o servidor digitado pela pessoa passa pela proteção; os nossos não precisam
const netOptions = (server) => (ourServers().includes(server) ? {} : safeOptions(server));

async function testLogin({ server_url, username, password }, http = axios) {
  const list = server_url ? [server_url] : ourServers();
  let reached = false;
  for (const server of list) {
    try {
      const { data } = await http.get(`${server}/player_api.php`, {
        params: { username, password }, timeout: 12000, maxContentLength: 1024 * 1024, ...netOptions(server),
      });
      reached = true;
      const info = data?.user_info;
      if (info && String(info.auth) === '1') {
        if (info.status && !/^active$/i.test(info.status)) throw fail('Esse acesso está vencido ou bloqueado no seu fornecedor.');
        return true;
      }
    } catch (e) {
      if (e.status) throw e;
      if (e.code === 'EBLOCKED') throw fail('Esse endereço de servidor não é permitido.');
      if (e.response) reached = true;
    }
  }
  if (!reached) throw fail(server_url ? 'Não consegui falar com esse servidor. Confira o endereço.' : 'Não consegui conferir agora. Tente de novo.');
  throw fail(server_url ? 'Usuário ou senha não aceitos por esse servidor.' : 'Usuário ou senha não aceitos. Se o seu fornecedor tem um servidor próprio, digite o endereço.');
}

// o catálogo inteiro consulta isto a cada pedido: guarda por pouco tempo
const cache = new Map();
const CACHE_MS = 30000;
async function getExternal(userId) {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await readExternal(userId);
  if (cache.size > 5000) cache.clear();
  cache.set(userId, { at: Date.now(), value });
  return value;
}

// identifica o fornecedor (separa o "Continuar assistindo" de cada um)
const providerKey = (ext) => (ext ? crypto.createHash('sha1').update(`${ext.server_url || ''}|${ext.username}`).digest('hex').slice(0, 16) : '');
const providerOf = async (userId) => providerKey(await getExternal(userId));

async function readExternal(userId) {
  const { data, error } = await supabase.from('iptv_external').select('server_url, username, password').eq('user_id', userId).maybeSingle();
  if (error || !data) return null; // sem a tabela (SQL ainda não rodado) o recurso só fica desligado
  try { return { server_url: data.server_url, username: data.username, password: decrypt(data.password) }; }
  catch { return null; }
}

// Credencial dos canais ao vivo: a do outro fornecedor, se a pessoa cadastrou; senão a nossa.
async function getLiveCredential(userId) {
  const ext = await getExternal(userId);
  if (!ext) {
    const own = await getCredential(userId);
    return own ? { ...own, external: false, provider: '', servers: ourServers() } : own;
  }
  return {
    external: true, active: true, expires_at: null, provider: providerKey(ext),
    xc_username: ext.username, xc_password: ext.password,
    server_url: ext.server_url, servers: ext.server_url ? [ext.server_url] : ourServers(),
  };
}

// Perfil infantil no fornecedor próprio: o painel não informa idade, então só entra o que está
// em categoria infantil. Os aplicativos dizem o perfil no cabeçalho X-Active-Profile.
const kidsCache = new Map();
async function isKidsProfile(userId, profileId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(profileId || ''))) return false;
  const key = `${userId}|${profileId}`;
  const hit = kidsCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const { data, error } = await supabase.from('profiles').select('is_kids').eq('id', profileId).eq('user_id', userId).maybeSingle();
  if (error) return true; // na dúvida, filtra
  if (kidsCache.size > 5000) kidsCache.clear();
  kidsCache.set(key, { at: Date.now(), value: !!data?.is_kids });
  return !!data?.is_kids;
}
async function forProfile(cred, req) {
  if (!cred?.external) return cred;
  const kids = await isKidsProfile(req.user.id, req.headers['x-active-profile'] || req.query?.profile_id);
  return kids ? { ...cred, kids: true } : cred;
}

const KIDS_WORDS = /\b(infantil|infantis|kids?|criancas?|desenhos?|animacao|animation|familia|family|disney)\b/;
const GROWN_WORDS = /\b(terror|horror|crime|policial|suspense|thriller|guerra|war|adultos?|adult|animes?|erotico)\b/;
function kidSafe(text) {
  const t = String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ');
  return KIDS_WORDS.test(t) && !GROWN_WORDS.test(t);
}

// De qual servidor vêm os números dos títulos: só quem usa o mesmo abre o mesmo filme
async function catalogSource(userId) {
  const server = (await getExternal(userId))?.server_url;
  return server ? crypto.createHash('sha1').update(server.toLowerCase()).digest('hex').slice(0, 16) : 'flixhome';
}

async function saveExternal(userId, body) {
  const input = parseInput(body);
  await testLogin(input);
  const { error } = await supabase.from('iptv_external').upsert({
    user_id: userId, server_url: input.server_url, username: input.username,
    password: encrypt(input.password), updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id' });
  if (error) throw fail('Não foi possível salvar agora.', 500);
  cache.delete(userId);
  return { server_url: input.server_url, username: input.username };
}

async function removeExternal(userId) {
  const { error } = await supabase.from('iptv_external').delete().eq('user_id', userId);
  if (error) throw fail('Não foi possível remover agora.', 500);
  cache.delete(userId);
}

module.exports = { catalogSource, forProfile, kidSafe, isKidsProfile, providerKey, providerOf, parseInput, testLogin, encrypt, decrypt, netOptions, getExternal, getLiveCredential, saveExternal, removeExternal };
