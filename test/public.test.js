import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';

async function seed(admin) {
  const A = '/api/gestion';
  const hilos = (await admin('POST', `${A}/categories`, { name: 'Hilos' })).body;
  await admin('POST', `${A}/categories`, { name: 'Vacía' });
  const rojo = (await admin('POST', `${A}/products`, { name: 'Hilo rojo', category_id: hilos.id, price: 1000 })).body;
  await admin('POST', `${A}/products/${rojo.id}/stock`, { delta: 10, cost: 500 });
  const agotado = (await admin('POST', `${A}/products`, { name: 'Hilo azul', category_id: hilos.id, price: 1000 })).body;
  const oculto = (await admin('POST', `${A}/products`, { name: 'Oculto', price: 1000, active: false })).body;
  await admin('POST', `${A}/products/${oculto.id}/stock`, { delta: 5, cost: 500 });
  await admin('POST', `${A}/promotions`, { name: '10% hilos', kind: 'percent', value: 10, scope: 'category', target_id: hilos.id });
  await admin('POST', `${A}/promotions`, { name: '3x2 rojo', kind: 'nxm', buy_qty: 3, pay_qty: 2, scope: 'product', target_id: rojo.id });
  return { rojo, agotado, oculto };
}

test('catálogo público sin login, sin datos internos', async (t) => {
  const { client } = await start(t);
  const admin = client();
  await admin.login();
  const { rojo, oculto } = await seed(admin);

  const anon = client();
  const { status, body: list } = await anon('GET', '/api/public/products');
  assert.equal(status, 200);
  assert.deepEqual(list.map((p) => p.name), ['Hilo azul', 'Hilo rojo'], 'solo activos');
  const p = list.find((x) => x.id === rojo.id);
  assert.equal(p.cost, undefined, 'no expone costo');
  assert.equal(p.stock, undefined, 'no expone stock exacto');
  assert.equal(p.available, true);
  assert.equal(p.price_now, 900);
  assert.deepEqual(p.promos.map((x) => x.label).sort(), ['10% OFF', 'Llevá 3, pagá 2']);
  assert.equal(list.find((x) => x.name === 'Hilo azul').available, false);

  assert.deepEqual((await anon('GET', '/api/public/categories')).body.map((c) => c.name), ['Hilos'], 'oculta categorías vacías');
  assert.equal((await anon('GET', `/api/public/products/${oculto.id}`)).status, 404);
});

test('cotización del carrito aplica la mejor promoción', async (t) => {
  const { client } = await start(t);
  const admin = client();
  await admin.login();
  const { rojo, oculto } = await seed(admin);

  const anon = client();
  const q = (await anon('POST', '/api/public/quote', { items: [{ product_id: rojo.id, qty: 3 }] })).body;
  assert.equal(q.total, 2000); // 3x2 (descuenta 1000) gana a 10% (300)
  assert.equal(q.items[0].promo_name, '3x2 rojo');
  assert.equal(q.items[0].unit_cost, undefined);
  assert.equal((await anon('POST', '/api/public/quote', { items: [{ product_id: oculto.id, qty: 1 }] })).status, 400);
});

test('/ muestra el panel al admin y el catálogo al resto', async (t) => {
  const { client } = await start(t);
  const anon = client();
  assert.match((await anon('GET', '/')).body, /Catálogo/);
  assert.equal((await anon('GET', '/panel.html')).status, 404);

  const cust = client();
  await cust('POST', '/api/auth/register', { email: 'c@test.com', password: 'clave-cliente', name: 'Cliente' });
  assert.match((await cust('GET', '/')).body, /Catálogo/);

  const admin = client();
  await admin.login();
  assert.match((await admin('GET', '/')).body, /Panel/);
  assert.match((await admin('GET', '/index.html')).body, /Panel/);
  assert.match((await admin('GET', '/?catalogo')).body, /Catálogo/);
  assert.equal((await admin('GET', '/panel.html')).status, 404);

  for (const old of ['/admin', '/admin/']) {
    const r = await anon('GET', old);
    assert.equal(r.status, 301);
    assert.equal(r.headers.get('location'), '/');
  }
  assert.equal((await anon('GET', '/../package.json')).status, 404);
});
