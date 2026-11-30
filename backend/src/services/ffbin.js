// Qual ffmpeg/ffprobe usar. Primeiro o do sistema (o Dockerfile instala com apk):
// os binários que vêm pelo npm são estáticos feitos para outro tipo de Linux e, no
// Alpine, não conseguem resolver nomes ("Failed to resolve hostname"), então não
// abrem nenhum endereço da internet. Sem o do sistema, usa o do npm.
//   FFMPEG_PATH / FFPROBE_PATH forçam um caminho.
const { execFileSync } = require('child_process');

function pick(name, fallback) {
  const forced = process.env[`${name.toUpperCase()}_PATH`];
  if (forced) return forced;
  try {
    execFileSync(name, ['-version'], { stdio: 'ignore', timeout: 10000 });
    return name;
  } catch {
    return fallback();
  }
}

module.exports = {
  ffmpegPath: pick('ffmpeg', () => require('@ffmpeg-installer/ffmpeg').path),
  ffprobePath: pick('ffprobe', () => require('ffprobe-static').path),
};
