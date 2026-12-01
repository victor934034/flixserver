const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const axios = require('axios');
const mediaWork = require('../src/services/mediaWork');

test('keeps and resumes a partial Backblaze upload after a transient failure', async t => {
  // Exercise a 503 retry and a later queue resume without waiting for backoff.
  t.mock.method(mediaWork, 'retryMediaRequest', async (request, options) => {
    try { return await request(); }
    catch (error) {
      if (error.response?.status !== 503) throw error;
      assert.equal(options.retries, 4);
      return request();
    }
  });
  const { uploadFileFromPath } = require('../src/services/backblaze');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flixhome-b2-resume-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const name = 'series/example/synthetic.mp4';
  const partSize = 32 * 1024 * 1024;
  const file = path.join(directory, 'synthetic.mp4');
  fs.closeSync(fs.openSync(file, 'w'));
  fs.truncateSync(file, partSize + 1);

  let started = false;
  let partTwoAttempts = 0;
  let targetCount = 0;
  const parts = new Map();
  const sent = [];
  t.mock.method(axios, 'get', async () => ({
    data: { apiUrl: 'https://api.backblaze.test', authorizationToken: 'fake' },
  }));
  t.mock.method(axios, 'post', async (url, body, options) => {
    if (url.endsWith('/b2_list_unfinished_large_files')) {
      assert.equal(body.namePrefix, name);
      return { data: { files: started ? [{ fileId: 'file-1', fileName: name, contentType: 'video/mp4' }] : [] } };
    }
    if (url.endsWith('/b2_start_large_file')) {
      assert.equal(started, false);
      started = true;
      return { data: { fileId: 'file-1' } };
    }
    if (url.endsWith('/b2_list_parts')) return { data: { parts: [...parts.values()] } };
    if (url.endsWith('/b2_get_upload_part_url')) {
      targetCount++;
      return { data: { uploadUrl: `https://upload.backblaze.test/part/${targetCount}`, authorizationToken: `target-${targetCount}` } };
    }
    if (url.startsWith('https://upload.backblaze.test/part/')) {
      const partNumber = options.headers['X-Bz-Part-Number'];
      assert.equal(options.headers.Authorization, `target-${targetCount}`);
      sent.push([partNumber, targetCount]);
      if (partNumber === 2) {
        partTwoAttempts++;
        if (partTwoAttempts === 1) {
          throw Object.assign(new Error('service unavailable'), { response: { status: 503 } });
        }
        if (partTwoAttempts === 2) {
          throw Object.assign(new Error('temporary interruption'), { code: 'ECONNRESET' });
        }
      }
      parts.set(partNumber, {
        partNumber, contentLength: body.length, contentSha1: createHash('sha1').update(body).digest('hex'),
      });
      return { data: {} };
    }
    if (url.endsWith('/b2_finish_large_file')) {
      assert.deepEqual(body.partSha1Array, [...parts.values()].map(part => part.contentSha1));
      return { data: {} };
    }
    assert.fail('Unexpected Backblaze request: ' + url);
  });

  const progress = [];
  const upload = () => uploadFileFromPath(file, name, 'video/mp4', {
    resume: true, onProgress: (loaded, total) => progress.push([loaded, total]),
  });
  await assert.rejects(upload(), { message: 'temporary interruption', b2Part: { number: 2, total: 2 } });
  assert.equal((await upload()).fileId, 'file-1');
  assert.deepEqual(sent, [[1, 1], [2, 1], [2, 2], [2, 3]]);
  assert.deepEqual(progress, [[partSize, partSize + 1], [partSize, partSize + 1], [partSize + 1, partSize + 1]]);
});
