// /iptv/whats abre direto a conversa de WhatsApp do IPTV (sem login).
// Para trocar o número, defina FLIXHOME_WHATS_IPTV no servidor (só dígitos, com DDI).
export const dynamic = 'force-dynamic';

const NUMBER = String(process.env.FLIXHOME_WHATS_IPTV || '5541995598859').replace(/\D/g, '');
const TEXT = 'Olá! Quero saber sobre o IPTV do FlixHome.';

export function GET() {
  // O endereço sai codificado: cabeçalho de redirecionamento só aceita ASCII
  const url = `https://wa.me/${NUMBER}?text=${encodeURIComponent(TEXT)}`;
  return new Response(null, { status: 307, headers: { Location: url, 'Cache-Control': 'no-store' } });
}
