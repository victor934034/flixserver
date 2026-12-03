'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Navbar from '../../../components/Navbar';
import api from '../../../lib/api';
import { getToken } from '../../../lib/auth';
import d from '../../../components/Dialog.module.css';
import s from '../../../components/Extras.module.css';

// IPTV de outro fornecedor: a pessoa usa o próprio usuário e senha (e o servidor, se precisar)
export default function FornecedorPage() {
  const router = useRouter();
  const [form, setForm] = useState({ server_url: '', username: '', password: '' });
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));

  useEffect(() => {
    if (!getToken()) { router.replace(`/login?next=${encodeURIComponent('/iptv/fornecedor')}`); return; }
    api.get('/iptv/status').then(r => {
      const ext = r.data.external;
      if (ext) { setSaved(true); setForm(f => ({ ...f, server_url: ext.server_url || '', username: ext.username || '' })); }
    }).catch(() => {});
  }, [router]);

  async function save(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try { await api.put('/iptv/external', form, { timeout: 45000 }); window.location.href = '/'; }
    catch (err) { setError(err.response?.data?.error || 'Não foi possível conectar agora.'); setBusy(false); }
  }

  async function remove() {
    if (!window.confirm('Remover o seu fornecedor deste app?')) return;
    try { await api.delete('/iptv/external'); router.push('/iptv'); }
    catch (err) { setError(err.response?.data?.error || 'Não foi possível remover.'); }
  }

  return (
    <>
      <Navbar />
      <main className={s.page}>
        <div className={s.panel}>
          <h1>IPTV de outro fornecedor</h1>
          <p>Digite os dados que o seu fornecedor te passou. O app passa a mostrar os canais, filmes e séries dele no lugar do catálogo do FlixHome, aqui, no celular e na TV.</p>
          <form onSubmit={save} className={d.form}>
            <input className={d.input} value={form.server_url} onChange={set('server_url')} placeholder="Servidor, se o seu precisar (http://servidor.com:8080)" aria-label="Servidor" autoComplete="off" />
            <input className={d.input} value={form.username} onChange={set('username')} placeholder="Usuário" aria-label="Usuário" autoComplete="off" />
            <input className={d.input} type="password" value={form.password} onChange={set('password')} placeholder={saved ? 'Digite a senha de novo para alterar' : 'Senha'} aria-label="Senha" autoComplete="new-password" />
            <button type="submit" className={d.primary} disabled={busy}>{busy ? 'Conferindo…' : 'Conectar'}</button>
            {saved && <button type="button" className={d.secondary} onClick={remove}>Remover fornecedor</button>}
            {error && <span role="alert" className={d.error}>{error}</span>}
          </form>
          <p style={{ fontSize: 13, opacity: 0.6 }}>O FlixHome não vende nem responde pelo conteúdo de outros fornecedores.</p>
        </div>
      </main>
    </>
  );
}
