import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { openDb } from './db.js';
import { createApi, HttpError } from './api.js';

const PUBLIC = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

export function createApp({ db = openDb(process.env.DB_PATH), password = process.env.APP_PASSWORD } = {}) {
  const api = createApi(db);

  const authorized = (req) => {
    if (!password) return true;
    const given = Buffer.from((req.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString().split(':').slice(1).join(':');
    const a = Buffer.from(given), b = Buffer.from(password);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  const send = (res, status, body, type = 'application/json') => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  };

  return createServer(async (req, res) => {
    try {
      if (!authorized(req)) {
        res.writeHead(401, { 'www-authenticate': 'Basic realm="Tejidos"' });
        return res.end();
      }
      const url = new URL(req.url, 'http://x');
      if (url.pathname.startsWith('/api/')) {
        let body;
        if (req.method === 'POST' || req.method === 'PUT') {
          const chunks = [];
          let size = 0;
          for await (const c of req) { size += c.length; if (size > 1e6) throw new HttpError(413, 'Demasiado grande'); chunks.push(c); }
          try { body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {}; } catch { throw new HttpError(400, 'JSON inválido'); }
        }
        return send(res, 200, await api(req.method, url.pathname, body, url.searchParams));
      }
      const file = normalize(url.pathname === '/' ? '/index.html' : url.pathname);
      if (file.includes('..')) throw new HttpError(404, 'No encontrado');
      let content;
      try { content = await readFile(join(PUBLIC, file)); } catch { throw new HttpError(404, 'No encontrado'); }
      send(res, 200, content, TYPES[extname(file)] ?? 'application/octet-stream');
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      send(res, e.status ?? 500, { error: e instanceof HttpError ? e.message : 'Error interno' });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  createApp().listen(port, () => console.log(`Tejidos TUC en http://localhost:${port}`));
}
