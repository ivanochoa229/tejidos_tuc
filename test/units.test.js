import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { convert, convertPrice } from '../public/units.js';
import { start } from './helpers.js';

test('equivalencias entre g/kg y cm/m', () => {
  assert.equal(convert(500, 'g', 'kg'), 0.5);
  assert.equal(convert(1.5, 'kg', 'g'), 1500);
  assert.equal(convert(250, 'cm', 'm'), 2.5);
  assert.equal(convert(1.2, 'm', 'cm'), 120);
  assert.equal(convertPrice(500, 'm', 'cm'), 5);
  assert.equal(convert(3, 'u', 'kg'), 3, 'no convertibles quedan igual');
  assert.equal(convertPrice(1000, 'g', 'kg'), 1000000);
});

test('anular una venta devuelve el stock aunque el producto haya pasado de g a kg', async (t) => {
  const { client } = await start(t);
  const call = client();
  await call.login();
  const A = '/api/gestion';
  const p = (await call('POST', `${A}/products`, { name: 'Lana', unit: 'g', price: 10 })).body;
  await call('POST', `${A}/products/${p.id}/stock`, { delta: 1000, cost: 5 });
  const sale = (await call('POST', `${A}/sales`, { items: [{ product_id: p.id, qty: 250 }] })).body;
  assert.equal(sale.items[0].unit, 'g');
  const kg = (await call('PUT', `${A}/products/${p.id}`, { name: 'Lana', unit: 'kg', price: 10000 })).body;
  assert.equal(kg.stock, 0.75, 'el servidor convierte el stock');
  assert.equal(kg.cost, 5000, 'y el costo');
  await call('POST', `${A}/sales/${sale.id}/void`, {});
  assert.equal((await call('GET', `${A}/products`)).body[0].stock, 1);
});
