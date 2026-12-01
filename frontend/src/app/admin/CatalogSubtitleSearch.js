'use client';

import { useEffect, useState } from 'react';
import api from '../../lib/api';
import styles from './page.module.css';

const endpoint = '/upload/catalog-subtitles';

export default function CatalogSubtitleSearch() {
  const [job, setJob] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const running = Boolean(job?.running);

  useEffect(() => {
    const controller = new AbortController();
    let timer;

    async function refresh() {
      try {
        const { data } = await api.get(endpoint, { signal: controller.signal, timeout: 10_000 });
        if (controller.signal.aborted) return;
        setJob(data.job);
        setError('');
        if (data.job?.running) timer = setTimeout(refresh, 3000);
      } catch {
        if (controller.signal.aborted) return;
        setError('Não foi possível consultar o progresso da busca.');
        if (running) timer = setTimeout(refresh, 5000);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [running]);

  async function start() {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.post(endpoint, {}, { timeout: 10_000 });
      setJob(data);
    } catch (err) {
      setError(err.response?.data?.error || 'Não foi possível iniciar a busca de legendas.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className={`${styles.card} ${styles.subtitleSearch}`} aria-label="Busca de legendas no catálogo">
      <button type="button" onClick={start} disabled={loading || running}>
        {running ? 'Buscando legendas…' : 'Procurar legendas em todo o catálogo'}
      </button>
      <p>Preenche as faixas que faltam em português, inglês e espanhol nos filmes e episódios vinculados ao TMDB.</p>
      <div role="status">
        {error && <p>{error}</p>}
        {job && (
          <>
            {job.error && <p>Busca interrompida. {job.error}</p>}
            {job.total === null && running && <p>Carregando catálogo…</p>}
            {job.total === 0 && <p>Nenhum conteúdo com TMDB tem faixas pendentes.</p>}
            {job.total > 0 && (
              <p>
                {job.processed} de {job.total} conteúdos verificados · {job.imported} faixas importadas · {job.notFound} sem resultado · {job.errors} falhas
              </p>
            )}
            {running && job.current && <p>Buscando em {job.current}</p>}
            {job.noTmdb > 0 && <p>{job.noTmdb} conteúdos com faixas pendentes estão sem ID do TMDB.</p>}
            {job.lastError && <p>Última falha em {job.lastError}</p>}
          </>
        )}
      </div>
    </section>
  );
}
