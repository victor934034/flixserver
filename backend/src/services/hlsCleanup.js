// Limpeza dos pedaços de HLS (.seg_0000.ts + .m3u8) que o botão "Gerar HLS" criou no Backblaze.
//
// Regra: um pedaço só é apagado depois que o vídeo está garantido em MP4 ou MKV:
//   - o vídeo original ainda está no bucket → pode apagar;
//   - não está → junta os pedaços num MP4 (MKV se o MP4 não aceitar), confere duração e
//     faixas, envia para series/ ou movies/, confirma o envio e só então apaga;
//   - não dá para juntar (faltam pedaços ou a lista) → NÃO apaga e avisa.
// Arquivos .ts que não têm o formato .seg_0000.ts (vídeos de verdade) nunca são tocados.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { organizedPath } = require('./mediaPaths');

const SEGMENT = /^(.*)\.seg_(\d{4})\.ts$/i;
const VIDEO = /\.(mp4|mkv|m4v|webm|mov|avi|ts)$/i;
const MIN_ORIGINAL_BYTES = 1024 * 1024;

const split = (name) => { const i = name.lastIndexOf('/'); return i < 0 ? ['', name] : [name.slice(0, i + 1), name.slice(i + 1)]; };
const sum = (files) => files.reduce((total, f) => total + (Number(f.contentLength) || 0), 0);

// files: todos os arquivos do bucket ({ fileId, fileName, contentLength })
function analyze(files, { minOriginalBytes = MIN_ORIGINAL_BYTES } = {}) {
  const groups = new Map();
  const isPiece = new Set();
  for (const f of files) {
    const [dir, base] = split(f.fileName);
    const m = SEGMENT.exec(base);
    if (!m) continue;
    const key = dir + m[1];
    if (!groups.has(key)) groups.set(key, { key, dir, base: m[1], segments: [], playlist: null });
    groups.get(key).segments.push({ ...f, number: Number(m[2]) });
    isPiece.add(f.fileName);
  }
  const playlists = new Map(files.filter(f => /\.m3u8$/i.test(f.fileName)).map(f => [f.fileName.toLowerCase(), f]));
  const originals = new Map();
  for (const f of files) {
    if (isPiece.has(f.fileName) || !VIDEO.test(f.fileName) || (Number(f.contentLength) || 0) < minOriginalBytes) continue;
    const [, base] = split(f.fileName);
    const name = base.replace(/\.[^.]+$/, '').toLowerCase();
    if (!originals.has(name)) originals.set(name, f);
  }

  const out = { original: [], convert: [], blocked: [] };
  for (const g of groups.values()) {
    g.segments.sort((a, b) => a.number - b.number);
    g.playlist = playlists.get(`${g.dir}${g.base}.m3u8`.toLowerCase()) || null;
    g.complete = g.segments.every((s, i) => s.number === i);
    g.files = g.playlist ? [...g.segments, g.playlist] : [...g.segments];
    g.bytes = sum(g.files);
    const original = originals.get(g.base.toLowerCase()) || null;
    g.original = original;
    if (original) out.original.push(g);
    else if (g.playlist && g.complete) out.convert.push(g);
    else { g.reason = !g.playlist ? 'sem a lista (.m3u8)' : 'faltam pedaços'; out.blocked.push(g); }
  }
  return out;
}

const run = (bin, args, timeout) => new Promise((resolve, reject) => {
  execFile(bin, args, { timeout, maxBuffer: 20 * 1024 * 1024 }, (err, stdout, stderr) => {
    if (err) return reject(new Error(String(stderr || err.message).trim().slice(-300) || 'falhou'));
    resolve(String(stdout));
  });
});

// Soma das durações da lista (#EXTINF)
function playlistSeconds(text) {
  return [...String(text).matchAll(/#EXTINF:([\d.]+)/g)].reduce((total, m) => total + Number(m[1]), 0);
}

async function probe(ffprobe, file) {
  const out = JSON.parse(await run(ffprobe, ['-v', 'error', '-count_packets', '-show_entries',
    'stream=codec_type,nb_read_packets:format=duration', '-of', 'json', file], 600_000));
  const has = (type) => (out.streams || []).some(s => s.codec_type === type && Number(s.nb_read_packets) > 0);
  return { duration: Number(out.format?.duration) || 0, video: has('video'), audio: has('audio') };
}

// Junta os pedaços de UM vídeo. Devolve o nome do arquivo novo no Backblaze (já enviado e conferido).
// deps: { download(fileName, dest), upload(file, name, contentType), latest(name), ffmpeg, ffprobe, tmpRoot }
async function convertGroup(group, deps) {
  const work = fs.mkdtempSync(path.join(deps.tmpRoot || os.tmpdir(), 'hls_conv_'));
  try {
    const listPath = path.join(work, 'pl.m3u8');
    await deps.download(group.playlist.fileName, listPath);
    const text = fs.readFileSync(listPath, 'utf8');
    // a lista aponta para os nomes que os pedaços têm no bucket
    const expected = new Set(group.segments.map(s => split(s.fileName)[1]));
    const lines = text.split(/\r?\n/).filter(l => l && !l.startsWith('#'));
    if (!lines.length || lines.some(l => !expected.has(l))) throw new Error('A lista não bate com os pedaços do bucket');
    for (const segment of group.segments) await deps.download(segment.fileName, path.join(work, split(segment.fileName)[1]));

    const seconds = playlistSeconds(text);
    let made = null;
    for (const ext of ['mp4', 'mkv']) {
      const target = path.join(work, `video.${ext}`);
      try {
        await run(deps.ffmpeg, ['-nostdin', '-v', 'error', '-y', '-protocol_whitelist', 'file', '-i', listPath,
          '-map', '0:v:0', '-map', '0:a?', '-c', 'copy', ...(ext === 'mp4' ? ['-movflags', '+faststart'] : []), target], 3 * 3600_000);
        const info = await probe(deps.ffprobe, target);
        const size = fs.statSync(target).size;
        if (!info.video) throw new Error('o vídeo ficou sem imagem');
        if (!info.audio) throw new Error('o vídeo ficou sem áudio');
        if (seconds > 0 && Math.abs(info.duration - seconds) > Math.max(5, seconds * 0.01)) throw new Error('a duração não confere');
        if (size < sum(group.segments) * 0.5) throw new Error('o arquivo final ficou pequeno demais');
        made = { ext, file: target, size };
        break;
      } catch (e) {
        made = { ext, error: e.message };
        try { fs.unlinkSync(target); } catch {}
      }
    }
    if (!made.file) throw new Error(`Não foi possível juntar em MP4 nem MKV: ${made.error}`);

    const name = organizedPath(`${group.base}.${made.ext}`);
    const mime = made.ext === 'mp4' ? 'video/mp4' : 'video/x-matroska';
    let remote = await deps.latest(name);
    if (!remote) {
      await deps.upload(made.file, name, mime);
      remote = await deps.latest(name);
    }
    if (!remote || Number(remote.contentLength) !== made.size) throw new Error('O envio do vídeo novo não foi confirmado');
    return { name, size: made.size, ext: made.ext };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

module.exports = { analyze, convertGroup, playlistSeconds, SEGMENT };
