// Libera os buscadores (inclusive o robô do Google Ads) nas páginas públicas e protege admin e API.
export default function robots() {
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/admin', '/api/'] }],
  };
}
