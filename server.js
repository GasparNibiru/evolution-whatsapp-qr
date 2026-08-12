import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 3000);
const EVOLUTION_URL = String(process.env.EVOLUTION_URL || '').replace(/\/$/, '');

if (!EVOLUTION_URL) {
  console.error('ERRO: defina EVOLUTION_URL, por exemplo: https://evolution.seudominio.com');
  process.exit(1);
}

function json(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 32 * 1024) throw new Error('Payload muito grande');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function evolution(pathname, token) {
  const response = await fetch(`${EVOLUTION_URL}${pathname}`, {
    method: 'GET',
    headers: {
      apikey: token,
      accept: 'application/json',
    },
    signal: AbortSignal.timeout(15000),
  });

  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }

  if (!response.ok) {
    const error = new Error(`Evolution respondeu ${response.status}`);
    error.status = response.status;
    error.data = data;
    throw error;
  }

  return data;
}

function extractInstanceName(data) {
  const candidates = Array.isArray(data)
    ? data
    : Array.isArray(data?.instances)
      ? data.instances
      : Array.isArray(data?.data)
        ? data.data
        : [data];

  for (const item of candidates) {
    const name =
      item?.name ||
      item?.instanceName ||
      item?.instance?.instanceName ||
      item?.instance?.name;
    if (typeof name === 'string' && name.trim()) return name.trim();
  }
  return null;
}

function extractState(data) {
  return (
    data?.instance?.state ||
    data?.instance?.status ||
    data?.state ||
    data?.status ||
    null
  );
}

function extractQr(data) {
  const source = data?.qrcode || data?.qrCode || data;
  let base64 = source?.base64 || data?.base64 || null;
  const code = source?.code || data?.code || null;

  if (typeof base64 === 'string' && base64.trim()) {
    base64 = base64.trim();
    if (!base64.startsWith('data:image/')) {
      base64 = `data:image/png;base64,${base64}`;
    }
  }

  return { base64, code };
}

async function resolveInstance(token) {
  const data = await evolution('/instance/fetchInstances', token);
  const instanceName = extractInstanceName(data);
  if (!instanceName) {
    const err = new Error('Nenhuma instância encontrada para este código');
    err.status = 404;
    throw err;
  }
  return instanceName;
}

async function handleApi(req, res, url) {
  try {
    const body = await readBody(req);
    const token = String(body.token || '').trim();
    if (!token || token.length < 8 || token.length > 200) {
      return json(res, 400, { error: 'Código inválido.' });
    }

    if (url.pathname === '/api/connect' && req.method === 'POST') {
      const instanceName = await resolveInstance(token);

      const stateData = await evolution(`/instance/connectionState/${encodeURIComponent(instanceName)}`, token);
      const state = extractState(stateData);

      if (state === 'open') {
        return json(res, 200, { connected: true, state: 'open' });
      }

      const connectData = await evolution(`/instance/connect/${encodeURIComponent(instanceName)}`, token);
      const connectState = extractState(connectData);
      const qr = extractQr(connectData);

      if (connectState === 'open') {
        return json(res, 200, { connected: true, state: 'open' });
      }

      if (!qr.base64) {
        return json(res, 202, {
          connected: false,
          state: connectState || state || 'connecting',
          message: 'QR Code ainda não disponível. Tentando novamente.',
        });
      }

      return json(res, 200, {
        connected: false,
        state: connectState || state || 'connecting',
        qr: qr.base64,
      });
    }

    if (url.pathname === '/api/status' && req.method === 'POST') {
      const instanceName = await resolveInstance(token);
      const stateData = await evolution(`/instance/connectionState/${encodeURIComponent(instanceName)}`, token);
      const state = extractState(stateData);
      return json(res, 200, { connected: state === 'open', state });
    }

    if (url.pathname === '/api/refresh' && req.method === 'POST') {
      const instanceName = await resolveInstance(token);
      const connectData = await evolution(`/instance/connect/${encodeURIComponent(instanceName)}`, token);
      const state = extractState(connectData);
      const qr = extractQr(connectData);

      return json(res, 200, {
        connected: state === 'open',
        state,
        qr: qr.base64,
      });
    }

    return json(res, 404, { error: 'Rota não encontrada.' });
  } catch (error) {
    const status = error?.status === 401 || error?.status === 403 || error?.status === 404 ? 401 : 502;
    console.error(error);
    return json(res, status, {
      error: status === 401
        ? 'Código inválido ou instância não encontrada.'
        : 'Não foi possível comunicar com a Evolution API.',
    });
  }
}

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

async function serveStatic(req, res, url) {
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';

  const normalized = path.normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, '');
  const filePath = path.join(PUBLIC_DIR, normalized);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  try {
    const content = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': mime[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    res.end(content);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (url.pathname.startsWith('/api/')) {
    if (req.method !== 'POST') return json(res, 405, { error: 'Método não permitido.' });
    return handleApi(req, res, url);
  }

  return serveStatic(req, res, url);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Interface QR Evolution em http://0.0.0.0:${PORT}`);
});
