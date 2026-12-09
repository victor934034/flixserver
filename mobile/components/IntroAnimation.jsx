import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

// Abertura do app: as letras do logo entram uma a uma, uma linha vermelha
// acende por baixo e a marca "estoura" em zoom até dar lugar à tela de perfis.
// Roda uma vez por abertura do app (não volta ao trazer o app do segundo plano).
let jaMostrou = false;

const LETTERS = ['F', 'L', 'I', 'X', 'H', 'O', 'M', 'E'];

export default function IntroAnimation({ size = 44 }) {
  const [done, setDone] = useState(jaMostrou);
  const letters = useRef(LETTERS.map(() => new Animated.Value(0))).current;
  const line = useRef(new Animated.Value(0)).current;
  const glow = useRef(new Animated.Value(0)).current;
  const zoom = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (jaMostrou) return;
    jaMostrou = true;
    Animated.sequence([
      Animated.parallel([
        Animated.stagger(90, letters.map(v => Animated.timing(v, {
          toValue: 1, duration: 420, easing: Easing.out(Easing.back(1.6)), useNativeDriver: true,
        }))),
        Animated.timing(glow, { toValue: 1, duration: 1100, useNativeDriver: true }),
      ]),
      Animated.timing(line, { toValue: 1, duration: 380, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.delay(420),
      Animated.timing(zoom, { toValue: 1, duration: 520, easing: Easing.in(Easing.cubic), useNativeDriver: true }),
    ]).start(() => setDone(true));
  }, []);

  if (done) return null;

  const scale = zoom.interpolate({ inputRange: [0, 1], outputRange: [1, 3.2] });
  const opacity = zoom.interpolate({ inputRange: [0, 0.6, 1], outputRange: [1, 1, 0] });

  return (
    <Animated.View style={[styles.cover, { opacity }]} pointerEvents="auto">
      <Animated.View style={[styles.halo, { opacity: glow.interpolate({ inputRange: [0, 1], outputRange: [0, 0.55] }) }]} />
      <Animated.View style={{ transform: [{ scale }], alignItems: 'center' }}>
        <View style={styles.row}>
          {LETTERS.map((ch, i) => (
            <Animated.Text
              key={i}
              style={{
                fontSize: size, fontWeight: '900', letterSpacing: size * 0.12,
                color: i < 4 ? '#fff' : '#FF7A85',
                opacity: letters[i],
                transform: [
                  { translateY: letters[i].interpolate({ inputRange: [0, 1], outputRange: [size * 0.8, 0] }) },
                  { scale: letters[i].interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) },
                ],
              }}
            >
              {ch}
            </Animated.Text>
          ))}
        </View>
        <Animated.View style={[styles.line, { width: size * 6.2, opacity: line, transform: [{ scaleX: line }] }]} />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  cover: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 9999,
    elevation: 9999,
    backgroundColor: '#0F0E11',
    alignItems: 'center',
    justifyContent: 'center',
  },
  halo: {
    position: 'absolute',
    width: 360, height: 360, borderRadius: 180,
    backgroundColor: '#C81D2C',
    opacity: 0.4,
  },
  row: { flexDirection: 'row' },
  line: { height: 4, borderRadius: 2, backgroundColor: '#C81D2C', marginTop: 14 },
});
