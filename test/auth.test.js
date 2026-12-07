import test from 'node:test';
import assert from 'node:assert/strict';
import { start, ADMIN } from './helpers.js';
import { hashPassword, verifyPassword } from '../src/auth.js';

const CUSTOMER = { email: 'Ana@Mail.com', password: 'secreta123', name: 'Ana', phone: '381555' };

test('hash de contraseñas', async () => {
  const h = await hashPassword('abcdefgh');
  assert.match(h, /^scrypt\$/);
  assert.equal(await verifyPassword('abcdefgh', h), true);
  assert.equal(await verifyPassword('abcdefgX', h), false);
  assert.notEqual(h, await hashPassword('abcdefgh'), 'usa sal aleatoria');
});

test('el panel exige sesión de admin', async (t) => {
  const { client } = await start(t);
  const anon = client();
  assert.equal((await anon('GET', '/api/gestion/products')).status, 401);

  const cust = client();
  const reg = await cust('POST', '/api/auth/register', CUSTOMER);
  assert.equal(reg.status, 200);
  assert.equal(reg.body.role, 'customer');
  assert.equal(reg.body.email, 'ana@mail.com', 'normaliza el email');
  assert.equal(reg.body.password_hash, undefined, 'no expone el hash');
  assert.equal((await cust('GET', '/api/gestion/products')).status, 403);

  const admin = client();
  assert.equal((await admin.login()).status, 200);
  assert.equal((await admin('GET', '/api/gestion/products')).status, 200);
});

test('registro: validaciones y email duplicado', async (t) => {
  const { client } = await start(t);
  const c = client();
  assert.equal((await c('POST', '/api/auth/register', { ...CUSTOMER, password: 'corta' })).status, 400);
  assert.equal((await c('POST', '/api/auth/register', { ...CUSTOMER, email: 'no-es-email' })).status, 400);
  assert.equal((await c('POST', '/api/auth/register', { ...CUSTOMER, name: '' })).status, 400);
  assert.equal((await c('POST', '/api/auth/register', { ...CUSTOMER, role: 'admin' })).body.role, 'customer', 'no se puede auto-asignar admin');
  assert.equal((await client()('POST', '/api/auth/register', { ...CUSTOMER, email: 'ana@mail.com' })).status, 409);
});

test('login, me, logout y cookie', async (t) => {
  const { client } = await start(t);
  const c = client();
  assert.equal((await c.login({ email: ADMIN.email, password: 'incorrecta' })).status, 401);
  assert.equal((await c.login({ email: 'nadie@x.com', password: 'loquesea1' })).status, 401);

  const ok = await c.login();
  const cookie = ok.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.equal((await c('GET', '/api/auth/me')).body.user.email, ADMIN.email);

  await c('POST', '/api/auth/logout', {});
  assert.equal((await c('GET', '/api/auth/me')).body.user, null);
  assert.equal((await c('GET', '/api/gestion/products')).status, 401);
});

test('las escrituras exigen JSON (protección CSRF)', async (t) => {
  const { client } = await start(t);
  const c = client();
  await c.login();
  const r = await c('POST', '/api/gestion/categories', null, { 'content-type': 'application/x-www-form-urlencoded' });
  assert.equal(r.status, 415);
});

test('admin resetea la contraseña de un cliente y cierra sus sesiones', async (t) => {
  const { client } = await start(t);
  const cust = client();
  const { body: u } = await cust('POST', '/api/auth/register', CUSTOMER);
  const admin = client();
  await admin.login();
  assert.equal((await admin('GET', '/api/gestion/customers')).body.length, 1);
  assert.equal((await admin('POST', `/api/gestion/customers/${u.id}/password`, { password: 'nuevaclave1' })).status, 200);
  assert.equal((await cust('GET', '/api/auth/me')).body.user, null, 'sesión vieja cerrada');
  assert.equal((await client().login({ email: CUSTOMER.email, password: 'nuevaclave1' })).status, 200);
});

test('limita intentos de login', async (t) => {
  const { client } = await start(t);
  const c = client();
  let last;
  for (let i = 0; i < 11; i++) last = await c.login({ email: 'x@x.com', password: 'malamala1' });
  assert.equal(last.status, 429);
});
