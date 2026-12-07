import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';

const A = '/api/gestion';

async function setup(t, product = { name: 'Lana', price: 1000 }) {
  const { db, client } = await start(t);
  const admin = client();
  await admin.login();
  const p = (await admin('POST', `${A}/products`, product)).body;
  const moves = async () => (await admin('GET', `${A}/products/${p.id}/stock`)).body.movements;
  return { db, admin, client, p, moves };
}

test('el producto no edita stock ni costo; se cargan con ingresos y queda el último costo', async (t) => {
  const { admin, p, moves } = await setup(t);
  assert.equal(p.stock, 0);
  assert.equal(p.cost, 0);

  await admin('POST', `${A}/products/${p.id}/stock`, { delta: 10, cost: 400, note: 'Proveedor A' });
  const after = (await admin('POST', `${A}/products/${p.id}/stock`, { delta: 5, cost: 450 })).body;
  assert.equal(after.stock, 15);
  assert.equal(after.cost, 450, 'se toma el último costo');

  const edited = (await admin('PUT', `${A}/products/${p.id}`, { name: 'Lana merino', price: 1200, cost: 1, stock: 999 })).body;
  assert.equal(edited.name, 'Lana merino');
  assert.equal(edited.stock, 15, 'editar no toca el stock');
  assert.equal(edited.cost, 450, 'editar no toca el costo');

  const m = await moves();
  assert.deepEqual(m.map((x) => [x.kind, x.qty, x.unit_cost, x.stock_after]), [['ingreso', 5, 450, 15], ['ingreso', 10, 400, 10]]);
  assert.equal(m[1].note, 'Proveedor A');
});

test('validaciones del ingreso y del ajuste', async (t) => {
  const { admin, p } = await setup(t);
  const post = (b) => admin('POST', `${A}/products/${p.id}/stock`, b);
  assert.equal((await post({ delta: 5 })).status, 400, 'el ingreso exige costo');
  assert.equal((await post({ delta: -5, cost: 100 })).status, 400, 'el ingreso es positivo');
  assert.equal((await post({ delta: 0, kind: 'ajuste' })).status, 400);
  assert.equal((await post({ delta: 1, kind: 'robo' })).status, 400);
  assert.equal((await post({ delta: 1, cost: 1, unit: 'kg' })).status, 400, 'unidad no compatible');
  assert.equal((await admin('POST', `${A}/products/999/stock`, { delta: 1, cost: 1 })).status, 404);

  await post({ delta: 10, cost: 100 });
  const r = (await post({ kind: 'ajuste', delta: -2, cost: 1, note: 'Rotura' })).body;
  assert.equal(r.stock, 8);
  assert.equal(r.cost, 100, 'el ajuste no cambia el costo');
});

test('ingreso en otra unidad: se convierten cantidad y costo a la del producto', async (t) => {
  const { admin, p, moves } = await setup(t, { name: 'Lana', unit: 'g', price: 10 });
  // 2 kg a $3000 el kg -> 2000 g a $3 el g.
  const r = (await admin('POST', `${A}/products/${p.id}/stock`, { delta: 2, unit: 'kg', cost: 300000 })).body;
  assert.equal(r.stock, 2000);
  assert.equal(r.cost, 300);
  assert.equal((await moves())[0].unit, 'g');
});

test('ventas, anulaciones y reservas quedan en el historial', async (t) => {
  const { admin, client, p, moves } = await setup(t);
  await admin('POST', `${A}/products/${p.id}/stock`, { delta: 10, cost: 400 });
  const sale = (await admin('POST', `${A}/sales`, { items: [{ product_id: p.id, qty: 3 }] })).body;
  assert.equal(sale.items[0].unit_cost, 400);
  await admin('POST', `${A}/sales/${sale.id}/void`, {});

  const cust = client();
  await cust('POST', '/api/auth/register', { email: 'ana@x.com', password: 'secreta123', name: 'Ana', phone: '3815551234' });
  const order = (await cust('POST', '/api/me/orders', { items: [{ product_id: p.id, qty: 2 }] })).body;
  await cust('POST', `/api/me/orders/${order.id}/cancel`, {});

  const m = await moves();
  assert.deepEqual(m.map((x) => [x.kind, x.qty, x.stock_after]), [
    ['reserva_cancelada', 2, 10], ['reserva', -2, 8], ['anulacion', 3, 10], ['venta', -3, 7], ['ingreso', 10, 10],
  ]);
  assert.equal(m[3].sale_id, sale.id);
  assert.equal(m[1].order_id, order.id);
});

test('el historial se pagina', async (t) => {
  const { admin, p } = await setup(t);
  for (let i = 0; i < 25; i++) await admin('POST', `${A}/products/${p.id}/stock`, { kind: 'ajuste', delta: 1 });
  const r = (await admin('GET', `${A}/products/${p.id}/stock?page=2`)).body;
  assert.equal(r.total, 25);
  assert.equal(r.pages, 2);
  assert.equal(r.movements.length, 5);
  assert.equal(r.movements.at(-1).stock_after, 1);
});
