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
      <p style={{ marginTop: 12 }}><strong>IPTV a partir de R$ 11,90 por mês</strong></p>
      <p>O IPTV é a única opção paga do app. Os filmes continuam gratuitos.</p>
      <p>🎁 Teste grátis por 4 horas, uma vez por pessoa. <small style={{ color: 'var(--text-muted)' }}>(aparece só para quem ainda pode testar, com o botão “Testar grátis”)</small></p>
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
