'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../../lib/api';
import s from '../ui.module.css';
import audio from './audio.module.css';

const LANG = { por: 'Português', eng: 'Inglês', spa: 'Espanhol', jpn: 'Japonês' };
const STATUS = {
  broken: ['Com defeito', 'b_over'], queued: ['Na fila', 'b_pend'], converting: ['Convertendo', 'b_pend'],
  fixed: ['Consertado', 'b_paid'], ok: ['Áudio compatível', 'b_paid'], error: ['Falhou', 'b_over'],
};
const CHANNELS = { 1: 'mono', 2: 'estéreo', 6: '5.1', 8: '7.1' };
const BASE = '/admin/audio-51';
const eligible = item => item.status === 'broken' || item.status === 'error';

function filename(url) {
  const name = url.split(/[?#]/)[0].split('/').pop();
  try { return decodeURIComponent(name); } catch { return name; }
}

function readableError(value) {
  const status = /^Request failed with status code (\d+)$/.exec(value)?.[1];
  return status ? `Serviço retornou HTTP ${status}.` : value;
}

export default function Audio51Page() {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [action, setAction] = useState('');
  const latestLoad = useRef(0);

  const load = useCallback(async signal => {
    const request = ++latestLoad.current;
    try {
      const response = await api.get(`${BASE}/status`, { signal, timeout: 10_000 });
      if (request !== latestLoad.current || signal?.aborted) return;
      setData(response.data);
      setLoadError('');
    } catch (error) {
      if (request === latestLoad.current && !signal?.aborted) {
        setLoadError(error.response?.data?.error || 'O painel não conseguiu atualizar. Tentando novamente…');
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function poll() {
      await load(controller.signal);
      if (!controller.signal.aborted) timer = setTimeout(poll, 4000);
    }
    poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [load]);

  async function post(path, body) {
    if (action) return;
    setAction(path);
    setActionError('');
    try {
      await api.post(`${BASE}${path}`, body, { timeout: 12_000 });
    } catch (error) {
      setActionError(error.response?.data?.error || 'Não foi possível confirmar a ação. Confira a situação no painel.');
    } finally {
      await load();
      setAction('');
    }
  }

  const scanning = data?.activity === 'scan';
  const converting = data?.activity === 'fix';
  const pending = data?.found.filter(eligible) || [];
  const fixed = data?.found.filter(f => f.status === 'fixed').length || 0;
  const queued = data?.found.filter(f => f.status === 'queued').length || 0;
  const canConvert = !scanning && !data?.stopping && (!converting || !!data.current) && !action;
  const scanLabel = !data?.total ? 'Procurar arquivos'
    : !data.finished ? 'Continuar busca'
    : data.unreadable ? 'Tentar leituras pendentes' : 'Procurar arquivos novos';
  const stop = () => post('/stop');

  return (
    <div className={audio.page}>
      <h1 className={s.h1}>Áudio com defeito</h1>
      {(loadError || actionError) && <p className={audio.notice} role="alert">{actionError || loadError}</p>}
      {!data ? <p className={s.hint} role="status">{loadError ? 'Aguardando o servidor…' : 'Carregando relatório…'}</p> : <>
        {data.message && <p className={audio.notice} role="status">{data.message}</p>}
        <section className={s.panel} aria-labelledby="audio-scan">
          <div className={audio.heading}>
            <div>
              <h2 id="audio-scan">Buscar arquivos</h2>
              <p className={s.hint}>Verifica o índice dos MP4 e M4V para identificar faixas AAC incompatíveis com alguns aparelhos Android.</p>
            </div>
            {scanning && <span className={`${s.badge} ${s.b_pend}`}>{data.stopping ? 'Parando…' : 'Busca em andamento'}</span>}
          </div>
          {data.total > 0 && (
            <div className={audio.progress}>
              <div>
                <span>{data.cursor} de {data.total} arquivos conferidos</span>
                {data.unreadable > 0 && <span>{data.unreadable} com leitura pendente</span>}
              </div>
              <progress aria-label="Arquivos conferidos" value={data.cursor} max={data.total} />
            </div>
          )}
          {scanning && <p className={s.hint}>{data.current || (data.stopping ? 'Salvando o progresso…' : 'Carregando o catálogo…')}</p>}
          <div className={audio.actions}>
            {scanning ? (
              <button className={s.btn2} disabled={!!action || data.stopping} onClick={stop}>Parar busca</button>
            ) : (
              <>
                <button className={s.btn} disabled={!!data.activity || !!action} onClick={() => post('/scan', {})}>{scanLabel}</button>
                {!data.activity && data.total > 0 && (
                  <button className={s.btn2} disabled={!!action}
                    onClick={() => { if (window.confirm('Conferir todos os arquivos de novo?')) post('/scan', { restart: true }); }}>
                    Conferir tudo de novo
                  </button>
                )}
              </>
            )}
          </div>
        </section>

        <section className={s.panel} aria-labelledby="audio-fix">
          <div className={audio.heading}>
            <div>
              <h2 id="audio-fix">Corrigir áudio</h2>
              <p className={s.hint}>Recodifica as faixas afetadas e valida o novo arquivo antes de atualizar o catálogo.</p>
            </div>
            <div className={audio.counts}>
              <span>{pending.length} para corrigir</span>
              {queued > 0 && <span>{queued} na fila</span>}
              <span>{fixed} corrigidos</span>
            </div>
          </div>
          {(converting || pending.length > 1) && (
            <div className={audio.actions}>
              {pending.length > 1 && (
                <button className={s.btn2} disabled={!canConvert}
                  onClick={() => { if (window.confirm(`Adicionar ${pending.length} arquivos à conversão?`)) post('/fix', { urls: pending.map(f => f.url) }); }}>
                  Converter todos ({pending.length})
                </button>
              )}
              {converting && (
                <button className={s.btn2} disabled={!!action || data.stopping || !data.current} onClick={stop}>
                  {data.stopping ? 'Parando após o arquivo atual…' : 'Parar após o arquivo atual'}
                </button>
              )}
            </div>
          )}
          {data.found.length === 0 ? (
            <p className={audio.empty}>{data.cursor > 0 ? 'Nenhuma faixa com defeito encontrada até agora.' : 'Os arquivos encontrados na busca aparecem aqui.'}</p>
          ) : (
            <div className={audio.results}>
              <table className={`${s.table} ${audio.table}`}>
                <thead><tr><th scope="col">Título</th><th scope="col">Faixas de áudio</th><th scope="col">Situação</th><th scope="col">Ação</th></tr></thead>
                <tbody>
                  {data.found.map(f => {
                    const [label, badge] = STATUS[f.status] || [f.status, 'b_ref'];
                    const historical = f.status === 'fixed' && f.tracks.some(t => t.broken);
                    return (
                      <tr key={f.url}>
                        <td><strong>{f.title}</strong><div className={audio.filename}>{filename(f.url)}</div></td>
                        <td>
                          {historical && <div className={audio.detail}>Antes da correção</div>}
                          {f.tracks.map((t, i) => (
                            <div key={i} className={t.broken && !historical ? s.err : undefined}>
                              {LANG[t.language] || t.language || `Faixa ${i + 1}`} · {CHANNELS[t.channels] || (t.channels ? `${t.channels} canais` : 'canais desconhecidos')}
                              {t.broken && (historical ? ' · corrigida' : ' · com defeito')}
                            </div>
                          ))}
                        </td>
                        <td>
                          <span className={`${s.badge} ${s[badge]}`}>{label}</span>
                          {f.step && <div className={audio.detail}>{f.step}</div>}
                          {f.status === 'error' && f.error && <div className={audio.errorDetail}>{readableError(f.error)}</div>}
                        </td>
                        <td>
                          {eligible(f) && (
                            <button className={s.btn2} disabled={!canConvert} onClick={() => post('/fix', { urls: [f.url] })}>
                              {f.canResume ? 'Retomar' : f.status === 'error' ? 'Tentar novamente' : 'Converter'}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </>}
    </div>
  );
}
