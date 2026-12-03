'use client';

import { useState } from 'react';
import api from '../../../lib/api';
import styles from '../filmes/novo/page.module.css';

export default function AvisoIptv({ initialPublication }) {
  const [active, setActive] = useState(Boolean(initialPublication));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);

  async function save(publish) {
    setSaving(true);
    setError(false);
    try {
      const value = publish ? `${Date.now()}-${Math.random().toString(36).slice(2)}` : '';
      await api.put('/settings/iptv_notice_publication', { value });
      setActive(publish);
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={styles.tmdbBox}>
      <h2 className={styles.sectionTitle}>Aviso de IPTV no app</h2>
      <p style={{ marginTop: 12 }}><strong>Mais de 60 mil conteúdos por R$ 11,90 ao mês</strong></p>
      <ul style={{ margin: '8px 0 8px 18px' }}>
        <li>Canais ao vivo: esportes, notícias, filmes, infantis e muito mais</li>
        <li>Mais de 60 mil filmes e séries direto no app, ao lado do catálogo do FlixHome</li>
        <li>Série incompleta? O IPTV completa os episódios que faltam</li>
        <li>Continuar assistindo: volta de onde você parou, igual ao resto do app</li>
        <li>Legendas em português buscadas automaticamente</li>
        <li>Celular, TV e computador com a mesma conta</li>
      </ul>
      <p>O IPTV é a única opção paga do app. O catálogo do FlixHome continua gratuito.</p>
      <p>🎁 Teste grátis por 1 hora, uma vez por pessoa. <small style={{ color: 'var(--text-muted)' }}>(aparece só para quem ainda pode testar, com o botão “Testar grátis”)</small></p>
      <p role="status" style={{ marginTop: 12, color: 'var(--text-muted)' }}>
        {saving ? 'Salvando...' : active ? 'Publicado' : 'Fora do ar'}
      </p>
      <p style={{ color: 'var(--text-muted)' }}>
        A janela aparece na tela Início, só para quem não tem IPTV. Ao republicar, quem já fechou o aviso poderá vê-lo outra vez.
      </p>
      {error && <p role="alert" className={styles.error}>Não foi possível salvar o aviso. Tente novamente.</p>}
      <div className={styles.formActions} style={{ flexWrap: 'wrap' }}>
        <button type="button" className={styles.btnSave} disabled={saving} onClick={() => save(true)}>
          {active ? 'Republicar aviso' : 'Publicar aviso'}
        </button>
        {active && (
          <button type="button" className={styles.btnCancel} disabled={saving} onClick={() => save(false)}>
            Retirar aviso
          </button>
        )}
      </div>
    </section>
  );
}
