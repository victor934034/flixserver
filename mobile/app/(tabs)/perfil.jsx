import { useCallback, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Alert, Linking, Switch, Platform, ActivityIndicator } from 'react-native';
import { openStoreRating } from '../../lib/rate';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import Constants from 'expo-constants';
import { useAuth } from '../../contexts/AuthContext';
import GuestProfile from '../../components/GuestProfile';
import { useProfile, getAvatar } from '../../contexts/ProfileContext';
import { useDownloads, fmtBytes } from '../../contexts/DownloadContext';
import { useParental } from '../../contexts/ParentalContext';
import CachedImage from '../../components/CachedImage';
import { usePrefs, setPref } from '../../lib/prefs';
import SupportBanner from '../../components/SupportBanner';
import api from '../../lib/api';
import { openTutorial } from '../../lib/tutorial';
import { confirmDialog } from '../../lib/confirm';
import { pickProfilePhoto } from '../../lib/profilePhoto';

const APP_VERSION = Constants.expoConfig?.version ?? '1.0.5';

function formatPlan(plan) {
  if (!plan || plan === 'free') return 'FREE';
  if (plan.startsWith('monthly')) return 'MENSAL';
  if (plan.startsWith('quarterly')) return 'TRIMESTRAL';
  if (plan.startsWith('yearly') || plan.startsWith('annual')) return 'ANUAL';
  return plan.toUpperCase();
}

const isUrl = (s) => typeof s === 'string' && s.startsWith('http');

function ProfileAvatar({ profile, size = 88 }) {
  if (!profile) {
    return (
      <View style={[styles.avatar, { width: size, height: size, borderRadius: Math.round(size * 0.22) }]}>
        <Text style={[styles.avatarText, { fontSize: size * 0.4 }]}>?</Text>
      </View>
    );
  }
  if (isUrl(profile.avatar)) {
    return (
      <CachedImage
        source={{ uri: profile.avatar }}
        style={[styles.avatarPhoto, { width: size, height: size, borderRadius: Math.round(size * 0.22) }]}
      />
    );
  }
  const av = getAvatar(profile.avatar);
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: Math.round(size * 0.22), backgroundColor: av.color }]}>
      <Text style={{ fontSize: size * 0.45 }}>{av.emoji}</Text>
    </View>
  );
}

export default function PerfilRoute() {
  const { token } = useAuth();
  return token ? <PerfilScreen /> : <GuestProfile />;
}

function PerfilScreen() {
  const insets = useSafeAreaInsets();
  const { user, logout, refreshUser } = useAuth();
  const { activeProfile, clearProfile, selectProfile } = useProfile();
  const [savingPhoto, setSavingPhoto] = useState(false);
  const router = useRouter();
  const { downloads, active, totalBytes } = useDownloads();
  const { config: parentalConfig } = useParental();
  const prefs = usePrefs();

  useFocusEffect(useCallback(() => { refreshUser(); }, []));

  const activeCount = Object.keys(active).length;
  const dlCount = downloads.length + activeCount;

  const handleLogout = async () => {
    const ok = await confirmDialog({
      title: 'Sair da conta?',
      message: 'Você precisará entrar de novo para continuar assistindo.',
      confirmText: 'Sair',
      icon: 'log-out-outline',
    });
    if (ok) logout();
  };

  // Troca a foto do perfil ativo por uma da galeria
  const changePhoto = async () => {
    if (!activeProfile?.id || savingPhoto) return;
    setSavingPhoto(true);
    try {
      const url = await pickProfilePhoto();
      if (url) {
        await api.put(`/profiles/${activeProfile.id}`, { avatar: url });
        await selectProfile({ ...activeProfile, avatar: url });
      }
    } catch (e) {
      Alert.alert('Foto', e.response?.data?.error || 'Não foi possível salvar a foto.');
    }
    setSavingPhoto(false);
  };

  const handleSwitchProfile = async () => {
    await clearProfile();
    router.replace('/profile-select');
  };

  const plan = formatPlan(user?.plan);

  // Chat de suporte (não lidas) e link do Telegram (configurado no admin)
  const [chatUnread, setChatUnread] = useState(0);
  const [adminUnread, setAdminUnread] = useState(0);
  const [telegram, setTelegram] = useState('');
  const [referral, setReferral] = useState(false); // só aparece quando o admin liga
  useFocusEffect(useCallback(() => {
    api.get('/referrals/me').then(r => setReferral(!!r.data?.enabled)).catch(() => {});
    api.get('/chat/unread').then(r => setChatUnread(r.data?.unread || 0)).catch(() => {});
    api.get('/settings').then(r => setTelegram(r.data?.telegram_link || '')).catch(() => {});
    if (user?.is_admin) api.get('/chat/admin/unread').then(r => setAdminUnread(r.data?.unread || 0)).catch(() => {});
  }, [user?.is_admin]));

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ paddingBottom: 40 }}
      showsVerticalScrollIndicator={false}
    >
      <View style={[styles.header, { paddingTop: insets.top + 20 }]}>
        <View style={styles.who}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Trocar foto do perfil" activeOpacity={0.8} onPress={changePhoto}>
            <ProfileAvatar profile={activeProfile} size={52} />
            <View style={styles.camBadge}>
              {savingPhoto ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="camera" size={11} color="#fff" />}
            </View>
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.name} numberOfLines={1}>{activeProfile?.name || user?.name || 'Usuário'}</Text>
            <Text style={styles.email} numberOfLines={1}>{user?.email}</Text>
          </View>
          <View style={styles.planBadge}>
            <Text style={styles.planText}>{plan}</Text>
          </View>
          {activeProfile?.is_kids && (
            <View style={styles.kidsBadge}>
              <Text style={styles.kidsText}>INFANTIL</Text>
            </View>
          )}
        </View>

        <TouchableOpacity style={styles.switchBtn} onPress={handleSwitchProfile}>
          <Ionicons name="people-outline" size={15} color="#aaa" />
          <Text style={styles.switchText}>Trocar de perfil</Text>
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" style={styles.switchBtn} onPress={() => router.push('/autorizar-tv')}>
          <Ionicons name="tv-outline" size={15} color="#aaa" />
          <Text style={styles.switchText}>Autorizar TV</Text>
        </TouchableOpacity>
      </View>

      {user?.is_admin && (
        <View style={[styles.section, { marginTop: 4 }]}>
          <Text style={styles.sectionLabel}>Administrador</Text>
          <View style={styles.card}>
            <MenuItem
              icon="cloud-upload-outline"
              label="Upload de Vídeo"
              desc="Enviar filme ou série para o servidor"
              onPress={() => router.push('/admin-upload')}
            />
            <View style={styles.gap} />
            <MenuItem
              icon="chatbubbles-outline"
              label="Chat ao vivo"
              desc={adminUnread > 0 ? `${adminUnread} mensagem(ns) não lida(s)` : 'Responder os usuários'}
              badge={adminUnread}
              onPress={() => router.push('/admin-chat')}
            />
          </View>
        </View>
      )}

      <View style={{ marginTop: 14 }}><SupportBanner /></View>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>Minha Conta</Text>
        <View style={styles.card}>
          <MenuItem
            icon="card-outline"
            label="Minha assinatura"
            desc="Plano, validade e pagamentos"
            onPress={() => router.push('/minha-assinatura')}
          />
          <View style={styles.gap} />
          {referral && (
            <>
              <MenuItem
                icon="gift-outline"
                label="Indique um amigo"
                desc="3 amigos no IPTV = 1 mês grátis"
                onPress={() => router.push('/indicar')}
              />
              <View style={styles.gap} />
            </>
          )}
          <MenuItem
            icon="heart-outline"
            label="Minha Lista"
            desc="Conteúdos salvos"
            onPress={() => router.push('/minha-lista')}
          />
          <View style={styles.gap} />
          <MenuItem
            icon="albums-outline"
            label="Cronologias"
            desc="Coleções em ordem, como universos e franquias"
            onPress={() => router.push('/cronologia')}
          />
          <View style={styles.gap} />
          <MenuItem
            icon="time-outline"
            label="Histórico"
            desc="Continue de onde parou"
            onPress={() => router.push('/historico')}
          />
          <View style={styles.gap} />
          <MenuItem
            icon="download-outline"
            label="Downloads"
            desc={dlCount > 0 ? `${dlCount} arquivo${dlCount !== 1 ? 's' : ''} · ${fmtBytes(totalBytes)}` : 'Filmes e episódios offline'}
            onPress={() => router.push('/(tabs)/downloads')}
          />
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>Preferências</Text>
        <View style={styles.card}>
          <MenuItem
            icon="notifications-outline"
            label="Notificações"
            desc="Escolher quais avisos você quer receber"
            onPress={() => router.push('/notificacoes')}
          />
          <View style={styles.gap} />
          <MenuItem
            icon="shield-checkmark-outline"
            label="Controle Parental"
            desc={parentalConfig.enabled ? `Ativo · máx ${parentalConfig.maxRating}+` : 'Desativado'}
            onPress={() => router.push('/parental-controls')}
          />
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>Downloads</Text>
        <View style={styles.card}>
          <ToggleItem
            icon="cloud-download-outline"
            label="Baixar próximo episódio"
            desc="Enquanto você assiste, já baixa o próximo (só no Wi-Fi)"
            value={prefs.autoDownloadNext}
            onChange={v => setPref('autoDownloadNext', v)}
          />
          <View style={styles.gap} />
          <ToggleItem
            icon="trash-outline"
            label="Apagar depois de assistir"
            desc="Remove o episódio baixado quando você termina"
            value={prefs.autoDeleteWatched}
            onChange={v => setPref('autoDeleteWatched', v)}
          />
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>Suporte</Text>
        <View style={styles.card}>
          <MenuItem
            icon="chatbubble-ellipses-outline"
            label="Falar com o suporte"
            desc={chatUnread > 0 ? `${chatUnread} resposta(s) nova(s)` : 'Chat ao vivo · envie fotos, vídeos e arquivos'}
            badge={chatUnread}
            onPress={() => router.push('/chat')}
          />
          {!!telegram && (
            <>
              <View style={styles.gap} />
              <MenuItem
                icon="paper-plane-outline"
                label="Grupo no Telegram"
                desc="Novidades e comunidade Flixhome"
                onPress={() => Linking.openURL(telegram)}
              />
            </>
          )}
          <View style={styles.gap} />
          <MenuItem
            icon="compass-outline"
            label="Como usar o FlixHome"
            desc="Veja o passo a passo de novo"
            onPress={openTutorial}
          />
          <View style={styles.gap} />
          <MenuItem
            icon="help-circle-outline"
            label="Ajuda"
            onPress={() => router.push('/ajuda')}
          />
          <View style={styles.gap} />
          <MenuItem
            icon="people-outline"
            label="Assistir juntos"
            desc="Entre numa sala com o código"
            onPress={() => router.push('/juntos')}
          />
          <View style={styles.gap} />
          {Platform.OS === 'android' && (
            <>
              <MenuItem
                icon="thumbs-up-outline"
                label="Avaliar o app"
                desc="Deixe sua nota na Play Store"
                onPress={openStoreRating}
              />
              <View style={styles.gap} />
            </>
          )}
          <MenuItem
            icon="information-circle-outline"
            label="Sobre o App"
            onPress={() => Alert.alert('Sobre', `Flixhome v${APP_VERSION}\nSua plataforma de streaming.`)}
          />
          <View style={styles.gap} />
          <MenuItem
            icon="star-outline"
            label="Apoie o Projeto"
            desc="Gosta do Flixhome? Deixe seu apoio"
            onPress={() => Alert.alert(
              'Apoie o Flixhome',
              'Se você gosta do app e quer ajudar a manter o projeto no ar, considere fazer uma doação de qualquer valor. Todo apoio é bem-vindo e ajuda muito!\n\nObrigado por fazer parte da comunidade.',
            )}
          />
        </View>
      </View>

      <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout}>
        <Ionicons name="log-out-outline" size={20} color="#C81D2C" />
        <Text style={styles.logoutText}>Sair da conta</Text>
      </TouchableOpacity>

      <Text style={styles.version}>v{APP_VERSION}</Text>
    </ScrollView>
  );
}

function ToggleItem({ icon, label, desc, value, onChange }) {
  return (
    <View style={styles.menuItem}>
      <View style={styles.menuIcon}>
        <Ionicons name={icon} size={20} color="#b3b3b3" />
      </View>
      <View style={styles.menuText}>
        <Text style={styles.menuLabel}>{label}</Text>
        {desc && <Text style={styles.menuDesc}>{desc}</Text>}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: '#2D2A33', true: '#C81D2C' }}
        thumbColor="#fff"
      />
    </View>
  );
}

function MenuItem({ icon, label, desc, onPress, disabled, badge }) {
  return (
    <TouchableOpacity
      style={[styles.menuItem, disabled && styles.menuItemDisabled]}
      onPress={disabled ? undefined : onPress}
      activeOpacity={disabled ? 1 : 0.6}
    >
      <View style={styles.menuIcon}>
        <Ionicons name={icon} size={20} color={disabled ? '#39353F' : '#b3b3b3'} />
      </View>
      <View style={styles.menuText}>
        <Text style={[styles.menuLabel, disabled && { color: '#444' }]}>{label}</Text>
        {desc && <Text style={styles.menuDesc}>{desc}</Text>}
      </View>
      {badge > 0 && (
        <View style={styles.menuBadge}>
          <Text style={styles.menuBadgeText}>{badge > 99 ? '99+' : badge}</Text>
        </View>
      )}
      <Ionicons name="chevron-forward" size={16} color={disabled ? '#26232B' : '#39353F'} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  menuBadge: {
    minWidth: 20, height: 20, borderRadius: 10, backgroundColor: '#C81D2C',
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6, marginRight: 6,
  },
  menuBadgeText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  container: { flex: 1, backgroundColor: '#0F0E11' },
  header: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingBottom: 18, paddingHorizontal: 16 },
  avatar: { justifyContent: 'center', alignItems: 'center' },
  avatarPhoto: {},
  camBadge: { position: 'absolute', right: -4, bottom: -4, width: 22, height: 22, borderRadius: 11, backgroundColor: '#C81D2C', borderWidth: 2, borderColor: '#0F0E11', alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontWeight: '800', color: '#fff' },
  name: { fontSize: 18, fontWeight: '800', color: '#fff' },
  email: { fontSize: 12, color: '#8B8691', marginTop: 2 },
  badgeRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  planBadge: {
    paddingHorizontal: 16, paddingVertical: 5, borderRadius: 20,
    borderWidth: 1, borderColor: '#C81D2C',
  },
  planText: { color: '#C81D2C', fontSize: 11, fontWeight: '700', letterSpacing: 1 },
  kidsBadge: {
    paddingHorizontal: 16, paddingVertical: 5, borderRadius: 20,
    borderWidth: 1, borderColor: '#46d369',
  },
  kidsText: { color: '#46d369', fontSize: 11, fontWeight: '700', letterSpacing: 1 },
  switchBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 40, borderRadius: 999, borderWidth: 1, borderColor: '#39353F' },
  switchText: { color: '#aaa', fontSize: 13, fontWeight: '500' },
  section: { paddingHorizontal: 16, marginBottom: 20 },
  sectionLabel: {
    color: '#555', fontSize: 11, fontWeight: '600', letterSpacing: 1,
    textTransform: 'uppercase', marginBottom: 10, paddingLeft: 4,
  },
  card: {},
  divider: {},
  who: { width: '100%', flexDirection: 'row', alignItems: 'center', gap: 12 },
  gap: { height: 8 },
  menuItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: 13, paddingHorizontal: 14, backgroundColor: '#1C1A20', borderRadius: 12 },
  menuItemDisabled: { opacity: 0.5 },
  menuIcon: {
    width: 36, height: 36, borderRadius: 10,
    backgroundColor: '#26232B', justifyContent: 'center', alignItems: 'center',
    marginRight: 14,
  },
  menuText: { flex: 1 },
  menuLabel: { color: '#fff', fontSize: 15 },
  menuDesc: { color: '#555', fontSize: 12, marginTop: 2 },
  logoutBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginHorizontal: 16, marginTop: 8, marginBottom: 16, paddingVertical: 14, gap: 8 },
  logoutText: { color: '#C81D2C', fontSize: 15, fontWeight: '600' },
  version: { color: '#39353F', fontSize: 12, textAlign: 'center', marginBottom: 8 },
});
