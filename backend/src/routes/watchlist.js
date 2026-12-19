const router = require('express').Router();
const { supabase } = require('../services/supabase');
const { authMiddleware } = require('../middleware/auth');
const iptvList = require('../services/iptvWatchlist');

router.use(authMiddleware);

router.get('/', async (req, res) => {
  try {
    const profileId = req.query.profile_id || req.headers['x-profile-id'] || null;

    let query = supabase
      .from('watchlist')
      .select('*')
      .eq('user_id', req.user.id)
      .order('added_at', { ascending: false });

    query = profileId ? query.eq('profile_id', profileId) : query.is('profile_id', null);

    // com fornecedor próprio a lista é só a dele (o catálogo do FlixHome sai de cena)
    const [{ data: ownItems, error }, fromIptv] = await Promise.all([query, iptvList.list(req, profileId)]);

    if (error) throw error;
    const items = (await iptvList.onlyProvider(req.user.id)) ? [] : (ownItems || []);
    if (items.length === 0) return res.json(fromIptv);

    const movieIds = items.filter(i => i.content_type === 'movie').map(i => i.content_id);
    const seriesIds = items.filter(i => i.content_type === 'series').map(i => i.content_id);

    // Lista grande (centenas de títulos): um único .in() estoura o tamanho do endereço e a busca
    // inteira falha, deixando tudo "Sem título". Busca em lotes.
    const fetchIn = async (table, cols, ids) => {
      const out = { data: [], error: null };
      for (let i = 0; i < ids.length; i += 80) {
        const r = await supabase.from(table).select(cols).in('id', ids.slice(i, i + 80));
        if (r.error) out.error = r.error; else out.data.push(...(r.data || []));
      }
      return out;
    };
    const [moviesRes, seriesRes] = await Promise.all([
      fetchIn('movies', 'id, title, poster_url, year', movieIds),
      fetchIn('series', 'id, title, poster_url, year_start', seriesIds),
    ]);

    const moviesMap = Object.fromEntries((moviesRes.data || []).map(m => [m.id, m]));
    const seriesMap = Object.fromEntries((seriesRes.data || []).map(s => [s.id, s]));

    // título apagado do catálogo: não há o que mostrar (aparecia "Sem título" e sem cartaz).
    // Só limpa quando as duas buscas deram certo, para um erro passageiro não apagar a lista.
    const lookupOk = !moviesRes.error && !seriesRes.error;
    const metaOf = (item) => (item.content_type === 'movie' ? moviesMap[item.content_id] : seriesMap[item.content_id]);
    // se NENHUM título foi encontrado algo está errado na busca, não na lista: não apaga nada
    const found = items.some(metaOf);
    const orphans = lookupOk && found ? items.filter(i => !metaOf(i)) : [];
    if (orphans.length) {
      (async () => { const ids = orphans.map(o => o.id); for (let i = 0; i < ids.length; i += 80) await supabase.from('watchlist').delete().in('id', ids.slice(i, i + 80)); })().catch(() => {});
    }

    const enriched = items.filter(i => !lookupOk || !found || metaOf(i)).map(item => {
      const meta = metaOf(item);
      // `id` continua sendo o ID do conteúdo (as TVs navegam com ele), e o ID
      // da linha da lista vai em `watchlist_id` — antes o spread do meta
      // sobrescrevia o id da linha com o do filme, e o DELETE não apagava nada.
      return { ...item, ...(meta || {}), id: item.content_id, watchlist_id: item.id };
    });

    res.json([...enriched, ...fromIptv].sort((a, b) => String(b.added_at || '').localeCompare(String(a.added_at || ''))));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/', async (req, res) => {
  const { content_type, content_id, profile_id } = req.body;
  if (!content_type || !content_id) {
    return res.status(400).json({ error: 'content_type e content_id são obrigatórios' });
  }

  try {
    if (iptvList.isIptvId(content_id)) {
      const { status, body } = await iptvList.add(req.user.id, req.body, req.headers['x-active-profile']);
      return res.status(status).json(body);
    }

    let findQ = supabase
      .from('watchlist')
      .select('id')
      .eq('user_id', req.user.id)
      .eq('content_id', content_id);
    findQ = profile_id ? findQ.eq('profile_id', profile_id) : findQ.is('profile_id', null);

    const { data: existing } = await findQ.single();

    if (existing) return res.status(409).json({ error: 'Já está na lista' });

    const { data, error } = await supabase
      .from('watchlist')
      .insert({ user_id: req.user.id, content_type, content_id, profile_id: profile_id || null })
      .select()
      .single();

    if (error) throw error;
    res.status(201).json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    if (await iptvList.remove(req.user.id, req.params.id, req.query.profile_id || req.headers['x-profile-id'] || null)) {
      return res.json({ success: true });
    }
    // 1) Tenta pelo ID da linha da lista
    const { data: byRow, error } = await supabase
      .from('watchlist')
      .delete()
      .eq('id', req.params.id)
      .eq('user_id', req.user.id)
      .select('id');
    if (error) throw error;

    // 2) Compatibilidade com apps antigos que mandam o ID do conteúdo
    if (!byRow || byRow.length === 0) {
      const profileId = req.query.profile_id || req.headers['x-profile-id'] || null;
      let q = supabase
        .from('watchlist')
        .delete()
        .eq('content_id', req.params.id)
        .eq('user_id', req.user.id);
      if (profileId) q = q.eq('profile_id', profileId);
      const { error: err2 } = await q;
      if (err2) throw err2;
    }

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
