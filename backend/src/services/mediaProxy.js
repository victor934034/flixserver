// Vídeo de fornecedor de fora para o ffmpeg. O ffmpeg segue redirecionamentos sozinho, então ele
// nunca fala com o servidor digitado pela pessoa: lê deste repasse local, que busca com a proteção.
const http = require('http');
const crypto = require('crypto');
const axios = require('axios');
const { safeOptions } = require('./safeHttp');

// formato fixo pela extensão: um "vídeo" que na verdade é lista de reprodução não é interpretado
const FORMATS = { mp4: 'mov', m4v: 'mov', mov: 'mov', mkv: 'matroska', webm: 'matroska', avi: 'avi', ts: 'mpegts' };
const formatOf = (url) => {
  try { return FORMATS[new URL(url).pathname.split('.').pop().toLowerCase()] || null; } catch { return null; }
};

const sources = new Map(); // chave → endereço
let starting = null;

async function serve(req, res) {
  const url = sources.get(String(req.url || '').slice(1));
  if (!url) { res.statusCode = 404; return res.end(); }
  const abort = new AbortController();
  res.on('close', () => abort.abort());
  try {
    const upstream = await axios.get(url, {
      ...safeOptions(url), responseType: 'stream', timeout: 20000, signal: abort.signal, decompress: false,
      headers: { 'Accept-Encoding': 'identity', ...(req.headers.range ? { Range: req.headers.range } : {}) },
      validateStatus: s => s === 200 || s === 206 || s === 416,
    });
    res.statusCode = upstream.status;
    for (const h of ['content-length', 'content-range', 'accept-ranges']) if (upstream.headers[h]) res.setHeader(h, upstream.headers[h]);
    upstream.data.on('error', () => res.destroy());
    upstream.data.pipe(res);
  } catch {
    if (!res.headersSent) { res.statusCode = 502; res.end(); } else res.destroy();
  }
}

function port() {
  if (!starting) {
    starting = new Promise((resolve, reject) => {
      const server = http.createServer(serve);
      server.on('error', (e) => { starting = null; reject(e); });
      server.listen(0, '127.0.0.1', () => { server.unref(); resolve(server.address().port); });
    });
  }
  return starting;
}

// { input, args, release }: o que entregar ao ffmpeg no lugar do endereço de fora
async function open(url) {
  const format = formatOf(url);
  if (!format) throw new Error('formato não suportado');
  const p = await port();
  const key = crypto.randomBytes(18).toString('hex');
  sources.set(key, url);
  return { input: `http://127.0.0.1:${p}/${key}`, args: ['-protocol_whitelist', 'http,tcp', '-f', format], release: () => sources.delete(key) };
}

module.exports = { open, formatOf };
