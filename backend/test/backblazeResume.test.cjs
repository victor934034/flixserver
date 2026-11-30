const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const axios = require('axios');
const mediaWork = require('../src/services/mediaWork');

test('keeps and resumes a partial Backblaze upload after a transient failure', async t => {
  // Exercise retries across queue attempts without waiting for the HTTP backoff.
  t.mock.method(mediaWork, 'retryMediaRequest', request => request());
  const { uploadFileFromPath } = require('../src/services/backblaze');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flixhome-b2-resume-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const name = 'series/example/synthetic.mp4';
  const partSize = 32 * 1024 * 1024;
  const file = path.join(directory, 'synthetic.mp4');
  fs.closeSync(fs.openSync(file, 'w'));
  fs.truncateSync(file, partSize + 1);

  let started = false;
  let interrupted = false;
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
      return { data: { uploadUrl: 'https://upload.backblaze.test/part', authorizationToken: 'fake' } };
    }
    if (url.endsWith('/part')) {
      const partNumber = options.headers['X-Bz-Part-Number'];
      sent.push(partNumber);
      if (partNumber === 2 && !interrupted) {
        interrupted = true;
        throw Object.assign(new Error('temporary interruption'), { code: 'ECONNRESET' });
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
  await assert.rejects(upload(), /temporary interruption/);
  assert.equal((await upload()).fileId, 'file-1');
  assert.deepEqual(sent, [1, 2, 2]);
  assert.deepEqual(progress, [[partSize, partSize + 1], [partSize, partSize + 1], [partSize + 1, partSize + 1]]);
});
