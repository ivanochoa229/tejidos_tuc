import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';

const A = '/api/gestion';

// R2 simulado: registra lo que "existe" y lo que se borra.
function fakeR2() {
  const stored = new Set();
  const removed = [];
  return {
    stored, removed,
    publicUrl: (k) => `https://img.test/${k}`,
    uploadUrl: (k, type, size) => `https://r2.test/${k}?type=${type}&size=${size}`,
    exists: async (k) => stored.has(k),
    remove: async (k) => { removed.push(k); stored.delete(k); },
  };
}

test('sin R2 configurado la app funciona y avisa al intentar subir', async (t) => {
  const { client } = await start(t);
  const admin = client();
  await admin.login();
  const p = (await admin('POST', `${A}/products`, { name: 'Lana', price: 100 })).body;
  assert.equal((await admin('GET', `${A}/config`)).body.images, false);
  const r = await admin('POST', `${A}/products/${p.id}/image-upload`, { content_type: 'image/webp', size: 1000 });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /no están configuradas/);
  assert.equal((await client()('GET', '/api/public/products')).body[0].image_url, null);
});

test('subir, reemplazar y quitar la foto de un producto', async (t) => {
  const r2 = fakeR2();
  const { client } = await start(t, { r2 });
  const admin = client();
  await admin.login();
  const p = (await admin('POST', `${A}/products`, { name: 'Lana', price: 100, stock: 1 })).body;
  const up = (body) => admin('POST', `${A}/products/${p.id}/image-upload`, body);

  assert.equal((await up({ content_type: 'image/png', size: 1000 })).status, 400, 'solo webp/jpeg');
  assert.equal((await up({ content_type: 'image/webp', size: 3e6 })).status, 400, 'máximo 2 MB');

  const first = (await up({ content_type: 'image/webp', size: 50000 })).body;
  assert.match(first.key, new RegExp(`^products/${p.id}-[0-9a-f]{12}\\.webp$`));
  assert.match(first.upload_url, /size=50000/);

  // Confirmar antes de que el archivo exista falla.
  assert.equal((await admin('PUT', `${A}/products/${p.id}/image`, { key: first.key })).status, 400);
  r2.stored.add(first.key);
  const saved = (await admin('PUT', `${A}/products/${p.id}/image`, { key: first.key })).body;
  assert.equal(saved.image_url, `https://img.test/${first.key}`);
  assert.equal((await client()('GET', '/api/public/products')).body[0].image_url, `https://img.test/${first.key}`);

  // No se puede asignar una clave de otro producto ni inventada.
  assert.equal((await admin('PUT', `${A}/products/${p.id}/image`, { key: 'products/999-aaaaaaaaaaaa.webp' })).status, 400);
  assert.equal((await admin('PUT', `${A}/products/${p.id}/image`, { key: '../secreto' })).status, 400);

  // Reemplazar borra la anterior.
  const second = (await up({ content_type: 'image/jpeg', size: 40000 })).body;
  r2.stored.add(second.key);
  await admin('PUT', `${A}/products/${p.id}/image`, { key: second.key });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(r2.removed, [first.key]);

  // Editar datos del producto no pierde la foto.
  const edited = (await admin('PUT', `${A}/products/${p.id}`, { name: 'Lana gris', price: 200 })).body;
  assert.equal(edited.image_key, second.key);

  // Quitar.
  assert.equal((await admin('DELETE', `${A}/products/${p.id}/image`)).body.image_url, null);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(r2.removed, [first.key, second.key]);
});

test('clientes no pueden subir fotos', async (t) => {
  const { client } = await start(t, { r2: fakeR2() });
  const c = client();
  await c('POST', '/api/auth/register', { email: 'a@a.com', password: 'secreta123', name: 'A' });
  assert.equal((await c('POST', `${A}/products/1/image-upload`, { content_type: 'image/webp', size: 1 })).status, 403);
});
