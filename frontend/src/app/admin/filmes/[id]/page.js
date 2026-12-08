'use client';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Image from 'next/image';
import api from '../../../../lib/api';
import styles from '../novo/page.module.css';

export default function EditarFilme() {
  const { id } = useParams();
  const router = useRouter();
  const [form, setForm] = useState(null);
  const [tmdbSearch, setTmdbSearch] = useState('');
  const [tmdbLoading, setTmdbLoading] = useState(false);
  const [tmdbResults, setTmdbResults] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [fetchingSubs, setFetchingSubs] = useState(false);
  const [subsMsg, setSubsMsg] = useState('');
  const [fixingAudio, setFixingAudio] = useState({});
  const [fixMsg, setFixMsg] = useState({});

  useEffect(() => {
    api.get(`/admin/movies?q=&page=1&limit=1000`)
      .then(r => {
        const movie = (r.data.data || []).find(m => m.id === id);
        if (movie) {
          setForm({ ...movie, genres: Array.isArray(movie.genres) ? movie.genres.join(', ') : movie.genres || '' });
        } else {
          setError('Filme não encontrado');
        }
      })
      .catch(() => setError('Erro ao carregar filme'));
  }, [id]);

  function set(key, value) {
    setForm(prev => ({ ...prev, [key]: value }));
  }

  // Busca vários candidatos e deixa o admin escolher — nunca aplica sozinho
  // o "melhor" resultado do TMDB (isso já trouxe filme errado antes, ex:
  // buscar "Dark" e vir "Dark Shadows").
  async function searchTMDB() {
    if (!tmdbSearch.trim()) return;
    setTmdbLoading(true);
    setTmdbResults([]);
    try {
      const { data } = await api.get(`/tmdb/search-multiple?q=${encodeURIComponent(tmdbSearch)}&type=movie`);
      if (!data || data.length === 0) { setError('Não encontrado no TMDB'); return; }
      setTmdbResults(data);
    } catch (err) {
      setError(err.response?.data?.error || 'Erro ao buscar no TMDB');
    } finally {
      setTmdbLoading(false);
    }
  }

  // Só aplica no formulário depois do admin clicar explicitamente num
  // resultado — busca os detalhes completos pelo ID já conhecido (sem
  // buscar por nome de novo, que podia trazer outro título).
  async function applyTmdbResult(item) {
    setTmdbLoading(true);
    try {
      const { data } = await api.get(`/tmdb/details/${item.id}?type=movie`);
      if (!data) { setError('Não encontrado no TMDB'); return; }
      setForm(prev => ({
        ...prev,
        tmdb_id: data.id,
        title: data.title || prev.title,
        original_title: data.original_title || prev.original_title,
        synopsis: data.overview || prev.synopsis,
        year: data.release_date ? data.release_date.split('-')[0] : prev.year,
        duration: data.runtime || prev.duration,
        rating: data.vote_average ? Number(data.vote_average).toFixed(1) : prev.rating,
        genres: data.genres?.map(g => g.name).join(', ') || prev.genres,
        poster_url: data.poster_path ? `https://image.tmdb.org/t/p/w500${data.poster_path}` : prev.poster_url,
        backdrop_url: data.backdrop_path ? `https://image.tmdb.org/t/p/original${data.backdrop_path}` : prev.backdrop_url,
        trailer_url: data.videos?.results?.find(v => v.type === 'Trailer')
          ? `https://www.youtube.com/watch?v=${data.videos.results.find(v => v.type === 'Trailer').key}`
          : prev.trailer_url,
      }));
      setTmdbResults([]);
      setTmdbSearch(data.title || '');
    } catch (err) {
      setError(err.response?.data?.error || 'Erro ao buscar no TMDB');
    } finally {
      setTmdbLoading(false);
    }
  }

  async function fetchSubs() {
    if (!form?.tmdb_id) { setSubsMsg('Erro: filme sem TMDB ID — busque no TMDB primeiro'); return; }
    setFetchingSubs(true);
    setSubsMsg('');
    try {
      const { data } = await api.post('/upload/fetch-subtitles', { tmdbId: form.tmdb_id, movieId: id, movieType: 'movie' });
      const found = Object.keys(data.results || {});
      if (found.length) {
        const updates = {};
        if (data.results.pt) updates.subtitle_pt = data.results.pt;
        if (data.results.en) updates.subtitle_en = data.results.en;
        if (data.results.es) updates.subtitle_es = data.results.es;
        setForm(prev => ({ ...prev, ...updates }));
        setSubsMsg(`Importadas: ${found.map(l => l.toUpperCase()).join(', ')}`);
      } else {
        setSubsMsg('Nenhuma legenda encontrada');
      }
    } catch (e) {
      setSubsMsg(`Erro: ${e.response?.data?.error || e.message}`);
    } finally {
      setFetchingSubs(false);
    }
  }

  async function fixAudio(field) {
    const cdnUrl = form[field];
    if (!cdnUrl) return;
    setFixingAudio(p => ({ ...p, [field]: true }));
    setFixMsg(p => ({ ...p, [field]: 'Verificando áudio…' }));
    try {
      // 1) verificação rápida
      const chk = await api.post('/upload/check-audio', { cdnUrl });
      const { audioInfo, needsRemux } = chk.data;
      const desc = `${audioInfo.codec?.toUpperCase() || '?'} ${audioInfo.profile || ''} ${audioInfo.channels}ch`;

      if (!needsRemux) {
        setFixMsg(p => ({ ...p, [field]: `✓ Áudio OK (${desc}) — sem necessidade de remux` }));
        return;
      }

      // 2) precisa remux — avisa e aguarda confirmação implícita (botão já foi clicado)
      setFixMsg(p => ({ ...p, [field]: `Remuxando (${desc}) → AAC (mantém o 5.1)… pode demorar minutos` }));

      const { data } = await api.post('/upload/fix-audio', {
        cdnUrl, movieId: id, movieType: 'movie', field,
      }, { timeout: 7_200_000 }); // 2h

      if (data.skipped) {
        setFixMsg(p => ({ ...p, [field]: `✓ Áudio já compatível (${desc})` }));
      } else {
        set(field, data.cdnUrl);
        setFixMsg(p => ({ ...p, [field]: `✓ Remuxado! Salve o filme para confirmar.` }));
      }
    } catch (e) {
      const d = e.response?.data;
      const log = d?.log ? `\n${d.log.join('\n')}` : '';
      const msg = (d?.error || e.message || 'Erro desconhecido') + log;
      setFixMsg(p => ({ ...p, [field]: `Erro: ${msg}` }));
    } finally {
      setFixingAudio(p => ({ ...p, [field]: false }));
    }
  }

  async function handleSave(e) {
    e.preventDefault();
    setError('');
    if (!form.title?.trim()) { setError('Título é obrigatório'); return; }
    setSaving(true);
    try {
      const payload = {
        ...form,
        year: form.year ? Number(form.year) : null,
        duration: form.duration ? Number(form.duration) : null,
        rating: form.rating ? Number(form.rating) : null,
        genres: form.genres ? form.genres.split(',').map(g => g.trim()).filter(Boolean) : [],
      };
      await api.put(`/admin/movies/${id}`, payload);
      router.push('/admin/filmes');
    } catch (err) {
      setError(err.response?.data?.error || 'Erro ao salvar');
    } finally {
      setSaving(false);
    }
  }

  if (!form && !error) return <p style={{ color: 'var(--text-muted)' }}>Carregando...</p>;
  if (error && !form) return <p style={{ color: '#ff6b6b' }}>{error}</p>;

  return (
    <div>
      <h1 className={styles.heading}>Editar: {form.title}</h1>

      <div className={styles.tmdbBox}>
        <label className={styles.label}>Atualizar dados do TMDB</label>
        <div className={styles.tmdbRow}>
          <input
            type="text"
            placeholder="Nome do filme..."
            value={tmdbSearch}
            onChange={e => setTmdbSearch(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && (e.preventDefault(), searchTMDB())}
            className={styles.input}
          />
          <button onClick={searchTMDB} disabled={tmdbLoading} className={styles.btnSearch}>
            {tmdbLoading ? 'Buscando...' : 'Buscar TMDB'}
          </button>
        </div>
        {tmdbResults.length > 0 && (
          <div style={{
            marginTop: 10, maxHeight: 320, overflowY: 'auto',
            border: '1px solid var(--border)', borderRadius: 8, background: 'var(--bg-secondary)',
          }}>
            {tmdbResults.map(r => (
              <div
                key={r.id}
                onClick={() => applyTmdbResult(r)}
                style={{
                  display: 'flex', gap: 10, padding: 10, cursor: 'pointer',
                  borderBottom: '1px solid var(--border)', alignItems: 'center',
                }}
                onMouseEnter={e => e.currentTarget.style.background = 'var(--bg-hover)'}
                onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
              >
                {r.poster_url ? (
                  <img src={r.poster_url} alt="" style={{ width: 36, height: 54, borderRadius: 4, objectFit: 'cover', flexShrink: 0 }} />
                ) : (
                  <div style={{ width: 36, height: 54, borderRadius: 4, background: '#242027', flexShrink: 0 }} />
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ color: '#fff', fontSize: 14, fontWeight: 600 }}>{r.title}</div>
                  <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                    {r.year || '—'}{r.original_title && r.original_title !== r.title ? ` · ${r.original_title}` : ''}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <form onSubmit={handleSave} className={styles.form}>
        <div className={styles.row}>
          <div className={styles.col}>
            <label className={styles.label}>Título *</label>
            <input className={styles.input} value={form.title || ''} onChange={e => set('title', e.target.value)} required />
          </div>
          <div className={styles.col}>
            <label className={styles.label}>Título original</label>
            <input className={styles.input} value={form.original_title || ''} onChange={e => set('original_title', e.target.value)} />
          </div>
        </div>

        <div>
          <label className={styles.label}>Sinopse</label>
          <textarea className={styles.textarea} value={form.synopsis || ''} onChange={e => set('synopsis', e.target.value)} rows={4} />
        </div>

        <div className={styles.row4}>
          <div>
            <label className={styles.label}>Ano</label>
            <input className={styles.input} type="number" value={form.year || ''} onChange={e => set('year', e.target.value)} />
          </div>
          <div>
            <label className={styles.label}>Duração (min)</label>
            <input className={styles.input} type="number" value={form.duration || ''} onChange={e => set('duration', e.target.value)} />
          </div>
          <div>
            <label className={styles.label}>Nota</label>
            <input className={styles.input} type="number" step="0.1" min="0" max="10" value={form.rating || ''} onChange={e => set('rating', e.target.value)} />
          </div>
          <div>
            <label className={styles.label}>Classificação</label>
            <select className={styles.input} value={form.age_rating || ''} onChange={e => set('age_rating', e.target.value)}>
              <option value="">—</option>
              {['L','10','12','14','16','18'].map(r => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
        </div>

        <div>
          <label className={styles.label}>Gêneros (separados por vírgula)</label>
          <input className={styles.input} value={form.genres || ''} onChange={e => set('genres', e.target.value)} placeholder="Ação, Aventura, Ficção Científica" />
        </div>

        <div className={styles.row}>
          <div className={styles.col}>
            <label className={styles.label}>URL do Poster</label>
            <input className={styles.input} value={form.poster_url || ''} onChange={e => set('poster_url', e.target.value)} />
          </div>
          <div className={styles.col}>
            <label className={styles.label}>URL do Backdrop</label>
            <input className={styles.input} value={form.backdrop_url || ''} onChange={e => set('backdrop_url', e.target.value)} />
          </div>
        </div>

        {form.poster_url && (
          <Image src={form.poster_url} alt="poster" width={100} height={150} style={{ borderRadius: 4 }} />
        )}

        <div>
          <label className={styles.label}>URL do Trailer (YouTube)</label>
          <input className={styles.input} value={form.trailer_url || ''} onChange={e => set('trailer_url', e.target.value)} />
        </div>

        <hr className={styles.divider} />
        <h3 className={styles.sectionTitle}>Arquivos de Vídeo</h3>

        {['dubbing', 'subtitled', 'cinema', '4k'].map(key => {
          const field = `file_${key}`;
          const label = key === 'dubbing' ? 'Dublado' : key === 'subtitled' ? 'Legendado' : key === 'cinema' ? 'Cinema/Original' : '4K';
          return (
            <div key={key}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem', flexWrap: 'wrap' }}>
                <label className={styles.label} style={{ margin: 0 }}>{label} — URL CDN</label>
                {key === 'subtitled' && form.file_dubbing && (
                  <button type="button" onClick={() => set('file_subtitled', form.file_dubbing)}
                    style={{ fontSize: '0.72rem', padding: '0.15rem 0.5rem', background: 'none', border: '1px solid var(--border)', borderRadius: 4, color: 'var(--text-muted)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                    = Usar Dublado (Dual Audio)
                  </button>
                )}
                {key === 'cinema' && form.file_dubbing && (
                  <button type="button" onClick={() => set('file_cinema', form.file_dubbing)}
                    style={{ fontSize: '0.72rem', padding: '0.15rem 0.5rem', background: 'none', border: '1px solid var(--border)', borderRadius: 4, color: 'var(--text-muted)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                    = Usar Dublado
                  </button>
                )}
                {form[field] && (
                  <button type="button" onClick={() => fixAudio(field)} disabled={fixingAudio[field]}
                    style={{ fontSize: '0.72rem', padding: '0.15rem 0.5rem', background: 'none', border: '1px solid #ff9800', borderRadius: 4, color: '#ff9800', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                    {fixingAudio[field] ? 'Corrigindo…' : 'Corrigir Áudio AAC'}
                  </button>
                )}
                {fixMsg[field] && (
                  <span style={{ fontSize: '0.72rem', color: fixMsg[field].startsWith('Erro') ? '#ff6b6b' : '#4caf50', whiteSpace: 'pre-wrap', display: 'block', marginTop: '0.25rem' }}>
                    {fixMsg[field]}
                  </span>
                )}
              </div>
              <input
                className={styles.input}
                value={form[field] || ''}
                onChange={e => set(field, e.target.value)}
              />
            </div>
          );
        })}

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <h3 className={styles.sectionTitle}>Legendas (.vtt)</h3>
          <button type="button" onClick={fetchSubs} disabled={fetchingSubs} className={styles.btnSearch}
            style={{ fontSize: '0.8rem', padding: '0.35rem 0.75rem' }}>
            {fetchingSubs ? 'Buscando...' : 'Buscar legendas'}
          </button>
          {subsMsg && (
            <span style={{ fontSize: '0.75rem', color: subsMsg.startsWith('Erro') ? '#ff6b6b' : '#4caf50' }}>{subsMsg}</span>
          )}
        </div>
        {[['subtitle_pt', 'Português'], ['subtitle_en', 'Inglês'], ['subtitle_es', 'Espanhol']].map(([key, label]) => (
          <div key={key}>
            <label className={styles.label}>{label}</label>
            <input className={styles.input} value={form[key] || ''} onChange={e => set(key, e.target.value)} />
          </div>
        ))}

        <hr className={styles.divider} />
        <h3 className={styles.sectionTitle}>Destaque</h3>

        <div className={styles.checkRow}>
          <label className={styles.checkLabel}>
            <input type="checkbox" checked={!!form.is_active} onChange={e => set('is_active', e.target.checked)} />
            Ativo (visível no site)
          </label>
          <label className={styles.checkLabel}>
            <input type="checkbox" checked={!!form.is_featured} onChange={e => set('is_featured', e.target.checked)} />
            Destaque (banner)
          </label>
        </div>
        {form.is_featured && (
          <div>
            <label className={styles.label}>Ordem no banner</label>
            <input className={styles.input} type="number" value={form.featured_order || ''} onChange={e => set('featured_order', e.target.value)} style={{ width: 100 }} />
          </div>
        )}

        {error && <p className={styles.error}>{error}</p>}

        <div className={styles.formActions}>
          <button type="submit" className={styles.btnSave} disabled={saving}>
            {saving ? 'Salvando...' : 'Salvar Alterações'}
          </button>
          <button type="button" className={styles.btnCancel} onClick={() => router.push('/admin/filmes')}>Cancelar</button>
        </div>
      </form>
    </div>
  );
}
