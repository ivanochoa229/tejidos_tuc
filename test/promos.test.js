import test from 'node:test';
import assert from 'node:assert/strict';
import { priceLines, discountFor } from '../src/promos.js';

const prod = { id: 1, category_id: 10, price: 1000 };
const promo = (o) => ({ id: 1, name: 'P', active: 1, scope: 'all', min_qty: 1, value: 0, buy_qty: 0, pay_qty: 0, ...o });
const price = (promos, qty = 1) => priceLines([{ product: prod, qty }], promos, '2026-06-15')[0];

test('porcentaje', () => assert.equal(price([promo({ kind: 'percent', value: 10 })], 2).discount, 200));
test('monto fijo por unidad', () => assert.equal(price([promo({ kind: 'fixed', value: 150 })], 3).discount, 450));
test('monto fijo nunca supera el precio', () => assert.equal(price([promo({ kind: 'fixed', value: 5000 })], 2).discount, 2000));
test('3x2 con 7 unidades regala 2', () => assert.equal(discountFor(promo({ kind: 'nxm', buy_qty: 3, pay_qty: 2 }), 1000, 7), 2000));
test('3x2 sin llegar a 3 no aplica', () => assert.equal(price([promo({ kind: 'nxm', buy_qty: 3, pay_qty: 2 })], 2).discount, 0));
test('3x2 y monto fijo no aplican a g ni cm; porcentaje sí', () => {
  const of = (unit, p) => priceLines([{ product: { id: 1, category_id: null, price: 10, unit }, qty: 300 }], [promo(p)])[0].discount;
  for (const unit of ['g', 'cm']) {
    assert.equal(of(unit, { kind: 'nxm', buy_qty: 3, pay_qty: 2 }), 0);
    assert.equal(of(unit, { kind: 'fixed', value: 5 }), 0);
    assert.equal(of(unit, { kind: 'percent', value: 10 }), 300);
  }
  for (const unit of ['u', 'm', 'kg']) assert.equal(of(unit, { kind: 'nxm', buy_qty: 3, pay_qty: 2 }), 1000);
});
test('cantidad mínima', () => {
  const p = promo({ kind: 'percent', value: 20, min_qty: 5 });
  assert.equal(price([p], 4).discount, 0);
  assert.equal(price([p], 5).discount, 1000);
});
test('cantidades decimales (metros)', () => assert.equal(price([promo({ kind: 'percent', value: 10 })], 2.5).discount, 250));
test('gana la mejor promo, no se acumulan', () => {
  const r = price([promo({ id: 1, name: 'A', kind: 'percent', value: 10 }), promo({ id: 2, name: 'B', kind: 'percent', value: 25 })]);
  assert.equal(r.discount, 250);
  assert.equal(r.promo_name, 'B');
});
test('respeta alcance por categoría y producto', () => {
  assert.equal(price([promo({ kind: 'percent', value: 10, scope: 'category', target_id: 10 })]).discount, 100);
  assert.equal(price([promo({ kind: 'percent', value: 10, scope: 'category', target_id: 99 })]).discount, 0);
  assert.equal(price([promo({ kind: 'percent', value: 10, scope: 'product', target_id: 1 })]).discount, 100);
  assert.equal(price([promo({ kind: 'percent', value: 10, scope: 'product', target_id: 2 })]).discount, 0);
});
test('respeta vigencia e inactivas', () => {
  const base = { kind: 'percent', value: 10 };
  assert.equal(price([promo({ ...base, ends_on: '2026-06-14' })]).discount, 0);
  assert.equal(price([promo({ ...base, starts_on: '2026-06-16' })]).discount, 0);
  assert.equal(price([promo({ ...base, starts_on: '2026-06-15', ends_on: '2026-06-15' })]).discount, 100);
  assert.equal(price([promo({ ...base, active: 0 })]).discount, 0);
});
