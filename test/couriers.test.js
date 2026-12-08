import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';

const A = '/api/gestion';

async function setup(t) {
  const { db, client } = await start(t);
  const admin = client();
  await admin.login();
  let p = (await admin('POST', `${A}/products`, { name: 'Lana', price: 1000 })).body;
  await admin('POST', `${A}/products/${p.id}/stock`, { delta: 20, cost: 400 });
  const cust = client();
  await cust('POST', '/api/auth/register', { email: 'ana@x.com', password: 'secreta123', name: 'Ana', phone: '3815551234' });
  const reserve = (body = {}) => cust('POST', '/api/me/orders', { items: [{ product_id: p.id, qty: 1 }], ...body });
  return { db, admin, cust, client, reserve };
}

test('alta, modificación y baja de cadetes (solo admin)', async (t) => {
  const { admin, cust } = await setup(t);
  assert.equal((await cust('GET', `${A}/couriers`)).status, 403);
  assert.equal((await admin('POST', `${A}/couriers`, { name: 'Juan' })).status, 400, 'el celular es obligatorio');
  assert.equal((await admin('POST', `${A}/couriers`, { name: 'Juan', phone: 'abc' })).status, 400);
  assert.equal((await admin('POST', `${A}/couriers`, { phone: '381 555-0000' })).status, 400, 'el nombre es obligatorio');

  const c = (await admin('POST', `${A}/couriers`, { name: ' Juan ', phone: '381 555-0000', note: 'Moto, zona sur' })).body;
  assert.equal(c.name, 'Juan');
  assert.equal(c.note, 'Moto, zona sur');

  const edited = (await admin('PUT', `${A}/couriers/${c.id}`, { name: 'Juan Pérez', phone: '381 555-1111' })).body;
  assert.equal(edited.name, 'Juan Pérez');
  assert.equal(edited.phone, '381 555-1111');
  assert.equal(edited.note, null);

  assert.deepEqual((await admin('GET', `${A}/couriers`)).body.map((x) => [x.name, x.open_orders]), [['Juan Pérez', 0]]);
  assert.equal((await admin('DELETE', `${A}/couriers/${c.id}`)).status, 200);
  assert.equal((await admin('GET', `${A}/couriers`)).body.length, 0);
  assert.equal((await admin('PUT', `${A}/couriers/${c.id}`, { name: 'X', phone: '3815550000' })).status, 404, 'dado de baja');
  assert.equal((await admin('DELETE', `${A}/couriers/${c.id}`)).status, 404);
});

test('asignar cadete propio o cadetería externa a una reserva con envío', async (t) => {
  const { admin, cust, reserve } = await setup(t);
  const c = (await admin('POST', `${A}/couriers`, { name: 'Juan', phone: '3815550000' })).body;
  const retiro = (await reserve()).body;
  const envio = (await reserve({ delivery: 'envio', address: 'Laprida 100' })).body;
  const set = (id, courier_id) => admin('PUT', `${A}/orders/${id}/courier`, { courier_id });

  assert.equal((await set(retiro.id, c.id)).status, 400, 'se retira en el local');
  assert.equal((await set(envio.id, 999)).status, 400, 'cadete inexistente');

  const asignada = (await set(envio.id, c.id)).body;
  assert.equal(asignada.courier_id, c.id);
  assert.equal(asignada.courier_name, 'Juan');
  assert.equal(asignada.courier_phone, '3815550000');
  assert.equal((await admin('GET', `${A}/couriers`)).body[0].open_orders, 1);

  // El cliente no ve el celular del cadete.
  const mine = (await cust('GET', '/api/me/orders')).body.find((o) => o.id === envio.id);
  assert.equal(mine.courier_name, 'Juan');
  assert.equal('courier_phone' in mine, false);

  const externa = (await set(envio.id, 'externa')).body;
  assert.equal(externa.courier_id, null);
  assert.equal(externa.courier_external, 1);

  const ninguno = (await set(envio.id, null)).body;
  assert.equal(ninguno.courier_id, null);
  assert.equal(ninguno.courier_external, 0);

  await admin('POST', `${A}/orders/${envio.id}/cancel`, {});
  assert.equal((await set(envio.id, c.id)).status, 400, 'ya cancelada');
});

test('la baja de un cadete libera sus reservas abiertas y conserva las entregadas', async (t) => {
  const { admin, reserve } = await setup(t);
  const c = (await admin('POST', `${A}/couriers`, { name: 'Juan', phone: '3815550000' })).body;
  const abierta = (await reserve({ delivery: 'envio', address: 'Laprida 100' })).body;
  const entregada = (await reserve({ delivery: 'envio' })).body;
  for (const o of [abierta, entregada]) await admin('PUT', `${A}/orders/${o.id}/courier`, { courier_id: c.id });
  await admin('POST', `${A}/orders/${entregada.id}/deliver`, {});

  assert.equal((await admin('DELETE', `${A}/couriers/${c.id}`)).body.unassigned, 1);
  const find = async (status, id) => (await admin('GET', `${A}/orders?status=${status}`)).body.orders.find((o) => o.id === id);
  assert.equal((await find('pendiente', abierta.id)).courier_id, null);
  const vieja = await find('entregada', entregada.id);
  assert.equal(vieja.courier_id, c.id);
  assert.equal(vieja.courier_name, 'Juan', 'sigue mostrando quién la llevó');
  assert.equal((await admin('PUT', `${A}/orders/${abierta.id}/courier`, { courier_id: c.id })).status, 400, 'no se asigna un cadete dado de baja');
});
