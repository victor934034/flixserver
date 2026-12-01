// Cuidados para o conserto de vídeos não derrubar o servidor, que é o mesmo que
// atende o app: um trabalho pesado por vez, ffmpeg com prioridade baixa e
// conferência de espaço em disco antes de baixar.
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');
const axios = require('axios');
const { pipeline } = require('stream/promises');
const { setTimeout: delay } = require('timers/promises');

let owner = null;

// Devolve a função que libera a vez, ou null se outro conserto está rodando
function takeTurn(name) {
  if (owner) return null;
  owner = name;
  return () => { if (owner === name) owner = null; };
}
const busyWith = () => owner;

const httpStatus = error => error.response?.status || error.status || 0;
const isTemporaryHttpError = error => {
  const status = httpStatus(error);
  return status === 408 || status === 429 || (status >= 500 && status < 600)
    || ['ECONNRESET', 'ECONNABORTED', 'ETIMEDOUT', 'EAI_AGAIN', 'EPIPE'].includes(error.code);
};

async function retryMediaRequest(request, { onRetry, signal, retries = 2, shouldRetry = isTemporaryHttpError } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await request();
    } catch (error) {
      if (attempt >= retries || !shouldRetry(error) || signal?.aborted) throw error;
      const retryAfter = error.response?.headers?.['retry-after'] ?? error.retryAfter;
      const seconds = Number(retryAfter);
      const headerDelay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
      const base = httpStatus(error) === 429 ? 30_000 : 3_000;
      const wait = Math.max(base * 2 ** attempt, headerDelay || 0);
      onRetry?.(error);
      await delay(wait, undefined, { signal });
    }
  }
}

// ffmpeg "educado": poucas threads, prioridade baixa e só os erros no log (o log
// completo de um filme estoura o limite de memória e mata a conversão no meio)
function runFfmpeg(bin, args, timeout = 3 * 3600_000) {
  return new Promise((resolve, reject) => {
    const proc = execFile(bin, ['-nostdin', '-loglevel', 'error', '-threads', '2', ...args],
      { timeout, killSignal: 'SIGKILL', maxBuffer: 5 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (!err) return resolve(stdout);
        const why = err.killed ? 'passou do tempo limite' : err.signal ? `foi encerrado (${err.signal}), provavelmente por falta de memória` : '';
        reject(new Error(why ? `A conversão ${why}` : String(stderr || err.message).trim().slice(-300) || 'falhou'));
      });
    try { os.setPriority(proc.pid, 10); } catch {}
  });
}

// Baixar e converter precisa de espaço para duas cópias do arquivo
function assertDiskSpace(size, dir = os.tmpdir()) {
  if (!size || !fs.statfsSync) return;
  const { bavail, bsize } = fs.statfsSync(dir);
  const free = bavail * bsize;
  const needed = size * 2 + 500 * 1024 * 1024;
  if (free < needed) {
    const gb = n => (n / 1024 ** 3).toFixed(1);
    throw new Error(`Falta espaço no servidor: precisa de ${gb(needed)} GB e há ${gb(free)} GB livres`);
  }
}

// Baixa para um arquivo, confere o espaço antes e desiste se a conexão parar
async function downloadFile(url, dest, { idleMs = 120_000 } = {}) {
  const abort = new AbortController();
  let idle = setTimeout(() => abort.abort(), idleMs);
  try {
    const res = await axios.get(url, { responseType: 'stream', timeout: idleMs, signal: abort.signal });
    const expected = Number(res.headers['content-length']) || 0;
    try { assertDiskSpace(expected); } catch (e) { res.data.destroy(); throw e; }
    res.data.on('data', () => { clearTimeout(idle); idle = setTimeout(() => abort.abort(), idleMs); });
    await pipeline(res.data, fs.createWriteStream(dest), { signal: abort.signal });
    if (expected && fs.statSync(dest).size !== expected) throw new Error('Download incompleto');
  } catch (e) {
    e.response?.data?.destroy?.();
    if (abort.signal.aborted) {
      const timeout = new Error('O download parou de responder');
      timeout.code = 'ETIMEDOUT';
      throw timeout;
    }
    throw e;
  } finally {
    clearTimeout(idle);
  }
}

// Sobras de um conserto interrompido por reinício ocupariam o disco para sempre
function cleanLeftovers(dir = os.tmpdir(), pattern = /^(aac_(in|out)_|mediafix_(in|out)_|fh_fsa_)/) {
  try {
    for (const name of fs.readdirSync(dir)) {
      if (pattern.test(name)) { try { fs.unlinkSync(`${dir}/${name}`); } catch {} }
    }
  } catch {}
}

module.exports = { takeTurn, busyWith, runFfmpeg, assertDiskSpace, downloadFile, cleanLeftovers, httpStatus, isTemporaryHttpError, retryMediaRequest };
