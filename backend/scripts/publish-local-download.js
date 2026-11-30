const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const config = path.resolve(__dirname, '../.env');
dotenv.config({ path: fs.existsSync(config) ? config : path.resolve(__dirname, '../.env.production') });

const required = ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'BACKBLAZE_KEY_ID',
  'BACKBLAZE_APP_KEY', 'BACKBLAZE_BUCKET_ID', 'CDN_BASE_URL'];
const missing = required.filter(key => !process.env[key]);
if (!process.env.TMDB_API_KEY && !process.env.TMDB_READ_TOKEN) missing.push('TMDB_API_KEY ou TMDB_READ_TOKEN');

async function run() {
  if (missing.length) return { status: 'failed', message: 'Configure ' + missing.join(', ') + ' no ambiente do backend.' };
  const { createClient } = require('@supabase/supabase-js');
  const { publisher } = require('../src/services/downloadPublish');
  const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
  const item = JSON.parse(fs.readFileSync(0, 'utf8'));
  return publisher(db, process.env.CDN_BASE_URL)(item);
}

run().then(result => process.stdout.write(JSON.stringify(result) + '\n')).catch(error => {
  const status = error.response?.status;
  const message = status
    ? 'O serviço respondeu HTTP ' + status + '. Confira a configuração e tente novamente.'
    : error.code || error.config
      ? 'Falha ao acessar o catálogo ou o Backblaze. Confira a conexão, credenciais e permissões.'
      : error.message;
  process.stdout.write(JSON.stringify({ status: 'failed', message }) + '\n');
});
