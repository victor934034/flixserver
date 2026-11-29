import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import api from './api';

function compareMessages(a, b) {
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1;
  const aId = a.id || a.tempId;
  const bId = b.id || b.tempId;
  return aId < bId ? -1 : aId > bId ? 1 : 0;
}

export default function useChatMessages(listUrl) {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [before, setBefore] = useState(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState('');
  const [connectionError, setConnectionError] = useState('');
  const historyRequest = useRef(null);

  const merge = useCallback((incoming, tempId) => {
    if (!incoming.length) return;
    setMessages(previous => {
      const byId = new Map(previous.filter(item => item.tempId !== tempId || !tempId)
        .map(item => [item.id || item.tempId, item]));
      for (const item of incoming) {
        const current = byId.get(item.id);
        if (!current || current.updated_at <= item.updated_at) byId.set(item.id, item);
      }
      return [...byId.values()].sort(compareMessages);
    });
  }, []);

  useEffect(() => {
    let alive = true;
    let cursor;
    let failures = 0;
    let controller;
    let active = AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
    const subscription = AppState.addEventListener('change', state => {
      active = state === 'active';
      if (!active) controller?.abort();
    });
    async function poll() {
      while (alive) {
        if (!active) {
          await new Promise(resolve => setTimeout(resolve, 1000));
          continue;
        }
        controller = new AbortController();
        try {
          const { data } = await api.get(listUrl, {
            params: cursor ? { changes: cursor, wait: 1 } : { history: 1 },
            signal: controller.signal,
            timeout: 35_000,
          });
          if (!alive) return;
          if (!data.cursor) throw new Error('Histórico indisponível');
          merge(data.messages);
          if (!cursor) setBefore(data.before);
          cursor = data.cursor;
          setLoading(false);
          setConnectionError('');
          failures = 0;
        } catch {
          if (!alive) return;
          if (controller.signal.aborted) continue;
          failures++;
          setConnectionError('Falha ao atualizar a conversa. Tentando reconectar…');
          await new Promise(resolve => setTimeout(resolve, Math.min(10_000, 1000 * failures)));
        }
      }
    }

    poll();
    return () => {
      alive = false;
      controller?.abort();
      historyRequest.current?.abort();
      subscription.remove();
    };
  }, [listUrl, merge]);

  async function loadOlder() {
    if (!before || historyRequest.current) return;
    const controller = new AbortController();
    historyRequest.current = controller;
    setLoadingOlder(true);
    setError('');
    try {
      const { data } = await api.get(listUrl, {
        params: { history: 1, before },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      merge(data.messages);
      setBefore(data.before);
    } catch {
      if (!controller.signal.aborted) setError('Não foi possível carregar o histórico. Tente novamente.');
    } finally {
      if (!controller.signal.aborted) setLoadingOlder(false);
      if (historyRequest.current === controller) historyRequest.current = null;
    }
  }

  // Uma edição pode chegar antes da página onde a mensagem foi criada.
  const [oldestTime, oldestId] = before?.split('|') || [];
  const visible = before ? messages.filter(item =>
    !item.id || compareMessages(item, { created_at: oldestTime, id: oldestId }) >= 0
  ) : messages;
  return { messages: visible, setMessages, merge, loading, before, loadingOlder, loadOlder, historyError: error || connectionError };
}
