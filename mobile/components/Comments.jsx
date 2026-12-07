import { useCallback, useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import api from '../lib/api';
import { useProfile } from '../contexts/ProfileContext';
import { useRequireLogin } from '../lib/guest';
import { colorOf, initials } from './Avatar';

const MAX = 500;

function ago(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'agora';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d`;
  return new Date(iso).toLocaleDateString('pt-BR');
}

const HIDDEN_TEXT = {
  auto: 'Ocultado: o texto tem linguagem imprópria. Só você vê este comentário.',
  link: 'Ocultado: comentários não podem ter links. Só você vê este comentário.',
  reports: 'Ocultado depois de denúncias. Só você vê este comentário.',
  admin: 'Ocultado pela moderação. Só você vê este comentário.',
};

// Comentários de um filme ou série: "o que você achou?"
export default function Comments({ type, id }) {
  const { activeProfile } = useProfile();
  const requireLogin = useRequireLogin();
  const [items, setItems] = useState([]);
  const [kids, setKids] = useState(false);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState(null); // { kind: 'warn' | 'err', text }
  const profileId = activeProfile?.id;

  const load = useCallback(async () => {
    try {
      const r = await api.get(`/comments/${type}/${id}`, { params: profileId ? { profile_id: profileId } : undefined });
      setKids(!!r.data.kids);
      setItems(r.data.comments || []);
    } catch { /* sem rede ou servidor antigo: a seção só fica vazia */ }
    setLoading(false);
  }, [type, id, profileId]);
  useEffect(() => { load(); }, [load]);

  if (kids || activeProfile?.is_kids) return null;

  const send = async () => {
    if (!requireLogin('Entre para comentar.')) return;
    if (!profileId) { setNote({ kind: 'err', text: 'Escolha um perfil para comentar.' }); return; }
    const body = text.trim();
    if (body.length < 2 || sending) return;
    setSending(true); setNote(null);
    try {
      const r = await api.post(`/comments/${type}/${id}`, { profile_id: profileId, body });
      setText('');
      setItems(list => [r.data.comment, ...list]);
      if (r.data.hidden) setNote({ kind: 'warn', text: HIDDEN_TEXT[r.data.reason] || HIDDEN_TEXT.auto });
    } catch (e) {
      setNote({ kind: 'err', text: e.response?.data?.error || 'Não foi possível enviar. Tente de novo.' });
    }
    setSending(false);
  };

  const remove = (c) => Alert.alert('Apagar comentário?', 'Isso não pode ser desfeito.', [
    { text: 'Cancelar', style: 'cancel' },
    { text: 'Apagar', style: 'destructive', onPress: async () => {
      try { await api.delete(`/comments/${c.id}`); setItems(l => l.filter(x => x.id !== c.id)); } catch {}
    } },
  ]);

  const report = (c) => Alert.alert('Denunciar comentário?', 'Use para ofensas, spam ou conteúdo impróprio.', [
    { text: 'Cancelar', style: 'cancel' },
    { text: 'Denunciar', onPress: async () => {
      if (!requireLogin('Entre para denunciar.')) return;
      try { await api.post(`/comments/${c.id}/report`); Alert.alert('Obrigado', 'Vamos analisar este comentário.'); } catch {}
    } },
  ]);

  const visibleCount = items.filter(c => !c.hidden).length;

  return (
    <View style={s.box}>
      <Text style={s.title}>Comentários{visibleCount > 0 ? ` (${visibleCount})` : ''}</Text>

      <View style={s.inputWrap}>
        <TextInput
          style={s.input}
          value={text}
          onChangeText={setText}
          placeholder="O que você achou? Conte sem spoilers 😉"
          placeholderTextColor="#666"
          multiline
          maxLength={MAX}
          editable={!sending}
        />
        <View style={s.inputFoot}>
          <Text style={s.count}>{text.length}/{MAX}</Text>
          <TouchableOpacity style={[s.send, (text.trim().length < 2 || sending) && { opacity: 0.4 }]} onPress={send} disabled={text.trim().length < 2 || sending} activeOpacity={0.8}>
            {sending ? <ActivityIndicator size="small" color="#fff" /> : <><Ionicons name="send" size={14} color="#fff" /><Text style={s.sendText}>Comentar</Text></>}
          </TouchableOpacity>
        </View>
      </View>

      {note && (
        <View style={[s.note, note.kind === 'warn' ? s.noteWarn : s.noteErr]}>
          <Ionicons name={note.kind === 'warn' ? 'eye-off-outline' : 'alert-circle-outline'} size={16} color={note.kind === 'warn' ? '#f5a623' : '#F87171'} />
          <Text style={s.noteText}>{note.text}</Text>
        </View>
      )}

      {loading ? <ActivityIndicator color="#E50914" style={{ marginTop: 16 }} />
        : items.length === 0 ? <Text style={s.empty}>Ninguém comentou ainda. Seja a primeira pessoa!</Text>
        : items.map(c => (
          <View key={c.id} style={[s.item, c.hidden && s.itemHidden]}>
            <View style={[s.avatar, { backgroundColor: colorOf(c.author) }]}><Text style={s.avatarText}>{initials(c.author)}</Text></View>
            <View style={{ flex: 1 }}>
              <View style={s.head}>
                <Text style={s.author} numberOfLines={1}>{c.author}{c.mine ? ' (você)' : ''}</Text>
                <Text style={s.when}>{ago(c.created_at)}</Text>
              </View>
              <Text style={s.body}>{c.body}</Text>
              {c.hidden && <Text style={s.hiddenTag}>{HIDDEN_TEXT[c.hidden_reason] || HIDDEN_TEXT.auto}</Text>}
              <View style={s.actions}>
                {c.mine
                  ? <TouchableOpacity onPress={() => remove(c)} hitSlop={8}><Text style={s.action}>Apagar</Text></TouchableOpacity>
                  : <TouchableOpacity onPress={() => report(c)} hitSlop={8}><Text style={s.action}>Denunciar</Text></TouchableOpacity>}
              </View>
            </View>
          </View>
        ))}
    </View>
  );
}

const s = StyleSheet.create({
  box: { marginTop: 28, marginBottom: 12 },
  title: { color: '#fff', fontSize: 17, fontWeight: '800', marginBottom: 12 },
  inputWrap: { backgroundColor: '#161616', borderRadius: 12, borderWidth: 1, borderColor: '#262626', padding: 12 },
  input: { color: '#fff', fontSize: 14.5, minHeight: 56, maxHeight: 140, textAlignVertical: 'top', padding: 0 },
  inputFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 },
  count: { color: '#555', fontSize: 11.5 },
  send: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#E50914', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8, minWidth: 96, justifyContent: 'center' },
  sendText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  note: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', marginTop: 10, padding: 10, borderRadius: 8 },
  noteWarn: { backgroundColor: 'rgba(245,166,35,0.12)' },
  noteErr: { backgroundColor: 'rgba(248,113,113,0.12)' },
  noteText: { color: '#ddd', fontSize: 12.5, lineHeight: 17, flex: 1 },
  empty: { color: '#666', fontSize: 13.5, textAlign: 'center', paddingVertical: 22 },
  item: { flexDirection: 'row', gap: 12, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#1c1c1c' },
  itemHidden: { opacity: 0.65 },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#fff', fontWeight: '800', fontSize: 13 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  author: { color: '#fff', fontWeight: '700', fontSize: 13.5, flexShrink: 1 },
  when: { color: '#666', fontSize: 11.5 },
  body: { color: '#cfcfcf', fontSize: 14, lineHeight: 20, marginTop: 3 },
  hiddenTag: { color: '#f5a623', fontSize: 11.5, marginTop: 6, lineHeight: 16 },
  actions: { flexDirection: 'row', marginTop: 8 },
  action: { color: '#777', fontSize: 12 },
});
