// Limpeza de HLS com vídeos reais gerados no teste e um Backblaze simulado (precisa do ffmpeg no PATH)
const { test } = require('node:test');
let hasFfmpeg = true;
try { require('child_process').execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { hasFfmpeg = false; }
if (!hasFfmpeg) { console.log('ffmpeg ausente: teste de limpeza de HLS ignorado'); return; }
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const B = path.join(__dirname, '..', 'src') + path.sep;
const { analyze, convertGroup } = require(B + 'services/hlsCleanup');
const { organizedPath } = require(B + 'services/mediaPaths');

const store = fs.mkdtempSync(path.join(os.tmpdir(), 'b2-'));   // "bucket"
const files = [];
const add = (name, size) => { files.push({ fileId: 'id-' + files.length, fileName: name, contentLength: size }); };
const put = (name, data) => { fs.mkdirSync(path.dirname(path.join(store, name)), { recursive: true }); fs.writeFileSync(path.join(store, name), data); add(name, fs.statSync(path.join(store, name)).size); };

function makeHls(base, seconds, { audio = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-'));
  const args = ['-v', 'error', '-f', 'lavfi', '-i', `testsrc=size=320x180:rate=24:duration=${seconds}`];
  if (audio) args.push('-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`);
  args.push('-c:v', 'libx264', '-g', '24', ...(audio ? ['-c:a', 'aac'] : []), '-hls_time', '2', '-hls_playlist_type', 'vod',
    '-hls_segment_filename', path.join(dir, 'seg_%04d.ts'), path.join(dir, 'pl.m3u8'));
  execFileSync('ffmpeg', args);
  for (const f of fs.readdirSync(dir)) {
    if (f === 'pl.m3u8') put(`${base}.m3u8`, fs.readFileSync(path.join(dir, f), 'utf8').replace(/^(seg_\d{4}\.ts)$/gm, m => `${base}.${m}`));
    else put(`${base}.${f}`, fs.readFileSync(path.join(dir, f)));
  }
  fs.rmSync(dir, { recursive: true, force: true });
}
const bytes = n => Buffer.alloc(n, 1);

// 1) tem o original no bucket → pode apagar
makeHls('Filme.Com.Original', 8);
put('movies/Filme.Com.Original.mp4', bytes(2 * 1024 * 1024));
// 2) sem original, completo → converter
makeHls('Show.de.Vizinha', 10);
makeHls('Serie.Legal.S02E05', 8);
// 3) sem original e sem a lista / com buraco → bloqueado
makeHls('Quebrado.Sem.Lista', 6);
fs.unlinkSync(path.join(store, 'Quebrado.Sem.Lista.m3u8'));
files.splice(files.findIndex(f => f.fileName === 'Quebrado.Sem.Lista.m3u8'), 1);
makeHls('Quebrado.Com.Buraco', 8);
fs.unlinkSync(path.join(store, 'Quebrado.Com.Buraco.seg_0001.ts'));
files.splice(files.findIndex(f => f.fileName === 'Quebrado.Com.Buraco.seg_0001.ts'), 1);
// 4) .ts de verdade e vídeo qualquer: nunca entram
put('Gravacao.da.TV.ts', bytes(3 * 1024 * 1024));
put('movies/Outro.Filme.mp4', bytes(2 * 1024 * 1024));

const a = analyze(files);
console.log('com original:', a.original.map(g => g.base), '| converter:', a.convert.map(g => g.base), '| bloqueados:', a.blocked.map(g => `${g.base} (${g.reason})`));
assert.deepStrictEqual(a.original.map(g => g.base), ['Filme.Com.Original']);
assert.deepStrictEqual(a.convert.map(g => g.base).sort(), ['Serie.Legal.S02E05', 'Show.de.Vizinha']);
assert.deepStrictEqual(a.blocked.map(g => g.reason).sort(), ['faltam pedaços', 'sem a lista (.m3u8)']);
const touched = new Set([...a.original, ...a.convert, ...a.blocked].flatMap(g => g.files.map(f => f.fileName)));
assert(!touched.has('Gravacao.da.TV.ts') && !touched.has('movies/Outro.Filme.mp4') && !touched.has('movies/Filme.Com.Original.mp4'), '.ts de verdade intacto');

assert.strictEqual(organizedPath('Show.de.Vizinha.mp4'), 'movies/Show.de.Vizinha.mp4');
assert.strictEqual(organizedPath('Serie.Legal.S02E05.mkv'), 'series/Serie.Legal/Temporada02/Serie.Legal.S02E05.mkv');

const uploaded = [];
const deps = (over = {}) => ({
  ffmpeg: 'ffmpeg', ffprobe: 'ffprobe',
  download: async (name, dest) => fs.copyFileSync(path.join(store, name), dest),
  upload: async (file, name) => { uploaded.push(name); add(name, fs.statSync(file).size); fs.mkdirSync(path.dirname(path.join(store, name)), { recursive: true }); fs.copyFileSync(file, path.join(store, name)); },
  latest: async (name) => files.find(f => f.fileName === name) || null,
  ...over,
});

test('limpeza de HLS só apaga o que está garantido em MP4/MKV', { skip: !hasFfmpeg }, async () => {
  const movie = a.convert.find(g => g.base === 'Show.de.Vizinha');
  const made = await convertGroup(movie, deps());
  console.log('convertido:', made);
  assert.strictEqual(made.name, 'movies/Show.de.Vizinha.mp4');
  const out = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type:format=duration', '-of', 'json', path.join(store, made.name)]).toString());
  assert(Math.abs(out.format.duration - 10) < 1 && out.streams.some(s => s.codec_type === 'video') && out.streams.some(s => s.codec_type === 'audio'));

  const show = a.convert.find(g => g.base === 'Serie.Legal.S02E05');
  assert.strictEqual((await convertGroup(show, deps())).name, 'series/Serie.Legal/Temporada02/Serie.Legal.S02E05.mp4');

  // envio não confirmado → erro (e nada seria apagado)
  await assert.rejects(convertGroup(movie, deps({ latest: async () => null })), /não foi confirmado/);
  // lista que não bate com os pedaços → erro
  fs.writeFileSync(path.join(store, 'Show.de.Vizinha.m3u8'), '#EXTM3U\n#EXTINF:2,\nOutro.seg_0000.ts\n#EXT-X-ENDLIST\n');
  await assert.rejects(convertGroup(movie, deps()), /não bate/);

  // depois de convertido, o original passa a existir e a próxima análise manda só apagar
  const again = analyze(files, { minOriginalBytes: 1000 });
  assert(again.original.some(g => g.base === 'Serie.Legal.S02E05') && again.original.some(g => g.base === 'Show.de.Vizinha'));
  assert(!fs.readdirSync(os.tmpdir()).some(n => n.startsWith('hls_conv_')), 'sem sobras de arquivos temporários');
    fs.rmSync(store, { recursive: true, force: true });
});
