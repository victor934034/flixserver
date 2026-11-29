'use client';
// Conversa do chat de suporte (usada pelo usuário em /suporte e pelo admin em
// /admin/chat). Tempo real por long polling: pergunta "tem mensagem nova depois
// da última?" e o servidor só responde quando chega algo (ou após ~20s).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import api from '../lib/api';
import useChatMessages from '../lib/useChatMessages';
import styles from './ChatThread.module.css';

const ACCEPT = 'image/*,video/*,.pdf,.txt,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip,.rar,.7z,.srt,.vtt,.csv';

function fmtTime(iso) {
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const hm = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return sameDay ? hm : `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${hm}`;
}

function fmtSize(b) {
  if (!b) return '';
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}

function Attachment({ m }) {
  if (!m.attachment_url && !m.localPreview) return null;
  const url = m.attachment_url || m.localPreview;
  if (m.attachment_type === 'image') {
    return (
      <a href={url} target="_blank" rel="noreferrer" className={styles.media}>
        <img src={url} alt={m.attachment_name || 'foto'} loading="lazy" />
      </a>
    );
  }
  if (m.attachment_type === 'video') {
    return <video className={styles.media} src={url} controls preload="metadata" />;
  }
  return (
    <a href={url} target="_blank" rel="noreferrer" className={styles.file} download={m.attachment_name}>
      <span className={styles.fileIcon}>📎</span>
      <span className={styles.fileInfo}>
        <span className={styles.fileName}>{m.attachment_name || 'arquivo'}</span>
        <span className={styles.fileSize}>{fmtSize(m.attachment_size)}</span>
      </span>
    </a>
  );
}

/**
 * props:
 *  - listUrl: GET que devolve mensagens (array, ou { messages })
 *  - sendUrl: POST multipart { body, file }
 *  - me: 'user' | 'admin' (lado "meu" das bolhas)
 *  - emptyText
 */
export default function ChatThread({ listUrl, sendUrl, me, emptyText }) {
  const { messages, setMessages, merge, loading, before, loadingOlder, loadOlder, historyError } = useChatMessages(listUrl);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const [keyboardViewport, setKeyboardViewport] = useState(null);
  const text = editing ? editing.body : draft;
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const contentRef = useRef(null);
  const fileRef = useRef(null);
  const anchorRef = useRef(null);
  const atBottomRef = useRef(true);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || !window.matchMedia('(pointer: coarse)').matches) return;
    let restingHeight = viewport.height;
    let keyboardOpen = false;
    function update() {
      const focused = document.activeElement === inputRef.current;
      keyboardOpen = (focused || keyboardOpen) && viewport.scale === 1
        && Math.max(window.innerHeight, restingHeight) - viewport.height > 100;
      if (!focused && !keyboardOpen) restingHeight = viewport.height;
      setKeyboardViewport(keyboardOpen ? { top: viewport.offsetTop, height: viewport.height } : null);
    }
    const input = inputRef.current;
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    input.addEventListener('focus', update);
    input.addEventListener('blur', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      input.removeEventListener('focus', update);
      input.removeEventListener('blur', update);
    };
  }, []);

  useLayoutEffect(() => {
    const list = listRef.current;
    const anchor = anchorRef.current;
    if (anchor) {
      anchorRef.current = null;
      if (anchor.row.isConnected) list.scrollTop += anchor.row.getBoundingClientRect().top - anchor.top;
    } else if (atBottomRef.current) {
      list.scrollTop = list.scrollHeight;
    }
  }, [messages, keyboardViewport]);

  useEffect(() => {
    const list = listRef.current;
    const observer = new ResizeObserver(() => {
      if (atBottomRef.current) list.scrollTop = list.scrollHeight;
    });
    observer.observe(list);
    observer.observe(contentRef.current);
    return () => observer.disconnect();
  }, []);

  function loadHistory() {
    return loadOlder(() => {
      if (atBottomRef.current) return;
      const top = listRef.current.getBoundingClientRect().top;
      const row = Array.from(contentRef.current.children).find(element =>
        element.hasAttribute('data-message') && element.getBoundingClientRect().bottom > top
      );
      if (row) anchorRef.current = { row, top: row.getBoundingClientRect().top };
    });
  }

  function onScroll() {
    const list = listRef.current;
    atBottomRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
    if (!atBottomRef.current && list.scrollTop < 64 && !historyError) loadHistory();
  }

  function startEdit(message) {
    setError('');
    setEditing({ id: message.id, body: message.body || '' });
    inputRef.current.focus({ preventScroll: true });
  }

  async function saveEdit() {
    if (saving || !text.trim()) return;
    setSaving(true);
    setError('');
    try {
      const { data } = await api.patch(`${sendUrl}/${editing.id}`, { body: text.trim() });
      merge([data]);
      setEditing(null);
    } catch (err) {
      setError(err.response?.data?.error || 'Não foi possível editar a mensagem.');
    } finally {
      setSaving(false);
    }
  }

  async function deleteMessage(message) {
    if (!window.confirm('Apagar esta mensagem da conversa?')) return;
    setError('');
    try {
      const { data } = await api.delete(`${sendUrl}/${message.id}`);
      merge([data]);
      setEditing(current => current?.id === message.id ? null : current);
    } catch (err) {
      setError(err.response?.data?.error || 'Não foi possível apagar a mensagem.');
    }
  }

  function pickFile(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (f.size > 100 * 1024 * 1024) { setError('Arquivo muito grande (máx. 100 MB)'); return; }
    setError('');
    setFile(f);
  }

  async function send(e) {
    e?.preventDefault();
    if (editing) return saveEdit();
    const body = text.trim();
    if (!body && !file) return;
    setError('');

    const tempId = `tmp_${Date.now()}`;
    const kind = file ? (file.type.startsWith('image/') ? 'image' : file.type.startsWith('video/') ? 'video' : 'file') : null;
    const optimistic = {
      tempId, sender: me, body, created_at: new Date().toISOString(), status: 'sending', progress: 0,
      attachment_type: kind, attachment_name: file?.name, attachment_size: file?.size,
      localPreview: file && kind !== 'file' ? URL.createObjectURL(file) : null,
    };
    atBottomRef.current = true;
    setMessages(prev => [...prev, optimistic]);
    setDraft('');
    const sending = file;
    setFile(null);

    const form = new FormData();
    form.append('body', body);
    if (sending) form.append('file', sending);

    try {
      const { data } = await api.post(sendUrl, form, {
        timeout: 0,
        onUploadProgress: (p) => {
          if (!p.total) return;
          const pct = Math.round((p.loaded / p.total) * 100);
          setMessages(prev => prev.map(m => m.tempId === tempId ? { ...m, progress: pct, status: pct >= 100 && sending ? 'scanning' : 'sending' } : m));
        },
      });
      merge([data], tempId);
    } catch (err) {
      const msg = err.response?.data?.error || 'Não foi possível enviar';
      setMessages(prev => prev.map(m => m.tempId === tempId ? { ...m, status: 'error', errorMsg: msg } : m));
    }
  }

  function retry(m) {
    setMessages(prev => prev.filter(x => x.tempId !== m.tempId));
    setDraft(m.body || '');
  }

  return (
    <div className={`${styles.wrap} ${keyboardViewport ? styles.keyboardOpen : ''}`} style={keyboardViewport || undefined}>
      <div className={styles.list} ref={listRef} onScroll={onScroll}>
        <div className={styles.messages} ref={contentRef}>
          {before && (
            <button type="button" className={styles.older} onClick={loadHistory} disabled={loadingOlder}>
              {loadingOlder ? 'Carregando histórico…' : 'Carregar mensagens anteriores'}
            </button>
          )}
          {loading && <p className={styles.hint}>Carregando conversa...</p>}
          {!loading && messages.length === 0 && <p className={styles.hint}>{emptyText || 'Nenhuma mensagem ainda.'}</p>}
          {messages.map(m => {
            const mine = m.sender === me;
            return (
              <div key={m.id || m.tempId} data-message className={`${styles.row} ${mine ? styles.mine : styles.theirs}`}>
                <div className={`${styles.bubble} ${mine ? styles.bubbleMine : styles.bubbleTheirs}`}>
                  <Attachment m={m} />
                  {m.deleted_at ? <p className={styles.deleted}>Mensagem apagada</p> : m.body && <p className={styles.text}>{m.body}</p>}
                  <span className={styles.meta}>
                    {m.status === 'sending' && (m.attachment_type ? `Enviando ${m.progress || 0}%` : 'Enviando...')}
                    {m.status === 'scanning' && 'Verificando vírus...'}
                    {m.status === 'error' && <button className={styles.retry} onClick={() => retry(m)}>⚠ {m.errorMsg} · tentar de novo</button>}
                    {!m.status && fmtTime(m.created_at)}
                    {!m.status && m.edited_at && !m.deleted_at && ' · editada'}
                    {!m.status && mine && !m.deleted_at && <span className={styles.check}>{m.is_read ? ' ✓✓' : ' ✓'}</span>}
                  </span>
                  {mine && m.id && !m.deleted_at && (
                    <div className={styles.actions}>
                      <button type="button" onClick={() => startEdit(m)} disabled={saving}>Editar</button>
                      <button type="button" onClick={() => deleteMessage(m)} disabled={saving}>Apagar</button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {editing && (
        <div className={styles.pending}>
          <span>Editando mensagem</span>
          <button type="button" onClick={() => { setEditing(null); setError(''); }} disabled={saving}>Cancelar</button>
        </div>
      )}
      {!editing && file && (
        <div className={styles.pending}>
          <span>📎 {file.name} · {fmtSize(file.size)}</span>
          <button onClick={() => setFile(null)} aria-label="Remover anexo">✕</button>
        </div>
      )}
      {(error || historyError) && <p className={styles.error} role="status">{error || historyError}</p>}

      <form className={styles.composer} onSubmit={send}>
        <input ref={fileRef} type="file" accept={ACCEPT} hidden onChange={pickFile} />
        {!editing && <button type="button" className={styles.attachBtn} onClick={() => fileRef.current?.click()} title="Anexar foto, vídeo ou arquivo">📎</button>}
        <textarea
          ref={inputRef}
          className={styles.input}
          aria-label="Mensagem"
          readOnly={saving}
          value={text}
          rows={1}
          maxLength={4000}
          placeholder="Escreva uma mensagem..."
          onChange={e => editing ? setEditing({ ...editing, body: e.target.value }) : setDraft(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !window.matchMedia('(pointer: coarse)').matches) { e.preventDefault(); send(); } }}
        />
        <button
          type="submit"
          className={styles.sendBtn}
          onPointerDown={e => { if (document.activeElement === inputRef.current) e.preventDefault(); }}
          disabled={saving || (!text.trim() && (!!editing || !file))}
        >
          {editing ? 'Salvar' : 'Enviar'}
        </button>
      </form>
    </div>
  );
}
