/** @type {import('next').NextConfig} */
const backendHost = process.env.FLIXHOME_LOCAL_API === '1' ? '127.0.0.1' : 'localhost';
const backendOrigin = (process.env.FLIXHOME_API_ORIGIN || `http://${backendHost}:3001`).replace(/\/+$/, '');
const nextConfig = {
  output: 'standalone',
  ...(process.env.FLIXHOME_LOCAL_API === '1' && { distDir: '.next-local' }),
  // Sem isto o Next redireciona "/socket.io/" (308) e o "Assistir juntos" não conecta
  skipTrailingSlashRedirect: true,
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'image.tmdb.org' },
      { protocol: 'https', hostname: 'cineflix.victorlima0978.workers.dev' },
      { protocol: 'https', hostname: 'cineflix-cdn.victorlima0978.workers.dev' },
    ],
    // As imagens já vêm prontas de um CDN (TMDB ou nosso Worker) — reotimizar de
    // novo aqui só adiciona um ponto de falha: se o servidor tiver qualquer
    // engasgo de rede pra alcançar esses hosts, a imagem inteira quebra
    // (era a causa dos "fetch failed / ETIMEDOUT" nos logs).
    unoptimized: true,
  },
  poweredByHeader: false,
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        // microfone liberado só pro próprio site (chat de voz do "Assistir juntos")
        { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), microphone=(self)' },
      ],
    }];
  },
  // O proxy do /api esperava só 30 s: listas longas do admin (bucket inteiro) davam "socket hang up"
  experimental: { proxyTimeout: 300000 },
  async rewrites() {
    return [
      {
        source: '/socket.io/:path*',
        destination: `${backendOrigin}/socket.io/:path*`,
      },
      {
        source: '/api/:path*',
        destination: `${backendOrigin}/api/:path*`,
      },
    ];
  },
};

module.exports = nextConfig;
