const axios = require('axios');
const { retryMediaRequest, isTemporaryHttpError } = require('./mediaWork');

const B2_API_TIMEOUT = 30_000; // 30s para chamadas de API do B2 (não upload de dados)

// Remove acentos/cedilha e troca espacos por ponto
function sanitizeFilename(name) {
  const slash = name.lastIndexOf('/');
  const dir = slash >= 0 ? name.slice(0, slash + 1) : '';
  const base = slash >= 0 ? name.slice(slash + 1) : name;
  const clean = base
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, '.')
    .replace(/[^a-zA-Z0-9.\-_]/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/^[._-]+|[._-]+$/g, '');
  return dir + clean;
}

let authCache = null;
let authExpiry = 0;
let bucketNameCache = null;

async function authorize() {
  if (authCache && Date.now() < authExpiry) return authCache;

  const credentials = Buffer.from(
    `${process.env.BACKBLAZE_KEY_ID}:${process.env.BACKBLAZE_APP_KEY}`
  ).toString('base64');

  const { data } = await axios.get(
    'https://api.backblazeb2.com/b2api/v2/b2_authorize_account',
    { headers: { Authorization: `Basic ${credentials}` }, timeout: B2_API_TIMEOUT }
  );

  authCache = data;
  authExpiry = Date.now() + 23 * 60 * 60 * 1000; // 23h cache
  return data;
}

async function getUploadUrl() {
  const auth = await authorize();
  const { data } = await axios.post(
    `${auth.apiUrl}/b2api/v2/b2_get_upload_url`,
    { bucketId: process.env.BACKBLAZE_BUCKET_ID },
    { headers: { Authorization: auth.authorizationToken }, timeout: B2_API_TIMEOUT }
  );
  return data;
}

async function uploadFile(buffer, filename, contentType = 'video/mp4', timeout, onUploadProgress) {
  const clean = sanitizeFilename(filename);
  const uploadData = await getUploadUrl();

  const sha1 = require('crypto').createHash('sha1').update(buffer).digest('hex');

  const { data } = await axios.post(uploadData.uploadUrl, buffer, {
    headers: {
      Authorization: uploadData.authorizationToken,
      'X-Bz-File-Name': encodeURIComponent(clean),
      'Content-Type': contentType,
      'Content-Length': buffer.length,
      'X-Bz-Content-Sha1': sha1,
    },
    maxContentLength: Infinity,
    maxBodyLength: Infinity,
    timeout,
    onUploadProgress,
  });

  return {
    fileId: data.fileId,
    fileName: clean,
    cdnUrl: `${process.env.CDN_BASE_URL}/${clean.split('/').map(encodeURIComponent).join('/')}`,
  };
}

async function deleteFile(fileId, fileName) {
  const auth = await authorize();
  await axios.post(
    `${auth.apiUrl}/b2api/v2/b2_delete_file_version`,
    { fileId, fileName },
    { headers: { Authorization: auth.authorizationToken } }
  );
}

// Lista todos os arquivos HLS (.ts e .m3u8) sem filtro de extensão de vídeo
async function listHlsFiles() {
  const auth = await authorize();
  const allFiles = [];
  let nextFileName = null;

  do {
    const body = { bucketId: process.env.BACKBLAZE_BUCKET_ID, maxFileCount: 1000 };
    if (nextFileName) body.startFileName = nextFileName;

    const { data } = await axios.post(
      `${auth.apiUrl}/b2api/v2/b2_list_file_names`,
      body,
      { headers: { Authorization: auth.authorizationToken }, timeout: B2_API_TIMEOUT }
    );

    allFiles.push(...data.files.filter(f => /\.(ts|m3u8)$/i.test(f.fileName)));
    nextFileName = data.nextFileName;
  } while (nextFileName);

  return allFiles;
}

// Todos os arquivos do bucket, de qualquer tipo
async function listAllFiles() {
  const auth = await authorize();
  const all = [];
  let nextFileName = null;
  do {
    const body = { bucketId: process.env.BACKBLAZE_BUCKET_ID, maxFileCount: 1000 };
    if (nextFileName) body.startFileName = nextFileName;
    const { data } = await retryMediaRequest(() => axios.post(
      `${auth.apiUrl}/b2api/v2/b2_list_file_names`, body,
      { headers: { Authorization: auth.authorizationToken }, timeout: B2_API_TIMEOUT }));
    all.push(...data.files);
    nextFileName = data.nextFileName;
  } while (nextFileName);
  return all;
}

const VIDEO_EXTENSIONS = /\.(mp4|mkv|avi|mov|m4v|webm|ts|wmv)$/i;

async function listFiles(prefix = '', limit = 1000) {
  const auth = await authorize();
  const allFiles = [];
  let nextFileName = null;

  do {
    const body = { bucketId: process.env.BACKBLAZE_BUCKET_ID, maxFileCount: 1000 };
    if (prefix) body.prefix = prefix;
    if (nextFileName) body.startFileName = nextFileName;

    const { data } = await axios.post(
      `${auth.apiUrl}/b2api/v2/b2_list_file_names`,
      body,
      { headers: { Authorization: auth.authorizationToken }, timeout: B2_API_TIMEOUT }
    );

    allFiles.push(...data.files.filter(f => VIDEO_EXTENSIONS.test(f.fileName)));
    nextFileName = data.nextFileName;
  } while (nextFileName && allFiles.length < limit);

  return allFiles;
}

async function startLargeUpload(filename, contentType) {
  const auth = await authorize();
  const { data } = await axios.post(
    `${auth.apiUrl}/b2api/v2/b2_start_large_file`,
    { bucketId: process.env.BACKBLAZE_BUCKET_ID, fileName: filename, contentType: contentType || 'video/mp4' },
    { headers: { Authorization: auth.authorizationToken }, timeout: B2_API_TIMEOUT }
  );
  return data;
}

async function startLargeFile(filename, contentType) {
  const clean = sanitizeFilename(filename);
  return { ...await startLargeUpload(clean, contentType), sanitizedFileName: clean };
}

async function getUploadPartUrl(fileId) {
  const auth = await authorize();
  const { data } = await axios.post(
    `${auth.apiUrl}/b2api/v2/b2_get_upload_part_url`,
    { fileId },
    { headers: { Authorization: auth.authorizationToken }, timeout: B2_API_TIMEOUT }
  );
  return data;
}

async function listParts(fileId) {
  const auth = await authorize();
  const allParts = [];
  let startPartNumber = 1;
  while (true) {
    const { data } = await axios.post(
      `${auth.apiUrl}/b2api/v2/b2_list_parts`,
      { fileId, maxPartCount: 1000, startPartNumber },
      { headers: { Authorization: auth.authorizationToken }, timeout: B2_API_TIMEOUT }
    );
    allParts.push(...data.parts);
    if (!data.nextPartNumber) break;
    startPartNumber = data.nextPartNumber;
  }
  return allParts; // [{partNumber, contentSha1, contentLength}]
}

async function finishLargeFile(fileId, partSha1Array) {
  const auth = await authorize();
  const { data } = await axios.post(
    `${auth.apiUrl}/b2api/v2/b2_finish_large_file`,
    { fileId, partSha1Array },
    { headers: { Authorization: auth.authorizationToken }, timeout: B2_API_TIMEOUT }
  );
  return data;
}

async function findUnfinishedUpload(name, contentType) {
  const auth = await authorize();
  const { data } = await axios.post(
    `${auth.apiUrl}/b2api/v2/b2_list_unfinished_large_files`,
    { bucketId: process.env.BACKBLAZE_BUCKET_ID, namePrefix: name, maxFileCount: 10 },
    { headers: { Authorization: auth.authorizationToken }, timeout: B2_API_TIMEOUT }
  );
  return data.files?.find(file => file.fileName === name && file.contentType === contentType);
}

// Retorna a versão mais recente de um arquivo específico (para pegar o fileId antes de re-upload)
async function getLatestFileVersion(fileName) {
  const auth = await authorize();
  const { data } = await axios.post(
    `${auth.apiUrl}/b2api/v2/b2_list_file_versions`,
    { bucketId: process.env.BACKBLAZE_BUCKET_ID, startFileName: fileName, maxFileCount: 2 },
    { headers: { Authorization: auth.authorizationToken }, timeout: B2_API_TIMEOUT }
  );
  const file = data.files?.find(f => f.fileName === fileName && f.action === 'upload');
  return file || null; // { fileId, fileName, contentLength, ... }
}

// Cancela um large file que foi iniciado mas nunca finalizado
async function cancelLargeFile(fileId) {
  const auth = await authorize();
  await axios.post(
    `${auth.apiUrl}/b2api/v2/b2_cancel_large_file`,
    { fileId },
    { headers: { Authorization: auth.authorizationToken }, timeout: B2_API_TIMEOUT }
  );
}

// Lista TODAS as versões de cada arquivo (b2_list_file_versions)
// Retorna pares {keep, old[]} para arquivos com mais de uma versão
async function listOldVersions() {
  const auth = await authorize();
  const allFiles = [];
  let startFileName = null;
  let startFileId = null;

  do {
    const body = { bucketId: process.env.BACKBLAZE_BUCKET_ID, maxFileCount: 1000 };
    if (startFileName) { body.startFileName = startFileName; body.startFileId = startFileId; }

    const { data } = await axios.post(
      `${auth.apiUrl}/b2api/v2/b2_list_file_versions`,
      body,
      { headers: { Authorization: auth.authorizationToken }, timeout: B2_API_TIMEOUT }
    );

    allFiles.push(...data.files);
    startFileName = data.nextFileName;
    startFileId = data.nextFileId;
  } while (startFileName);

  // Agrupa por fileName, ordena do mais recente para o mais antigo
  const byName = new Map();
  for (const f of allFiles) {
    if (!byName.has(f.fileName)) byName.set(f.fileName, []);
    byName.get(f.fileName).push(f);
  }

  const toDelete = [];
  let totalWasted = 0;

  for (const [, versions] of byName) {
    // Separa uploads reais, hide markers e large files não finalizados
    const uploads = versions.filter(v => v.action === 'upload')
      .sort((a, b) => (b.uploadTimestamp || 0) - (a.uploadTimestamp || 0));
    const hides = versions.filter(v => v.action === 'hide');
    const starts = versions.filter(v => v.action === 'start'); // uploads incompletos (multipart)

    // Mantém o upload mais recente; deleta os demais, hide markers e starts
    const old = [...uploads.slice(1), ...hides, ...starts];
    for (const f of old) {
      toDelete.push({ fileId: f.fileId, fileName: f.fileName, size: f.contentLength || 0, action: f.action });
      totalWasted += f.contentLength || 0;
    }
  }

  return { toDelete, totalWasted };
}

// Cópia server-side no B2 (sem usar banda — ideal para reorganizar arquivos)
async function copyFile(sourceFileId, newFileName) {
  const auth = await authorize();
  const { data } = await axios.post(
    `${auth.apiUrl}/b2api/v2/b2_copy_file`,
    { sourceFileId, fileName: newFileName, destinationBucketId: process.env.BACKBLAZE_BUCKET_ID },
    { headers: { Authorization: auth.authorizationToken }, timeout: 600_000 } // 10 min para arquivos grandes
  );
  return data; // { fileId, fileName, ... }
}

async function setupCors() {
  try {
    const auth = await authorize();
    await axios.post(
      `${auth.apiUrl}/b2api/v2/b2_update_bucket`,
      {
        accountId: auth.accountId,
        bucketId: process.env.BACKBLAZE_BUCKET_ID,
        corsRules: [{
          corsRuleName: 'allowBrowserUploads',
          allowedOrigins: ['*'],
          allowedHeaders: ['*'],
          allowedOperations: ['b2_upload_file', 'b2_upload_part'],
          exposeHeaders: ['x-bz-file-name', 'x-bz-content-sha1', 'authorization'],
          maxAgeSeconds: 3600,
        }],
      },
      { headers: { Authorization: auth.authorizationToken }, timeout: B2_API_TIMEOUT }
    );
    console.log('[B2] CORS rules configured for browser uploads');
  } catch (err) {
    console.warn('[B2] Could not set CORS rules (key may lack writeBucketSettings):', err.response?.data?.message || err.message);
  }
}

// Upload de arquivo local para B2 usando multipart (100 MB por parte)
// Não carrega o arquivo inteiro na memória — ideal para remux de grandes vídeos
async function uploadFileFromPath(filePath, filename, contentType = 'video/mp4', { onRetry, resume = false, onProgress } = {}) {
  const crypto = require('crypto');
  const PART_SIZE = (resume ? 32 : 100) * 1024 * 1024;

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const retryOptions = { onRetry, retries: resume ? 4 : 2 };
  const retryPart = error => isTemporaryHttpError(error) || error.b2UploadTargetExpired === true;

  // Arquivos pequenos: upload direto (sem multipart)
  if (fileSize <= PART_SIZE) {
    const buffer = fs.readFileSync(filePath);
    const result = await retryMediaRequest(() => uploadFile(buffer, filename, contentType, 15 * 60_000,
      onProgress && (({ loaded }) => onProgress(Math.min(loaded, fileSize - 1), fileSize))), retryOptions);
    onProgress?.(fileSize, fileSize);
    return result;
  }

  // Arquivos grandes: multipart
  const start = await retryMediaRequest(async () => {
    const existing = resume ? await findUnfinishedUpload(filename, contentType) : null;
    return existing ? { ...existing, reused: true } : startLargeUpload(filename, contentType);
  }, retryOptions);
  const fileId = start.fileId;

  const partCount = Math.ceil(fileSize / PART_SIZE);
  const partSha1Array = [];
  let fd;
  let uploadTarget;

  try {
    const parts = start.reused ? await retryMediaRequest(() => listParts(fileId), retryOptions) : [];
    const reusable = new Map(parts.map(part => [part.partNumber, part]));
    fd = fs.openSync(filePath, 'r');
    // Reutiliza o mesmo buffer durante o envio.
    const buffer = Buffer.allocUnsafe(Math.min(PART_SIZE, fileSize));
    for (let i = 0; i < partCount; i++) {
      const offset = i * PART_SIZE;
      const length = Math.min(PART_SIZE, fileSize - offset);
      for (let read = 0; read < length;) {
        const n = fs.readSync(fd, buffer, read, length - read, offset + read);
        if (!n) throw new Error('O arquivo mudou de tamanho durante o envio');
        read += n;
      }
      const chunk = buffer.subarray(0, length);

      const sha1 = crypto.createHash('sha1').update(chunk).digest('hex');
      const existing = reusable.get(i + 1);
      if (existing?.contentLength === length && existing.contentSha1 === sha1) {
        partSha1Array.push(sha1);
        onProgress?.(offset + length, fileSize);
        continue;
      }

      try {
        await retryMediaRequest(async () => {
          uploadTarget ??= await getUploadPartUrl(fileId);
          try {
            await axios.post(uploadTarget.uploadUrl, chunk, {
              headers: {
                Authorization: uploadTarget.authorizationToken,
                'X-Bz-Part-Number': i + 1,
                'Content-Length': length,
                'X-Bz-Content-Sha1': sha1,
              },
              maxContentLength: Infinity,
              maxBodyLength: Infinity,
              // Evita que a biblioteca guarde uma cópia do envio para redirecionamentos.
              maxRedirects: 0,
              timeout: 15 * 60_000,
            });
          } catch (error) {
            uploadTarget = undefined;
            if (error.response?.status === 401 &&
                ['bad_auth_token', 'expired_auth_token'].includes(error.response.data?.code)) {
              error.b2UploadTargetExpired = true;
            }
            throw error;
          }
        }, { ...retryOptions, shouldRetry: retryPart });
      } catch (error) {
        error.b2Part = { number: i + 1, total: partCount };
        throw error;
      }

      partSha1Array.push(sha1);
      onProgress?.(offset + length, fileSize);
      console.log(`[B2] parte ${i + 1}/${partCount} enviada (${Math.round(length / 1024 / 1024)} MB)`);
    }
    try {
      await retryMediaRequest(() => finishLargeFile(fileId, partSha1Array), retryOptions);
    } catch (error) {
      // A resposta pode ter se perdido depois de o B2 concluir o arquivo.
      const uploaded = await getLatestFileVersion(filename).catch(() => null);
      if (uploaded?.fileId !== fileId) throw error;
    }
  } catch (error) {
    if (!resume || !retryPart(error)) {
      try { await cancelLargeFile(fileId); }
      catch (cancelError) {
        if (isTemporaryHttpError(cancelError)) console.warn('[B2] Não confirmou cancelamento do envio', fileId);
      }
    }
    throw error;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }

  return {
    fileId,
    fileName: filename,
    cdnUrl: `${process.env.CDN_BASE_URL}/${filename.split('/').map(encodeURIComponent).join('/')}`,
  };
}

// Retorna a URL de download direta do B2 (sem passar pelo CDN Cloudflare).
// Útil para operações de backend (ffprobe/ffmpeg) que não suportam Cloudflare Workers.
async function getDirectDownloadInfo(filename) {
  const auth = await authorize();

  // Obtém o nome do bucket uma vez (fica em cache)
  if (!bucketNameCache) {
    const { data } = await axios.post(
      `${auth.apiUrl}/b2api/v2/b2_list_buckets`,
      { accountId: auth.accountId, bucketId: process.env.BACKBLAZE_BUCKET_ID },
      { headers: { Authorization: auth.authorizationToken }, timeout: B2_API_TIMEOUT }
    );
    bucketNameCache = data.buckets?.[0]?.bucketName;
  }

  // Inclui o token como query param — FFmpeg acessa sem precisar de header customizado
  const encodedPath = filename.split('/').map(encodeURIComponent).join('/');
  const base = `${auth.downloadUrl}/file/${bucketNameCache}/${encodedPath}`;
  return {
    url: `${base}?Authorization=${encodeURIComponent(auth.authorizationToken)}`,
    token: auth.authorizationToken,
  };
}

const fs = require('fs');

module.exports = { listAllFiles, authorize, getUploadUrl, uploadFile, uploadFileFromPath, deleteFile, cancelLargeFile, listFiles, listHlsFiles, setupCors, startLargeFile, getUploadPartUrl, listParts, finishLargeFile, getDirectDownloadInfo, sanitizeFilename, copyFile, listOldVersions, getLatestFileVersion };
