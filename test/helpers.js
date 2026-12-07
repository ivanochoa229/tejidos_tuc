import { openDb } from '../src/db.js';
import { createApp } from '../src/server.js';
import { createAuth } from '../src/auth.js';

export const ADMIN = { email: 'admin@test.com', password: 'clave-admin-1', name: 'Admin' };

// Levanta la app con base en memoria y un admin creado. Devuelve un cliente HTTP que guarda la cookie.
export async function start(t, opts = {}) {
  const db = openDb(':memory:');
  await createAuth(db).createUser({ ...ADMIN, role: 'admin' });
  const server = createApp({ db, r2: null, ...opts });
  await new Promise((r) => server.listen(0, r));
  t.after(() => server.close());
  const base = `http://localhost:${server.address().port}`;

  const client = () => {
    let cookie = '';
    const call = async (method, path, body, headers = {}) => {
      const res = await fetch(base + path, {
        method, redirect: 'manual',
        headers: { 'content-type': 'application/json', cookie, ...headers },
        body: body ? JSON.stringify(body) : undefined,
      });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const type = res.headers.get('content-type') ?? '';
      return { status: res.status, body: type.includes('json') ? await res.json() : await res.text(), headers: res.headers };
    };
    call.login = (creds = ADMIN) => call('POST', '/api/auth/login', creds);
    return call;
  };
  return { db, client };
}
