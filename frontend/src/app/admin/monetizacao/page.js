'use client';
import { useEffect, useState } from 'react';
import api from '../../../lib/api';
import s from '../ui.module.css';

const money = v => (v == null ? '—' : `R$ ${Number(v).toFixed(2).replace('.', ',')}`);
const num = v => (v == null ? 'sem dados' : v);
const FORMATS = { interstitial: 'Tela cheia antes do vídeo', rewarded: 'Recompensado (opcional)', banner: 'Banner na página do título' };
const LIMITS = [
  ['maxPerHour', 'Anúncios de tela cheia por hora (máx. 4)'], ['maxPerDay', 'Anúncios de tela cheia por dia (máx. 12)'],
  ['minGapMinutes', 'Intervalo mínimo, em minutos'], ['graceMinutes', 'Carência de usuário novo, em minutos'],
  ['maxRewardsPerDay', 'Recompensas por dia'], ['dailyGoal', 'Meta diária (R$)'],
];

function Toggle({ on, onChange, label }) {
  return <div className={s.toggle}><div>{label}</div><button type="button" aria-label={label} aria-pressed={on} className={`${s.sw} ${on ? s.swOn : ''}`} onClick={() => onChange(!on)} /></div>;
}

export default function MonetizacaoPage() {
  const [cfg, setCfg] = useState(null);
  const [rep, setRep] = useState(null);
  const [history, setHistory] = useState([]);
  const [titles, setTitles] = useState([]);
  const [type, setType] = useState('movie');
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [sim, setSim] = useState(null);
  const [markingAll, setMarkingAll] = useState(false);

  const fail = e => setErr(e.response?.data?.error || 'Não deu certo. Tente de novo.');
  const loadTitles = () => api.get('/ads/admin/titles', { params: { type, q } }).then(r => setTitles(r.data)).catch(fail);
  const loadHistory = () => api.get('/ads/admin/history').then(r => setHistory(r.data)).catch(() => {});
  useEffect(() => {
    api.get('/ads/admin/config').then(r => setCfg(r.data)).catch(fail);
    api.get('/ads/admin/report').then(r => setRep(r.data)).catch(fail);
    loadHistory();
  }, []);
  useEffect(() => { const t = setTimeout(loadTitles, 300); return () => clearTimeout(t); }, [type, q]);

  if (!cfg) return <div><h1 className={s.h1}>Monetização</h1>{err && <p className={s.err}>{err}</p>}</div>;

  const current = cfg;
  const set = patch => setCfg({ ...cfg, ...patch });
  const setB = (k, v) => set({ abTest: { ...cfg.abTest, b: { ...cfg.abTest.b, [k]: v } } });
  async function publish(next) {
    const cfg = next && !next.nativeEvent && next.formats ? next : current;
    setErr(''); setMsg('');
    try {
      const r = await api.put('/ads/admin/config', cfg);
      // confere o que ficou salvo: lê de novo do servidor em vez de confiar só na resposta
      const saved = (await api.get('/ads/admin/config', { params: { t: Date.now() } })).data;
      setCfg(saved);
      if (cfg.autoNewTitles && !saved.autoNewTitles) {
        setErr('autoNewTitles' in r.data
          ? 'O servidor recusou salvar "Todo título novo já entra com anúncio". Me avise.'
          : 'O servidor ainda é uma versão antiga e não conhece a opção "Todo título novo já entra com anúncio". Faça o Deploy do backend.');
      } else setMsg('Publicado');
      loadHistory();
    } catch (e) { fail(e); }
  }
  async function simulate() { try { setSim((await api.post('/ads/admin/simulate', cfg)).data); } catch (e) { fail(e); } }
  async function restore(id) {
    if (!confirm('Voltar para esta configuração?')) return;
    try { setCfg((await api.post(`/ads/admin/restore/${id}`)).data); loadHistory(); } catch (e) { fail(e); }
  }
  async function mark(t) {
    try { await api.put(`/ads/admin/titles/${type}/${t.id}`, { ads_allowed: !t.ads_allowed }); setTitles(titles.map(x => (x.id === t.id ? { ...x, ads_allowed: !t.ads_allowed } : x))); } catch (e) { fail(e); }
  }
  async function markAll(on) {
    if (!confirm(on ? 'Ativar anúncios em todos os filmes e séries do catálogo? Confirme que você tem autorização para monetizar todos os títulos.' : 'Tirar os anúncios de todos os títulos?')) return;
    setErr(''); setMsg('');
    setMarkingAll(true);
    try {
      const { data } = await api.put('/ads/admin/titles-all', { ads_allowed: on });
      setMsg(`${data.changed} título(s) ${on ? 'marcado(s)' : 'desmarcado(s)'}`);
    } catch (e) { fail(e); } finally {
      await loadTitles();
      setMarkingAll(false);
    }
  }

  const advice = [];
  if (rep?.abandonRate > 20) advice.push('Muita gente sai depois do anúncio: aumente o intervalo entre eles.');
  if (rep?.fillRate != null && rep.fillRate < 70) advice.push('Muitos pedidos ficam sem anúncio: ligue a mediação no painel do AdMob.');
  if (rep && !rep.impressions) advice.push('Ainda não há anúncios exibidos para calcular recomendações.');

  return (
    <div>
      <h1 className={s.h1}>Monetização {msg && <span className={s.msg}>{msg}</span>}</h1>
      {err && <p className={s.err}>{err}</p>}

      {rep && (
        <div className={s.panel}>
          <h2>Anúncios</h2>
          <p className={s.hint}>Valores estimados pelo SDK nos aparelhos. O que você vai receber de fato é o que aparece no painel do AdMob.</p>
          <div className={s.grid}>
            {[['Hoje', money(rep.today)], ['Ontem', money(rep.yesterday)], ['7 dias', money(rep.week)], ['30 dias', money(rep.month)],
              ['Projeção do mês', money(rep.monthProjection)], ['eCPM', money(rep.ecpm)], ['Impressões', rep.impressions],
              ['Preenchimento', rep.fillRate == null ? 'sem dados' : `${rep.fillRate}%`], ['Saíram após anúncio', rep.abandonRate == null ? 'sem dados' : `${rep.abandonRate}%`],
              ['Usuários hoje', rep.activeToday], ['Receita por usuário', money(rep.revenuePerUserToday)],
              ['Assinantes', rep.premium], ['Contas que assinam', rep.conversion == null ? '—' : `${rep.conversion}%`]]
              .map(([k, v]) => <div key={k} className={s.stat}><small>{k}</small><b>{v}</b></div>)}
          </div>
          <p>Meta: {money(rep.goal.daily)} por dia ({money(rep.goal.monthly)} por mês). Hoje: {rep.goal.percent}%, faltam {money(rep.goal.remaining)}.
            Impressões necessárias por dia: {num(rep.goal.impressionsNeeded)}. Usuários necessários: {num(rep.goal.usersNeeded)}.</p>
          {[['Por formato', rep.byFormat], ['Por rede', rep.byNetwork], ['Por grupo A/B', rep.byVariant]].map(([k, o]) => (
            <p key={k} className={s.hint}>{k} (30 dias): {Object.entries(o).map(([n, v]) => `${n} ${money(v)}`).join(' · ') || 'sem dados'}</p>
          ))}
          <p className={s.hint}>Anúncios que o AdMob não entregou (31 dias): {Object.entries(rep.adErrors || {}).map(([k, n]) => `${k} ×${n}`).join(' · ') || 'nenhum erro registrado'}</p>
          {advice.map(a => <p key={a} className={s.hint}>{a}</p>)}
        </div>
      )}

      <div className={s.panel}>
        <h2>Configuração</h2>
        <Toggle label="Publicidade ligada" on={cfg.enabled} onChange={v => set({ enabled: v })} />
        <Toggle label="Todo título novo já entra com anúncio" on={!!cfg.autoNewTitles} onChange={v => { const next = { ...cfg, autoNewTitles: v }; setCfg(next); publish(next); }} />
        {cfg.autoNewTitles && <p className={s.hint}>Vale para filmes e séries adicionados a partir de quando você salvar. Os que já existem continuam como estão (marque em "Títulos com anúncio").</p>}
        {Object.entries(FORMATS).map(([k, label]) => <Toggle key={k} label={label} on={cfg.formats[k]} onChange={v => set({ formats: { ...cfg.formats, [k]: v } })} />)}
        {LIMITS.map(([k, label]) => (
          <div key={k} className={s.row}><label>{label}</label><input className={s.input} type="number" value={cfg[k]} onChange={e => set({ [k]: e.target.value })} /></div>
        ))}
        <div className={s.row}><label>Tempo sem anúncio da recompensa</label>
          <select className={s.input} value={cfg.rewardMinutes} onChange={e => set({ rewardMinutes: Number(e.target.value) })}>{[30, 60, 120].map(m => <option key={m} value={m}>{m} min</option>)}</select></div>
        <div className={s.row}><label>E-mails sem anúncio (um por linha)</label>
          <textarea className={s.input} rows={3} value={cfg.excludedEmails.join('\n')} onChange={e => set({ excludedEmails: e.target.value.split('\n') })} /></div>
        <Toggle label="Teste A/B" on={cfg.abTest.enabled} onChange={v => set({ abTest: { ...cfg.abTest, enabled: v } })} />
        {cfg.abTest.enabled && [['percentB', '% de contas no grupo B'], ['minGapMinutes', 'Grupo B: intervalo'], ['maxPerDay', 'Grupo B: máximo por dia'], ['rewardMinutes', 'Grupo B: minutos da recompensa']].map(([k, label]) => (
          <div key={k} className={s.row}><label>{label}</label>
            <input className={s.input} type="number" value={(k === 'percentB' ? cfg.abTest.percentB : cfg.abTest.b[k]) ?? ''}
              onChange={e => (k === 'percentB' ? set({ abTest: { ...cfg.abTest, percentB: e.target.value } }) : setB(k, e.target.value))} /></div>
        ))}
        <div className={s.row}>
          <button className={s.btn2} onClick={simulate}>Simular (7 dias)</button>
          <button className={s.btn} onClick={() => publish()}>Publicar</button>
        </div>
        {sim && <p className={s.hint}>Nos mesmos {sim.proposed.requests} pedidos dos últimos 7 dias: hoje sairiam {sim.current.fullScreenAds} telas cheias; com a nova configuração, {sim.proposed.fullScreenAds}.</p>}
        {history.length > 1 && (
          <div className={s.chips}>{history.slice(1, 8).map(h => <button key={h.id} className={s.chip} onClick={() => restore(h.id)}>Voltar para {new Date(h.created_at).toLocaleString('pt-BR')}</button>)}</div>
        )}
      </div>

      <div className={s.panel}>
        <h2>Meus títulos (só estes podem ter anúncio)</h2>
        <p className={s.hint}>Marque apenas o que você mesmo fez ou tem autorização para monetizar. Sem plano, a pessoa assiste estes com anúncio. O IPTV nunca tem anúncio.</p>
        <div className={s.row}>
          <button className={s.btn} disabled={markingAll} onClick={() => markAll(true)}>Ativar anúncios em todos</button>
          <button className={s.btn2} disabled={markingAll} onClick={() => markAll(false)}>Desmarcar todos</button>
        </div>
        <div className={s.chips}>
          {[['movie', 'Filmes'], ['series', 'Séries']].map(([k, label]) => <button key={k} className={`${s.chip} ${type === k ? s.chipOn : ''}`} onClick={() => setType(k)}>{label}</button>)}
          <input className={s.input} placeholder="Buscar" value={q} onChange={e => setQ(e.target.value)} />
        </div>
        {titles.map(t => <Toggle key={t.id} label={t.title} on={t.ads_allowed} onChange={() => mark(t)} />)}
        <p className={s.hint}>Mostrando até 100. Use a busca para achar os outros.</p>
      </div>
    </div>
  );
}
