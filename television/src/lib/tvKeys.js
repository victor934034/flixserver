import { useEffect, useRef } from 'react';
import { DeviceEventEmitter } from 'react-native';

// Teclas do controle (ver plugins/withTvRemote.js): handler(tecla, nativeID do item focado)
export function useTvKeys(handler) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('tvKey', e => ref.current(e.key, e.target || ''));
    return () => sub.remove();
  }, []);
}
