export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const readActions = new Set(['health', 'settings', 'jobs', 'publications']);
const writeActions = new Set(['settings', 'jobs', 'search', 'seasons', 'open-downloads', 'cancel', 'retry', 'retry-publication']);

async function proxy(request, { params }) {
  const key = process.env.FLIXHOME_DOWNLOADS_KEY;
  const host = '127.0.0.1:3000';
  const origin = request.headers.get('origin');
  if (!key || request.headers.get('host') !== host) {
    return Response.json({ error: 'Downloads disponíveis pelo inicializador local do Flixhome.' }, { status: 404 });
  }
  if ((origin && origin !== 'http://' + host) ||
      request.headers.get('x-flixhome-downloads') !== '1' ||
      (request.method === 'POST' && origin !== 'http://' + host)) {
    return Response.json({ error: 'Requisição local inválida.' }, { status: 403 });
  }
  const actions = request.method === 'GET' ? readActions : writeActions;
  if (!actions.has(params.action)) {
    return Response.json({ error: 'Rota inexistente.' }, { status: 404 });
  }
  let body;
  if (request.method === 'POST') {
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
      return Response.json({ error: 'Envie um objeto JSON.' }, { status: 415 });
    }
    const reader = request.body?.getReader();
    const chunks = [];
    let size = 0;
    if (reader) {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 8192) {
          await reader.cancel();
          return Response.json({ error: 'A requisição excede 8 KB.' }, { status: 413 });
        }
        chunks.push(value);
      }
    }
    body = Buffer.concat(chunks);
  }

  try {
    const response = await fetch('http://127.0.0.1:8766/api/' + params.action, {
      method: request.method,
      headers: { 'X-Flixhome-Worker': key, 'Content-Type': 'application/json' },
      body,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
    return new Response(response.body, {
      status: response.status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return Response.json({ error: 'Serviço de downloads indisponível. Execute iniciar-flixhome.bat.' }, { status: 503 });
  }
}

export { proxy as GET, proxy as POST };
