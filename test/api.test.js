import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';

test('flujo completo: producto, promo, venta, stock y anulación', async (t) => {
  const { client } = await start(t);
  const call = client();
  await call.login();
  const A = '/api/gestion';

  const cat = (await call('POST', `${A}/categories`, { name: 'Hilos' })).body;
  const p = (await call('POST', `${A}/products`, { name: 'Hilo rojo', category_id: cat.id, cost: 500, price: 1000, stock: 10, min_stock: 3 })).body;
  assert.equal(p.category, 'Hilos');

  await call('POST', `${A}/promotions`, { name: '3x2 hilos', kind: 'nxm', buy_qty: 3, pay_qty: 2, scope: 'category', target_id: cat.id });

  const q = await call('POST', `${A}/sales/quote`, { items: [{ product_id: p.id, qty: 3 }] });
  assert.equal(q.body.total, 2000);
  assert.equal(q.body.items[0].promo_name, '3x2 hilos');
  assert.equal((await call('GET', `${A}/products`)).body[0].stock, 10, 'cotizar no toca el stock');

  const sale = (await call('POST', `${A}/sales`, { items: [{ product_id: p.id, qty: 3 }], payment_method: 'tarjeta' })).body;
  assert.equal(sale.total, 2000);
  assert.equal((await call('GET', `${A}/products`)).body[0].stock, 7);

  const rep = (await call('GET', `${A}/report`)).body;
  assert.equal(rep.sales, 1);
  assert.equal(rep.revenue, 2000);
  assert.equal(rep.profit, 500); // 3*1000 - 1000 desc - 3*500
  assert.equal(rep.byPayment[0].payment_method, 'tarjeta');

  assert.equal((await call('POST', `${A}/sales/${sale.id}/void`, {})).status, 200);
  assert.equal((await call('GET', `${A}/products`)).body[0].stock, 10, 'anular devuelve el stock');
  assert.equal((await call('POST', `${A}/sales/${sale.id}/void`, {})).status, 400);
  assert.equal((await call('GET', `${A}/report`)).body.sales, 0);
});

test('validaciones', async (t) => {
  const { client } = await start(t);
  const call = client();
  await call.login();
  const A = '/api/gestion';
  assert.equal((await call('POST', `${A}/products`, { name: '', price: 1 })).status, 400);
  assert.equal((await call('POST', `${A}/products`, { name: 'x', price: -5 })).status, 400);
  assert.equal((await call('POST', `${A}/products`, { name: 'a', price: 1, unit: 'litro' })).status, 400);
  assert.equal((await call('POST', `${A}/promotions`, { name: 'x', kind: 'percent', value: 150 })).status, 400);
  assert.equal((await call('POST', `${A}/promotions`, { name: 'x', kind: 'nxm', buy_qty: 2, pay_qty: 2 })).status, 400);
  assert.equal((await call('POST', `${A}/sales`, { items: [] })).status, 400);
  assert.equal((await call('POST', `${A}/sales`, { items: [{ product_id: 999, qty: 1 }] })).status, 404);
  assert.equal((await call('GET', '/api/nada')).status, 404);
  // Coma decimal, como la escribe el teclado del celular en español.
  const kg = (await call('POST', `${A}/products`, { name: 'Hilo', price: 100, unit: 'kg', stock: '1,5', min_stock: '0,5' })).body;
  assert.equal(kg.stock, 1.5);
  assert.equal(kg.min_stock, 0.5);
  assert.equal((await call('POST', `${A}/products`, { name: 'y', price: 1, stock: '1,5,2' })).status, 400);
});
