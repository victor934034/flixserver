# Publicidade no FlixHome

Só filmes e séries marcados como **seus** podem ter anúncio. IPTV nunca tem. Assinante nunca recebe.

## Como funciona
- Sem plano, a pessoa assiste os títulos marcados: anúncio de tela cheia antes do vídeo, quando os limites permitem. Se não houver anúncio, o vídeo toca assim mesmo.
- Os outros títulos continuam pedindo assinatura. Baixar continua sendo do plano.
- Perfil infantil não recebe anúncio.
- Começa **desligado** e com nenhum título marcado.

## Para colocar no ar
1. Rodar `supabase/migrations/20261217_ads.sql` no Supabase.
2. Deploy no EasyPanel.
3. Criar a conta no AdMob, o app Android e três blocos (intersticial, recompensado, banner).
4. Trocar o `androidAppId` em `mobile/app.json` (hoje é o de teste do Google).
5. Definir no build: `EXPO_PUBLIC_ADMOB_INTERSTITIAL`, `EXPO_PUBLIC_ADMOB_REWARDED`, `EXPO_PUBLIC_ADMOB_BANNER`. Sem elas, aparecem anúncios de teste.
6. No AdMob: configurar a mensagem de consentimento (Privacidade e mensagens) e o `app-ads.txt`.
7. Atualizar a política de privacidade e a ficha da Play Store ("contém anúncios").
8. Gerar APK/AAB novo. Atualização OTA não basta: o SDK é código nativo.
9. No painel: **Receita → Monetização**, marcar os títulos, ligar a publicidade e publicar.

## O que não está incluído
- Anúncios em Android TV, Samsung, LG e site (o SDK do AdMob não atende essas telas).
- Redes de mediação (AppLovin, Unity etc.): precisam de conta em cada uma e do adaptador no build.
- Anúncios nativos no catálogo e entre episódios.
- Retenção D1/D7/D30, cenários de projeção e otimização automática.
- Confirmação da recompensa pelo servidor do AdMob (hoje quem informa é o app).
- A receita no painel é estimativa do aparelho; o valor pago é o do AdMob.
