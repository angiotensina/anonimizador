// Servidor HTTPS de desarrollo: sirve dist/ en https://localhost:3000 y recibe
// el registro de diagnóstico (POST /log → logs/dev.log). Solo escucha en este equipo.
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:https';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const certDir = join(root, 'certs');
const logDir = join(root, 'logs');
const PORT = Number(process.env.PORT ?? 3000);

if (!existsSync(join(certDir, 'localhost.crt'))) {
  console.error('Falta el certificado. Ejecuta: npm run cert');
  process.exit(1);
}
mkdirSync(logDir, { recursive: true });

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.xml': 'application/xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

const options = { key: readFileSync(join(certDir, 'localhost.key')), cert: readFileSync(join(certDir, 'localhost.crt')) };

function handler(req, res) {
  const url = new URL(req.url ?? '/', 'https://localhost');
  if (req.method === 'POST' && url.pathname === '/log') {
    let body = '';
    req.on('data', c => {
      body += c;
      if (body.length > 200_000) req.destroy();
    });
    req.on('end', () => {
      appendFileSync(join(logDir, 'dev.log'), `${body.replace(/\n/g, ' ')}\n`);
      console.log(`[log] ${body.slice(0, 400)}`);
      res.writeHead(204).end();
    });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
  const rel = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  let file = join(dist, rel === '/' ? 'about.html' : rel);
  if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('No encontrado');
    return;
  }
  res.writeHead(200, {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(req.method === 'HEAD' ? undefined : readFileSync(file));
  console.log(`${req.method} ${url.pathname}`);
}

// Dos escuchas: IPv4 e IPv6 de bucle local (Word puede resolver localhost a cualquiera).
for (const host of ['127.0.0.1', '::1']) {
  createServer(options, handler)
    .on('error', e => console.error(`[${host}] ${e.message}`))
    .listen(PORT, host, () => console.log(`Sirviendo dist/ en https://localhost:${PORT} (${host})`));
}
