// Conversa do chat de suporte no app (usuário e admin).
// Tempo real por long polling: o servidor segura a requisição até chegar
// mensagem nova (ou ~20s) — chega na hora, sem ficar consultando sem parar.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, FlatList, TextInput, TouchableOpacity, StyleSheet, Image,
  Alert, Linking, Modal, ActivityIndicator, Keyboard,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { VideoView, useVideoPlayer } from 'expo-video';
import api from '../lib/api';
import useChatMessages from '../lib/useChatMessages';

const MAX_MB = 100;

function fmtTime(iso) {
  const d = new Date(iso);
  const now = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === now.toDateString()) return hm;
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${hm}`;
}

function fmtSize(b) {
  if (!b) return '';
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}

function guessKind(mime, name) {
  if (/^image\//.test(mime || '') || /\.(jpe?g|png|gif|webp|heic)$/i.test(name || '')) return 'image';
  if (/^video\//.test(mime || '') || /\.(mp4|mov|m4v|webm|3gp|mkv)$/i.test(name || '')) return 'video';
  return 'file';
}

function VideoModal({ url, onClose }) {
  const player = useVideoPlayer(url, p => { p.play(); });
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.viewer}>
        <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="contain" nativeControls allowsFullscreen />
        <TouchableOpacity style={styles.viewerClose} onPress={onClose}>
          <Ionicons name="close" size={28} color="#fff" />
        </TouchableOpacity>
      </View>
    </Modal>
  );
}

function Attachment({ m, onOpenImage, onOpenVideo }) {
  const url = m.attachment_url || m.localUri;
  if (!url) return null;
  if (m.attachment_type === 'image') {
    return (
      <TouchableOpacity activeOpacity={0.85} onPress={() => onOpenImage(url)}>
        <Image source={{ uri: url }} style={styles.media} resizeMode="cover" />
      </TouchableOpacity>
    );
  }
  if (m.attachment_type === 'video') {
    return (
      <TouchableOpacity activeOpacity={0.85} onPress={() => m.attachment_url && onOpenVideo(m.attachment_url)} style={[styles.media, styles.videoBox]}>
        <Ionicons name="play-circle" size={52} color="#fff" />
        <Text style={styles.videoName} numberOfLines={1}>{m.attachment_name || 'vídeo'}</Text>
      </TouchableOpacity>
    );
  }
  return (
    <TouchableOpacity style={styles.file} onPress={() => m.attachment_url && Linking.openURL(m.attachment_url)} activeOpacity={0.8}>
      <Ionicons name="document-attach-outline" size={24} color="#fff" />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.fileName} numberOfLines={1}>{m.attachment_name || 'arquivo'}</Text>
        <Text style={styles.fileSize}>{fmtSize(m.attachment_size)}</Text>
      </View>
    </TouchableOpacity>
  );
}

/**
 * props: listUrl, sendUrl, me ('user'|'admin'), emptyText, header (elemento opcional)
 */
export default function ChatThread({ listUrl, sendUrl, me, emptyText }) {
  const insets = useSafeAreaInsets();
  const { messages, setMessages, merge, loading, before, loadingOlder, loadOlder, historyError } = useChatMessages(listUrl);
  const newestFirst = useMemo(() => [...messages].reverse(), [messages]);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  // quanto o teclado cobre desta área (0 = fechado, ou o Android já encolheu a tela)
  const [keyboard, setKeyboard] = useState({ open: false, cover: 0 });
  const rootRef = useRef(null);
  const [pending, setPending] = useState(null);
  const [viewImage, setViewImage] = useState(null);
  const [viewVideo, setViewVideo] = useState(null);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const text = editing ? editing.body : draft;
  const sendDisabled = saving || (!text.trim() && (!!editing || !pending));

  const keyTop = useRef(null);
  const fit = useCallback(() => {
    if (keyTop.current == null) return;
    rootRef.current?.measureInWindow((x, y, w, h) => setKeyboard({ open: true, cover: Math.max(0, Math.round(y + h - keyTop.current)) }));
  }, []);
  useEffect(() => {
    // mede onde a conversa termina e onde o teclado começa, em vez de confiar no ajuste do Android.
    // O Android ainda está encolhendo a tela quando o teclado abre: mede de novo logo depois,
    // senão a caixa de mensagem ficava metade escondida atrás do teclado.
    const timers = [];
    const measure = () => { fit(); timers.push(setTimeout(fit, 120), setTimeout(fit, 350)); };
    const show = Keyboard.addListener('keyboardDidShow', e => { keyTop.current = e.endCoordinates.screenY; measure(); });
    const hide = Keyboard.addListener('keyboardDidHide', () => { keyTop.current = null; setKeyboard({ open: false, cover: 0 }); });
    const now = Keyboard.isVisible() && Keyboard.metrics();
    if (now) { keyTop.current = now.screenY; timers.push(setTimeout(measure, 100)); }
    return () => { show.remove(); hide.remove(); timers.forEach(clearTimeout); };
  }, [fit]);

  function startEdit(message) {
    setEditing({ id: message.id, body: message.body || '' });
    inputRef.current?.focus();
  }

  async function saveEdit() {
    setSaving(true);
    try {
      const { data } = await api.patch(`${sendUrl}/${editing.id}`, { body: text.trim() });
      merge([data]);
      setEditing(null);
    } catch (err) {
      Alert.alert('Chat', err.response?.data?.error || 'Não foi possível editar a mensagem.');
    } finally {
      setSaving(false);
    }
  }

  function confirmDelete(message) {
    Alert.alert('Apagar mensagem', 'Apagar esta mensagem da conversa?', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Apagar', style: 'destructive', onPress: async () => {
        try {
          const { data } = await api.delete(`${sendUrl}/${message.id}`);
          merge([data]);
          setEditing(current => current?.id === message.id ? null : current);
        } catch (err) {
          Alert.alert('Chat', err.response?.data?.error || 'Não foi possível apagar a mensagem.');
        }
      } },
    ]);
  }

  const choose = () => {
    Alert.alert('Anexar', 'O que você quer enviar?', [
      { text: 'Foto ou vídeo', onPress: pickMedia },
      { text: 'Câmera', onPress: takePhoto },
      { text: 'Arquivo', onPress: pickDoc },
      { text: 'Cancelar', style: 'cancel' },
    ]);
  };

  const accept = (asset) => {
    if (asset.size && asset.size > MAX_MB * 1024 * 1024) {
      Alert.alert('Arquivo muito grande', `O limite é ${MAX_MB} MB.`);
      return;
    }
    setPending(asset);
  };

  async function pickMedia() {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { Alert.alert('Permissão', 'Permita acesso às fotos para anexar.'); return; }
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images', 'videos'], quality: 0.8 });
    if (r.canceled || !r.assets?.[0]) return;
    const a = r.assets[0];
    const name = a.fileName || `${a.type === 'video' ? 'video' : 'foto'}_${Date.now()}.${a.type === 'video' ? 'mp4' : 'jpg'}`;
    const mimeType = a.mimeType || (a.type === 'video' ? 'video/mp4' : 'image/jpeg');
    accept({ uri: a.uri, name, mimeType, size: a.fileSize, kind: guessKind(mimeType, name) });
  }

  async function takePhoto() {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) { Alert.alert('Permissão', 'Permita acesso à câmera.'); return; }
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 });
    if (r.canceled || !r.assets?.[0]) return;
    const a = r.assets[0];
    accept({ uri: a.uri, name: a.fileName || `foto_${Date.now()}.jpg`, mimeType: a.mimeType || 'image/jpeg', size: a.fileSize, kind: 'image' });
  }

  async function pickDoc() {
    const r = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false });
    if (r.canceled || !r.assets?.[0]) return;
    const a = r.assets[0];
    accept({ uri: a.uri, name: a.name, mimeType: a.mimeType || 'application/octet-stream', size: a.size, kind: guessKind(a.mimeType, a.name) });
  }

  async function send() {
    if (sendDisabled) return;
    if (editing) return saveEdit();
    const body = text.trim();
    const att = pending;
    const tempId = `tmp_${Date.now()}`;
    setMessages(prev => [...prev, {
      tempId, sender: me, body, created_at: new Date().toISOString(), status: 'sending', progress: 0,
      attachment_type: att?.kind, attachment_name: att?.name, attachment_size: att?.size,
      localUri: att && att.kind === 'image' ? att.uri : null,
    }]);
    setDraft('');
    setPending(null);
    listRef.current?.scrollToOffset({ offset: 0, animated: false });

    const form = new FormData();
    form.append('body', body);
    if (att) form.append('file', { uri: att.uri, name: att.name, type: att.mimeType });

    try {
      const { data } = await api.post(sendUrl, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 0,
        transformRequest: (d) => d,
        onUploadProgress: (p) => {
          if (!p.total) return;
          const pct = Math.round((p.loaded / p.total) * 100);
          setMessages(prev => prev.map(m => m.tempId === tempId ? { ...m, progress: pct, status: pct >= 100 && att ? 'scanning' : 'sending' } : m));
        },
      });
      merge([data], tempId);
    } catch (err) {
      const msg = err.response?.data?.error || 'Não foi possível enviar';
      setMessages(prev => prev.map(m => m.tempId === tempId ? { ...m, status: 'error', errorMsg: msg } : m));
    }
  }

  const renderItem = ({ item: m }) => {
    const mine = m.sender === me;
    return (
      <View style={[styles.row, mine ? styles.rowMine : styles.rowTheirs]}>
        <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs]}>
          <Attachment m={m} onOpenImage={setViewImage} onOpenVideo={setViewVideo} />
          {m.deleted_at
            ? <Text style={[styles.text, styles.deleted]}>Mensagem apagada</Text>
            : !!m.body && <Text style={styles.text}>{m.body}</Text>}
          {m.status === 'error' ? (
            <TouchableOpacity onPress={() => { setMessages(prev => prev.filter(x => x.tempId !== m.tempId)); setDraft(m.body || ''); }}>
              <Text style={styles.errorMeta}>⚠ {m.errorMsg} · tocar para editar</Text>
            </TouchableOpacity>
          ) : (
            <Text style={styles.meta}>
              {m.status === 'sending' && (m.attachment_type ? `Enviando ${m.progress || 0}%` : 'Enviando...')}
              {m.status === 'scanning' && 'Verificando vírus...'}
              {!m.status && fmtTime(m.created_at)}
              {!m.status && m.edited_at && !m.deleted_at && ' · editada'}
              {!m.status && mine && !m.deleted_at && (m.is_read ? '  ✓✓' : '  ✓')}
            </Text>
          )}
          {mine && m.id && !m.deleted_at && (
            <View style={styles.actions}>
              <TouchableOpacity disabled={saving} onPress={() => startEdit(m)}>
                <Text style={styles.action}>Editar</Text>
              </TouchableOpacity>
              <TouchableOpacity disabled={saving} onPress={() => confirmDelete(m)}>
                <Text style={styles.action}>Apagar</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>
    );
  };

  return (
    <View ref={rootRef} collapsable={false} onLayout={fit} style={{ flex: 1, paddingBottom: keyboard.cover }}>
      {loading ? (
        <View style={styles.center}><ActivityIndicator color="#C81D2C" /></View>
      ) : messages.length === 0 ? (
        <View style={styles.center}>
          <Ionicons name="chatbubbles-outline" size={44} color="#39353F" />
          <Text style={styles.empty}>{emptyText || 'Nenhuma mensagem ainda.'}</Text>
        </View>
      ) : (
        <FlatList
          ref={listRef}
          data={newestFirst}
          inverted
          keyExtractor={m => m.id || m.tempId}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 64 }}
          onEndReached={() => { if (!historyError) loadOlder(); }}
          onEndReachedThreshold={0.25}
          ListFooterComponent={before ? (
            <TouchableOpacity style={styles.older} onPress={loadOlder} disabled={loadingOlder}>
              <Text style={styles.action}>{loadingOlder ? 'Carregando histórico…' : 'Carregar mensagens anteriores'}</Text>
            </TouchableOpacity>
          ) : null}
          keyboardShouldPersistTaps="handled"
          removeClippedSubviews={false}
          windowSize={11}
        />
      )}

      {!!historyError && <Text style={styles.historyError} accessibilityLiveRegion="polite">{historyError}</Text>}
      {editing && (
        <View style={styles.pending}>
          <Text style={styles.pendingName}>Editando mensagem</Text>
          <TouchableOpacity onPress={() => setEditing(null)} disabled={saving}>
            <Text style={styles.action}>Cancelar</Text>
          </TouchableOpacity>
        </View>
      )}
      {!editing && pending && (
        <View style={styles.pending}>
          {pending.kind === 'image'
            ? <Image source={{ uri: pending.uri }} style={styles.pendingThumb} />
            : <Ionicons name={pending.kind === 'video' ? 'videocam' : 'document'} size={22} color="#ccc" />}
          <Text style={styles.pendingName} numberOfLines={1}>{pending.name}{pending.size ? ` · ${fmtSize(pending.size)}` : ''}</Text>
          <TouchableOpacity onPress={() => setPending(null)} hitSlop={10}>
            <Ionicons name="close-circle" size={22} color="#888" />
          </TouchableOpacity>
        </View>
      )}

      <View style={[styles.composer, { paddingBottom: keyboard.open ? 8 : Math.max(insets.bottom, 8) }]}>
        {!editing && (
          <TouchableOpacity style={styles.attachBtn} onPress={choose} accessibilityLabel="Anexar arquivo">
            <Ionicons name="attach" size={22} color="#fff" />
          </TouchableOpacity>
        )}
        <TextInput
          ref={inputRef}
          style={styles.input}
          accessibilityLabel="Mensagem"
          editable={!saving}
          value={text}
          onChangeText={value => editing ? setEditing({ ...editing, body: value }) : setDraft(value)}
          placeholder="Mensagem"
          placeholderTextColor="#666"
          multiline
          maxLength={4000}
        />
        <TouchableOpacity
          style={[styles.sendBtn, sendDisabled && { opacity: 0.4 }]}
          onPress={send}
          disabled={sendDisabled}
          accessibilityLabel={editing ? "Salvar mensagem" : "Enviar mensagem"}
        >
          <Ionicons name={editing ? "checkmark" : "send"} size={18} color="#fff" />
        </TouchableOpacity>
      </View>

      {viewImage && (
        <Modal visible animationType="fade" onRequestClose={() => setViewImage(null)} statusBarTranslucent>
          <View style={styles.viewer}>
            <Image source={{ uri: viewImage }} style={StyleSheet.absoluteFill} resizeMode="contain" />
            <TouchableOpacity style={styles.viewerClose} onPress={() => setViewImage(null)}>
              <Ionicons name="close" size={28} color="#fff" />
            </TouchableOpacity>
          </View>
        </Modal>
      )}
      {viewVideo && <VideoModal url={viewVideo} onClose={() => setViewVideo(null)} />}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  empty: { color: '#666', textAlign: 'center', marginTop: 12, lineHeight: 20 },
  list: { padding: 12, paddingBottom: 6 },
  older: { alignSelf: 'center', backgroundColor: '#26232B', borderRadius: 8, paddingHorizontal: 12, marginVertical: 8 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  action: { color: '#fff', fontSize: 13, paddingHorizontal: 4, paddingVertical: 8 },
  deleted: { opacity: 0.8, fontStyle: 'italic' },
  historyError: { color: '#ff8a8a', fontSize: 13, paddingHorizontal: 12, paddingVertical: 4 },
  row: { flexDirection: 'row', marginVertical: 3 },
  rowMine: { justifyContent: 'flex-end' },
  rowTheirs: { justifyContent: 'flex-start' },
  bubble: { maxWidth: '80%', paddingHorizontal: 12, paddingTop: 8, paddingBottom: 5, borderRadius: 16 },
  bubbleMine: { backgroundColor: '#b0070f', borderBottomRightRadius: 4 },
  bubbleTheirs: { backgroundColor: '#26232B', borderBottomLeftRadius: 4 },
  text: { color: '#fff', fontSize: 15, lineHeight: 20 },
  meta: { color: 'rgba(255,255,255,0.6)', fontSize: 10.5, alignSelf: 'flex-end', marginTop: 3 },
  errorMeta: { color: '#ffd0d0', fontSize: 11, marginTop: 4 },
  media: { width: 220, height: 220, borderRadius: 10, marginBottom: 6, backgroundColor: '#141317' },
  videoBox: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#000' },
  videoName: { color: '#ccc', fontSize: 11, marginTop: 6, paddingHorizontal: 8 },
  file: {
    flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: 'rgba(0,0,0,0.25)',
    borderRadius: 10, padding: 10, marginBottom: 6, minWidth: 200,
  },
  fileName: { color: '#fff', fontSize: 13, fontWeight: '600' },
  fileSize: { color: 'rgba(255,255,255,0.6)', fontSize: 11 },
  pending: {
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 8,
    backgroundColor: '#18161B', borderTopWidth: 1, borderTopColor: '#26232B',
  },
  pendingThumb: { width: 36, height: 36, borderRadius: 6 },
  pendingName: { flex: 1, color: '#ccc', fontSize: 13 },
  composer: {
    flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 10, paddingTop: 8,
    backgroundColor: '#141317', borderTopWidth: 1, borderTopColor: '#222027',
  },
  attachBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#26232B', alignItems: 'center', justifyContent: 'center' },
  input: {
    flex: 1, minHeight: 42, maxHeight: 120, backgroundColor: '#1c1c1c', color: '#fff',
    borderRadius: 21, paddingHorizontal: 16, paddingTop: 11, paddingBottom: 11, fontSize: 15,
  },
  sendBtn: { width: 42, height: 42, borderRadius: 999, backgroundColor: '#C81D2C', alignItems: 'center', justifyContent: 'center' },
  viewer: { flex: 1, backgroundColor: '#000' },
  viewerClose: { position: 'absolute', top: 44, right: 16, padding: 8, backgroundColor: 'rgba(0,0,0,0.5)', borderRadius: 22 },
});
