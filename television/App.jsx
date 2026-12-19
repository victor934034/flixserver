import React from 'react';
import { View, Text, Pressable, ActivityIndicator } from 'react-native';
import { NavigationContainer, DefaultTheme } from '@react-navigation/native';
import { createStackNavigator } from '@react-navigation/stack';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useFonts } from 'expo-font';
import { Ionicons } from '@expo/vector-icons';
import * as Notifications from 'expo-notifications';
import TogetherInvites from './src/components/TogetherInvites';
import WhatsNew, { VERSION as CHANGELOG_VERSION } from './src/components/WhatsNew';
import TutorialHost from './src/components/TutorialHost';
import RecadoAssinatura from './src/components/RecadoAssinatura';
import IntroAnimation from './src/components/IntroAnimation';
import { AuthProvider, useAuth } from './src/contexts/AuthContext';
import { ProfileProvider, useProfile } from './src/contexts/ProfileContext';
import { playbackAccess } from './src/lib/plan';

// Exibe notificações mesmo com o app em primeiro plano
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});
import LoginScreen from './src/screens/LoginScreen';
import HomeScreen from './src/screens/HomeScreen';
import DetailScreen from './src/screens/DetailScreen';
import PlayerScreen from './src/screens/PlayerScreen';
import SubscriptionScreen from './src/screens/SubscriptionScreen';
import IptvScreen from './src/screens/IptvScreen';
import IptvTitleScreen from './src/screens/IptvTitleScreen';
import ProfileSelectScreen from './src/screens/ProfileSelectScreen';

const Stack = createStackNavigator();

const navTheme = {
  ...DefaultTheme,
  colors: { ...DefaultTheme.colors, background: '#000' },
};

// Sem plano, o vídeo não abre: no lugar dele entra a tela de assinatura.
function PlayerGate(props) {
  const [allowed, setAllowed] = React.useState(false);
  const [error, setError] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  const { navigation, route } = props;
  React.useEffect(() => {
    let active = true;
    setError(false);
    playbackAccess().then(ok => {
      if (!active) return;
      if (ok) setAllowed(true);
      else navigation.replace('Subscription', { playback: route.params });
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [attempt, navigation, route.params]);
  if (allowed) return <PlayerScreen {...props} />;
  return (
    <View style={{ flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' }}>
      {error ? (
        <Pressable hasTVPreferredFocus onPress={() => setAttempt(n => n + 1)} style={{ padding: 20 }}>
          <Text style={{ color: '#fff', fontSize: 22 }}>Não foi possível verificar a assinatura. Tentar novamente</Text>
        </Pressable>
      ) : <ActivityIndicator color="#C81D2C" />}
    </View>
  );
}

// Garante que, uma vez logado, sempre exista um perfil ativo antes de
// deixar navegar pro resto do app — mesmo comportamento do app mobile.
function ProfileGate({ navigation }) {
  const { activeProfile } = useProfile();

  React.useEffect(() => {
    if (!activeProfile) {
      navigation.reset({ index: 0, routes: [{ name: 'ProfileSelect' }] });
    }
  }, [activeProfile]);

  return null;
}

function AppNavigator() {
  const { user, loading } = useAuth();
  const navRef = React.useRef(null);
  const [route, setRoute] = React.useState(null);
  const trackRoute = () => setRoute(navRef.current?.getCurrentRoute()?.name || null);
  const wasLoggedRef = React.useRef(false);
  React.useEffect(() => {
    if (user) { wasLoggedRef.current = true; return; }
    if (!wasLoggedRef.current) return;
    wasLoggedRef.current = false;
    navRef.current?.reset({ index: 0, routes: [{ name: 'Login' }] });
  }, [user]);
  if (loading) return null;

  return (
    <>
    <NavigationContainer theme={navTheme} ref={navRef} onReady={trackRoute} onStateChange={trackRoute}>
      <Stack.Navigator
        screenOptions={{
          headerShown: false,
          animationEnabled: false,
          cardStyle: { backgroundColor: '#000' },
        }}
        initialRouteName={user ? 'Home' : 'Login'}
      >
        <Stack.Screen name="Login" component={LoginScreen} />
        <Stack.Screen name="ProfileSelect" component={ProfileSelectScreen} />
        <Stack.Screen name="Home">
          {props => <><ProfileGate {...props} /><HomeScreen {...props} /></>}
        </Stack.Screen>
        <Stack.Screen name="Detail" component={DetailScreen} />
        <Stack.Screen name="Player" component={PlayerGate} />
        <Stack.Screen name="Subscription" component={SubscriptionScreen} />
        <Stack.Screen name="Iptv" component={IptvScreen} />
        <Stack.Screen name="IptvTitle" component={IptvTitleScreen} />
      </Stack.Navigator>
    </NavigationContainer>
    <TogetherInvites navigationRef={navRef} />
    <TutorialHost atHome={route === 'Home'} version={CHANGELOG_VERSION}>
      <RecadoAssinatura atHome={route === 'Home'} onPlans={() => navRef.current?.navigate('Subscription', { tab: 'iptv' })}>
        <WhatsNew />
      </RecadoAssinatura>
    </TutorialHost>
    <IntroAnimation />
    </>
  );
}

export default function App() {
  const [fontsLoaded] = useFonts({ ...Ionicons.font });

  if (!fontsLoaded) {
    return (
      <View style={{ flex: 1, backgroundColor: '#000', justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator color="#C81D2C" size="large" />
      </View>
    );
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <AuthProvider>
        <ProfileProvider>
          <AppNavigator />
        </ProfileProvider>
      </AuthProvider>
    </GestureHandlerRootView>
  );
}
