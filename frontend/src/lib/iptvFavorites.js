// Favoritos e "vistos agora" dos canais ao vivo. Os favoritos ficam na conta (valem em todos os
// aparelhos) com cópia no aparelho: marcar funciona na hora, mesmo sem rede, e é enviado depois.
// Este arquivo é igual no celular, nas TVs e no site.
const MAX_RECENT = 20;

const slim = (c) => ({ stream_id: c.stream_id, name: c.name, stream_icon: c.stream_icon || '' });
const same = (a, b) => String(a) === String(b);

function apply(list, pending) {
  let out = list.filter(c => { const p = pending[c.stream_id]; return !p || p.op !== 'del'; });
  Object.keys(pending).forEach(id => {
    const p = pending[id];
    if (p.op === 'add' && !out.some(c => same(c.stream_id, id))) out = out.concat([p.ch]);
  });
  return out;
}

export function createIptvFavorites({ api, base, storage, profile, legacyKey }) {
  let queue = Promise.resolve();
  const lock = (fn) => { const run = queue.then(fn, fn); queue = run.catch(() => {}); return run; };
  let seq = 0;
  const stamp = () => `${Date.now()}-${++seq}`;

  const who = async () => { try { return (await profile()) || null; } catch { return null; } };
  const keyOf = (p) => `iptv_favs_v2:${(p && p.id) || ''}`;
  const recentKey = (p) => `iptv_recent:${(p && p.id) || ''}`;
  const parse = (raw, fallback) => { try { return JSON.parse(raw) || fallback; } catch { return fallback; } };

  async function read(p) {
    const raw = await storage.get(keyOf(p));
    if (raw) { const s = parse(raw, {}); return { list: s.list || [], pending: s.pending || {} }; }
    const state = { list: [], pending: {} };
    // favoritos antigos, guardados só no aparelho, sobem para a conta (nunca para um perfil infantil)
    if (!(p && p.is_kids)) {
      const old = parse(await storage.get(legacyKey), []);
      if (Array.isArray(old) && old.length) {
        old.forEach(c => { state.list.push(slim(c)); state.pending[c.stream_id] = { op: 'add', ch: slim(c), n: stamp() }; });
        await write(p, state);
        await storage.remove(legacyKey);
      }
    }
    return state;
  }
  const write = (p, state) => storage.set(keyOf(p), JSON.stringify(state));

  const load = async () => { const p = await who(); return lock(async () => (await read(p)).list); };

  async function push(p) {
    const snap = await lock(() => read(p));
    const ids = Object.keys(snap.pending);
    const adds = ids.filter(id => snap.pending[id].op === 'add');
    const done = [];
    const query = p && p.id ? { profile_id: p.id } : {};
    // pedido recusado (canal inválido, lista cheia) não adianta repetir
    const refused = (e) => [400, 409].indexOf(e && e.response && e.response.status) >= 0;
    try {
      if (adds.length) {
        try { await api.post(`${base}/favorites`, { ...query, channels: adds.map(id => snap.pending[id].ch) }); }
        catch (e) { if (!refused(e)) throw e; }
        done.push(...adds);
      }
      for (const id of ids.filter(i => snap.pending[i].op === 'del')) {
        try { await api.delete(`${base}/favorites/${id}`, { params: query }); }
        catch (e) { if (!refused(e)) throw e; }
        done.push(id);
      }
      const { data } = await api.get(`${base}/favorites`, { params: query });
      if (!Array.isArray(data)) throw new Error('resposta inesperada');
      return lock(async () => {
        const now = await read(p);
        done.forEach(id => { if (now.pending[id] && now.pending[id].n === snap.pending[id].n) delete now.pending[id]; });
        now.list = apply(data.map(slim), now.pending);
        await write(p, now);
        return now.list;
      });
    } catch {
      return (await lock(() => read(p))).list; // sem rede: fica o que está no aparelho
    }
  }

  let syncing = null;
  function sync() {
    // um envio por vez: dois ao mesmo tempo poderiam desfazer a marcação mais nova
    const next = (syncing || Promise.resolve()).then(async () => push(await who()));
    syncing = next.catch(() => {});
    return next;
  }

  async function toggle(channel) {
    const p = await who();
    const result = await lock(async () => {
      const s = await read(p);
      const added = !s.list.some(c => same(c.stream_id, channel.stream_id));
      s.pending[channel.stream_id] = added ? { op: 'add', ch: slim(channel), n: stamp() } : { op: 'del', n: stamp() };
      s.list = added ? s.list.concat([slim(channel)]) : s.list.filter(c => !same(c.stream_id, channel.stream_id));
      await write(p, s);
      return { list: s.list, added };
    });
    return { ...result, synced: sync() };
  }

  const recent = async () => parse(await storage.get(recentKey(await who())), []);
  async function addRecent(channel) {
    if (!channel || channel.stream_id == null) return [];
    const p = await who();
    return lock(async () => {
      const list = parse(await storage.get(recentKey(p)), []);
      const next = [slim(channel)].concat(list.filter(c => !same(c.stream_id, channel.stream_id))).slice(0, MAX_RECENT);
      await storage.set(recentKey(p), JSON.stringify(next));
      return next;
    });
  }

  return { load, sync, toggle, recent, addRecent };
}

export const isFavorite = (list, id) => list.some(c => same(c.stream_id, id));
