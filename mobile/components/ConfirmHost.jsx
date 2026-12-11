import { useEffect, useRef, useState } from 'react';
import { Modal, View, Text, TouchableOpacity, Pressable, Animated, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { onConfirmRequest } from '../lib/confirm';

// Caixa de confirmação do app: cartão escuro, ícone, texto e dois botões arredondados.
export default function ConfirmHost() {
  const [req, setReq] = useState(null);
  const anim = useRef(new Animated.Value(0)).current;
  const reqRef = useRef(null);
  reqRef.current = req;

  useEffect(() => onConfirmRequest((r) => {
    // se já havia uma aberta, ela conta como "cancelar"
    reqRef.current?.resolve(false);
    anim.setValue(0);
    setReq(r);
    Animated.spring(anim, { toValue: 1, useNativeDriver: true, friction: 8, tension: 90 }).start();
  }), []);

  const close = (ok) => {
    const r = reqRef.current;
    if (!r) return;
    Animated.timing(anim, { toValue: 0, duration: 120, useNativeDriver: true }).start(() => setReq(null));
    r.resolve(ok);
  };

  if (!req) return null;
  const danger = req.destructive !== false;
  const accent = danger ? '#C81D2C' : '#2563EB';
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={() => close(false)}>
      <Animated.View style={[s.overlay, { opacity: anim }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => close(false)} />
        <Animated.View style={[s.card, { transform: [{ scale: anim.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }) }] }]}>
          <View style={[s.iconWrap, { backgroundColor: accent + '22' }]}>
            <Ionicons name={req.icon || (danger ? 'trash-outline' : 'help-circle-outline')} size={26} color={danger ? '#FF7A85' : '#7CA7FF'} />
          </View>
          <Text style={s.title}>{req.title}</Text>
          {!!req.message && <Text style={s.msg}>{req.message}</Text>}
          <View style={s.row}>
            <TouchableOpacity accessibilityRole="button" style={[s.btn, s.btnGhost]} onPress={() => close(false)} activeOpacity={0.8}>
              <Text style={s.ghostTxt}>{req.cancelText || 'Cancelar'}</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" style={[s.btn, { backgroundColor: accent }]} onPress={() => close(true)} activeOpacity={0.85}>
              <Text style={s.okTxt}>{req.confirmText || 'Confirmar'}</Text>
            </TouchableOpacity>
          </View>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.72)', justifyContent: 'center', alignItems: 'center', padding: 28 },
  card: {
    width: '100%', maxWidth: 360, backgroundColor: '#18161B', borderRadius: 24, paddingTop: 26, paddingHorizontal: 22, paddingBottom: 20,
    alignItems: 'center', borderWidth: 1, borderColor: '#2D2A33',
  },
  iconWrap: { width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  title: { color: '#fff', fontSize: 19, fontWeight: '800', textAlign: 'center', marginBottom: 8 },
  msg: { color: '#A8A3B0', fontSize: 14, lineHeight: 20, textAlign: 'center', marginBottom: 4 },
  row: { flexDirection: 'row', gap: 10, alignSelf: 'stretch', marginTop: 20 },
  btn: { flex: 1, height: 46, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  btnGhost: { borderWidth: 1, borderColor: '#39353F' },
  ghostTxt: { color: '#C9C5D0', fontSize: 15, fontWeight: '600' },
  okTxt: { color: '#fff', fontSize: 15, fontWeight: '800' },
});
