const router = require('express').Router();
const { supabase } = require('../services/supabase');
const { authMiddleware } = require('../middleware/auth');
const { removeFromContinue } = require('../services/continueWatching');
const iptvHistory = require('../services/iptvHistory');
const { providerOf } = require('../services/iptvExternal');

router.use(authMiddleware);

// Apps novos pedem ?iptv=1 e recebem também o que viram do IPTV (os antigos não sabem abrir esses itens)
async function withIptv(req, profileId, rows) {
  if (req.query.iptv !== '1') return rows;
  try {
    const extra = await iptvHistory.asHistory(req.user.id, profileId);
    return [...rows, ...extra].sort((a, b) => new Date(b.last_watched) - new Date(a.last_watched)).slice(0, 50);
  } catch (e) {
    console.error('[history] iptv:', e.message); // tabela ainda não criada: segue só com os nossos
    return rows;
  }
}

router.get('/', async (req, res) => {
  try {
    const profileId = req.query.profile_id || req.headers['x-profile-id'] || null;

    // fornecedor próprio: só o que foi visto no catálogo dele
    const provider = await providerOf(req.user.id).catch(() => '');
    if (provider) {
      if (req.query.iptv !== '1') return res.json([]);
      return res.json(await iptvHistory.asHistory(req.user.id, profileId, 50, provider));
    }

    let query = supabase
      .from('watch_history')
      .select('*')
      .eq('user_id', req.user.id)
      .order('last_watched', { ascending: false })
      .limit(50);

    // Página da série: precisa de todos os episódios já abertos, não só dos 50 mais recentes
    const onlySeries = req.query.series_id || null;
    if (onlySeries) {
      const { data: eps, error: epsError } = await supabase
        .from('episodes').select('id, season_number').eq('series_id', onlySeries).range(0, 999);
      if (epsError) throw epsError;
      const ids = (eps || []).map(e => e.id);
      if (ids.length === 0) return res.json([]);
      let mine = supabase.from('watch_history')
        .select('id, content_type, content_id, series_id, progress, duration, completed, last_watched')
        .eq('user_id', req.user.id);
      mine = profileId ? mine.eq('profile_id', profileId) : mine.is('profile_id', null);
      // Filtra pelas séries aqui: mil ids na URL estourariam o limite do banco
      const { data: rows, error: rowsError } = await mine.eq('content_type', 'episode')
        .order('last_watched', { ascending: false }).limit(1000);
      if (rowsError) throw rowsError;
      const seasonOf = new Map(eps.map(e => [String(e.id), e.season_number]));
      return res.json((rows || [])
        .filter(r => seasonOf.has(String(r.content_id)))
        .map(r => ({ ...r, episode_id: r.content_id, series_id: onlySeries, season_number: seasonOf.get(String(r.content_id)) })));
    }

    // Sem isso, quando profileId não vem, a query retorna o histórico de TODOS os
    // perfis da conta misturado (inclusive teria mostrado o de outro perfil).
    query = profileId ? query.eq('profile_id', profileId) : query.is('profile_id', null);

    const { data: items, error } = await query;

    if (error) throw error;
    if (!items || items.length === 0) return res.json(await withIptv(req, profileId, []));

    const movieIds = items.filter(i => i.content_type === 'movie').map(i => i.content_id);
    const episodeIds = items.filter(i => i.content_type === 'episode').map(i => i.content_id);

    const [moviesRes, episodesRes] = await Promise.all([
      movieIds.length > 0
        ? supabase.from('movies').select('id, title, poster_url, year').in('id', movieIds)
        : { data: [] },
      episodeIds.length > 0
        ? supabase.from('episodes').select('id, title, thumbnail_url, season_number, episode_number, series_id').in('id', episodeIds)
        : { data: [] },
    ]);

    const moviesMap = Object.fromEntries((moviesRes.data || []).map(m => [m.id, m]));
    const episodesMap = Object.fromEntries((episodesRes.data || []).map(e => [e.id, e]));

    // Fetch series info for episodes
    const seriesIds = [...new Set(
      (episodesRes.data || []).map(e => e.series_id).filter(Boolean)
    )];
    let seriesMap = {};
    if (seriesIds.length > 0) {
      const { data: seriesData } = await supabase
        .from('series')
        .select('id, title, poster_url')
        .in('id', seriesIds);
      seriesMap = Object.fromEntries((seriesData || []).map(s => [s.id, s]));
    }

    const enriched = items.map(item => {
      if (item.content_type === 'movie') {
        const meta = moviesMap[item.content_id] || {};
        return { ...item, title: meta.title, poster_url: meta.poster_url };
      }
      const ep = episodesMap[item.content_id] || {};
      const serie = seriesMap[ep.series_id] || {};
      return {
        ...item,
        title: serie.title,
        poster_url: serie.poster_url,
        episode_title: ep.title,
        season_number: ep.season_number,
        episode_number: ep.episode_number,
        series_id: ep.series_id || item.series_id,
      };
    });

    res.json(await withIptv(req, profileId, enriched));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/history/:id — tira o título do "Continuar assistindo".
// Apaga só o que está pela metade; o que já foi concluído continua no histórico.
// Em série, vale para todos os episódios dela (senão outro episódio pela metade voltaria).
router.delete('/:id', async (req, res) => {
  try {
    const { data: row } = await supabase.from('watch_history')
      .select('id, content_type, content_id, series_id, profile_id')
      .eq('id', req.params.id).eq('user_id', req.user.id).single();
    if (!row) {
      if (await iptvHistory.removeFromContinue(req.user.id, req.params.id).catch(() => false)) return res.json({ ok: true });
      return res.status(404).json({ error: 'Item não encontrado' });
    }

    let type = 'movie', id = row.content_id;
    if (row.content_type === 'episode') {
      const { data: ep } = await supabase.from('episodes').select('series_id').eq('id', row.content_id).single();
      const seriesId = ep?.series_id || row.series_id;
      if (seriesId) { type = 'series'; id = seriesId; }
    }
    await removeFromContinue(supabase, { userId: req.user.id, profileId: row.profile_id, type, id });

    res.json({ ok: true });
  } catch (err) {
    console.error('[history] DELETE error:', err.message);
    res.status(500).json({ error: 'Não foi possível remover.' });
  }
});

router.post('/', async (req, res) => {
  const { content_type, content_id, episode_id, series_id, progress, duration, profile_id, only_if_new } = req.body;
  if (!content_type || !content_id) {
    return res.status(400).json({ error: 'content_type e content_id são obrigatórios' });
  }

  try {
    const completed = duration > 0 ? progress / duration >= 0.9 : false;

    let findQ = supabase
      .from('watch_history')
      .select('id')
      .eq('user_id', req.user.id)
      .eq('content_id', content_id);
    // .eq(col, null) NÃO funciona no PostgREST (nunca casa com linhas NULL) —
    // precisa ser .is(). Sem isso, filme (episode_id sempre null) nunca achava
    // o registro existente e toda atualização virava tentativa de inserir de novo.
    findQ = episode_id ? findQ.eq('episode_id', episode_id) : findQ.is('episode_id', null);
    // Sem isso (quando profile_id não vem), a busca ignorava profile_id por completo
    // e podia achar/atualizar a linha de OUTRO perfil da mesma conta.
    findQ = profile_id ? findQ.eq('profile_id', profile_id) : findQ.is('profile_id', null);

    const { data: existing } = await findQ.single();

    let result;
    if (existing && only_if_new) {
      // Troca de episódio: leva a série para o topo do Continuar sem apagar o que já foi visto
      const { data, error } = await supabase
        .from('watch_history')
        .update({ last_watched: new Date().toISOString() })
        .eq('id', existing.id)
        .select()
        .single();
      if (error) throw error;
      result = data;
    } else if (existing) {
      const { data, error } = await supabase
        .from('watch_history')
        .update({ progress, duration, completed, last_watched: new Date().toISOString() })
        .eq('id', existing.id)
        .select()
        .single();
      if (error) throw error;
      result = data;
    } else {
      const { data, error } = await supabase
        .from('watch_history')
        .insert({ user_id: req.user.id, content_type, content_id, episode_id, series_id, progress, duration, completed, profile_id: profile_id || null })
        .select()
        .single();
      if (error && error.code === '23505') {
        // Corrida rara: outra requisição inseriu entre o find e o insert acima —
        // ao invés de falhar, atualiza a linha que acabou de aparecer.
        let retryQ = supabase.from('watch_history').select('id')
          .eq('user_id', req.user.id).eq('content_id', content_id);
        retryQ = episode_id ? retryQ.eq('episode_id', episode_id) : retryQ.is('episode_id', null);
        retryQ = profile_id ? retryQ.eq('profile_id', profile_id) : retryQ.is('profile_id', null);
        const { data: justInserted } = await retryQ.single();
        if (justInserted) {
          const { data: updated, error: updErr } = await supabase
            .from('watch_history')
            .update({ progress, duration, completed, last_watched: new Date().toISOString() })
            .eq('id', justInserted.id)
            .select()
            .single();
          if (updErr) throw updErr;
          result = updated;
        } else {
          throw error;
        }
      } else if (error) {
        throw error;
      } else {
        result = data;
      }
    }

    res.json(result);
  } catch (err) {
    console.error('[history] POST error:', { body: req.body, message: err.message, code: err.code, details: err.details, hint: err.hint });
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
