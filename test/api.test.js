import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';

test('flujo completo: producto, promo, venta, stock y anulación', async (t) => {
  const { client } = await start(t);
  const call = client();
  await call.login();
  const A = '/api/gestion';

  const cat = (await call('POST', `${A}/categories`, { name: 'Hilos' })).body;
  let p = (await call('POST', `${A}/products`, { name: 'Hilo rojo', category_id: cat.id, price: 1000, min_stock: 3 })).body;
  assert.equal(p.category, 'Hilos');
  assert.equal(p.stock, 0);
  p = (await call('POST', `${A}/products/${p.id}/stock`, { delta: 10, cost: 500 })).body;
  assert.equal(p.stock, 10);
  assert.equal(p.cost, 500);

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
  assert.equal(rep.products, 2000);
  assert.equal(rep.cost, 1500);
  assert.equal(rep.no_cost, 0);
  assert.deepEqual(rep.top.map((x) => [x.revenue, x.cost]), [[2000, 1500]]);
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
  const kg = (await call('POST', `${A}/products`, { name: 'Hilo', price: 100, unit: 'kg', min_stock: '0,5' })).body;
  assert.equal(kg.min_stock, 0.5);
  assert.equal((await call('POST', `${A}/products/${kg.id}/stock`, { delta: '1,5', cost: 100 })).body.stock, 1.5);
  assert.equal((await call('POST', `${A}/products/${kg.id}/stock`, { delta: '1,5,2', cost: 100 })).status, 400);
});

test('el listado de ventas se pagina', async (t) => {
  const { client } = await start(t);
  const call = client();
  await call.login();
  const A = '/api/gestion';
  const p = (await call('POST', `${A}/products`, { name: 'Botón', price: 100 })).body;
  await call('POST', `${A}/products/${p.id}/stock`, { delta: 100, cost: 50 });
  for (let i = 0; i < 23; i++) await call('POST', `${A}/sales`, { items: [{ product_id: p.id, qty: 1 }] });

  const first = (await call('GET', `${A}/sales`)).body;
  assert.equal(first.total, 23);
  assert.equal(first.pages, 2);
  assert.equal(first.sales.length, 20);
  assert.ok(first.sales[0].id > first.sales[19].id, 'las más nuevas primero');
  const second = (await call('GET', `${A}/sales?page=2`)).body;
  assert.equal(second.sales.length, 3);
  assert.equal((await call('GET', `${A}/sales?page=99`)).body.page, 2, 'una página de más va a la última');
  assert.equal((await call('GET', `${A}/sales?from=2000-01-01&to=2000-01-02`)).body.total, 0);
  const small = (await call('GET', `${A}/sales?size=8&page=3`)).body;
  assert.equal(small.pages, 3);
  assert.equal(small.sales.length, 7);
  assert.equal((await call('GET', `${A}/sales?size=1000`)).body.sales.length, 23, 'máximo 50 por página');
});

test('resumen: costo de lo vendido, sin contar el envío, y productos sin costo cargado', async (t) => {
  const { client } = await start(t);
  const call = client();
  await call.login();
  const A = '/api/gestion';
  const lana = (await call('POST', `${A}/products`, { name: 'Lana', price: 1000 })).body;
  await call('POST', `${A}/products/${lana.id}/stock`, { delta: 10, cost: 600 });
  const boton = (await call('POST', `${A}/products`, { name: 'Botón', price: 200 })).body;
  await call('POST', `${A}/products/${boton.id}/stock`, { kind: 'ajuste', delta: 10 }); // sin costo

  await call('POST', `${A}/sales`, { items: [{ product_id: lana.id, qty: 2 }, { product_id: boton.id, qty: 1 }], shipping: 500 });
  const rep = (await call('GET', `${A}/report`)).body;
  assert.equal(rep.revenue, 2700, 'incluye el envío');
  assert.equal(rep.products, 2200, 'sin el envío');
  assert.equal(rep.cost, 1200);
  assert.equal(rep.profit, 1000);
  assert.equal(rep.no_cost, 1);
});
