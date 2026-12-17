// Compras pela Google Play. O módulo nativo só existe em builds novos: em versões
// antigas (que recebem a atualização automática) a tela não tenta carregar a biblioteca.
import { requireOptionalNativeModule } from 'expo';

export const billingAvailable = !!requireOptionalNativeModule('ExpoIap');
export const MANAGE_URL = 'https://play.google.com/store/account/subscriptions?package=com.flixhome.app';
