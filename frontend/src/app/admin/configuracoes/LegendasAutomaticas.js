'use client';

import { useCallback, useEffect, useState } from 'react';
import api from '../../../lib/api';
import styles from '../filmes/novo/page.module.css';

const fmt = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR') : '—');

export default function LegendasAutomaticas() {
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try { setS((await api.get('/admin/subtitles/status')).data); setError(''); }
    catch (e) { setError(e.response?.data?.error || 'Não foi possível ler o estado das legendas.'); }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load]);

  async function act(path, body) {
    setBusy(true);
    try { await api.post(`/admin/subtitles/${path}`, body || {}); await load(); }
    catch (e) { setError(e.response?.data?.error || 'Não deu certo. Tente de novo.'); }
    finally { setBusy(false); }
  }

  return (
    <section className={styles.tmdbBox}>
      <h2 className={styles.sectionTitle}>Legendas automáticas</h2>
      <p style={{ marginTop: 12, color: 'var(--text-muted)' }}>
        Procura sozinho, no OpenSubtitles, a legenda em português de todo filme e episódio que ainda não tem. Fica ligado o tempo todo,
        sem limite de quantidade do nosso lado; se o OpenSubtitles bloquear por limite do dia, espera e continua sozinho.
      </p>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {s?.tableMissing && (
        <p role="alert" className={styles.error}>Falta rodar o SQL <strong>20261202_subtitle_search.sql</strong> no Supabase.</p>
      )}
      {s && !s.hasKey && <p role="alert" className={styles.error}>Falta a chave OPENSUBTITLES_API_KEY no servidor.</p>}
      {s && (
        <>
          <p style={{ marginTop: 12 }}>
            <strong>{s.enabled ? '🟢 Ligado' : '⚪ Desligado'}</strong>
            {s.running && ' · procurando agora…'}
            {s.pausedUntil && ` · pausado pelo limite do dia, volta ${fmt(s.pausedUntil)}`}
          </p>
          <p>
            Sem legenda: <strong>{s.withoutSubtitle}</strong> · na fila agora: <strong>{s.waiting}</strong> ·
            encontradas e salvas: <strong>{s.foundTotal}</strong> · não existem no OpenSubtitles: <strong>{s.missingTotal}</strong>
          </p>
          {!s.hasLogin && (
            <p style={{ color: 'var(--text-muted)' }}>
              Dica: com <strong>OPENSUBTITLES_USERNAME</strong> e <strong>OPENSUBTITLES_PASSWORD</strong> no servidor, o limite diário de downloads é bem maior e a fila anda mais rápido.
            </p>
          )}
          {s.lastError && <p style={{ color: '#ff9800' }}>Último aviso: {s.lastError}</p>}
          <div className={styles.formActions} style={{ flexWrap: 'wrap' }}>
            <button type="button" className={styles.btnSave} disabled={busy} onClick={() => act('toggle', { enabled: !s.enabled })}>
              {s.enabled ? 'Desligar' : 'Ligar'}
            </button>
            <button type="button" className={styles.btnCancel} disabled={busy || !s.enabled} onClick={() => act('run')}>Procurar agora</button>
            {s.missingTotal > 0 && (
              <button type="button" className={styles.btnCancel} disabled={busy || !s.enabled} onClick={() => act('retry')}>Tentar de novo os não encontrados</button>
            )}
          </div>
          {s.missing.length > 0 && (
            <details style={{ marginTop: 12 }}>
              <summary style={{ cursor: 'pointer' }}>Sem legenda disponível ({s.missingTotal}) — mostrando os 50 mais recentes</summary>
              <ul style={{ marginTop: 8, color: 'var(--text-muted)' }}>
                {s.missing.map(m => (
                  <li key={`${m.kind}-${m.content_id}`}>
                    {m.title || m.content_id} — {m.last_error || 'não encontrada'} (tentativa {m.attempts}, próxima {fmt(m.next_try_at)})
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}
