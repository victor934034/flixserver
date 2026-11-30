// Substituem useMediaStatus, useStreamPosition e useCastDevice do react-native-google-cast.
// Os originais falam com a TV sem tratar a falha: se a sessão acaba no meio do caminho, o
// app registra "IllegalStateException: No session". O pior é o da posição, porque ao
// encerrar ele ainda avisa uma sessão que já não existe.
import { useEffect, useState } from 'react';

const ignore = () => {};

export function makeSafeCastHooks(cast) {
  function useMediaStatus() {
    const client = cast.useRemoteMediaClient();
    const [status, setStatus] = useState(null);
    useEffect(() => {
      setStatus(null);
      if (!client) return undefined;
      let alive = true;
      const set = (value) => { if (alive) setStatus(value); };
      client.getMediaStatus().then(set).catch(ignore);
      const subscription = client.onMediaStatusUpdated(set);
      return () => { alive = false; subscription.remove(); };
    }, [client]);
    return status;
  }

  // Pergunta a posição a cada segundo (em vez do aviso automático da biblioteca)
  function useStreamPosition() {
    const client = cast.useRemoteMediaClient();
    const [position, setPosition] = useState(null);
    useEffect(() => {
      setPosition(null);
      if (!client) return undefined;
      let alive = true;
      const read = () => client.getStreamPosition()
        .then(value => { if (alive && value != null) setPosition(value); })
        .catch(ignore);
      read();
      const timer = setInterval(read, 1000);
      return () => { alive = false; clearInterval(timer); };
    }, [client]);
    return position;
  }

  function useCastDevice() {
    const session = cast.useCastSession();
    const [device, setDevice] = useState(null);
    useEffect(() => {
      setDevice(null);
      if (!session) return undefined;
      let alive = true;
      session.getCastDevice().then(value => { if (alive) setDevice(value); }).catch(ignore);
      return () => { alive = false; };
    }, [session]);
    return device;
  }

  return { useMediaStatus, useStreamPosition, useCastDevice };
}
