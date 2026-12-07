import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { HttpError } from './http.js';
import { createRouter } from './router.js';
import { createSales } from './sales.js';
import { createAuth, requireAdmin, requireUser, SESSION_MAX_AGE } from './auth.js';
import { createOrders } from './orders.js';
import { createR2 } from './r2.js';
import { adminRoutes } from './routes/admin.js';
import { meRoutes } from './routes/me.js';
import { authRoutes } from './routes/auth.js';
import { publicRoutes } from './routes/public.js';

const PUBLIC = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const SECURE = process.env.NODE_ENV === 'production';

const parseCookies = (h = '') =>
  Object.fromEntries(h.split(';').map((c) => c.trim().split('=')).filter(([k]) => k).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));

const sessionCookie = (token) =>
  `sid=${token ?? ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? SESSION_MAX_AGE : 0}${SECURE ? '; Secure' : ''}`;

async function readJson(req) {
  // Exigir JSON en escrituras impide que otros sitios envíen formularios con la cookie (CSRF).
  if (!(req.headers['content-type'] ?? '').includes('application/json')) throw new HttpError(415, 'Se esperaba JSON');
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 1e6) throw new HttpError(413, 'Demasiado grande');
    chunks.push(c);
  }
  try { return chunks.length ? JSON.parse(Buffer.concat(chunks)) : {}; } catch { throw new HttpError(400, 'JSON inválido'); }
}

export function createApp({ db = openDb(process.env.DB_PATH), r2 = createR2() } = {}) {
  const auth = createAuth(db);
  const sales = createSales(db);
  const orders = createOrders(db, sales);
  const router = createRouter();
  router.mount('/api/auth', authRoutes(auth, r2));
  router.mount('/api/public', publicRoutes(db, sales, r2));
  router.mount('/api/me', meRoutes(orders, auth, r2), requireUser);
  router.mount('/api/gestion', adminRoutes(db, sales, auth, orders, r2), requireAdmin);

  // Vence reservas vencidas al arrancar y cada 15 minutos (devuelve su stock).
  orders.expire();
  const timer = setInterval(() => orders.expire(), 15 * 60 * 1000);
  timer.unref();

  const send = (res, status, body, type = 'application/json') => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  };

  const tokenOf = (req) => parseCookies(req.headers.cookie).sid || null;

  async function handleApi(req, res, url) {
    const token = tokenOf(req);
    const ctx = {
      method: req.method, path: url.pathname, query: url.searchParams, ip: req.socket.remoteAddress,
      token, user: auth.userFromToken(token),
      body: req.method === 'POST' || req.method === 'PUT' ? await readJson(req) : {},
      setSession: (t) => res.setHeader('set-cookie', sessionCookie(t)),
    };
    send(res, 200, await router.handle(ctx));
  }

  // La página de inicio depende del rol: el admin ve el panel y el resto, el catálogo.
  // Con ?catalogo el admin puede ver el catálogo como lo ve un cliente.
  const homePage = (req, url) =>
    !url.searchParams.has('catalogo') && auth.userFromToken(tokenOf(req))?.role === 'admin' ? '/panel.html' : '/index.html';

  async function handleStatic(req, res, url) {
    let file = normalize(decodeURIComponent(url.pathname));
    if (file.includes('..') || file === '/panel.html') throw new HttpError(404, 'No encontrado');
    if (file === '/' || file === '/index.html') file = homePage(req, url);
    let content;
    try { content = await readFile(join(PUBLIC, file)); } catch { throw new HttpError(404, 'No encontrado'); }
    send(res, 200, content, TYPES[extname(file)] ?? 'application/octet-stream');
  }

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      // El panel ya no tiene dirección propia: los enlaces viejos van al inicio.
      if (url.pathname === '/admin' || url.pathname === '/admin/') { res.writeHead(301, { location: '/' }); return res.end(); }
      await (url.pathname.startsWith('/api/') ? handleApi(req, res, url) : handleStatic(req, res, url));
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      if (!res.headersSent) send(res, e.status ?? 500, { error: e instanceof HttpError ? e.message : 'Error interno' });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  createApp().listen(port, () => console.log(`Tejidos TUC en http://localhost:${port}`));
}
