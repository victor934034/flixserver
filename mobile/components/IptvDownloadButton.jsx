// Baixar um filme ou episódio do IPTV para assistir sem internet
import { View, Text, TouchableOpacity, ActivityIndicator, Alert, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useDownloads } from '../contexts/DownloadContext';
import { useParental } from '../contexts/ParentalContext';
import { useRequirePlan } from '../lib/plan';
import { iptvDownloadId } from '../lib/iptvEpisodes';

// item: { ref, version, url, title, type: 'movie'|'episode', posterUrl, thumbnailUrl, episodeLabel, meta, tmdb }
export default function IptvDownloadButton({ item, style }) {
  const { getStatus, startDownload, cancelDownload, deleteDownload } = useDownloads();
  const { checkAccess } = useParental();
  const requirePlan = useRequirePlan();
  const id = iptvDownloadId(item.ref);
  const st = getStatus(id, item.version);

  const press = async () => {
    if (st.state === 'done') {
      return Alert.alert('Baixado', 'Já salvo no aparelho. Deseja excluir?', [
        { text: 'Manter', style: 'cancel' },
        { text: 'Excluir', style: 'destructive', onPress: () => deleteDownload(id, item.version) },
      ]);
    }
    if (st.state === 'downloading') {
      return Alert.alert('Cancelar download?', '', [
        { text: 'Não', style: 'cancel' },
        { text: 'Cancelar', style: 'destructive', onPress: () => cancelDownload(id, item.version) },
      ]);
    }
    if (!(await checkAccess({ age_rating: '18' }))) return undefined;
    if (!(await requirePlan())) return undefined;
    // um download que falhou continua na fila: tira antes de tentar de novo
    if (st.state === 'error') await cancelDownload(id, item.version);
    return startDownload(id, item.version, item.url, {
      title: item.title, type: item.type, posterUrl: item.posterUrl || null, thumbnailUrl: item.thumbnailUrl || null,
      episodeLabel: item.episodeLabel || null, iptvRef: item.ref, iptvMeta: item.meta, iptvTmdb: item.tmdb || null,
    });
  };

  return (
    <TouchableOpacity style={[styles.btn, style]} onPress={press} accessibilityLabel="Baixar">
      {st.state === 'downloading' ? (
        <View style={{ alignItems: 'center' }}>
          <ActivityIndicator size="small" color="#C81D2C" />
          <Text style={styles.pct}>{Math.round((st.progress || 0) * 100)}%</Text>
        </View>
      ) : <Ionicons name={st.state === 'done' ? 'checkmark-circle' : st.state === 'error' ? 'alert-circle-outline' : 'download-outline'}
          size={20} color={st.state === 'done' ? '#4CAF50' : st.state === 'error' ? '#F87171' : '#ccc'} />}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  btn: { minWidth: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 8, borderWidth: 1, borderColor: '#39353F' },
  pct: { color: '#ccc', fontSize: 9 },
});
