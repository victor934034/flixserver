// Pergunta de confirmação bonita (no lugar do Alert do Android).
//   const ok = await confirmDialog({ title, message, confirmText, icon, destructive });
// A caixa em si é desenhada pelo ConfirmHost, montado uma vez na raiz do app.
import { Alert } from 'react-native';

let host = null;

export function onConfirmRequest(fn) {
  host = fn;
  return () => { if (host === fn) host = null; };
}

export function confirmDialog(opts) {
  return new Promise((resolve) => {
    if (host) { host({ ...opts, resolve }); return; }
    // sem a caixa montada (não deve acontecer), cai no alerta comum
    Alert.alert(opts.title || '', opts.message || '', [
      { text: opts.cancelText || 'Cancelar', style: 'cancel', onPress: () => resolve(false) },
      { text: opts.confirmText || 'OK', style: opts.destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
    ], { onDismiss: () => resolve(false) });
  });
}
