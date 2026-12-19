const router = require('express').Router();
const { replaceMediaUrl } = require('../services/mediaLinks');
const { supabase, fetchAll } = require('../services/supabase');
const { adminMiddleware } = require('../middleware/admin');
const { sendPushToAll } = require('../services/notifications');
const { isExpired, planExpiry } = require('../services/iptvAccess');

router.use(adminMiddleware);
router.use('/audio-51', require('./audio51'));


// ---- helpers da lista de conteúdo (filmes/séries) ----
function applyContentFilter(query, f, kind) {
  if (f === 'featured') query = query.eq('is_featured', true);
  else if (f === 'banner') query = query.eq('in_banner', true);
  else if (f === 'hidden') query = query.eq('is_active', false);
  else if (f === 'no_poster') query = query.is('poster_url', null);
  else if (f === 'no_date') query = query.is('release_date', null);
  else if (f === 'recent') query = query.gte('created_at', new Date(Date.now() - 7 * 86400000).toISOString());
  else if (kind === 'movies' && f === 'no_video') query = query.is('file_dubbing', null).is('file_subtitled', null).is('file_cinema', null).is('file_4k', null);
  else if (kind === 'movies' && f === 'no_subtitle') query = query.is('subtitle_pt', null);
  return query;
}
function sortContent(query, sort) {
  if (sort === 'title') return query.order('title', { ascending: true });
  if (sort === 'release') return query.order('release_date', { ascending: false, nullsFirst: false });
  return query.order('created_at', { ascending: false });
}

// ---- STATS ----
router.get('/stats', async (req, res) => {
  try {
    const [movies, series, episodes, users] = await Promise.all([
      supabase.from('movies').select('id', { count: 'exact', head: true }).eq('is_active', true),
      supabase.from('series').select('id', { count: 'exact', head: true }).eq('is_active', true),
      supabase.from('episodes').select('id', { count: 'exact', head: true }).eq('is_active', true),
      supabase.from('users').select('id', { count: 'exact', head: true }),
    ]);

    const missingVideo = await supabase
      .from('movies')
      .select('id', { count: 'exact', head: true })
      .eq('is_active', true)
      // Só conta como "sem vídeo" se não tiver NENHUMA versão (antes um filme
      // só com versão Cinema/4K/cor/P&B aparecia como sem vídeo)
      .is('file_dubbing', null)
      .is('file_subtitled', null)
      .is('file_cinema', null)
      .is('file_4k', null)
      .is('file_color', null)
      .is('file_bw', null);

    const withCinema = await supabase
      .from('movies')
      .select('id', { count: 'exact', head: true })
      .eq('is_active', true)
      .not('file_cinema', 'is', null)
      .neq('file_cinema', '');

    res.json({
      movies_with_cinema: withCinema.count,
      movies: movies.count,
      series: series.count,
      episodes: episodes.count,
      users: users.count,
      movies_missing_video: missingVideo.count,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- SCAN BUCKET ----
router.get('/scan-bucket', async (req, res) => {
  try {
    const { listFiles } = require('../services/backblaze');
    const CDN = process.env.CDN_BASE_URL;

    // Lista todos os vídeos no bucket
    const b2Files = await listFiles();

    // Coleta todas as URLs já cadastradas no banco
    const [moviesRes, episodesRes] = await Promise.all([
      fetchAll(() => supabase.from('movies').select('file_dubbing, file_subtitled, file_cinema, file_4k, file_color, file_bw').order('id')),
      fetchAll(() => supabase.from('episodes').select('file_dubbing, file_subtitled, file_cinema, file_color, file_bw').order('id')),
    ]);

    if (moviesRes.error) console.warn('[scan-bucket] movies query error:', moviesRes.error.message);
    if (episodesRes.error) console.warn('[scan-bucket] episodes query error:', episodesRes.error.message);

    const registeredUrls = new Set();
    for (const m of moviesRes.data || []) {
      [m.file_dubbing, m.file_subtitled, m.file_cinema, m.file_4k, m.file_color, m.file_bw]
        .filter(Boolean).forEach(u => registeredUrls.add(u));
    }
    for (const e of episodesRes.data || []) {
      [e.file_dubbing, e.file_subtitled, e.file_cinema, e.file_color, e.file_bw]
        .filter(Boolean).forEach(u => registeredUrls.add(u));
    }

    // Filtra os arquivos que NÃO estão cadastrados
    const { extractInfo } = require('../../tmdb-bot');
    const newFiles = b2Files
      .filter(f => !registeredUrls.has(`${CDN}/${f.fileName}`))
      .map(f => {
        const info = extractInfo(f.fileName);
        return {
          fileName: f.fileName,
          cdnUrl: `${CDN}/${f.fileName}`,
          size: f.contentLength,
          detectedName: info.name,
          detectedType: info.type,
          detectedSeason: info.season,
          detectedEpisode: info.episode,
          version: detectVersionFromName(f.fileName),
        };
      });

    res.json({
      totalInBucket: b2Files.length,
      alreadyRegistered: b2Files.length - newFiles.length,
      newFiles,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Importa arquivos selecionados do bucket
router.post('/scan-bucket/import', async (req, res) => {
  const { files } = req.body; // [{ cdnUrl, version }]
  if (!Array.isArray(files) || files.length === 0) {
    return res.status(400).json({ error: 'files é obrigatório' });
  }
  try {
    const { processFiles } = require('../../tmdb-bot');
    const report = await processFiles(files.map(f => ({ url: f.cdnUrl, version: f.version || 'dubbing' })));

    // Conteudo detectado direto no bucket (fora do fluxo manual de "Importar")
    // tambem precisa notificar - antes so o /tmdb/import (busca manual) avisava.
    const { notifyImportReport } = require('../services/importNotify');
    notifyImportReport(supabase, report);

    res.json(report);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function detectVersionFromName(filename = '') {
  const lower = filename.toLowerCase();
  if (lower.includes('legendado') || lower.includes('sub') || lower.includes('leg')) return 'subtitled';
  if (lower.includes('cinema') || lower.includes('original')) return 'cinema';
  if (lower.includes('4k') || lower.includes('2160p')) return '4k';
  return 'dubbing';
}

// ---- MOVIES CRUD ----
router.get('/movies', async (req, res) => {
  try {
    const { page = 1, limit = 30, q, filter, sort } = req.query;
    const offset = (Number(page) - 1) * Number(limit);

    let query = supabase
      .from('movies')
      .select('*', { count: 'exact' })
      .range(offset, offset + Number(limit) - 1);

    if (q) query = /^\d+$/.test(q.trim()) ? query.or(`title.ilike.%${q}%,tmdb_id.eq.${q.trim()}`) : query.ilike('title', `%${q}%`);
    query = applyContentFilter(query, filter, 'movies');
    query = sortContent(query, sort);

    const { data, error, count } = await query;
    if (error) throw error;
    res.json({ data, total: count });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/movies', async (req, res) => {
  try {
    const { data, error } = await supabase.from('movies').insert(req.body).select().single();
    if (error) throw error;
    if (data.is_active && data.title) {
      sendPushToAll(supabase, `🎬 ${data.title}`, 'Novo filme adicionado!', { screen: 'filme', id: data.id }).catch(() => {});
    }
    res.status(201).json(data);
  } catch (err) {
    if (err.code === '23505' && err.message?.includes('movies_tmdb_id_key') && req.body.tmdb_id) {
      const { data: existing } = await supabase
        .from('movies').select('id, title').eq('tmdb_id', req.body.tmdb_id).single();
      return res.status(409).json({
        error: 'duplicate_tmdb',
        message: `"${existing?.title || 'Este filme'}" já está cadastrado.`,
        existingId: existing?.id,
      });
    }
    res.status(500).json({ error: err.message });
  }
});

router.put('/movies/:id', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('movies')
      .update({ ...req.body, updated_at: new Date().toISOString() })
      .eq('id', req.params.id)
      .select()
      .single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/movies/:id', async (req, res) => {
  try {
    const { error } = await supabase.from('movies').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- SERIES CRUD ----
router.get('/series', async (req, res) => {
  try {
    const { page = 1, limit = 30, q, filter, sort } = req.query;
    const offset = (Number(page) - 1) * Number(limit);

    let query = supabase
      .from('series')
      .select('*', { count: 'exact' })
      .range(offset, offset + Number(limit) - 1);

    if (q) query = /^\d+$/.test(q.trim()) ? query.or(`title.ilike.%${q}%,tmdb_id.eq.${q.trim()}`) : query.ilike('title', `%${q}%`);
    query = applyContentFilter(query, filter, 'series');
    query = sortContent(query, sort);

    const { data, error, count } = await query;
    if (error) throw error;
    res.json({ data, total: count });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/series', async (req, res) => {
  try {
    const { data, error } = await supabase.from('series').insert(req.body).select().single();
    if (error) throw error;
    if (data.is_active && data.title) {
      sendPushToAll(supabase, `📺 ${data.title}`, 'Nova série adicionada!', { screen: 'serie', id: data.id }).catch(() => {});
    }
    res.status(201).json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/series/:id', async (req, res) => {
  try {
    const { data, error } = await supabase.from('series').select('*').eq('id', req.params.id).single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/series/:id', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('series')
      .update({ ...req.body, updated_at: new Date().toISOString() })
      .eq('id', req.params.id)
      .select()
      .single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/series/:id', async (req, res) => {
  try {
    const { error } = await supabase.from('series').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- EPISODES CRUD ----
router.get('/series/:id/episodes', async (req, res) => {
  try {
    const { data, error } = await fetchAll(() => supabase
      .from('episodes')
      .select('*')
      .eq('series_id', req.params.id)
      .order('season_number')
      .order('episode_number'));
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/episodes', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('episodes')
      .upsert(req.body, { onConflict: 'series_id,season_number,episode_number', ignoreDuplicates: false })
      .select()
      .single();
    if (error) throw error;
    if (data.is_active && data.series_id) {
      const { data: serie } = await supabase.from('series').select('title').eq('id', data.series_id).single();
      const serieTitle = serie?.title || 'Série';
      const epLabel = data.season_number
        ? `T${data.season_number}E${String(data.episode_number).padStart(2, '0')}${data.title ? ` — ${data.title}` : ''} • Novo ep disponível`
        : `${data.title || 'Novo episódio'} • Novo ep disponível`;
      sendPushToAll(supabase, `📺 ${serieTitle}`, epLabel, { screen: 'serie', id: data.series_id }).catch(() => {});
    }
    res.status(201).json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Batch de episódios — insere vários e envia UMA notificação por série
router.post('/episodes/batch', async (req, res) => {
  const { episodes } = req.body;
  if (!Array.isArray(episodes) || episodes.length === 0) {
    return res.status(400).json({ error: 'episodes deve ser array não-vazio' });
  }
  try {
    const { data, error } = await supabase.from('episodes').insert(episodes).select();
    if (error) throw error;

    // Agrupa por série e envia uma push por série
    const bySeries = {};
    for (const ep of data || []) {
      if (!ep.series_id) continue;
      if (!bySeries[ep.series_id]) bySeries[ep.series_id] = [];
      bySeries[ep.series_id].push(ep);
    }
    for (const [seriesId, eps] of Object.entries(bySeries)) {
      const { data: serie } = await supabase.from('series').select('title').eq('id', seriesId).single();
      const serieTitle = serie?.title || 'Série';
      let body;
      if (eps.length === 1) {
        const ep = eps[0];
        body = ep.season_number
          ? `T${ep.season_number}E${String(ep.episode_number).padStart(2, '0')}${ep.title ? ` — ${ep.title}` : ''} • Novo ep disponível`
          : `${ep.title || 'Novo episódio'} • Novo ep disponível`;
      } else {
        body = `${eps.length} episódios foram adicionados`;
      }
      sendPushToAll(supabase, `📺 ${serieTitle}`, body, { screen: 'serie', id: seriesId }).catch(() => {});
    }

    res.status(201).json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/episodes/:id', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('episodes')
      .update(req.body)
      .eq('id', req.params.id)
      .select()
      .single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/episodes/:id', async (req, res) => {
  try {
    const { error } = await supabase.from('episodes').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- USUÁRIOS ----
router.get('/users', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('users')
      .select('id, email, name, plan, plan_expires_at, is_admin, created_at, push_token')
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/users/:id', async (req, res) => {
  const allowed = ['plan', 'plan_expires_at', 'is_admin', 'name', 'avatar_url'];
  const update = Object.fromEntries(
    Object.entries(req.body).filter(([k]) => allowed.includes(k))
  );
  try {
    const { data, error } = await supabase
      .from('users')
      .update(update)
      .eq('id', req.params.id)
      .select()
      .single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- CATEGORIAS ----
router.get('/categories', async (req, res) => {
  try {
    const { data, error } = await supabase.from('categories').select('*').order('order_index');
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/categories', async (req, res) => {
  try {
    const { data, error } = await supabase.from('categories').insert(req.body).select().single();
    if (error) throw error;
    res.status(201).json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/categories/:id', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('categories')
      .update(req.body)
      .eq('id', req.params.id)
      .select()
      .single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/categories/:id', async (req, res) => {
  try {
    const { error } = await supabase.from('categories').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- COLEÇÕES / CRONOLOGIA ----
router.get('/collections', async (req, res) => {
  try {
    const { data, error } = await supabase.from('collections').select('*').order('order_index');
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/collections', async (req, res) => {
  try {
    const { name, slug, description, cover_url, order_index, is_active, event_date, event_label, accent_color } = req.body;
    if (!name?.trim() || !slug?.trim()) {
      return res.status(400).json({ error: 'Nome e slug são obrigatórios' });
    }
    const { data, error } = await supabase
      .from('collections')
      .insert({
        name: name.trim(),
        slug: slug.trim(),
        description: description || null,
        cover_url: cover_url || null,
        order_index: order_index || 0,
        is_active: is_active !== false,
        event_date: event_date || null,
        event_label: event_label || null,
        accent_color: accent_color || null,
      })
      .select()
      .single();
    if (error) throw error;
    res.status(201).json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/collections/:id', async (req, res) => {
  try {
    const { name, slug, description, cover_url, order_index, is_active, event_date, event_label, accent_color } = req.body;
    const updates = {};
    if (name !== undefined) updates.name = name.trim();
    if (slug !== undefined) updates.slug = slug.trim();
    if (description !== undefined) updates.description = description;
    if (cover_url !== undefined) updates.cover_url = cover_url;
    if (order_index !== undefined) updates.order_index = order_index;
    if (is_active !== undefined) updates.is_active = is_active;
    // String vazia -> null (campo de data/texto opcional limpo no form)
    if (event_date !== undefined) updates.event_date = event_date || null;
    if (event_label !== undefined) updates.event_label = event_label || null;
    if (accent_color !== undefined) updates.accent_color = accent_color || null;

    const { data, error } = await supabase
      .from('collections')
      .update(updates)
      .eq('id', req.params.id)
      .select()
      .single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/collections/:id', async (req, res) => {
  try {
    const { error } = await supabase.from('collections').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/collections/:id/items', async (req, res) => {
  try {
    const { data: items, error } = await supabase
      .from('collection_items')
      .select('*')
      .eq('collection_id', req.params.id)
      .order('position');
    if (error) throw error;

    const movieIds = (items || []).filter(i => i.content_type === 'movie').map(i => i.content_id);
    const seriesIds = (items || []).filter(i => i.content_type === 'series').map(i => i.content_id);

    const [moviesRes, seriesRes] = await Promise.all([
      movieIds.length ? supabase.from('movies').select('id, title, poster_url, year').in('id', movieIds) : { data: [] },
      seriesIds.length ? supabase.from('series').select('id, title, poster_url, year_start').in('id', seriesIds) : { data: [] },
    ]);
    const moviesMap = Object.fromEntries((moviesRes.data || []).map(m => [m.id, m]));
    const seriesMap = Object.fromEntries((seriesRes.data || []).map(s => [s.id, s]));

    // item primeiro é espalhado por cima (não o contrário): filmes/séries também
    // têm campo "id" próprio, e ele não pode sobrescrever o id da linha de collection_items
    // (é esse id que os botões de mover/remover usam para identificar o item).
    const enriched = (items || []).map(item => ({
      ...(item.content_type === 'movie' ? moviesMap[item.content_id] : seriesMap[item.content_id]),
      ...item,
    }));
    res.json(enriched);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/collections/:id/items', async (req, res) => {
  try {
    const { content_type, content_id, position, note } = req.body;
    if (!['movie', 'series'].includes(content_type) || !content_id) {
      return res.status(400).json({ error: 'content_type e content_id são obrigatórios' });
    }
    const { data, error } = await supabase
      .from('collection_items')
      .insert({
        collection_id: req.params.id,
        content_type,
        content_id,
        position: position ?? 0,
        note: note || null,
      })
      .select()
      .single();
    if (error) throw error;
    res.status(201).json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/collections/:id/items/:itemId', async (req, res) => {
  try {
    const { position, note } = req.body;
    const updates = {};
    if (position !== undefined) updates.position = position;
    if (note !== undefined) updates.note = note;
    const { data, error } = await supabase
      .from('collection_items')
      .update(updates)
      .eq('id', req.params.itemId)
      .eq('collection_id', req.params.id)
      .select()
      .single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    console.error('[admin] PUT collection item error:', err);
    res.status(500).json({ error: err.message, details: err.details, hint: err.hint, code: err.code });
  }
});

router.delete('/collections/:id/items/:itemId', async (req, res) => {
  try {
    const { error } = await supabase
      .from('collection_items')
      .delete()
      .eq('id', req.params.itemId)
      .eq('collection_id', req.params.id);
    if (error) throw error;
    res.json({ success: true });
  } catch (err) {
    console.error('[admin] DELETE collection item error:', err);
    res.status(500).json({ error: err.message, details: err.details, hint: err.hint, code: err.code });
  }
});

// ---- LIKES STATS ----
// ---- ATIVIDADE (quem assistiu o que) ----
router.get('/insights', async (req, res) => {
  try {
    const { buildInsights } = require('../services/insights');
    const days = Math.min(365, Math.max(1, parseInt(req.query.days) || 30));
    res.set('Cache-Control', 'no-store');
    res.json(await buildInsights(supabase, days));
  } catch (e) {
    console.error('[admin] insights:', e.message);
    res.status(500).json({ error: e.message });
  }
});

router.get('/activity', async (req, res) => {
  try {
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 50;
    const offset = (page - 1) * limit;

    const { data: items, error, count } = await supabase
      .from('watch_history')
      .select('*', { count: 'exact' })
      .order('last_watched', { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;

    const userIds = [...new Set((items || []).map(i => i.user_id).filter(Boolean))];
    const movieIds = (items || []).filter(i => i.content_type === 'movie').map(i => i.content_id);
    const episodeIds = (items || []).filter(i => i.content_type === 'episode').map(i => i.content_id);

    const [usersRes, moviesRes, episodesRes] = await Promise.all([
      userIds.length ? supabase.from('users').select('id, name, email').in('id', userIds) : { data: [] },
      movieIds.length ? supabase.from('movies').select('id, title').in('id', movieIds) : { data: [] },
      episodeIds.length ? supabase.from('episodes').select('id, title, season_number, episode_number, series_id').in('id', episodeIds) : { data: [] },
    ]);
    const usersMap = Object.fromEntries((usersRes.data || []).map(u => [u.id, u]));
    const moviesMap = Object.fromEntries((moviesRes.data || []).map(m => [m.id, m]));
    const episodesMap = Object.fromEntries((episodesRes.data || []).map(e => [e.id, e]));

    const seriesIds = [...new Set((episodesRes.data || []).map(e => e.series_id).filter(Boolean))];
    const { data: seriesData } = seriesIds.length
      ? await supabase.from('series').select('id, title').in('id', seriesIds)
      : { data: [] };
    const seriesMap = Object.fromEntries((seriesData || []).map(s => [s.id, s]));

    const enriched = (items || []).map(item => {
      const user = usersMap[item.user_id] || {};
      let title = '(removido)';
      let subtitle = null;
      if (item.content_type === 'movie') {
        title = moviesMap[item.content_id]?.title || '(filme removido)';
      } else {
        const ep = episodesMap[item.content_id];
        if (ep) {
          title = seriesMap[ep.series_id]?.title || '(série removida)';
          subtitle = `T${ep.season_number}E${String(ep.episode_number).padStart(2, '0')}${ep.title ? ` · ${ep.title}` : ''}`;
        }
      }
      return {
        id: item.id,
        user_name: user.name || null,
        user_email: user.email || null,
        content_type: item.content_type,
        title,
        subtitle,
        progress: item.progress,
        duration: item.duration,
        completed: item.completed,
        last_watched: item.last_watched,
      };
    });

    res.json({ data: enriched, total: count || 0 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/likes/stats', async (req, res) => {
  try {
    const { data: likes, error } = await supabase.from('likes').select('content_type, content_id, is_like');
    if (error) throw error;

    // Agrupa por conteúdo
    const map = {};
    for (const l of likes || []) {
      const key = `${l.content_type}:${l.content_id}`;
      if (!map[key]) map[key] = { content_type: l.content_type, content_id: l.content_id, likes: 0, dislikes: 0 };
      if (l.is_like) map[key].likes++; else map[key].dislikes++;
    }

    const movieIds = Object.values(map).filter(x => x.content_type === 'movie').map(x => x.content_id);
    const seriesIds = Object.values(map).filter(x => x.content_type === 'series').map(x => x.content_id);

    const [moviesRes, seriesRes] = await Promise.all([
      movieIds.length > 0 ? supabase.from('movies').select('id, title, poster_url, genres').in('id', movieIds) : { data: [] },
      seriesIds.length > 0 ? supabase.from('series').select('id, title, poster_url, genres').in('id', seriesIds) : { data: [] },
    ]);

    const contentMap = {};
    for (const m of moviesRes.data || []) contentMap[`movie:${m.id}`] = { ...m, type: 'movie' };
    for (const s of seriesRes.data || []) contentMap[`series:${s.id}`] = { ...s, type: 'series' };

    const items = Object.values(map).map(item => {
      const info = contentMap[`${item.content_type}:${item.content_id}`] || {};
      const total = item.likes + item.dislikes;
      return {
        ...item,
        title: info.title || 'Desconhecido',
        poster_url: info.poster_url || null,
        genres: info.genres || [],
        type: info.type || item.content_type,
        total,
        ratio: total > 0 ? Math.round((item.likes / total) * 100) : 0,
      };
    }).sort((a, b) => b.ratio - a.ratio || b.total - a.total);

    // Estatísticas por gênero
    const genreMap = {};
    for (const item of items) {
      for (const genre of (item.genres || [])) {
        if (!genreMap[genre]) genreMap[genre] = { genre, likes: 0, dislikes: 0 };
        genreMap[genre].likes += item.likes;
        genreMap[genre].dislikes += item.dislikes;
      }
    }
    const byGenre = Object.values(genreMap)
      .map(g => ({ ...g, total: g.likes + g.dislikes, ratio: Math.round((g.likes / (g.likes + g.dislikes)) * 100) }))
      .sort((a, b) => b.total - a.total);

    const totals = { likes: items.reduce((s, i) => s + i.likes, 0), dislikes: items.reduce((s, i) => s + i.dislikes, 0) };

    res.json({ items, byGenre, totals });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- PRESET AVATARS ----
router.get('/preset-avatars', async (req, res) => {
  const { data, error } = await supabase.from('preset_avatars').select('*').order('order_index').order('created_at');
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
});

router.post('/preset-avatars', async (req, res) => {
  const { url, label, order_index = 0, is_kids = false } = req.body;
  if (!url) return res.status(400).json({ error: 'url é obrigatório' });
  const { data, error } = await supabase.from('preset_avatars').insert({ url, label: label || null, order_index, is_kids }).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data);
});

router.put('/preset-avatars/:id', async (req, res) => {
  const allowed = ['url', 'label', 'is_active', 'order_index', 'is_kids'];
  const update = Object.fromEntries(Object.entries(req.body).filter(([k]) => allowed.includes(k)));
  const { data, error } = await supabase.from('preset_avatars').update(update).eq('id', req.params.id).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

router.delete('/preset-avatars/:id', async (req, res) => {
  const { error } = await supabase.from('preset_avatars').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ success: true });
});

// Quantidade de tokens de push registrados
router.get('/push-tokens/count', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('users')
      .select('push_token')
      .not('push_token', 'is', null);
    if (error) return res.status(500).json({ error: error.message });
    const valid = (data || []).filter(u => u.push_token?.startsWith('ExponentPushToken'));
    res.json({ total: (data || []).length, valid: valid.length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Notificação push manual para todos os usuários
router.post('/notify', async (req, res) => {
  const { title, body, data = {} } = req.body;
  if (!title || !body) return res.status(400).json({ error: 'title e body são obrigatórios' });
  try {
    const count = await sendPushToAll(supabase, title, body, data);
    res.json({ ok: true, sent: count });
  } catch {
    res.json({ ok: true, sent: 0 });
  }
});

// ── Limpeza dos pedaços de HLS (.seg_0000.ts + .m3u8) do Backblaze ───────────
// Só apaga depois que o vídeo está garantido em MP4/MKV (ver services/hlsCleanup.js).

const hlsCleanJobs = new Map();
const human = (bytes) => (bytes >= 1024 ** 3 ? (bytes / 1024 ** 3).toFixed(2) + ' GB' : (bytes / 1024 ** 2).toFixed(1) + ' MB');
const names = (groups) => groups.slice(0, 20).map(g => g.base);

// Listar o bucket inteiro leva dezenas de segundos: a prévia fica guardada por um minuto
let hlsScanCache = null;
async function hlsAnalysis(fresh = false) {
  if (!fresh && hlsScanCache && Date.now() - hlsScanCache.at < 60000) return hlsScanCache.value;
  const { listAllFiles } = require('../services/backblaze');
  const value = require('../services/hlsCleanup').analyze(await listAllFiles());
  hlsScanCache = { at: Date.now(), value };
  return value;
}

// Mostra o que existe, o que já pode ser apagado e o que precisa virar MP4 antes
router.get('/hls-cleanup/scan', async (req, res) => {
  try {
    const a = await hlsAnalysis();
    const stat = (groups) => ({ groups: groups.length, files: groups.reduce((n, g) => n + g.files.length, 0), bytes: groups.reduce((n, g) => n + g.bytes, 0) });
    const original = stat(a.original), convert = stat(a.convert), blocked = stat(a.blocked);
    const handled = original.files + convert.files;
    const bytes = original.bytes + convert.bytes;
    res.json({
      count: handled, totalBytes: bytes, display: human(bytes), groups: a.original.length + a.convert.length,
      original: { ...original, display: human(original.bytes), names: names(a.original) },
      convert: { ...convert, display: human(convert.bytes), names: names(a.convert) },
      blocked: { ...blocked, display: human(blocked.bytes), items: a.blocked.slice(0, 20).map(g => ({ name: g.base, reason: g.reason })) },
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Responde NA HORA com o job; a análise do bucket e o resto rodam dentro dele
// (um vídeo por vez: confere o original ou junta em MP4/MKV, e só então apaga)
router.post('/hls-cleanup/delete', async (req, res) => {
  try {
    const { takeTurn, downloadFile, assertDiskSpace, retryMediaRequest } = require('../services/mediaWork');
    const done = takeTurn('hls-cleanup');
    if (!done) return res.status(409).json({ error: 'Já existe uma limpeza ou outro conserto de vídeo rodando no servidor. Acompanhe o andamento ou espere terminar.' });

    const jobId = `hls_clean_${Date.now()}`;
    const job = { jobId, total: 0, done: 0, converted: 0, errors: 0, files: 0, running: true, phase: 'scanning', lastFile: '', lastError: '' };
    hlsCleanJobs.set(jobId, job);
    res.json({ ok: true, jobId, total: 0 });

    (async () => {
      const bb = require('../services/backblaze');
      const { convertGroup } = require('../services/hlsCleanup');
      const deps = {
        ffmpeg: ffmpegPath, ffprobe: ffprobePath, tmpRoot: os.tmpdir(),
        download: async (fileName, dest) => downloadFile((await bb.getDirectDownloadInfo(fileName)).url, dest),
        upload: (file, name, mime) => bb.uploadFileFromPath(file, name, mime),
        latest: (name) => bb.getLatestFileVersion(name),
      };
      try {
        const a = await hlsAnalysis(true);
        const groups = [...a.original, ...a.convert];
        job.total = groups.length;
        for (const group of groups) {
          job.lastFile = group.base;
          try {
            if (!group.original) {
              job.phase = 'converting';
              assertDiskSpace(group.bytes * 2.2);
              const made = await convertGroup(group, deps);
              job.converted++;
              console.log(`[hls-cleanup] ${group.base} → ${made.name}`);
            }
            job.phase = 'deleting';
            for (let i = 0; i < group.files.length; i += 5) {
              await Promise.all(group.files.slice(i, i + 5).map(f => retryMediaRequest(() => bb.deleteFile(f.fileId, f.fileName))));
              job.files += Math.min(5, group.files.length - i);
            }
            job.done++;
          } catch (e) {
            job.errors++;
            job.lastError = `${group.base}: ${String(e.message).slice(0, 160)}`;
            console.error('[hls-cleanup] erro:', group.base, e.message);
          }
        }
      } catch (e) {
        job.errors++;
        job.lastError = String(e.message).slice(0, 200);
        console.error('[hls-cleanup] falhou antes de começar:', e.message);
      } finally {
        hlsScanCache = null;
        job.running = false;
        job.phase = '';
        done();
        console.log(`[hls-cleanup] concluído: ${job.done} vídeos, ${job.converted} convertidos, ${job.files} arquivos apagados, ${job.errors} erros`);
      }
    })();
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Progresso do job de limpeza HLS
router.get('/hls-cleanup/status', (req, res) => {
  // sem jobId: devolve o mais recente (a tela retoma o andamento depois de recarregar)
  const { jobId } = req.query;
  const job = jobId ? hlsCleanJobs.get(jobId) : [...hlsCleanJobs.values()].pop();
  if (!job) return res.status(404).json({ error: 'Job não encontrado.' });
  res.json(job);
});

// ── Reorganização de arquivos de séries em pastas no Backblaze ───────────────

// Episódio na raiz → series/Nome/TemporadaNN/ (a regra mora em services/mediaPaths.js)
const { seriesPathFor: detectSeriesNewPath } = require('../services/mediaPaths');

// Endereços de vídeo que o banco usa em FILMES e em EPISÓDIOS (nos dois formatos de endereço)
async function catalogMediaUrls() {
  const urls = { movies: new Set(), episodes: new Set() };
  const [m, e] = await Promise.all([
    fetchAll(() => supabase.from('movies').select('file_dubbing, file_subtitled, file_cinema, file_4k, file_color, file_bw').order('id')),
    fetchAll(() => supabase.from('episodes').select('file_dubbing, file_subtitled, file_cinema, file_color, file_bw').order('id')),
  ]);
  if (m.error || e.error) throw new Error((m.error || e.error).message);
  for (const row of m.data || []) Object.values(row).filter(Boolean).forEach(u => urls.movies.add(u));
  for (const row of e.data || []) Object.values(row).filter(Boolean).forEach(u => urls.episodes.add(u));
  return urls;
}

// Episódio solto → series/…; filme solto (o banco confirma que é filme) → movies/…
function buildCandidates(b2Files, CDN, catalog = null) {
  const candidates = [];
  const taken = new Set(b2Files.map(f => f.fileName));
  const { organizedPath } = require('../services/mediaPaths');
  const urlsOf = (name) => [
    `${CDN}/${name.split('/').map(encodeURIComponent).join('/')}`, `${CDN}/${name}`,
  ];
  for (const f of b2Files) {
    let newPath = detectSeriesNewPath(f.fileName);
    if (!newPath && catalog && !f.fileName.includes('/')) {
      const own = urlsOf(f.fileName);
      const isMovie = own.some(u => catalog.movies.has(u)) && !own.some(u => catalog.episodes.has(u));
      newPath = isMovie ? organizedPath(f.fileName) : null;
    }
    if (!newPath || newPath === f.fileName || taken.has(newPath)) continue;
    candidates.push({
      fileId: f.fileId,
      oldFileName: f.fileName,
      newFileName: newPath,
      // Codifica cada segmento do path separadamente, preservando as barras reais —
      // encodeURIComponent no path INTEIRO transforma "/" em "%2F", e o Worker do
      // CDN não decodifica isso, causando 404 permanente pra qualquer cliente
      // (mesmo bug já corrigido em services/backblaze.js).
      oldCdnEncoded: `${CDN}/${f.fileName.split('/').map(encodeURIComponent).join('/')}`,
      oldCdnRaw: `${CDN}/${f.fileName}`,
      newCdnUrl: `${CDN}/${newPath.split('/').map(encodeURIComponent).join('/')}`,
      size: f.contentLength,
    });
  }
  return candidates;
}

const reorganizeJobs = new Map();

// Prévia: mostra quais arquivos seriam movidos
router.get('/reorganize/scan', async (req, res) => {
  try {
    const { listFiles } = require('../services/backblaze');
    const b2Files = await listFiles('', 100000);
    const candidates = buildCandidates(b2Files, process.env.CDN_BASE_URL, await catalogMediaUrls());
    res.json({
      total: candidates.length,
      series: candidates.filter(c => c.newFileName.startsWith('series/')).length,
      movies: candidates.filter(c => c.newFileName.startsWith('movies/')).length,
      preview: candidates.slice(0, 50).map(c => ({ old: c.oldFileName, new: c.newFileName, size: c.size })),
      hasMore: candidates.length > 50,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Inicia reorganização em background: copia para novo path → atualiza banco → deleta original
router.post('/reorganize/start', async (req, res) => {
  // Impede múltiplos jobs simultâneos
  const running = [...reorganizeJobs.values()].find(j => j.running);
  if (running) return res.status(409).json({ error: 'Já existe um job de reorganização em andamento.' });

  try {
    const { listFiles, copyFile, deleteFile } = require('../services/backblaze');
    const CDN = process.env.CDN_BASE_URL;

    const b2Files = await listFiles('', 100000);
    const candidates = buildCandidates(b2Files, CDN, await catalogMediaUrls());

    if (candidates.length === 0) {
      return res.json({ ok: true, jobId: null, total: 0, message: 'Nenhum arquivo para reorganizar.' });
    }

    const jobId = `reorg_${Date.now()}`;
    reorganizeJobs.set(jobId, { total: candidates.length, done: 0, errors: 0, running: true, lastFile: '', lastError: '' });
    res.json({ ok: true, jobId, total: candidates.length });

    (async () => {
      const job = reorganizeJobs.get(jobId);
      const MOVIE_FIELDS = ['file_dubbing', 'file_subtitled', 'file_cinema', 'file_4k'];
      const EP_FIELDS = ['file_dubbing', 'file_subtitled', 'file_cinema'];

      for (const c of candidates) {
        try {
          job.lastFile = c.oldFileName;

          // 1. Copia server-side no B2 (sem usar banda)
          await copyFile(c.fileId, c.newFileName);

          // 2. Atualiza banco — testa URL com e sem encodeURIComponent
          for (const oldUrl of [c.oldCdnEncoded, c.oldCdnRaw]) {
            for (const field of MOVIE_FIELDS) {
              await supabase.from('movies').update({ [field]: c.newCdnUrl }).eq(field, oldUrl);
            }
            for (const field of EP_FIELDS) {
              await supabase.from('episodes').update({ [field]: c.newCdnUrl }).eq(field, oldUrl);
            }
          }

          // 3. Deleta original (só depois do banco atualizado)
          await deleteFile(c.fileId, c.oldFileName);

          job.done++;
          console.log(`[reorg] ${job.done}/${job.total}: ${c.oldFileName} → ${c.newFileName}`);
        } catch (e) {
          job.errors++;
          job.lastError = `${c.oldFileName}: ${e.message?.slice(0, 100)}`;
          console.error('[reorg] erro:', c.oldFileName, e.message);
        }
      }
      job.running = false;
      console.log(`[reorg] concluído: ${job.done} ok, ${job.errors} erros`);
    })();
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/reorganize/status', (req, res) => {
  const { jobId } = req.query;
  const job = reorganizeJobs.get(jobId);
  if (!job) return res.status(404).json({ error: 'Job não encontrado.' });
  res.json(job);
});

// ── Detecção e remoção de arquivos duplicados no Backblaze ───────────────────

const dupDeleteJobs = new Map();

// Agrupa por SHA1 real ou por tamanho (≥ 50 MB) como fallback
// Cruza com o banco para marcar qual arquivo manter
router.get('/duplicates/scan', async (req, res) => {
  try {
    const { listFiles } = require('../services/backblaze');
    const CDN = process.env.CDN_BASE_URL;

    const b2Files = await listFiles('', 100000);

    const [moviesRes, episodesRes] = await Promise.all([
      fetchAll(() => supabase.from('movies').select('file_dubbing, file_subtitled, file_cinema, file_4k, file_color, file_bw').order('id')),
      fetchAll(() => supabase.from('episodes').select('file_dubbing, file_subtitled, file_cinema, file_color, file_bw').order('id')),
    ]);
    const dbUrls = new Set();
    for (const m of moviesRes.data || []) {
      [m.file_dubbing, m.file_subtitled, m.file_cinema, m.file_4k].filter(Boolean).forEach(u => dbUrls.add(u));
    }
    for (const e of episodesRes.data || []) {
      [e.file_dubbing, e.file_subtitled, e.file_cinema].filter(Boolean).forEach(u => dbUrls.add(u));
    }

    // ATENÇÃO: só agrupa por SHA1 REAL — nunca por tamanho em bytes. Arquivo
    // grande enviado em partes (todo vídeo desta plataforma) não tem SHA1
    // calculado pela B2 (vem "none"), e dois filmes/episódios DIFERENTES podem
    // coincidir no tamanho exato (rips costumam mirar um tamanho "redondo").
    // Um fallback por tamanho já apagou arquivo real por engano (ex: legendado
    // de vários filmes diferentes, tratado como "duplicata" do dublado só por
    // ter o mesmo nº de bytes) —Byte-identidade só é garantida via hash.
    const byKey = new Map();
    for (const f of b2Files) {
      const sha1 = f.contentSha1;
      const isRealSha1 = sha1 && sha1.length === 40 && sha1 !== 'none';
      if (!isRealSha1) continue;
      const key = `sha1:${sha1}`;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(f);
    }

    const groups = [];
    for (const [key, files] of byKey) {
      if (files.length < 2) continue;

      const withInfo = files.map(f => {
        const cdnEncoded = `${CDN}/${encodeURIComponent(f.fileName)}`;
        const cdnRaw = `${CDN}/${f.fileName}`;
        const inDb = dbUrls.has(cdnEncoded) || dbUrls.has(cdnRaw);
        return { fileId: f.fileId, fileName: f.fileName, size: f.contentLength, uploadedAt: f.uploadTimestamp, inDb };
      });

      // Prioridade para manter:
      // 1) MAIOR TAMANHO — nunca deletar arquivo com conteúdo em favor de um vazio
      // 2) Está no banco de dados
      // 3) Mais recente
      const maxSize = Math.max(...withInfo.map(f => f.size));
      const topCandidates = withInfo.map((f, i) => ({ ...f, origIdx: i })).filter(f => f.size === maxSize);
      let keepOrigIdx;
      const inDbTop = topCandidates.find(f => f.inDb);
      if (inDbTop) {
        keepOrigIdx = inDbTop.origIdx;
      } else {
        keepOrigIdx = topCandidates.reduce((bestIdx, f) =>
          (f.uploadedAt || 0) > (withInfo[bestIdx].uploadedAt || 0) ? f.origIdx : bestIdx,
          topCandidates[0].origIdx
        );
      }

      const wastedSize = withInfo.reduce((s, f, i) => i !== keepOrigIdx ? s + f.size : s, 0);
      groups.push({
        byHash: key.startsWith('sha1:'),
        count: files.length,
        wastedSize,
        files: withInfo.map((f, i) => ({ ...f, keep: i === keepOrigIdx })),
      });
    }

    const totalWasted = groups.reduce((s, g) => s + g.wastedSize, 0);
    res.json({
      totalGroups: groups.length,
      totalDuplicates: groups.reduce((s, g) => s + g.count - 1, 0),
      totalWastedBytes: totalWasted,
      display: totalWasted >= 1073741824
        ? `${(totalWasted / 1073741824).toFixed(2)} GB`
        : `${(totalWasted / 1048576).toFixed(0)} MB`,
      groups,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Deleta os arquivos marcados como duplicata (recebe lista {fileId, fileName})
router.post('/duplicates/delete', async (req, res) => {
  const { files } = req.body;
  if (!Array.isArray(files) || files.length === 0) {
    return res.status(400).json({ error: 'files é obrigatório' });
  }
  try {
    const { deleteFile } = require('../services/backblaze');
    const jobId = `dup_${Date.now()}`;
    dupDeleteJobs.set(jobId, { total: files.length, done: 0, errors: 0, running: true, lastFile: '', lastError: '' });
    res.json({ ok: true, jobId, total: files.length });

    (async () => {
      const job = dupDeleteJobs.get(jobId);
      const CONCURRENCY = 5;
      for (let i = 0; i < files.length; i += CONCURRENCY) {
        const batch = files.slice(i, i + CONCURRENCY);
        await Promise.allSettled(batch.map(async f => {
          try {
            await deleteFile(f.fileId, f.fileName);
            job.done++;
            job.lastFile = f.fileName.split('/').pop();
          } catch (e) {
            job.errors++;
            job.lastError = `${f.fileName.split('/').pop()}: ${e.message?.slice(0, 80)}`;
            console.error('[dup-delete] erro:', f.fileName, e.message);
          }
        }));
      }
      job.running = false;
      console.log(`[dup-delete] concluído: ${job.done} deletados, ${job.errors} erros`);
    })();
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/duplicates/status', (req, res) => {
  const { jobId } = req.query;
  if (!jobId) return res.status(400).json({ error: 'jobId obrigatório' });
  const job = dupDeleteJobs.get(jobId);
  if (!job) return res.status(404).json({ error: 'Job não encontrado.' });
  res.json(job);
});

// ── VERSÕES ANTIGAS NO BACKBLAZE ─────────────────────────────────────────────
const oldVerJobs = new Map();

// Prévia: lista todas as versões antigas que seriam deletadas
router.get('/old-versions/scan', async (req, res) => {
  try {
    const { listOldVersions } = require('../services/backblaze');
    const { toDelete, totalWasted } = await listOldVersions();

    // Agrupa por fileName para exibir no frontend
    const byFile = new Map();
    for (const f of toDelete) {
      if (!byFile.has(f.fileName)) byFile.set(f.fileName, []);
      byFile.get(f.fileName).push(f);
    }

    const groups = Array.from(byFile.entries()).map(([fileName, files]) => ({
      fileName,
      oldVersions: files.length,
      wastedBytes: files.reduce((s, f) => s + (f.size || 0), 0),
      files,
    })).sort((a, b) => b.wastedBytes - a.wastedBytes);

    res.json({ groups, totalFiles: toDelete.length, totalWasted });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Deleta todas as versões antigas em background
router.post('/old-versions/delete', async (req, res) => {
  const { files } = req.body;
  if (!Array.isArray(files) || files.length === 0)
    return res.status(400).json({ error: 'Lista de arquivos obrigatória.' });

  const jobId = `oldver_${Date.now()}`;
  oldVerJobs.set(jobId, { total: files.length, done: 0, errors: 0, running: true });
  res.json({ ok: true, jobId, total: files.length });

  (async () => {
    const { deleteFile, cancelLargeFile } = require('../services/backblaze');
    const job = oldVerJobs.get(jobId);
    for (const f of files) {
      try {
        if (f.action === 'start') {
          await cancelLargeFile(f.fileId);
        } else {
          await deleteFile(f.fileId, f.fileName);
        }
        job.done++;
      } catch (e) {
        job.errors++;
        console.error('[old-versions] delete error:', f.fileName, e.message);
      }
    }
    job.running = false;
  })();
});

router.get('/old-versions/status', (req, res) => {
  const { jobId } = req.query;
  if (!jobId) return res.status(400).json({ error: 'jobId obrigatório' });
  const job = oldVerJobs.get(jobId);
  if (!job) return res.status(404).json({ error: 'Job não encontrado.' });
  res.json(job);
});

// ── CORREÇÃO DE ÁUDIO (AAC) ───────────────────────────────────────────────────
const { execFile } = require('child_process');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { spawn: spawnProc } = require('child_process');
const { ffmpegPath, ffprobePath } = require('../services/ffbin');
const { audioArgs, needsAudioFix, probe } = require('../services/aacRepair');
const { inspect } = require('../services/mediaInspect');
const { takeTurn, runFfmpeg, downloadFile } = require('../services/mediaWork');

const AAC_OK    = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le', 'pcm_s24le']);
const VIDEO_OK  = new Set(['h264', 'vp8', 'vp9', 'av1', 'theora']);
const audioScanJobs = new Map();
const audioFixJobs = new Map();

const MOVIE_FIELDS = ['file_dubbing', 'file_subtitled', 'file_cinema', 'file_4k'];
const EP_FIELDS    = ['file_dubbing', 'file_subtitled', 'file_cinema'];

// Converte SÓ as faixas de áudio com problema; as boas (inclusive o 5.1) são copiadas
async function remuxFile(inputPath, tmpPath, { fixContainer }) {
  const { audio } = await probe(ffprobePath, inputPath);
  await runFfmpeg(ffmpegPath, [
    '-hide_banner', '-i', inputPath,
    // todas as faixas de vídeo e áudio (preserva dual audio)
    '-map', '0:v:0', '-map', '0:a', '-c:v', 'copy',
    ...audioArgs(audio),
    ...(fixContainer ? ['-f', 'mp4'] : []),
    '-movflags', '+faststart', '-y', tmpPath,
  ]);
}

// POST /admin/audio-fix/scan — inicia scan em background
router.post('/audio-fix/scan', async (req, res) => {
  const done = takeTurn('audio-fix');
  if (!done) return res.status(409).json({ error: 'Outro conserto de vídeo está rodando no servidor. Espere ele terminar.' });
  const jobId = `audioscan_${Date.now()}`;
  const job = { total: 0, done: 0, running: true, needsFix: [], errors: 0 };
  audioScanJobs.set(jobId, job);
  res.json({ ok: true, jobId });

  (async () => {
    try {
      const { getDirectDownloadInfo } = require('../services/backblaze');
      const CDN = process.env.CDN_BASE_URL || '';

      const [moviesRes, episodesRes] = await Promise.all([
        fetchAll(() => supabase.from('movies').select(`id, title, ${MOVIE_FIELDS.join(', ')}`).eq('is_active', true).order('id')),
        fetchAll(() => supabase.from('episodes').select(`id, title, season_number, episode_number, series_id, series:series_id(title), ${EP_FIELDS.join(', ')}`).order('id')),
      ]);

      const items = [];
      for (const m of moviesRes.data || []) {
        for (const f of MOVIE_FIELDS) {
          if (m[f]) items.push({ type: 'movie', id: m.id, title: m.title, field: f, url: m[f] });
        }
      }
      for (const e of episodesRes.data || []) {
        const label = `${e.series?.title || ''} S${String(e.season_number).padStart(2,'0')}E${String(e.episode_number).padStart(2,'0')} - ${e.title}`;
        for (const f of EP_FIELDS) {
          if (e[f]) items.push({ type: 'episode', id: e.id, title: label, field: f, url: e[f] });
        }
      }

      // o mesmo arquivo em dois campos é conferido uma vez só
      const files = new Map();
      for (const item of items) {
        if (!files.has(item.url)) files.set(item.url, []);
        files.get(item.url).push(item);
      }
      job.total = files.size;

      // Um por vez: pedidos em paralelo fizeram a Backblaze bloquear a conta
      for (const [url, uses] of files) {
        try {
          const b2Name = CDN ? decodeURIComponent(url.replace(CDN + '/', '')) : url;
          const ext = (url.split('?')[0].split('.').pop() || '').toLowerCase();
          const isMkv = ext === 'mkv' || ext === 'webm';
          const isAvi = ext === 'avi';
          const needsRemux = isMkv || isAvi;
          const info = await inspect(url, ffprobePath);
          const bad = info.audio.find(needsAudioFix);
          const videoCodec = info.videoCodec || null;
          const badVideo = !!videoCodec && !VIDEO_OK.has(videoCodec);
          if (bad || badVideo || needsRemux) {
            job.needsFix.push({
              ...uses[0], b2Name,
              audioCodec: (bad || info.audio[0])?.codec || null, videoCodec,
              badAudio: !!bad, badVideo, isMkv, isAvi, needsRemux,
              needsTranscode: badVideo && (videoCodec === 'hevc' || videoCodec === 'h265'),
            });
          }
        } catch (e) {
          job.errors++;
          if (e.status === 429) { console.error('[audio-fix scan] Backblaze limitou os pedidos; busca interrompida'); break; }
        }
        job.done++;
      }
    } catch (e) {
      console.error('[audio-fix scan]', e.message);
    } finally {
      job.running = false;
      done();
    }
  })();
});

router.get('/audio-fix/scan-status', (req, res) => {
  const job = audioScanJobs.get(req.query.jobId);
  if (!job) return res.status(404).json({ error: 'Job não encontrado.' });
  res.json(job);
});

// POST /admin/audio-fix/fix — inicia remux em background para a lista recebida
router.post('/audio-fix/fix', async (req, res) => {
  const { items } = req.body; // [{type, id, field, url, b2Name, title, codec}]
  if (!Array.isArray(items) || items.length === 0)
    return res.status(400).json({ error: 'Lista de itens obrigatória.' });

  const done = takeTurn('audio-fix');
  if (!done) return res.status(409).json({ error: 'Outro conserto de vídeo está rodando no servidor. Espere ele terminar.' });
  const jobId = `audiofix_${Date.now()}`;
  const job = { total: items.length, done: 0, errors: 0, skipped: 0, running: true, current: '', startTime: Date.now() };
  audioFixJobs.set(jobId, job);
  res.json({ ok: true, jobId, total: items.length });

  (async () => {
    const { getDirectDownloadInfo, uploadFileFromPath } = require('../services/backblaze');

    // O mesmo arquivo dual aparece duas vezes na lista (Dublado e Legendado): converte uma vez só
    const converted = new Set();
    for (const item of items) {
      if (item.needsTranscode) { job.skipped = (job.skipped || 0) + 1; continue; } // HEVC: pula por enquanto
      if (converted.has(item.url)) { job.done++; continue; }
      const baseName = path.basename(item.b2Name, path.extname(item.b2Name));
      const inputExt = path.extname(item.b2Name) || '.mp4';
      const outExt = item.needsRemux ? '.mp4' : inputExt;
      const ts = Date.now();
      const inputTmp = path.join(os.tmpdir(), `mediafix_in_${ts}_${baseName}${inputExt}`);
      const outputTmp = path.join(os.tmpdir(), `mediafix_out_${ts}_${baseName}${outExt}`);
      job.current = item.title;
      try {
        // Usa URL do CDN (Cloudflare) para download — IP direto do B2 fica inacessível no container
        const downloadUrl = item.url.startsWith('http') ? item.url : (await getDirectDownloadInfo(item.b2Name)).url;
        await downloadFile(downloadUrl, inputTmp);

        // Remux: copia vídeo, converte áudio se necessário, força MP4 se era MKV/AVI
        await remuxFile(inputTmp, outputTmp, { fixContainer: item.needsRemux });
        fs.unlinkSync(inputTmp); // libera espaço antes de enviar

        // Nome sempre novo: com o mesmo nome o CDN continuaria entregando o antigo
        const newB2Name = item.needsRemux
          ? item.b2Name.replace(/\.(mkv|webm|avi)$/i, '.mp4')
          : item.b2Name.replace(/(\.[^.]+)$/, '.audio-ok$1');

        await uploadFileFromPath(outputTmp, newB2Name, 'video/mp4');

        // Atualiza todos os campos que usam este arquivo. O original NÃO é apagado.
        if (newB2Name !== item.b2Name) {
          const CDN = process.env.CDN_BASE_URL || '';
          const newUrl = CDN + '/' + newB2Name.split('/').map(encodeURIComponent).join('/');
          await replaceMediaUrl(supabase, item.url, newUrl);
          const table = item.type === 'movie' ? 'movies' : 'episodes';
          const { error } = await supabase.from(table).update({ [item.field]: newUrl }).eq('id', item.id);
          if (error) throw new Error(error.message);
        }
        converted.add(item.url);
        job.done++;
      } catch (e) {
        job.errors++;
        console.error('[media-fix]', item.title, e.message);
      } finally {
        if (fs.existsSync(inputTmp)) fs.unlinkSync(inputTmp);
        if (fs.existsSync(outputTmp)) fs.unlinkSync(outputTmp);
      }
    }
    job.running = false;
    job.current = '';
    done();
  })();
});

router.get('/audio-fix/fix-status', (req, res) => {
  const job = audioFixJobs.get(req.query.jobId);
  if (!job) return res.status(404).json({ error: 'Job não encontrado.' });
  const processed = job.done + job.errors + (job.skipped || 0);
  const elapsed = (Date.now() - job.startTime) / 1000;
  const rate = processed > 0 ? elapsed / processed : 0;
  const remaining = rate > 0 ? Math.round(rate * (job.total - processed)) : null;
  res.json({ ...job, etaSeconds: remaining });
});

// Gerenciamento de assinaturas de usuários (para o painel admin)
router.get('/users/subscriptions', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('users')
      .select('id, name, email, plan, plan_expires_at, created_at')
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/users/:id/subscription', async (req, res) => {
  const { plan, plan_expires_at, add_days, clear } = req.body;
  try {
    let update = {};

    if (clear) {
      update = { plan: null, plan_expires_at: null };
    } else if (add_days) {
      // Adiciona dias à assinatura atual (ou começa do hoje)
      const { data: current } = await supabase.from('users').select('plan_expires_at, plan').eq('id', req.params.id).single();
      const base = current?.plan_expires_at && new Date(current.plan_expires_at) > new Date()
        ? new Date(current.plan_expires_at)
        : new Date();
      base.setDate(base.getDate() + Number(add_days));
      update = { plan: plan || current?.plan || 'monthly_2', plan_expires_at: base.toISOString() };
    } else {
      if (plan !== undefined) update.plan = plan;
      if (plan_expires_at !== undefined) update.plan_expires_at = plan_expires_at;
    }

    const { data, error } = await supabase
      .from('users')
      .update(update)
      .eq('id', req.params.id)
      .select('id, name, email, plan, plan_expires_at')
      .single();
    if (error) throw error;

    if (update.plan && data) {
      const { data: u } = await supabase.from('users').select('push_token, notification_prefs').eq('id', req.params.id).single();
      if (u?.push_token && u.notification_prefs?.billing !== false) {
        const { sendPush } = require('../services/notifications');
        sendPush([u.push_token], '🎉 Assinatura ativada!', 'Sua assinatura FlixHome está ativa. Bom filme!', { screen: 'home' }).catch(() => {});
      }
    }

    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- IPTV TEST NOTIFY ----
router.post('/iptv/test-notify', async (req, res) => {
  try {
    const { notifyAdminIptvOrder } = require('../services/whatsapp');
    await notifyAdminIptvOrder({
      userName:  'João Teste',
      userEmail: 'joao@teste.com',
      planName:  '1 Mês s/ Adulto',
      amount:    29.90,
      paymentId: 'TEST-123456',
    });
    res.json({ ok: true, message: 'Notificação enviada! Verifique seu Telegram.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- IPTV PLANS ----
router.get('/iptv/plans', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('iptv_plans')
      .select('*')
      .order('order_index')
      .order('created_at');
    if (error) throw error;
    res.json(data || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/iptv/plans', async (req, res) => {
  const { name, description, price, duration_months, is_active, order_index, is_adult, max_streams, sigma_package_id, sigma_server_id } = req.body;
  if (!name || price == null || !duration_months) {
    return res.status(400).json({ error: 'name, price e duration_months são obrigatórios' });
  }
  try {
    const { data, error } = await supabase
      .from('iptv_plans')
      .insert({ name, description: description || null, price: Number(price), duration_months: Number(duration_months), is_active: is_active !== false, order_index: order_index || 0, is_adult: !!is_adult, max_streams: Number(max_streams) || 1, sigma_package_id: sigma_package_id || null, sigma_server_id: sigma_server_id || null })
      .select()
      .single();
    if (error) throw error;
    res.status(201).json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/iptv/plans/:id', async (req, res) => {
  const allowed = ['name', 'description', 'price', 'duration_months', 'is_active', 'order_index', 'is_adult', 'max_streams', 'sigma_package_id', 'sigma_server_id'];
  const update = Object.fromEntries(Object.entries(req.body).filter(([k]) => allowed.includes(k)).map(([k, v]) => [k, (k.startsWith('sigma_') && v === '') ? null : v]));
  try {
    const { data, error } = await supabase
      .from('iptv_plans')
      .update(update)
      .eq('id', req.params.id)
      .select()
      .single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/iptv/plans/:id', async (req, res) => {
  try {
    const { error } = await supabase.from('iptv_plans').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- IPTV ORDERS ----
router.get('/iptv/orders', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('iptv_orders')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json(data || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function activateIptvOrder(req, res, customer) {
  try {
    const { data: order, error: orderErr } = await supabase
      .from('iptv_orders')
      .select('id, user_id, plan_id')
      .eq('id', req.params.id)
      .maybeSingle();
    if (orderErr) throw orderErr;
    if (!order) return res.status(404).json({ error: 'Pedido não encontrado.' });
    const { data: plan, error } = await supabase.from('iptv_plans')
      .select('duration_months').eq('id', order.plan_id).maybeSingle();
    if (error) throw error;
    res.json(await require('../services/iptvProvision').activateOrder(order, plan, customer));
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
}
router.patch('/iptv/orders/:id/activate', (req, res) => activateIptvOrder(req, res));

// ---- IPTV CREDENTIALS ----
router.get('/iptv', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('iptv_credentials')
      .select('*, user:user_id(id, name, email)')
      .order('created_at', { ascending: false });
    if (error) {
      throw error;
    }
    res.json((data || []).map(cred => isExpired(cred) ? { ...cred, active: false } : cred));
  } catch (err) {
    console.warn('[admin/iptv] error:', err.message);
    res.status(500).json({ error: 'Não foi possível carregar as credenciais IPTV.' });
  }
});

router.get('/iptv/:userId/panel-validity', async (req, res) => {
  try {
    const sigma = require('../services/sigma');
    const { data: cred, error } = await supabase.from('iptv_credentials').select('xc_username, expires_at')
      .eq('user_id', req.params.userId).maybeSingle();
    if (error) throw error;
    if (!cred) return res.status(404).json({ error: 'Credencial não encontrada.' });
    if (cred.expires_at || !sigma.configured()) return res.json({ expires_at: cred.expires_at });
    const panel = await sigma.findCustomer(cred.xc_username);
    const value = panel?.expires_at || '';
    const expiry = /(?:Z|[+-]\d\d:?\d\d)$/i.test(value) ? Date.parse(value) : NaN;
    res.json({ expires_at: Number.isFinite(expiry) ? new Date(expiry).toISOString() : null });
  } catch (err) {
    res.status(502).json({ error: 'Não foi possível consultar a validade no ONE X.' });
  }
});

router.post('/iptv', async (req, res) => {
  const { user_id, xc_username, xc_password, notes, validity } = req.body || {};
  if (!user_id || !xc_username || !xc_password) {
    return res.status(400).json({ error: 'user_id, xc_username e xc_password são obrigatórios' });
  }
  try {
    const now = new Date().toISOString();
    const values = { user_id, xc_username, xc_password, notes: notes || null, updated_at: now };
    let query;
    if (validity == null) {
      query = supabase.from('iptv_credentials').update(values).eq('user_id', user_id);
    } else {
      const { type, plan_id, expires_at, hours } = validity;
      let expires;
      if (type === 'plan') {
        if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(plan_id || '')) {
          return res.status(400).json({ error: 'Selecione um plano IPTV.' });
        }
        const { data: plan, error } = await supabase.from('iptv_plans').select('duration_months').eq('id', plan_id).maybeSingle();
        if (error) throw error;
        if (!plan) return res.status(400).json({ error: 'Selecione um plano IPTV válido.' });
        expires = Date.parse(planExpiry(Number(plan.duration_months)));
      } else if (type === 'trial' && Number.isSafeInteger(hours) && hours > 0) {
        expires = Date.now() + hours * 3600000;
      } else if (type === 'manual' && typeof expires_at === 'string') {
        expires = Date.parse(expires_at);
      }
      if (!(expires > Date.now()) || !Number.isFinite(new Date(expires).getTime())) {
        return res.status(400).json({ error: 'Informe uma validade futura.' });
      }
      Object.assign(values, { active: true, access_type: type, plan_id: type === 'plan' ? plan_id : null,
        expires_at: new Date(expires).toISOString(), google_play_order_id: null });
      query = supabase.from('iptv_credentials').upsert(values, { onConflict: 'user_id' });
    }
    const { data, error } = await query.select().maybeSingle();
    if (error) {
      if (error.message?.includes('does not exist') || error.code === '42P01') {
        return res.status(503).json({ error: 'Tabela iptv_credentials não existe no banco. Crie-a no Supabase.' });
      }
      throw error;
    }
    if (!data) return res.status(400).json({ error: 'Defina a validade para vincular a credencial.' });
    if (validity && validity.type !== 'trial') await require('../services/iptvTrial').markConverted(user_id);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/iptv/:userId/toggle', async (req, res) => {
  try {
    const { data: current, error: fetchErr } = await supabase
      .from('iptv_credentials')
      .select('active, expires_at, updated_at')
      .eq('user_id', req.params.userId)
      .single();
    if (fetchErr || !current) return res.status(404).json({ error: 'Credencial não encontrada' });
    if (isExpired(current)) return res.status(409).json({ error: 'Prazo vencido. Edite a credencial e defina uma nova validade.' });

    const { data, error } = await supabase
      .from('iptv_credentials')
      .update({ active: !current.active, updated_at: new Date().toISOString() })
      .eq('user_id', req.params.userId)
      .eq('active', current.active)
      .filter('updated_at', current.updated_at ? 'eq' : 'is', current.updated_at)
      .select()
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(409).json({ error: 'A credencial mudou. Atualize a lista e tente novamente.' });
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/iptv/:userId', async (req, res) => {
  try {
    const { error } = await supabase
      .from('iptv_credentials')
      .delete()
      .eq('user_id', req.params.userId);
    if (error) throw error;
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- SEED PLANS ----
router.post('/seed-plans', async (req, res) => {
  const STREAMING_PLANS = [
    { id: 'monthly_2',   name: 'Mensal · 2 Telas',     price: 9.90,   promo_price: 2.90, duration_days: 30,  active: true,  badge: null,           description: 'Acesso por 1 mês',        highlight: false, max_streams: 2 },
    { id: 'monthly_3',   name: 'Mensal · 3 Telas',     price: 14.90,  promo_price: 4.90, duration_days: 30,  active: true,  badge: null,           description: 'Acesso por 1 mês',        highlight: false, max_streams: 3 },
    { id: 'monthly_5',   name: 'Mensal · 5 Telas',     price: 19.90,  promo_price: 6.90, duration_days: 30,  active: true,  badge: null,           description: 'Acesso por 1 mês',        highlight: false, max_streams: 5 },
    { id: 'quarterly_2', name: 'Trimestral · 2 Telas', price: 19.90,  promo_price: null, duration_days: 90,  active: true,  badge: null,           description: 'Equivale a R$ 6,63/mês',  highlight: false, max_streams: 2 },
    { id: 'quarterly_3', name: 'Trimestral · 3 Telas', price: 29.90,  promo_price: null, duration_days: 90,  active: true,  badge: 'MAIS POPULAR', description: 'Equivale a R$ 9,97/mês',  highlight: true,  max_streams: 3 },
    { id: 'quarterly_5', name: 'Trimestral · 5 Telas', price: 44.90,  promo_price: null, duration_days: 90,  active: true,  badge: null,           description: 'Equivale a R$ 14,97/mês', highlight: false, max_streams: 5 },
    { id: 'yearly_2',    name: 'Anual · 2 Telas',      price: 49.90,  promo_price: null, duration_days: 365, active: true,  badge: null,           description: 'Equivale a R$ 4,16/mês',  highlight: false, max_streams: 2 },
    { id: 'yearly_3',    name: 'Anual · 3 Telas',      price: 79.90,  promo_price: null, duration_days: 365, active: true,  badge: null,           description: 'Equivale a R$ 6,66/mês',  highlight: false, max_streams: 3 },
    { id: 'yearly_5',    name: 'Anual · 5 Telas',      price: 119.90, promo_price: null, duration_days: 365, active: true,  badge: 'MELHOR CUSTO', description: 'Equivale a R$ 9,99/mês',  highlight: true,  max_streams: 5 },
  ];

  const IPTV_PRICES = [
    { name: '[ONE X] PACOTE 1 MÊS SEM ADULTO',         price: 11.90,  duration_months: 1,  order_index: 0 },
    { name: '[ONE X] PACOTE 1 MÊS SEM ADULTO 2 TELAS', price: 16.90,  duration_months: 1,  order_index: 1 },
    { name: '[ONE X] PACOTE 1 MÊS COM ADULTO',         price: 17.90,  duration_months: 1,  order_index: 2 },
    { name: '[ONE X] PACOTE 1 MÊS COM ADULTO 2 TELAS', price: 20.90,  duration_months: 1,  order_index: 3 },
    { name: '[ONE X] PACOTE 3 MESES SEM ADULTO',       price: 29.90,  duration_months: 3,  order_index: 4 },
    { name: '[ONE X] PACOTE 3 MESES COM ADULTO',       price: 44.90,  duration_months: 3,  order_index: 5 },
    { name: '[ONE X] PACOTE 6 MESES SEM ADULTO',       price: 54.90,  duration_months: 6,  order_index: 6 },
    { name: '[ONE X] PACOTE 6 MESES COM ADULTO',       price: 82.90,  duration_months: 6,  order_index: 7 },
    { name: '[ONE X] PACOTE 12 MESES SEM ADULTO',      price: 99.90,  duration_months: 12, order_index: 8 },
    { name: '[ONE X] PACOTE 12 MESES COM ADULTO',      price: 149.90, duration_months: 12, order_index: 9 },
  ];

  try {
    // 1. Save streaming plans to system_settings
    const { error: settingsErr } = await supabase
      .from('system_settings')
      .upsert({ key: 'plans_config', value: JSON.stringify(STREAMING_PLANS) }, { onConflict: 'key' });
    if (settingsErr) throw new Error('streaming plans: ' + settingsErr.message);

    // 2. Upsert IPTV plans (insert if missing, update price if exists)
    const { data: existingIptv, error: fetchErr } = await supabase
      .from('iptv_plans')
      .select('id, name');

    let iptvResult = 'skipped (table missing)';
    if (!fetchErr) {
      const byName = {};
      for (const row of existingIptv || []) byName[row.name.toLowerCase()] = row.id;

      let inserted = 0, updated = 0;
      for (const p of IPTV_PRICES) {
        const existId = byName[p.name.toLowerCase()];
        if (existId) {
          const { error } = await supabase.from('iptv_plans')
            .update({ price: p.price, duration_months: p.duration_months })
            .eq('id', existId);
          if (!error) updated++;
        } else {
          const { error } = await supabase.from('iptv_plans')
            .insert({ name: p.name, price: p.price, duration_months: p.duration_months, is_active: true, order_index: p.order_index });
          if (!error) inserted++;
        }
      }
      iptvResult = `${inserted} inserted, ${updated} updated`;
    }

    res.json({
      ok: true,
      streaming_plans: STREAMING_PLANS.length,
      iptv_plans: iptvResult,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Ajuda / FAQ (gerido no admin, exibido no app/site) ──
router.get('/help', async (req, res) => {
  try {
    const { data, error } = await supabase.from('help_articles').select('*').order('order_index');
    if (error) throw error;
    res.json(data || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/help', async (req, res) => {
  try {
    const { question, answer, order_index, is_active } = req.body;
    if (!question?.trim() || !answer?.trim()) {
      return res.status(400).json({ error: 'Pergunta e resposta são obrigatórias' });
    }
    const { data, error } = await supabase
      .from('help_articles')
      .insert({
        question: question.trim(),
        answer: answer.trim(),
        order_index: order_index || 0,
        is_active: is_active !== false,
      })
      .select()
      .single();
    if (error) throw error;
    res.status(201).json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/help/:id', async (req, res) => {
  try {
    const { question, answer, order_index, is_active } = req.body;
    const updates = {};
    if (question !== undefined) updates.question = question.trim();
    if (answer !== undefined) updates.answer = answer.trim();
    if (order_index !== undefined) updates.order_index = order_index;
    if (is_active !== undefined) updates.is_active = is_active;

    const { data, error } = await supabase
      .from('help_articles').update(updates).eq('id', req.params.id).select().single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/help/:id', async (req, res) => {
  try {
    const { error } = await supabase.from('help_articles').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Relatórios de catálogo (versão Cinema, sequências/temporadas faltando) ──
const reportJobs = new Map();
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Filmes que já têm a versão "Cinema" enviada — consulta direta, sem TMDB.
router.get('/reports/cinema-versions', async (req, res) => {
  try {
    const { data, error } = await fetchAll(() => supabase
      .from('movies')
      .select('id, title, year, poster_url, file_cinema, is_active')
      .not('file_cinema', 'is', null)
      .neq('file_cinema', '') // campo "limpo" no admin fica '' e não null — não conta
      .order('title'));
    if (error) throw error;
    const items = data.map(({ file_cinema, ...m }) => m);
    res.json({ count: items.length, items });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/reports/job-status', (req, res) => {
  const { jobId } = req.query;
  const job = reportJobs.get(jobId);
  if (!job) return res.status(404).json({ error: 'Job não encontrado (o servidor pode ter reiniciado — rode de novo)' });
  res.json(job);
});

// Normaliza título pra comparar ("Homem-Aranha: Sem Volta" == "homem aranha sem volta")
const normTitle = (t) => String(t || '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// GET no TMDB com nova tentativa quando bate rate limit (429) ou rede falha
async function tmdbGet(path, params = {}) {
  const axios = require('axios');
  for (let attempt = 0; ; attempt++) {
    try {
      const { data } = await axios.get(`https://api.themoviedb.org/3${path}`, {
        params: { api_key: process.env.TMDB_API_KEY, language: 'pt-BR', ...params }, timeout: 15000,
      });
      return data;
    } catch (e) {
      const status = e.response?.status;
      if (status === 404 || attempt >= 3) throw e;
      await sleep(status === 429 ? 2000 * (attempt + 1) : 800 * (attempt + 1));
    }
  }
}

// Filmes cuja franquia (coleção no TMDB) tem filme já lançado que ainda não
// está no catálogo. Separa em CONTINUAÇÃO (lançado depois do último filme da
// franquia que você tem) e ANTERIOR (filme mais antigo da franquia que falta).
router.post('/reports/missing-sequels', async (req, res) => {
  // Todos os filmes (ativos ou não): se já está cadastrado, não é "faltando"
  const { data: allMovies, error } = await fetchAll(() => supabase
    .from('movies').select('id, title, original_title, tmdb_id, year, is_active').order('id'));
  if (error) return res.status(500).json({ error: error.message });
  const movies = allMovies.filter(m => m.tmdb_id && m.is_active !== false);

  const jobId = `msq_${Date.now()}`;
  reportJobs.set(jobId, { total: movies.length, done: 0, running: true, items: [], errors: 0 });
  res.json({ ok: true, jobId, total: movies.length });

  (async () => {
    const job = reportJobs.get(jobId);
    const ourTmdbIds = new Set(allMovies.filter(m => m.tmdb_id).map(m => String(m.tmdb_id)));
    // Fallback por título+ano (filme cadastrado com tmdb_id errado/sem tmdb_id)
    const ourTitles = new Set();
    for (const m of allMovies) {
      for (const t of [m.title, m.original_title]) {
        if (t) { ourTitles.add(`${normTitle(t)}|${m.year || ''}`); ourTitles.add(normTitle(t)); }
      }
    }
    const inCatalog = (p) => {
      if (ourTmdbIds.has(String(p.id))) return true;
      const y = (p.release_date || '').slice(0, 4);
      return [p.title, p.original_title].some(t => t && (ourTitles.has(`${normTitle(t)}|${y}`)));
    };
    const collectionsSeen = new Set();
    const today = new Date().toISOString().slice(0, 10);

    for (const movie of movies) {
      try {
        const details = await tmdbGet(`/movie/${movie.tmdb_id}`);
        const coll = details.belongs_to_collection;
        if (coll && !collectionsSeen.has(coll.id)) {
          collectionsSeen.add(coll.id);
          await sleep(260);
          const collData = await tmdbGet(`/collection/${coll.id}`);
          const parts = (collData.parts || [])
            .filter(p => p.release_date && p.release_date <= today)
            .sort((a, b) => a.release_date.localeCompare(b.release_date));
          const owned = parts.filter(inCatalog);
          const lastOwned = owned.length ? owned[owned.length - 1].release_date : null;
          const firstOwned = owned.length ? owned[0].release_date : null;
          for (const p of parts) {
            if (inCatalog(p)) continue;
            job.items.push({
              tmdb_id: p.id,
              title: p.title,
              release_date: p.release_date,
              poster_path: p.poster_path ? `https://image.tmdb.org/t/p/w200${p.poster_path}` : null,
              collection: collData.name || coll.name,
              foundVia: movie.title,
              kind: lastOwned && p.release_date > lastOwned ? 'continuacao'
                : firstOwned && p.release_date < firstOwned ? 'anterior' : 'meio',
            });
          }
        }
      } catch (e) {
        job.errors++;
        console.error(`[missing-sequels] erro em "${movie.title}" (tmdb ${movie.tmdb_id}):`, e.message);
      }
      job.done++;
      await sleep(260);
    }
    const order = { continuacao: 0, meio: 1, anterior: 2 };
    job.items.sort((a, b) => order[a.kind] - order[b.kind] || b.release_date.localeCompare(a.release_date));
    job.running = false;
    console.log(`[missing-sequels] Concluído: ${job.items.length} filme(s) faltando`);
  })();
});

// Séries com temporada OU episódio já lançado no TMDB que ainda não está no
// catálogo (temporada inteira faltando, ou episódios faltando dentro dela).
router.post('/reports/missing-seasons', async (req, res) => {
  const { data: seriesList, error } = await fetchAll(() => supabase
    .from('series').select('id, title, tmdb_id').not('tmdb_id', 'is', null).eq('is_active', true).order('id'));
  if (error) return res.status(500).json({ error: error.message });

  // Todos os episódios (antes vinha só 1000 de 3500+ e acusava temporada faltando sem faltar)
  const { data: epRows, error: epErr } = await fetchAll(() => supabase
    .from('episodes').select('series_id, season_number, episode_number').order('id'));
  if (epErr) return res.status(500).json({ error: epErr.message });
  const epsBySeries = new Map(); // series_id -> Map(season -> Set(ep))
  for (const e of epRows) {
    if (!epsBySeries.has(e.series_id)) epsBySeries.set(e.series_id, new Map());
    const m = epsBySeries.get(e.series_id);
    if (!m.has(e.season_number)) m.set(e.season_number, new Set());
    m.get(e.season_number).add(e.episode_number);
  }

  const jobId = `mss_${Date.now()}`;
  reportJobs.set(jobId, { total: seriesList.length, done: 0, running: true, items: [], errors: 0 });
  res.json({ ok: true, jobId, total: seriesList.length });

  (async () => {
    const job = reportJobs.get(jobId);
    const today = new Date().toISOString().slice(0, 10);

    for (const serie of seriesList) {
      try {
        const details = await tmdbGet(`/tv/${serie.tmdb_id}`);
        const have = epsBySeries.get(serie.id) || new Map();
        const haveSeasons = [...have.keys()].filter(n => n > 0).sort((a, b) => a - b);
        const aired = (details.seasons || [])
          .filter(s => s.season_number > 0 && s.air_date && s.air_date <= today && s.episode_count > 0)
          .sort((a, b) => a.season_number - b.season_number);

        const missingSeasons = [];
        const partialSeasons = []; // { season, have, aired, missing: [eps] }
        for (const s of aired) {
          const got = have.get(s.season_number);
          if (!got || got.size === 0) { missingSeasons.push(s.season_number); continue; }
          if (got.size >= s.episode_count) continue;
          // Tem menos episódios que o TMDB: confere quais já foram ao ar
          await sleep(260);
          const sd = await tmdbGet(`/tv/${serie.tmdb_id}/season/${s.season_number}`);
          const airedEps = (sd.episodes || []).filter(e => e.air_date && e.air_date <= today).map(e => e.episode_number);
          const missing = airedEps.filter(n => !got.has(n));
          if (missing.length) {
            partialSeasons.push({ season: s.season_number, have: got.size, aired: airedEps.length, missing });
          }
        }

        if (missingSeasons.length || partialSeasons.length) {
          const lo = haveSeasons.length ? haveSeasons[0] : null;
          const hi = haveSeasons.length ? haveSeasons[haveSeasons.length - 1] : null;
          job.items.push({
            id: serie.id,
            title: serie.title,
            have: haveSeasons,
            missing: missingSeasons,
            partial: partialSeasons,
            missingEpisodes: partialSeasons.reduce((n, p) => n + p.missing.length, 0),
            kind: !missingSeasons.length ? 'episodios'
              : haveSeasons.length === 0 ? 'sem_nenhuma'
              : missingSeasons.some(n => n < lo)
                ? (missingSeasons.some(n => n > hi) ? 'ambas' : 'anterior')
                : missingSeasons.some(n => n > hi) ? 'seguinte' : 'meio',
          });
        }
      } catch (e) {
        job.errors++;
        console.error(`[missing-seasons] erro em "${serie.title}" (tmdb ${serie.tmdb_id}):`, e.message);
      }
      job.done++;
      await sleep(260);
    }
    job.items.sort((a, b) => a.title.localeCompare(b.title));
    job.running = false;
    console.log(`[missing-seasons] Concluído: ${job.items.length} série(s) com temporada/episódio faltando`);
  })();
});

// Cruza o banco (URLs de vídeo salvas) com a listagem REAL de arquivos na B2,
// pra achar de uma vez arquivos que sumiram do armazenamento (like Loki S01E06
// e o dublado do Bad Boys — some cliente pega 404 igual pra todo mundo, não é
// bug de cache/dispositivo, o arquivo mesmo não existe mais na B2).
router.post('/reports/missing-files', async (req, res) => {
  const { supabase } = require('../services/supabase');
  const { listFiles } = require('../services/backblaze');
  const CDN = (process.env.CDN_BASE_URL || '').replace(/\/$/, '');

  const jobId = `mf_${Date.now()}`;
  reportJobs.set(jobId, { total: 0, done: 0, running: true, items: [] });
  res.json({ ok: true, jobId });

  (async () => {
    const job = reportJobs.get(jobId);
    try {
      const b2Files = await listFiles('', 200000);
      const b2Set = new Set(b2Files.map(f => f.fileName));

      const VIDEO_FIELDS = ['file_dubbing', 'file_subtitled', 'file_cinema', 'file_4k', 'file_color', 'file_bw'];
      const toCheck = []; // {table, id, title, field, key}

      for (const table of ['movies', 'episodes']) {
        const fields = table === 'movies' ? VIDEO_FIELDS : VIDEO_FIELDS.filter(f => f !== 'file_4k');
        for (let from = 0; ; from += 1000) {
          const { data, error } = await supabase.from(table)
            .select(['id', 'title', ...fields].join(', ')).range(from, from + 999);
          if (error) throw new Error(`${table}: ${error.message}`);
          for (const row of data || []) {
            for (const field of fields) {
              const url = row[field];
              if (!url || !url.startsWith(CDN)) continue;
              let key;
              try { key = decodeURIComponent(url.slice(CDN.length + 1)); } catch { key = url.slice(CDN.length + 1); }
              toCheck.push({ table, id: row.id, title: row.title, field, key });
            }
          }
          if (!data || data.length < 1000) break;
        }
      }

      job.total = toCheck.length;
      for (const c of toCheck) {
        if (!b2Set.has(c.key)) {
          job.items.push({ table: c.table, id: c.id, title: c.title, field: c.field, key: c.key });
        }
        job.done++;
      }
      job.running = false;
      console.log(`[missing-files] Concluído: ${job.items.length} arquivo(s) ausente(s) de ${job.total} verificados`);
    } catch (e) {
      job.running = false;
      job.error = e.message;
      console.error('[missing-files] erro:', e.message);
    }
  })();
});

// Atualiza nome/sinopse/imagem/duração dos episódios já cadastrados a
// partir do TMDB — pra quando a série é "corrigida" pra outro título
// (ex: trocou de "Dark Shadows" pra "Dark") os episódios acompanham, em
// vez de ficarem com os dados antigos. Nunca mexe nos arquivos de vídeo.
const episodeRefreshJobs = new Map();

router.post('/series/:id/refresh-episodes', async (req, res) => {
  try {
    const { data: serie, error: serieErr } = await supabase
      .from('series').select('id, title, tmdb_id').eq('id', req.params.id).single();
    if (serieErr || !serie) return res.status(404).json({ error: 'Série não encontrada' });
    if (!serie.tmdb_id) return res.status(400).json({ error: 'Série sem tmdb_id — busque no TMDB e salve primeiro' });

    const { data: episodes, error: epErr } = await fetchAll(() => supabase
      .from('episodes').select('id, season_number, episode_number')
      .eq('series_id', serie.id).order('season_number').order('episode_number'));
    if (epErr) throw epErr;
    if (!episodes || episodes.length === 0) {
      return res.json({ ok: true, jobId: null, total: 0, message: 'Nenhum episódio cadastrado.' });
    }

    const jobId = `eprefresh_${Date.now()}`;
    episodeRefreshJobs.set(jobId, { total: episodes.length, done: 0, errors: 0, running: true, lastError: '' });
    res.json({ ok: true, jobId, total: episodes.length });

    (async () => {
      const { getEpisodeDetails } = require('../services/tmdb');
      const TMDB_IMG = 'https://image.tmdb.org/t/p/w500';
      const job = episodeRefreshJobs.get(jobId);
      // 1 consulta por temporada (não por episódio) e 404 = "TMDB não tem esse
      // número" (episódio fora do lugar), não é falha de rede.
      const seasonCache = new Map();
      for (const ep of episodes) {
        try {
          if (!seasonCache.has(ep.season_number)) {
            let eps = null;
            try {
              const sd = await tmdbGet(`/tv/${serie.tmdb_id}/season/${ep.season_number}`);
              eps = new Map((sd.episodes || []).map(e => [e.episode_number, e]));
            } catch (e) {
              if (e.response?.status !== 404) throw e;
              eps = new Map();
            }
            seasonCache.set(ep.season_number, eps);
            await new Promise(r => setTimeout(r, 260));
          }
          const details = seasonCache.get(ep.season_number).get(ep.episode_number);
          if (details) {
            await supabase.from('episodes').update({
              title: details.name || null,
              synopsis: details.overview || null,
              thumbnail_url: details.still_path ? `${TMDB_IMG}${details.still_path}` : null,
              duration: details.runtime || null,
              air_date: details.air_date || null,
              tmdb_episode_id: details.id || null,
            }).eq('id', ep.id);
          } else {
            job.notFound = (job.notFound || 0) + 1;
            job.lastError = `T${ep.season_number}E${ep.episode_number}: não existe no TMDB`;
          }
          job.done++;
        } catch (e) {
          job.errors++;
          job.lastError = `T${ep.season_number}E${ep.episode_number}: ${e.message?.slice(0, 100)}`;
        }
      }
      job.running = false;
      console.log(`[refresh-episodes] "${serie.title}": ${job.done - job.errors} ok, ${job.errors} erros`);
    })();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Reorganizar episódios com numeração absoluta (ex.: One Piece) ──────────
// Animes longos vêm com o episódio "absoluto" no nome do arquivo (ep 1 a
// 1100+, tudo temporada 1) e antes o importador só lia 2 dígitos — "S01E062"
// virava E06. Aqui relemos o nome de cada arquivo já cadastrado, convertemos
// pra temporada/episódio do TMDB e movemos o vídeo pro lugar certo.
const EP_FILE_FIELDS = ['file_dubbing', 'file_subtitled', 'file_cinema', 'file_color', 'file_bw'];

async function planRenumber(seriesId) {
  const { extractInfo, resolveEpisodeNumber, seasonFromPath, getSeasonMap, getDetails } = require('../../tmdb-bot');
  const { data: serie, error: sErr } = await supabase
    .from('series').select('id, title, tmdb_id').eq('id', seriesId).single();
  if (sErr || !serie) throw Object.assign(new Error('Série não encontrada'), { status: 404 });
  if (!serie.tmdb_id) throw Object.assign(new Error('Série sem tmdb_id — busque no TMDB e salve primeiro'), { status: 400 });

  const details = await getDetails(serie.tmdb_id, 'series');
  const { data: episodes, error } = await fetchAll(() => supabase
    .from('episodes').select(`id, season_number, episode_number, ${EP_FILE_FIELDS.join(', ')}`)
    .eq('series_id', seriesId).order('id'));
  if (error) throw error;
  // Números reais dos episódios de cada temporada no TMDB (One Piece: T2 = E62..E77)
  const seasonMap = (episodes || []).length ? await getSeasonMap(serie.tmdb_id, details) : [];

  const moves = [];       // { from:{season,episode,id}, to:{season,episode}, field, url, file }
  const unknown = [];     // arquivos sem número de episódio no nome
  for (const ep of episodes || []) {
    for (const field of EP_FILE_FIELDS) {
      const url = ep[field];
      if (!url) continue;
      const file = decodeURIComponent(String(url).split('/').pop() || '');
      const info = extractInfo(file);
      let target = null;
      if (info.episode) {
        // Sem temporada no nome: usa a pasta "TemporadaNN" (upload por temporada)
        const season = info.season || seasonFromPath(url);
        target = resolveEpisodeNumber(details, season, info.episode, seasonMap);
      } else {
        // Sem número no nome: usa a temporada/episódio do próprio registro
        // (ex.: T2E1 no One Piece vira T2E62, que é como o TMDB numera)
        target = resolveEpisodeNumber(details, ep.season_number, ep.episode_number, seasonMap);
      }
      if (!target) { if (!info.episode) unknown.push({ season: ep.season_number, episode: ep.episode_number, file }); continue; }
      if (target.season !== ep.season_number || target.episode !== ep.episode_number) {
        moves.push({
          from: { id: ep.id, season: ep.season_number, episode: ep.episode_number },
          to: { season: target.season, episode: target.episode },
          field, url, file,
        });
      }
    }
  }
  // Dois arquivos indo pro mesmo lugar/versão = conflito (não move nenhum dos dois)
  const keyOf = m => `${m.to.season}-${m.to.episode}-${m.field}`;
  const count = {};
  moves.forEach(m => { count[keyOf(m)] = (count[keyOf(m)] || 0) + 1; });
  const conflicts = moves.filter(m => count[keyOf(m)] > 1);
  const okMoves = moves.filter(m => count[keyOf(m)] === 1);
  return { serie, details, episodes: episodes || [], moves: okMoves, conflicts, unknown };
}

router.get('/series/:id/renumber-preview', async (req, res) => {
  try {
    const plan = await planRenumber(req.params.id);
    res.json({
      total: plan.episodes.length,
      moves: plan.moves.map(m => ({ from: m.from, to: m.to, field: m.field, file: m.file })),
      conflicts: plan.conflicts.map(m => ({ from: m.from, to: m.to, field: m.field, file: m.file })),
      unknownCount: plan.unknown.length,
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Executa um plano: move os arquivos e completa nome/sinopse/imagem do TMDB.
// onlyMissingMeta: só busca dados pros episódios sem nome/imagem (e os movidos).
async function applyRenumberPlan(plan, job, { onlyMissingMeta = false } = {}) {
  const TMDB_IMG = 'https://image.tmdb.org/t/p/w500';
  const sourceIds = new Set();
  const touched = new Set(); // "s-e" que receberam arquivo

  // 1) Move em duas fases: primeiro limpa TODAS as origens, depois grava os
  // destinos — senão um arquivo recém-chegado em T2E1 seria apagado quando o
  // vídeo antigo de T2E1 fosse movido adiante.
  for (const m of plan.moves) {
    try {
      const { error } = await supabase.from('episodes').update({ [m.field]: null }).eq('id', m.from.id);
      if (error) throw error;
      sourceIds.add(m.from.id);
    } catch (e) {
      m.failed = true;
      job.errors++;
      job.lastError = `${m.file}: ${e.message?.slice(0, 100)}`;
    }
  }
  for (const m of plan.moves) {
    if (m.failed) continue;
    try {
      const { data: existing } = await supabase.from('episodes').select('id')
        .eq('series_id', plan.serie.id).eq('season_number', m.to.season).eq('episode_number', m.to.episode).maybeSingle();
      if (existing) {
        await supabase.from('episodes').update({ [m.field]: m.url }).eq('id', existing.id);
      } else {
        await supabase.from('episodes').insert({
          series_id: plan.serie.id, season_number: m.to.season, episode_number: m.to.episode,
          [m.field]: m.url, is_active: true,
        });
      }
      touched.add(`${m.to.season}-${m.to.episode}`);
      job.moved = (job.moved || 0) + 1;
    } catch (e) {
      job.errors++;
      job.lastError = `${m.file}: ${e.message?.slice(0, 100)}`;
    }
  }

  // 2) Apaga registros que ficaram sem nenhum vídeo
  for (const id of sourceIds) {
    const { data: row } = await supabase.from('episodes').select(`id, ${EP_FILE_FIELDS.join(', ')}`).eq('id', id).maybeSingle();
    if (row && !EP_FILE_FIELDS.some(f => row[f])) {
      await supabase.from('episodes').delete().eq('id', id);
    }
  }

  // 3) Nome/sinopse/imagem do TMDB — 1 consulta por TEMPORADA (não por episódio)
  const { data: all } = await fetchAll(() => supabase.from('episodes')
    .select('id, season_number, episode_number, title, thumbnail_url').eq('series_id', plan.serie.id).order('id'));
  const need = (all || []).filter(ep => !onlyMissingMeta || !ep.title || !ep.thumbnail_url
    || touched.has(`${ep.season_number}-${ep.episode_number}`));
  const bySeason = new Map();
  for (const ep of need) {
    if (!bySeason.has(ep.season_number)) bySeason.set(ep.season_number, []);
    bySeason.get(ep.season_number).push(ep);
  }
  for (const [season, eps] of bySeason) {
    try {
      const sd = await tmdbGet(`/tv/${plan.serie.tmdb_id}/season/${season}`);
      const byNum = new Map((sd.episodes || []).map(e => [e.episode_number, e]));
      for (const ep of eps) {
        const d = byNum.get(ep.episode_number);
        if (!d) continue; // episódio que o TMDB ainda não tem
        await supabase.from('episodes').update({
          title: d.name || null,
          synopsis: d.overview || null,
          thumbnail_url: d.still_path ? `${TMDB_IMG}${d.still_path}` : null,
          duration: d.runtime || null,
          air_date: d.air_date || null,
          tmdb_episode_id: d.id || null,
        }).eq('id', ep.id);
        job.updated = (job.updated || 0) + 1;
      }
    } catch (e) {
      if (e.response?.status !== 404) { job.errors++; job.lastError = `T${season}: ${e.message?.slice(0, 100)}`; }
    }
    await sleep(260);
  }
  await supabase.from('series').update({ total_seasons: plan.details.number_of_seasons || null }).eq('id', plan.serie.id);
}

router.post('/series/:id/renumber-apply', async (req, res) => {
  try {
    const plan = await planRenumber(req.params.id);
    const jobId = `renumber_${Date.now()}`;
    const job = { total: 1, done: 0, errors: 0, running: true, lastError: '', phase: 'moving' };
    episodeRefreshJobs.set(jobId, job);
    res.json({ ok: true, jobId, total: plan.moves.length });
    (async () => {
      job.phase = 'metadata';
      await applyRenumberPlan(plan, job);
      job.done = 1;
      job.running = false;
      console.log(`[renumber] "${plan.serie.title}": ${job.moved || 0} movido(s), ${job.updated || 0} atualizado(s), ${job.errors} erro(s)`);
    })();
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// ── Corrigir episódios de TODAS as séries já cadastradas ─────────────────────
// 1) scan: pra cada série, vê quantos arquivos estão na temporada/episódio
//    errados (numeração absoluta, "S01E062" lido como E06...) e quantos
//    episódios estão sem nome/imagem.
// 2) apply: corrige as séries escolhidas.
router.post('/reports/episodes-scan', async (req, res) => {
  const { data: seriesList, error } = await fetchAll(() => supabase
    .from('series').select('id, title, tmdb_id').not('tmdb_id', 'is', null).order('title'));
  if (error) return res.status(500).json({ error: error.message });

  const jobId = `epscan_${Date.now()}`;
  reportJobs.set(jobId, { total: seriesList.length, done: 0, running: true, items: [], errors: 0 });
  res.json({ ok: true, jobId, total: seriesList.length });

  (async () => {
    const job = reportJobs.get(jobId);
    for (const s of seriesList) {
      try {
        const plan = await planRenumber(s.id);
        const noMeta = plan.episodes.length
          ? (await fetchAll(() => supabase.from('episodes').select('id, title, thumbnail_url')
              .eq('series_id', s.id).order('id'))).data.filter(e => !e.title || !e.thumbnail_url).length
          : 0;
        if (plan.moves.length || noMeta || plan.conflicts.length) {
          job.items.push({
            id: s.id, title: s.title, episodes: plan.episodes.length,
            moves: plan.moves.length, conflicts: plan.conflicts.length, noMeta,
            sample: plan.moves.slice(0, 3).map(m => `T${m.from.season}E${m.from.episode} → T${m.to.season}E${m.to.episode}`),
          });
        }
      } catch (e) {
        job.errors++;
        console.error(`[episodes-scan] "${s.title}":`, e.message);
      }
      job.done++;
      await sleep(260);
    }
    job.running = false;
    console.log(`[episodes-scan] ${job.items.length} série(s) com episódio a corrigir`);
  })();
});

router.post('/reports/episodes-fix', async (req, res) => {
  const ids = Array.isArray(req.body?.seriesIds) ? req.body.seriesIds : [];
  if (!ids.length) return res.status(400).json({ error: 'Nenhuma série selecionada' });
  const jobId = `epfix_${Date.now()}`;
  reportJobs.set(jobId, { total: ids.length, done: 0, running: true, items: [], errors: 0, moved: 0, updated: 0, lastError: '' });
  res.json({ ok: true, jobId, total: ids.length });

  (async () => {
    const job = reportJobs.get(jobId);
    for (const id of ids) {
      try {
        const plan = await planRenumber(id);
        job.current = plan.serie.title;
        await applyRenumberPlan(plan, job, { onlyMissingMeta: true });
      } catch (e) {
        job.errors++;
        job.lastError = e.message?.slice(0, 120);
      }
      job.done++;
    }
    job.current = null;
    job.running = false;
    console.log(`[episodes-fix] ${ids.length} série(s): ${job.moved} movido(s), ${job.updated} atualizado(s), ${job.errors} erro(s)`);
  })();
});

// Fora de /series/:id pra não colidir com a rota GET /series/:id (que
// casaria "refresh-episodes-status" como se fosse um ID de série).
router.get('/episode-refresh-status', (req, res) => {
  const { jobId } = req.query;
  const job = episodeRefreshJobs.get(jobId);
  if (!job) return res.status(404).json({ error: 'Job não encontrado' });
  res.json(job);
});

// POST /api/admin/backfill-release-dates - preenche a data real de lancamento
// (TMDB) dos filmes/series que ainda nao tem. Roda em segundo plano.
let backfillState = { running: false, done: 0, total: 0, failed: 0 };
router.get('/backfill-release-dates', (req, res) => res.json(backfillState));
router.post('/backfill-release-dates', async (req, res) => {
  if (backfillState.running) return res.json(backfillState);
  const axios = require('axios');
  const [m, se] = await Promise.all([
    supabase.from('movies').select('id, tmdb_id').is('release_date', null).not('tmdb_id', 'is', null),
    supabase.from('series').select('id, tmdb_id').is('release_date', null).not('tmdb_id', 'is', null),
  ]);
  const jobs = [
    ...(m.data || []).map(r => ({ ...r, table: 'movies', ep: 'movie', field: 'release_date' })),
    ...(se.data || []).map(r => ({ ...r, table: 'series', ep: 'tv', field: 'first_air_date' })),
  ];
  backfillState = { running: true, done: 0, total: jobs.length, failed: 0 };
  res.json(backfillState);
  (async () => {
    let idx = 0;
    const worker = async () => {
      while (idx < jobs.length) {
        const j = jobs[idx++];
        try {
          const { data } = await axios.get('https://api.themoviedb.org/3/' + j.ep + '/' + j.tmdb_id, { params: { api_key: process.env.TMDB_API_KEY }, timeout: 8000 });
          const d = data[j.field];
          if (d) await supabase.from(j.table).update({ release_date: d }).eq('id', j.id);
        } catch { backfillState.failed++; }
        backfillState.done++;
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    backfillState.running = false;
  })();
});

// ---- contagens dos chips (Todos, Em destaque, No banner...) ----
router.get('/content-counts', async (req, res) => {
  try {
    const kind = req.query.type === 'series' ? 'series' : 'movies';
    const filters = ['', 'featured', 'banner', 'recent', 'no_poster', ...(kind === 'movies' ? ['no_video', 'no_subtitle'] : []), 'hidden'];
    const counts = {};
    await Promise.all(filters.map(async f => {
      const q = applyContentFilter(supabase.from(kind).select('id', { count: 'exact', head: true }), f, kind);
      const { count } = await q;
      counts[f || 'all'] = count || 0;
    }));
    res.json(counts);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ---- ações em massa: destacar / banner / ocultar ----
router.post('/bulk', async (req, res) => {
  try {
    const { type, ids, patch } = req.body || {};
    const table = type === 'series' ? 'series' : 'movies';
    if (!Array.isArray(ids) || !ids.length || ids.length > 200) return res.status(400).json({ error: 'ids inválidos' });
    const allowed = ['is_featured', 'in_banner', 'is_active'];
    const clean = {};
    for (const k of allowed) if (typeof patch?.[k] === 'boolean') clean[k] = patch[k];
    if (!Object.keys(clean).length) return res.status(400).json({ error: 'nada para alterar' });
    if (clean.in_banner === true) {
      // entra no fim da fila de banners
      const [m, se] = await Promise.all([
        supabase.from('movies').select('banner_order').eq('in_banner', true).order('banner_order', { ascending: false }).limit(1),
        supabase.from('series').select('banner_order').eq('in_banner', true).order('banner_order', { ascending: false }).limit(1),
      ]);
      clean.banner_order = Math.max(m.data?.[0]?.banner_order ?? 0, se.data?.[0]?.banner_order ?? 0) + 1;
    }
    if (clean.in_banner === false) clean.banner_order = null;
    const { error } = await supabase.from(table).update(clean).in('id', ids);
    if (error) throw error;
    res.json({ ok: true, updated: ids.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ---- banners da Home ----
router.get('/banners', async (req, res) => {
  try {
    const [m, se] = await Promise.all([
      supabase.from('movies').select('id, title, year, backdrop_url, poster_url, genres, banner_order').eq('in_banner', true).eq('is_active', true),
      supabase.from('series').select('id, title, year_start, backdrop_url, poster_url, genres, banner_order').eq('in_banner', true).eq('is_active', true),
    ]);
    const items = [
      ...(m.data || []).map(x => ({ ...x, type: 'movie' })),
      ...(se.data || []).map(x => ({ ...x, type: 'series', year: x.year_start })),
    ].sort((a, b) => (a.banner_order ?? 99) - (b.banner_order ?? 99));
    res.json(items);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put('/banners/order', async (req, res) => {
  try {
    const list = Array.isArray(req.body?.items) ? req.body.items : [];
    await Promise.all(list.map((it, idx) => supabase
      .from(it.type === 'series' ? 'series' : 'movies').update({ banner_order: idx + 1 }).eq('id', it.id)));
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ---- ativa pedido IPTV já com usuário/senha do servidor ----
router.post('/iptv/orders/:id/activate-with-credentials', (req, res) => {
  const { xc_username, xc_password } = req.body || {};
  if (!xc_username || !xc_password) return res.status(400).json({ error: 'Informe usuário e senha do servidor' });
  return activateIptvOrder(req, res, { username: xc_username, password: xc_password });
});

// ---- busca de usuário (vincular IPTV sem rolar a lista inteira) ----
router.get('/users-search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().replace(/[%_,()]/g, ' ');
    if (q.length < 2) return res.json([]);
    const { data, error } = await supabase.from('users').select('id, name, email, plan, plan_expires_at')
      .or(`name.ilike.%${q}%,email.ilike.%${q}%`).order('created_at', { ascending: false }).limit(12);
    if (error) throw error;
    res.json(data || []);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ---- integração com o painel IPTV (Sigma) ----
router.get('/sigma/status', async (req, res) => {
  const sigma = require('../services/sigma');
  const out = { configured: sigma.configured(), auto: sigma.autoEnabled() };
  if (!out.configured) return res.json({ ...out, message: 'Defina SIGMA_API_TOKEN no servidor.' });
  try {
    const me = await sigma.me();
    // Diagnóstico: pacote que o teste vai usar e planos sem pacote correspondente no painel
    let check = {};
    try {
      const { pickTrialPackage } = require('../services/iptvTrial');
      const { matchPackage } = require('../services/iptvProvision');
      const packages = await sigma.listPackages();
      const { data: plans } = await supabase.from('iptv_plans').select('name, sigma_package_id').eq('is_active', true);
      const { error: tableError } = await supabase.from('iptv_trials').select('id').limit(1);
      check = {
        trial_package: pickTrialPackage(packages)?.name || null,
        trial_table: !tableError,
        unmatched_plans: (plans || []).filter(p => !p.sigma_package_id && !matchPackage(p, packages)).map(p => p.name),
      };
    } catch (e) { check = { check_error: e.message }; }
    res.json({ ...out, ok: true, username: me.username, credits: me.creditsBalance, integration: me.integrationStatus, ...check });
  }
  catch (e) { res.json({ ...out, ok: false, message: e.message }); }
});
router.get('/sigma/packages', async (req, res) => {
  try {
    const sigma = require('../services/sigma');
    const [pk, sv] = await Promise.all([sigma.listPackages(), sigma.listServers()]);
    res.json({ packages: pk.filter(p => p.is_trial !== 'YES'), servers: sv });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
// Liga/desliga o catálogo do IPTV (a gravação usa PUT /settings/iptv_vod_enabled)
router.get('/iptv/vod-settings', async (req, res) => {
  try { res.json({ enabled: await require('../services/iptvCatalog').enabled() }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// Verifica o que o servidor IPTV entrega de filmes e séries (usa a conta do admin ou a mais recente ativa)
router.get('/iptv/vod-check', async (req, res) => {
  try {
    const catalog = require('../services/iptvCatalog');
    const { data, error } = await supabase.from('iptv_credentials')
      .select('user_id, xc_username, xc_password').eq('active', true).order('updated_at', { ascending: false }).limit(50);
    if (error) throw error;
    const cred = (data || []).find(c => c.user_id === req.user?.id) || data?.[0];
    if (!cred) return res.status(400).json({ error: 'Nenhuma conta IPTV ativa para testar. Vincule uma na aba Credenciais.' });
    res.json({ account: cred.xc_username, enabled: await catalog.enabled(), ...(await catalog.diagnose(cred)) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// tenta (ou refaz) a criação automática de um pedido já pago
router.post('/iptv/orders/:id/provision', async (req, res) => {
  try {
    const { provisionOrder } = require('../services/iptvProvision');
    const { data: order } = await supabase.from('iptv_orders').select('*').eq('id', req.params.id).single();
    if (!order) return res.status(404).json({ error: 'Pedido não encontrado' });
    const c = await provisionOrder(order);
    res.json({ ok: true, username: c.username });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

module.exports = router;
