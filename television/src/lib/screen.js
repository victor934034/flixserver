import { Dimensions } from 'react-native';

// Cada TV informa um tamanho de tela diferente (720p, 1080p, 4K, caixinhas com
// densidade fora do padrão, "tamanho de exibição" aumentado). As medidas são
// proporcionais à tela, e pelo lado que aperta primeiro quando ela não é 16:9.
const { width: W, height: H } = Dimensions.get('window');
const K = Math.min(W / 960, H / 540);

// medida pensada numa TV comum (960x540 dp)
export const dp = v => v * K;
// medida pensada no desenho de 1920x1080 (a mesma das telas de LG e Samsung)
export const px = v => (v * K) / 2;
