import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';

const ANA = { email: 'ana@mail.com', password: 'secreta123', name: 'Ana Pérez', phone: '381 555-1234' };

function fakeR2() {
  const stored = new Set();
  const removed = [];
  return {
    stored, removed,
    publicUrl: (k) => `https://img.test/${k}`,
    uploadUrl: (k) => `https://r2.test/${k}`,
    exists: async (k) => stored.has(k),
    remove: async (k) => { removed.push(k); stored.delete(k); },
  };
}

async function customer(client, data = ANA) {
  const c = client();
  const { body } = await c('POST', '/api/auth/register', data);
  return { c, user: body };
}

test('mi perfil exige sesión y muestra los datos', async (t) => {
  const { client } = await start(t);
  assert.equal((await client()('GET', '/api/me/profile')).status, 401);
  const { c } = await customer(client);
  const p = (await c('GET', '/api/me/profile')).body;
  assert.deepEqual(p, { id: p.id, email: ANA.email, name: ANA.name, phone: ANA.phone, address: null, role: 'customer', avatar_url: null });
});

test('cambiar y borrar el celular', async (t) => {
  const { client } = await start(t);
  const { c } = await customer(client);
  assert.equal((await c('PUT', '/api/me/profile', { phone: '+54 9 381 444-0000' })).body.phone, '+54 9 381 444-0000');
  assert.equal((await c('PUT', '/api/me/profile', { phone: 'llamame' })).status, 400);
  assert.equal((await c('PUT', '/api/me/profile', { phone: '123' })).status, 400, 'muy corto');
  assert.equal((await c('PUT', '/api/me/profile', { phone: '' })).body.phone, null, 'es opcional');
  assert.equal((await c('GET', '/api/auth/me')).body.user.phone, null);
});

test('cambiar y borrar la dirección', async (t) => {
  const { client } = await start(t);
  const { c } = await customer(client);
  const put = (body) => c('PUT', '/api/me/profile', body);
  assert.equal((await put({ address: '  San Martín 1234, Barrio Norte  ' })).body.address, 'San Martín 1234, Barrio Norte');
  assert.equal((await put({ phone: '3815550000' })).body.address, 'San Martín 1234, Barrio Norte', 'si no viene, no se toca');
  assert.equal((await put({ address: 'x'.repeat(201) })).status, 400);
  assert.equal((await put({ address: '' })).body.address, null, 'es opcional');
  assert.equal((await c('GET', '/api/auth/me')).body.user.address, null);
});

test('cambiar el email pide la contraseña y no puede repetirse', async (t) => {
  const { client } = await start(t);
  const { c } = await customer(client);
  await customer(client, { ...ANA, email: 'otra@mail.com' });

  const put = (body) => c('PUT', '/api/me/profile', body);
  assert.equal((await put({ email: 'nueva@mail.com' })).status, 403);
  assert.equal((await put({ email: 'nueva@mail.com', current_password: 'incorrecta' })).status, 403);
  assert.equal((await put({ email: 'no-es-email', current_password: ANA.password })).status, 400);
  assert.equal((await put({ email: 'otra@mail.com', current_password: ANA.password })).status, 409);
  // Mismo email (con otras mayúsculas): no pide contraseña.
  assert.equal((await put({ email: 'ANA@mail.com', phone: '3815550000' })).status, 200);

  const r = await put({ email: 'Nueva@Mail.com', current_password: ANA.password });
  assert.equal(r.body.email, 'nueva@mail.com');
  assert.equal((await client().login({ email: 'nueva@mail.com', password: ANA.password })).status, 200);
  assert.equal((await client().login({ email: ANA.email, password: ANA.password })).status, 401);
});

test('no se pueden cambiar el rol ni el nombre desde el perfil', async (t) => {
  const { client } = await start(t);
  const { c } = await customer(client);
  const r = (await c('PUT', '/api/me/profile', { role: 'admin', name: 'Otro' })).body;
  assert.equal(r.role, 'customer');
  assert.equal(r.name, ANA.name);
});

test('foto de perfil: subir, reemplazar y quitar', async (t) => {
  const r2 = fakeR2();
  const { client } = await start(t, { r2 });
  const { c, user } = await customer(client);
  const { c: other, user: otherUser } = await customer(client, { ...ANA, email: 'otra@mail.com' });
  assert.equal((await c('GET', '/api/me/settings')).body.images, true);

  const up = (body) => c('POST', '/api/me/avatar-upload', body);
  assert.equal((await up({ content_type: 'image/gif', size: 100 })).status, 400);
  assert.equal((await up({ content_type: 'image/webp', size: 3e6 })).status, 400);

  const first = (await up({ content_type: 'image/webp', size: 20000 })).body;
  assert.match(first.key, new RegExp(`^avatars/${user.id}-[0-9a-f]{12}\\.webp$`));
  assert.equal((await c('PUT', '/api/me/avatar', { key: first.key })).status, 400, 'todavía no se subió');
  r2.stored.add(first.key);
  assert.equal((await other('PUT', '/api/me/avatar', { key: first.key })).status, 400, 'no se puede usar la de otro');
  assert.equal((await c('PUT', '/api/me/avatar', { key: first.key })).body.avatar_url, `https://img.test/${first.key}`);
  assert.equal((await c('GET', '/api/auth/me')).body.user.avatar_url, `https://img.test/${first.key}`);

  const second = (await up({ content_type: 'image/jpeg', size: 20000 })).body;
  r2.stored.add(second.key);
  await c('PUT', '/api/me/avatar', { key: second.key });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(r2.removed, [first.key], 'la anterior se borra');

  assert.equal((await c('DELETE', '/api/me/avatar')).body.avatar_url, null);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(r2.removed, [first.key, second.key]);
  assert.equal((await other('GET', '/api/me/profile')).body.id, otherUser.id);
});

test('sin R2 la foto avisa que no está configurada', async (t) => {
  const { client } = await start(t);
  const { c } = await customer(client);
  assert.equal((await c('GET', '/api/me/settings')).body.images, false);
  const r = await c('POST', '/api/me/avatar-upload', { content_type: 'image/webp', size: 100 });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /no están configuradas/);
});
