// Sair do player: a tela gira de volta para em pé por baixo de um fundo preto e só então
// volta. Sem isso a tela anterior aparecia deitada e esticada por um instante.
import { useEffect, useRef, useState } from 'react';
import { useNavigation } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';

const PLAYERS = ['player', 'iptv-player'];

export default function useSmoothExit() {
  const navigation = useNavigation();
  const [leaving, setLeaving] = useState(false);
  const started = useRef(false);
  const done = useRef(false);

  useEffect(() => navigation.addListener('beforeRemove', (e) => {
    if (done.current || PLAYERS.includes(e.data.action?.payload?.name)) return;
    e.preventDefault();
    if (started.current) return;
    started.current = true;
    setLeaving(true);
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    setTimeout(() => { done.current = true; navigation.dispatch(e.data.action); }, 400);
  }), [navigation]);

  return { leaving, done };
}
