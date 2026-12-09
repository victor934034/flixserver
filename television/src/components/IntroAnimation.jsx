import { useEffect, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useEvent } from 'expo';

// Abertura do app: vídeo da marca (assets/intro.mp4, ~4 s). Roda uma vez por abertura
// do app (não volta ao trazer o app do segundo plano). Toque para pular.
let jaMostrou = false;

export default function IntroAnimation() {
  const [done, setDone] = useState(jaMostrou);
  if (done) return null;
  return <Cover onEnd={() => setDone(true)} />;
}

function Cover({ onEnd }) {
  const player = useVideoPlayer(require('../../assets/intro.mp4'), p => {
    p.loop = false;
    p.play();
  });
  const { status } = useEvent(player, 'statusChange', { status: player.status });

  useEffect(() => { jaMostrou = true; }, []);
  useEffect(() => {
    const sub = player.addListener('playToEnd', onEnd);
    // se o vídeo falhar ou travar, não prende o app na abertura
    const guard = setTimeout(onEnd, 7000);
    return () => { sub.remove(); clearTimeout(guard); };
  }, [player]);
  useEffect(() => { if (status === 'error') onEnd(); }, [status]);

  return (
    <Pressable style={styles.cover} onPress={onEnd}>
      <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="contain" nativeControls={false} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  cover: { ...StyleSheet.absoluteFillObject, zIndex: 9999, elevation: 9999, backgroundColor: '#000' },
});
