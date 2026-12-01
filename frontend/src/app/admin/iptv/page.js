'use client';
import { useEffect, useState } from 'react';
import api from '../../../lib/api';

const TABS = ['Pedidos', 'Credenciais', 'Planos'];

export default function AdminIptv() {
  const [tab, setTab] = useState('Pedidos');

  return (
    <div style={{ padding: 24, maxWidth: 960 }}>
      <h1 style={s.h1}>Gerenciar IPTV</h1>

      <div style={s.tabs}>
        {TABS.map(t => (
          <button
            key={t}
            style={{ ...s.tabBtn, ...(tab === t ? s.tabActive : {}) }}
            onClick={() => setTab(t)}
          >{t}</button>
        ))}
      </div>

      {tab === 'Planos'      && <PlansTab />}
      {tab === 'Pedidos'     && <OrdersTab />}
      {tab === 'Credenciais' && <CredsTab />}
    </div>
  );
}

/* ───────────────────────────── PLANOS ───────────────────────────── */
function PlansTab() {
  const [plans,  setPlans]  = useState([]);
  const [loading, setLoading] = useState(true);
  const EMPTY = { name: '', description: '', price: '', duration_months: 1, order_index: 0, is_adult: false, max_streams: 1, sigma_package_id: '', sigma_server_id: '' };
  const [form,   setForm]   = useState(EMPTY);
  const [sigma, setSigma] = useState(null);
  const [pk, setPk] = useState({ packages: [], servers: [] });
  const [editing, setEditing] = useState(null);
  const [saving,  setSaving]  = useState('');
  const [msg,     setMsg]     = useState('');

  async function load() {
    setLoading(true);
    try { const { data } = await api.get('/admin/iptv/plans'); setPlans(data || []); } catch {}
    setLoading(false);
  }
  useEffect(() => { load(); }, []);
  useEffect(() => {
    api.get('/admin/sigma/status').then(r => {
      setSigma(r.data);
      if (r.data.ok) api.get('/admin/sigma/packages').then(x => setPk(x.data)).catch(() => {});
    }).catch(() => {});
  }, []);

  function openEdit(p) {
    setEditing(p.id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setForm({ name: p.name, description: p.description || '', price: p.price, duration_months: p.duration_months, order_index: p.order_index || 0, is_adult: !!p.is_adult, max_streams: p.max_streams || 1, sigma_package_id: p.sigma_package_id || '', sigma_server_id: p.sigma_server_id || '' });
    setMsg('');
  }
  function resetForm() { setEditing(null); setForm(EMPTY); setMsg(''); }

  async function save() {
    if (!form.name || !form.price) return setMsg('Nome e preço são obrigatórios.');
    setSaving('save');
    try {
      if (editing) {
        await api.put(`/admin/iptv/plans/${editing}`, form);
      } else {
        await api.post('/admin/iptv/plans', form);
      }
      setMsg(editing ? 'Plano atualizado!' : 'Plano criado!');
      resetForm();
      load();
    } catch (e) { setMsg('Erro: ' + (e.response?.data?.error || e.message)); }
    setSaving('');
  }

  async function toggleActive(p) {
    await api.put(`/admin/iptv/plans/${p.id}`, { is_active: !p.is_active });
    setPlans(prev => prev.map(x => x.id === p.id ? { ...x, is_active: !p.is_active } : x));
  }

  async function del(id) {
    if (!confirm('Excluir este plano?')) return;
    await api.delete(`/admin/iptv/plans/${id}`);
    setPlans(prev => prev.filter(x => x.id !== id));
  }

  return (
    <div>
      <div style={{ ...s.card, borderLeft: '3px solid ' + (sigma?.ok ? '#4caf50' : '#555') }}>
        <h2 style={s.h2}>Painel IPTV (ONE X)</h2>
        {!sigma ? <p style={{ color: '#666', fontSize: 13 }}>Verificando…</p>
          : !sigma.configured ? <p style={{ color: '#aaa', fontSize: 13, margin: 0 }}>API <b>não conectada</b>. Quando o token estiver liberado, defina <code>SIGMA_API_TOKEN</code> no servidor — enquanto isso os pedidos chegam aqui e você cria o usuário no painel manualmente.</p>
          : sigma.ok ? <p style={{ color: '#4caf50', fontSize: 13, margin: 0 }}>Conectado como <b>{sigma.username}</b> · créditos: <b>{sigma.credits}</b> · ativação automática: <b>{sigma.auto ? 'LIGADA' : 'desligada (SIGMA_AUTO)'}</b></p>
          : <p style={{ color: '#f44336', fontSize: 13, margin: 0 }}>Falha ao conectar: {sigma.message}</p>}
        {sigma?.ok && (
          <p style={{ color: '#aaa', fontSize: 13, margin: '10px 0 0' }}>
            {sigma.check_error ? `Não foi possível ler os pacotes: ${sigma.check_error}` : <>
              Teste de 1 hora: {!sigma.trial_table ? <b style={{ color: '#f44336' }}>falta rodar o SQL 20261130_iptv_trial no Supabase</b>
                : sigma.trial_package ? <b>pacote “{sigma.trial_package}”</b> : <b style={{ color: '#f44336' }}>nenhum pacote de teste sem adulto no painel</b>}
              {sigma.unmatched_plans?.length > 0 && <><br /><span style={{ color: '#f44336' }}>Planos sem pacote (ligue abaixo em Editar): {sigma.unmatched_plans.join(' · ')}</span></>}
            </>}
          </p>
        )}
      </div>

      <VodCard />

      <div style={s.card}>
        <h2 style={s.h2}>{editing ? 'Editar plano' : 'Novo plano IPTV'}</h2>
        <div style={s.row}>
          <div style={{ flex: 2 }}>
            <label style={s.label}>Nome *</label>
            <input style={s.input} placeholder="Ex: 1 Mês s/ Adulto" value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} />
          </div>
          <div style={{ flex: 1 }}>
            <label style={s.label}>Preço (R$) *</label>
            <input style={s.input} type="number" step="0.01" placeholder="29.90" value={form.price} onChange={e => setForm(p => ({ ...p, price: e.target.value }))} />
          </div>
          <div style={{ flex: 1 }}>
            <label style={s.label}>Duração (meses) *</label>
            <input style={s.input} type="number" min="1" value={form.duration_months} onChange={e => setForm(p => ({ ...p, duration_months: e.target.value }))} />
          </div>
          <div style={{ flex: 1 }}>
            <label style={s.label}>Ordem</label>
            <input style={s.input} type="number" min="0" value={form.order_index} onChange={e => setForm(p => ({ ...p, order_index: e.target.value }))} />
          </div>
        </div>
        <div style={s.row}>
          <div style={{ flex: 1 }}>
            <label style={s.label}>Telas (conexões)</label>
            <input style={s.input} type="number" min="1" value={form.max_streams} onChange={e => setForm(p => ({ ...p, max_streams: e.target.value }))} />
          </div>
          <label style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 8, color: '#ccc', marginTop: 30, fontSize: 14 }}>
            <input type="checkbox" checked={form.is_adult} onChange={e => setForm(p => ({ ...p, is_adult: e.target.checked }))} /> Inclui conteúdo adulto (18+)
          </label>
        </div>
        <label style={s.label}>Pacote no painel (para ativação automática)</label>
        {pk.packages.length > 0 ? (
          <select style={s.input} value={form.sigma_package_id ? form.sigma_package_id : ''} onChange={e => {
            const sel = pk.packages.find(x => String(x.id) === e.target.value);
            setForm(p => ({ ...p, sigma_package_id: e.target.value, sigma_server_id: sel ? sel.server_id : '', max_streams: sel ? sel.connections : p.max_streams }));
          }}>
            <option value="">— automático (pacote com o mesmo nome) —</option>
            {pk.packages.map(x => <option key={x.id} value={x.id}>{x.name} · {x.connections} conexão(ões) · {x.credits} crédito(s)</option>)}
          </select>
        ) : (
          <input style={s.input} placeholder="Disponível quando a API do painel estiver conectada" disabled value={form.sigma_package_id} />
        )}
        <label style={s.label}>Descrição</label>
        <input style={s.input} placeholder="Ex: Acesso completo, sem conteúdo adulto" value={form.description} onChange={e => setForm(p => ({ ...p, description: e.target.value }))} />
        {msg && <p style={{ color: msg.startsWith('Erro') ? '#f44336' : '#4caf50', marginTop: 8, fontSize: 13 }}>{msg}</p>}
        <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
          <button style={s.btnPrimary} onClick={save} disabled={saving === 'save'}>{saving === 'save' ? 'Salvando...' : editing ? 'Atualizar' : 'Criar plano'}</button>
          {editing && <button style={s.btnSecondary} onClick={resetForm}>Cancelar</button>}
        </div>
      </div>

      {loading ? <p style={{ color: '#555' }}>Carregando...</p> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {plans.map(p => (
            <div key={p.id} style={{ ...s.card, display: 'flex', alignItems: 'center', gap: 16, marginBottom: 0 }}>
              <div style={{ flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
                  <span style={{ color: '#fff', fontWeight: 700, fontSize: 15 }}>{p.name}</span>
                  <span style={p.is_active ? s.badgeGreen : s.badgeRed}>{p.is_active ? 'ATIVO' : 'INATIVO'}</span>
                </div>
                <span style={{ color: '#c91c2c', fontWeight: 700, marginRight: 14 }}>R$ {Number(p.price).toFixed(2).replace('.', ',')}</span>
                <span style={{ color: '#555', fontSize: 13 }}>{p.duration_months} {p.duration_months === 1 ? 'mês' : 'meses'} · {p.max_streams || 1} tela(s){p.is_adult ? ' · 18+' : ''}</span>
                <span style={{ marginLeft: 10, fontSize: 11, color: p.sigma_package_id ? '#4caf50' : '#777' }}>{p.sigma_package_id ? '● ligado ao painel' : '○ vínculo pelo nome do pacote'}</span>
                {p.description && <span style={{ color: '#444', fontSize: 12, marginLeft: 10 }}>— {p.description}</span>}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button style={{ ...s.btnSmall, backgroundColor: '#1a1a2e', color: '#7986cb' }} onClick={() => openEdit(p)}>Editar</button>
                <button style={{ ...s.btnSmall, backgroundColor: p.is_active ? '#2a1515' : '#1b3a1b', color: p.is_active ? '#f44336' : '#4caf50' }} onClick={() => toggleActive(p)}>{p.is_active ? 'Desativar' : 'Ativar'}</button>
                <button style={{ ...s.btnSmall, backgroundColor: '#2a1515', color: '#f44336' }} onClick={() => del(p.id)}>Excluir</button>
              </div>
            </div>
          ))}
          {plans.length === 0 && <p style={{ color: '#555' }}>Nenhum plano cadastrado.</p>}
        </div>
      )}
    </div>
  );
}

/* Filmes e séries do IPTV dentro do catálogo */
function VodCard() {
  const [data, setData] = useState(null);
  const [on, setOn] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    api.get('/admin/iptv/vod-settings').then(r => setOn(!!r.data.enabled)).catch(e => setError(e.response?.data?.error || e.message));
  }, []);
  async function check() {
    setBusy(true); setError('');
    try { setData((await api.get('/admin/iptv/vod-check', { timeout: 200000 })).data); }
    catch (e) { setError(e.response?.data?.error || e.message); }
    setBusy(false);
  }
  async function toggle() {
    setBusy(true); setError('');
    try {
      await api.put('/settings/iptv_vod_enabled', { value: on ? 'false' : 'true' });
      setOn(!on);
    } catch (e) { setError(e.response?.data?.error || e.message); }
    setBusy(false);
  }
  return (
    <div style={s.card}>
      <h2 style={s.h2}>Filmes e séries do IPTV no catálogo</h2>
      <p style={{ color: '#aaa', fontSize: 13, marginTop: 0 }}>Aparecem para quem tem IPTV. O que já existe no FlixHome fica escondido, e conteúdo adulto não entra.</p>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14, flexWrap: 'wrap' }}>
        <span style={on ? s.badgeGreen : s.badgeRed}>{on === null ? '…' : on ? 'FUNCIONANDO' : 'DESLIGADO'}</span>
        <button style={on ? s.btnSecondary : s.btnPrimary} onClick={toggle} disabled={busy || on === null} aria-pressed={!!on}>
          {on ? 'Desligar' : 'Ligar no catálogo'}
        </button>
      </div>
      {data && [['movies', 'Filmes'], ['series', 'Séries']].map(([k, label]) => (
        <p key={k} style={{ color: data[k].error ? '#f44336' : '#ddd', fontSize: 13 }}>
          <b>{label}:</b> {data[k].error ? data[k].error : <>
            {data[k].received} recebidos · {data[k].visible} aparecem · {data[k].hidden_ours} escondidos por já existirem aqui · {data[k].with_tmdb} com código TMDB
            {data[k].sample.length > 0 && <><br /><span style={{ color: '#777' }}>Ex.: {data[k].sample.join(' · ')}</span></>}
          </>}
        </p>
      ))}
      {error && <p style={{ color: '#f44336', fontSize: 13 }}>{error}</p>}
      <button style={s.btnSecondary} onClick={check} disabled={busy}>{busy ? 'Aguarde… a verificação pode levar 2 minutos' : 'Verificar o que o servidor IPTV entrega'}</button>
    </div>
  );
}

/* ───────────────────────────── PEDIDOS ───────────────────────────── */
function OrdersTab() {
  const [orders,  setOrders]  = useState([]);
  const [loading, setLoading] = useState(true);
  const [forms, setForms] = useState({});
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  async function load() {
    setLoading(true);
    try { const { data } = await api.get('/admin/iptv/orders'); setOrders(data || []); } catch {}
    setLoading(false);
  }
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, []);

  const setF = (id, k, v) => setForms(f => ({ ...f, [id]: { ...f[id], [k]: v } }));

  async function activateWith(o) {
    const f = forms[o.id] || {};
    if (!f.u || !f.p) return setErr('Informe o usuário e a senha criados no painel.');
    setBusy(o.id); setErr('');
    try { await api.post(`/admin/iptv/orders/${o.id}/activate-with-credentials`, { xc_username: f.u, xc_password: f.p }); await load(); }
    catch (e) { setErr(e.response?.data?.error || 'Erro ao ativar'); }
    setBusy('');
  }
  async function viaApi(o) {
    setBusy(o.id + 'api'); setErr('');
    try { await api.post(`/admin/iptv/orders/${o.id}/provision`); await load(); }
    catch (e) { setErr(e.response?.data?.error || 'Erro ao criar no painel'); }
    setBusy('');
  }
  async function justMark(id) {
    setBusy(id); setErr('');
    try {
      await api.patch(`/admin/iptv/orders/${id}/activate`);
      await load();
    } catch (e) { setErr(e.response?.data?.error || 'Erro ao ativar'); }
    finally { setBusy(''); }
  }

  const pending   = orders.filter(o => o.status === 'pending');
  const activated = orders.filter(o => o.status === 'activated');

  return (
    <div>
      <h2 style={{ ...s.h2, marginBottom: 16 }}>Pedidos pendentes <span style={{ color: '#c91c2c' }}>({pending.length})</span></h2>
      {err && <p style={{ color: '#f44336', fontSize: 13 }}>{err}</p>}
      {loading && orders.length === 0 ? <p style={{ color: '#555' }}>Carregando...</p> : (
        <>
          {pending.length === 0 && <p style={{ color: '#555', marginBottom: 24 }}>Nenhum pedido pendente.</p>}
          {pending.map(o => (
            <div key={o.id} style={{ ...s.card, borderLeft: '3px solid #c91c2c' }}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' }}>
                <span style={{ color: '#fff', fontWeight: 700 }}>{o.user_name}</span>
                <span style={{ color: '#888', fontSize: 13 }}>{o.user_email}</span>
                <span style={{ color: '#444', fontSize: 12, marginLeft: 'auto' }}>{new Date(o.created_at).toLocaleString('pt-BR')}</span>
              </div>
              <div style={{ marginBottom: 12 }}>
                <span style={{ color: '#c91c2c', fontWeight: 700, marginRight: 12 }}>{o.plan_name}</span>
                <span style={{ color: '#4caf50', fontWeight: 700 }}>R$ {Number(o.amount).toFixed(2).replace('.', ',')}</span>
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                <div style={{ flex: 1, minWidth: 140 }}>
                  <label style={{ ...s.label, marginTop: 0 }}>Usuário criado no painel</label>
                  <input style={s.input} value={forms[o.id]?.u || ''} onChange={e => setF(o.id, 'u', e.target.value)} />
                </div>
                <div style={{ flex: 1, minWidth: 140 }}>
                  <label style={{ ...s.label, marginTop: 0 }}>Senha</label>
                  <input style={s.input} value={forms[o.id]?.p || ''} onChange={e => setF(o.id, 'p', e.target.value)} />
                </div>
                <button style={{ ...s.btnSmall, backgroundColor: '#1b3a1b', color: '#4caf50', padding: '11px 18px' }} disabled={busy === o.id} onClick={() => activateWith(o)}>{busy === o.id ? 'Ativando…' : 'Ativar e vincular'}</button>
                <button style={{ ...s.btnSmall, backgroundColor: '#1a1a2e', color: '#7986cb', padding: '11px 18px' }} disabled={busy === o.id + 'api'} onClick={() => viaApi(o)} title="Cria o usuário no painel pela API (precisa do token e do plano ligado a um pacote)">{busy === o.id + 'api' ? 'Criando…' : 'Criar no painel (API)'}</button>
                <button style={{ ...s.btnSmall, backgroundColor: '#1a1a1a', color: '#aaa', padding: '11px 14px' }} disabled={!!busy} onClick={() => justMark(o.id)}>Ativar com credencial vinculada</button>
              </div>
            </div>
          ))}

          {activated.length > 0 && (
            <>
              <h3 style={{ color: '#555', fontSize: 14, margin: '24px 0 12px', textTransform: 'uppercase', letterSpacing: 0.5 }}>Ativados ({activated.length})</h3>
              {activated.slice(0, 40).map(o => (
                <div key={o.id} style={{ ...s.card, opacity: 0.6, display: 'flex', alignItems: 'center', gap: 16 }}>
                  <div style={{ flex: 1 }}>
                    <span style={{ color: '#fff', fontWeight: 600, marginRight: 10 }}>{o.user_name}</span>
                    <span style={{ color: '#555', fontSize: 13, marginRight: 10 }}>{o.user_email}</span>
                    <span style={{ color: '#888', fontSize: 13 }}>{o.plan_name}</span>
                  </div>
                  <span style={s.badgeGreen}>ATIVADO</span>
                </div>
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}

/* ───────────────────────────── CREDENCIAIS ───────────────────────────── */
const emptyCred = { user_id: '', xc_username: '', xc_password: '', notes: '', type: '', plan_id: '', expires_at: '', hours: 1 };

function inputDate(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function validityLabel(cred, plans, now) {
  if (!cred?.expires_at) return 'Sem prazo registrado';
  const type = cred.access_type === 'trial' ? 'Teste' : cred.access_type === 'plan'
    ? plans.find(plan => plan.id === cred.plan_id)?.name || 'Plano IPTV' : 'Prazo manual';
  const remaining = Date.parse(cred.expires_at) - now;
  const date = new Date(cred.expires_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  if (remaining <= 0) return `${type} · Venceu em ${date}`;
  const hours = Math.ceil(remaining / 3600000);
  const time = hours > 24 ? `${Math.floor(hours / 24)} d ${hours % 24} h` : hours > 1
    ? `${hours} h` : `${Math.ceil(remaining / 60000)} min`;
  return `${type} · Vence em ${date} · Restam ${time}`;
}

function CredsTab() {
  const [creds, setCreds]   = useState([]);
  const [plans, setPlans] = useState([]);
  const [now, setNow] = useState(Date.now);
  const [pick, setPick]   = useState(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm]     = useState(emptyCred);
  const [saving, setSaving] = useState('');
  const [msg, setMsg]       = useState('');
  const [editing, setEditing] = useState(null);
  const [panelValidity, setPanelValidity] = useState(null);

  async function load() {
    setLoading(true);
    try {
      const [c, p] = await Promise.all([api.get('/admin/iptv'), api.get('/admin/iptv/plans')]);
      setCreds(c.data || []);
      setPlans(p.data || []);
      setNow(Date.now());
    } catch (e) { setMsg('Erro: ' + (e.response?.data?.error || e.message)); }
    setLoading(false);
  }
  useEffect(() => {
    load();
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return undefined; }
    const t = setTimeout(() => api.get('/admin/users-search', { params: { q } }).then(r => setFound(r.data || [])).catch(() => {}), 250);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    const credential = creds.find(c => c.user_id === editing);
    if (!credential || credential.expires_at) return;
    const controller = new AbortController();
    setPanelValidity({ loading: true });
    api.get(`/admin/iptv/${editing}/panel-validity`, { signal: controller.signal }).then(({ data }) => {
      if (controller.signal.aborted) return;
      setPanelValidity(data);
      if (data.expires_at) {
        setForm(p => p.user_id === editing && !p.expires_at ? { ...p, expires_at: inputDate(data.expires_at) } : p);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setPanelValidity({ error: true });
    });
    return () => controller.abort();
  }, [editing, creds]);

  function openEdit(cred) {
    setPick(cred.user ? { id: cred.user_id, name: cred.user.name, email: cred.user.email } : { id: cred.user_id, name: '', email: '' });
    setEditing(cred.user_id);
    setPanelValidity(null);
    setForm({ ...emptyCred, user_id: cred.user_id, xc_username: cred.xc_username, xc_password: cred.xc_password,
      notes: cred.notes || '', type: 'keep', plan_id: cred.plan_id || '', expires_at: inputDate(cred.expires_at) });
    setMsg('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function resetForm() { setEditing(null); setPick(null); setQ(''); setFound([]); setForm(emptyCred); setMsg(''); }

  async function save() {
    const { type, plan_id, expires_at, hours, ...credentials } = form;
    if (!form.user_id || !form.xc_username || !form.xc_password || !type) return setMsg('Erro: preencha todos os campos obrigatórios.');
    if (type === 'plan' && !plan_id) return setMsg('Erro: selecione um plano.');
    if (type === 'manual' && !(Date.parse(expires_at) > Date.now())) return setMsg('Erro: informe uma data e hora futuras.');
    if (type === 'trial' && (!Number.isSafeInteger(Number(hours)) || Number(hours) < 1)) {
      return setMsg('Erro: informe a duração do teste em horas inteiras.');
    }
    const validity = type === 'keep' ? undefined : { type, plan_id, hours: Number(hours),
      expires_at: type === 'manual' ? new Date(expires_at).toISOString() : undefined };
    setSaving('save');
    try {
      await api.post('/admin/iptv', { ...credentials, validity });
      resetForm();
      setMsg('Salvo!');
      load();
    } catch (e) { setMsg('Erro: ' + (e.response?.data?.error || e.message)); }
    setSaving('');
  }

  async function toggle(userId) {
    try {
      const { data } = await api.patch(`/admin/iptv/${userId}/toggle`);
      setCreds(prev => prev.map(c => c.user_id === userId ? { ...c, ...data } : c));
    } catch (e) { setMsg('Erro: ' + (e.response?.data?.error || e.message)); }
  }

  async function remove(userId, name) {
    if (!confirm(`Remover IPTV de ${name}?`)) return;
    await api.delete(`/admin/iptv/${userId}`);
    setCreds(prev => prev.filter(c => c.user_id !== userId));
  }


  return (
    <div>
      <div style={s.card}>
        <h2 style={s.h2}>{editing ? 'Editar credenciais' : 'Vincular acesso IPTV ao usuário'}</h2>
        <label style={s.label}>Pessoa (busque por nome ou e-mail) *</label>
        {pick ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, background: '#1a1a1a', border: '1px solid #2a2a2a', borderRadius: 8, padding: '10px 14px' }}>
            <div style={{ flex: 1 }}><b style={{ color: '#fff' }}>{pick.name || 'Usuário'}</b> <span style={{ color: '#888', fontSize: 13 }}>{pick.email}</span></div>
            {!editing && <button style={s.btnSmall} onClick={() => { setPick(null); setForm(p => ({ ...p, user_id: '' })); }}>Trocar</button>}
          </div>
        ) : (
          <div style={{ position: 'relative' }}>
            <input style={s.input} placeholder="Digite pelo menos 2 letras…" value={q} onChange={e => setQ(e.target.value)} autoFocus />
            {found.length > 0 && (
              <div style={{ position: 'absolute', zIndex: 10, left: 0, right: 0, top: '100%', marginTop: 4, background: '#161616', border: '1px solid #2a2a2a', borderRadius: 8, overflow: 'hidden', boxShadow: '0 10px 30px rgba(0,0,0,.6)' }}>
                {found.map(u => {
                  const has = creds.some(c => c.user_id === u.id);
                  return (
                    <button key={u.id} onClick={() => {
                      if (has) openEdit(creds.find(c => c.user_id === u.id));
                      else { setPick(u); setForm(p => ({ ...p, user_id: u.id })); }
                      setQ(''); setFound([]);
                    }}
                      style={{ display: 'flex', width: '100%', justifyContent: 'space-between', gap: 12, textAlign: 'left', padding: '10px 14px', background: 'transparent', border: 0, borderBottom: '1px solid #1f1f1f', color: '#ddd', cursor: 'pointer' }}>
                      <span><b>{u.name || 'Sem nome'}</b> <span style={{ color: '#777', fontSize: 13 }}>{u.email}</span></span>
                      {has && <span style={s.badgeGreen}>JÁ TEM IPTV</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
        <div style={s.row}>
          <div style={{ flex: 1 }}>
            <label style={s.label}>Usuário XC *</label>
            <input style={s.input} value={form.xc_username} onChange={e => setForm(p => ({ ...p, xc_username: e.target.value }))} />
          </div>
          <div style={{ flex: 1 }}>
            <label style={s.label}>Senha XC *</label>
            <input style={s.input} value={form.xc_password} onChange={e => setForm(p => ({ ...p, xc_password: e.target.value }))} />
          </div>
        </div>
        {editing && <p style={{ color: '#aaa', fontSize: 13 }}>
          {validityLabel(creds.find(c => c.user_id === editing), plans, now)}
          {panelValidity?.loading && ' · Consultando ONE X…'}
          {panelValidity?.error && ' · A consulta ao ONE X falhou.'}
          {panelValidity?.expires_at && ` · ONE X: ${new Date(panelValidity.expires_at).toLocaleString('pt-BR')}`}
        </p>}
        <label style={s.label} htmlFor="iptv-validity">Validade *</label>
        <select id="iptv-validity" style={s.input} value={form.type} onChange={e => setForm(p => ({ ...p, type: e.target.value }))}>
          {editing ? <option value="keep">Manter validade atual</option> : <option value="">Selecione o tipo de acesso</option>}
          <option value="trial">Teste</option>
          <option value="plan">Plano IPTV</option>
          <option value="manual">Prazo manual</option>
        </select>
        {form.type === 'trial' && <label style={s.label}>Duração do teste (horas)
          <input style={s.input} type="number" min="1" value={form.hours}
            onChange={e => setForm(p => ({ ...p, hours: e.target.value }))} />
        </label>}
        {form.type === 'plan' && <label style={s.label}>Plano e duração
          <select style={s.input} value={form.plan_id} onChange={e => setForm(p => ({ ...p, plan_id: e.target.value }))}>
            <option value="">Selecione um plano</option>
            {plans.filter(p => p.is_active || p.id === form.plan_id).map(p => <option key={p.id} value={p.id}>
              {p.name} · {p.duration_months} {p.duration_months === 1 ? 'mês' : 'meses'}
            </option>)}
          </select>
        </label>}
        {form.type === 'manual' && <label style={s.label}>Data e hora do vencimento
          <input style={{ ...s.input, colorScheme: 'dark' }} type="datetime-local" value={form.expires_at}
            onChange={e => setForm(p => ({ ...p, expires_at: e.target.value }))} />
        </label>}
        <label style={s.label}>Observações</label>
        <input style={s.input} value={form.notes} onChange={e => setForm(p => ({ ...p, notes: e.target.value }))} />
        {msg && <p style={{ color: msg.startsWith('Erro') ? '#f44336' : '#4caf50', marginTop: 8, fontSize: 13 }}>{msg}</p>}
        <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
          <button style={s.btnPrimary} onClick={save} disabled={saving === 'save'}>{saving === 'save' ? 'Salvando...' : editing ? 'Atualizar' : 'Vincular'}</button>
          {editing && <button style={s.btnSecondary} onClick={resetForm}>Cancelar</button>}
        </div>
      </div>

      {loading ? <p style={{ color: '#555' }}>Carregando...</p> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {creds.map(cred => {
            const u = cred.user || {};
            const expired = cred.expires_at && Date.parse(cred.expires_at) <= now;
            const active = cred.active && !expired;
            return (
              <div key={cred.id} style={{ ...s.card, display: 'flex', alignItems: 'center', gap: 16, marginBottom: 0 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 4 }}>
                    <span style={{ color: '#fff', fontWeight: 700 }}>{u.name}</span>
                    <span style={{ color: '#555', fontSize: 13 }}>{u.email}</span>
                    <span style={active ? s.badgeGreen : s.badgeRed}>{active ? 'ATIVO' : expired ? 'VENCIDO' : 'INATIVO'}</span>
                  </div>
                  <span style={{ color: '#444', fontSize: 12 }}>👤 {cred.xc_username}</span>
                  <p style={{ color: '#aaa', fontSize: 13, margin: '5px 0 0' }}>{validityLabel(cred, plans, now)}</p>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {!expired && <button style={{ ...s.btnSmall, backgroundColor: active ? '#2a1515' : '#1b3a1b', color: active ? '#f44336' : '#4caf50' }} onClick={() => toggle(cred.user_id)}>{active ? 'Desativar' : 'Ativar'}</button>}
                  <button style={{ ...s.btnSmall, backgroundColor: '#1a1a2e', color: '#7986cb' }} onClick={() => openEdit(cred)}>Editar</button>
                  <button style={{ ...s.btnSmall, backgroundColor: '#2a1515', color: '#f44336' }} onClick={() => remove(cred.user_id, u.name)}>Remover</button>
                </div>
              </div>
            );
          })}
          {creds.length === 0 && <p style={{ color: '#555' }}>Nenhuma credencial vinculada.</p>}
        </div>
      )}
    </div>
  );
}

/* ───────────────────────────── ESTILOS ───────────────────────────── */
const s = {
  h1: { color: '#fff', fontSize: 24, fontWeight: 800, marginBottom: 20 },
  h2: { color: '#fff', fontWeight: 700, fontSize: 16, marginBottom: 14 },
  tabs: { display: 'flex', gap: 4, marginBottom: 24 },
  tabBtn: { padding: '9px 20px', borderRadius: 8, border: '1px solid #2a2a2a', backgroundColor: '#111', color: '#666', fontWeight: 600, cursor: 'pointer', fontSize: 14 },
  tabActive: { backgroundColor: '#c91c2c', borderColor: '#c91c2c', color: '#fff' },
  card: { backgroundColor: '#111', borderRadius: 10, padding: 20, border: '1px solid #1e1e1e', marginBottom: 12 },
  row: { display: 'flex', gap: 12 },
  label: { display: 'block', color: '#888', fontSize: 11, marginBottom: 5, marginTop: 12, textTransform: 'uppercase', letterSpacing: 0.5 },
  input: { width: '100%', backgroundColor: '#1a1a1a', color: '#fff', border: '1px solid #2a2a2a', borderRadius: 8, padding: '10px 14px', fontSize: 14, boxSizing: 'border-box' },
  btnPrimary: { backgroundColor: '#c91c2c', color: '#fff', border: 'none', borderRadius: 8, padding: '10px 20px', fontWeight: 700, cursor: 'pointer', fontSize: 14 },
  btnSecondary: { backgroundColor: '#1a1a1a', color: '#888', border: '1px solid #2a2a2a', borderRadius: 8, padding: '10px 20px', fontWeight: 700, cursor: 'pointer', fontSize: 14 },
  btnSmall: { border: 'none', borderRadius: 6, padding: '6px 14px', fontWeight: 700, cursor: 'pointer', fontSize: 12 },
  badgeGreen: { fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 20, backgroundColor: '#1b3a1b', color: '#4caf50' },
  badgeRed:   { fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 20, backgroundColor: '#3a1b1b', color: '#f44336' },
};
