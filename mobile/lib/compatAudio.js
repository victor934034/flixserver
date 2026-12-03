// Modo compatível: quando o aparelho não tem decodificador para o áudio do arquivo
// (E-AC3, AC3, DTS...), o servidor manda o mesmo vídeo com o áudio em AAC.
// Esse vídeo convertido sai ao vivo: começa sempre do zero e não aceita pular dentro
// dele. Por isso cada pulo recarrega a partir do novo ponto, e o player soma o início.
import AsyncStorage from '@react-native-async-storage/async-storage';
import api from './api';

const AUDIO_ERROR = /MediaCodecAudioRenderer|AudioRenderer error|audio\/(eac3|ac3|ac4|vnd\.dts|true-hd|mlp)/i;

export const isAudioCodecError = (message) => AUDIO_ERROR.test(String(message || ''));

// Vídeo que o aparelho não decodifica (ex.: HEVC 10 bits): o servidor converte o vídeo para H.264
const VIDEO_ERROR = /MediaCodecVideoRenderer|VideoRenderer error|Decoder init failed|video\/(hevc|av01|x-vnd\.on2\.vp9|dolby-vision)|format_supported=NO/i;
export const isVideoCodecError = (message) => VIDEO_ERROR.test(String(message || ''));

export const NO_COMPAT = { on: false, loading: false, offset: 0, duration: 0, target: 0, seekable: false };

// Fonte convertida a partir de `at` segundos. Servidor antigo (sem /remux/info):
// toca do começo, sem duração e sem permitir pular.
export async function compatSource(url, at, video = false) {
  const start = Math.max(0, Math.floor(at || 0));
  const base = String(api.defaults?.baseURL || '').replace(/\/$/, '');
  let info = null;
  try {
    ({ data: info } = await api.get('/remux/info', { params: { url, start }, timeout: 30000 }));
  } catch {}
  // pega o token depois da consulta, que renova a sessão se ela tiver vencido
  const token = await AsyncStorage.getItem('token');
  const offset = info ? Number(info.start) || 0 : 0;
  return {
    offset,
    duration: Number(info?.duration) || 0,
    seekable: !!info && Number(info.duration) > 0,
    source: {
      uri: `${base}/remux?url=${encodeURIComponent(url)}${offset ? `&start=${offset}` : ''}${video ? '&video=1' : ''}`,
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    },
  };
}
