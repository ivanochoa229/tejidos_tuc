import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';

const A = '/api/gestion';

async function setup(t) {
  const { db, client } = await start(t);
  const admin = client();
  await admin.login();
  let p = (await admin('POST', `${A}/products`, { name: 'Lana', price: 1000 })).body;
  p = (await admin('POST', `${A}/products/${p.id}/stock`, { delta: 5, cost: 400 })).body;
  await admin('POST', `${A}/promotions`, { name: '10%', kind: 'percent', value: 10 });
  const cust = client();
  await cust('POST', '/api/auth/register', { email: 'ana@x.com', password: 'secreta123', name: 'Ana', phone: '3815551234' });
  const stock = async () => (await admin('GET', `${A}/products`)).body.find((x) => x.id === p.id).stock;
  return { db, admin, cust, client, p, stock };
}

test('reservar exige login', async (t) => {
  const { client, p } = await setup(t);
  assert.equal((await client()('POST', '/api/me/orders', { items: [{ product_id: p.id, qty: 1 }] })).status, 401);
});

test('reservar descuenta stock; cancelar lo devuelve', async (t) => {
  const { cust, p, stock } = await setup(t);
  const r = await cust('POST', '/api/me/orders', { items: [{ product_id: p.id, qty: 2 }], note: 'paso el sábado' });
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'pendiente');
  assert.equal(r.body.total, 1800);
  assert.equal(r.body.items[0].promo_name, '10%');
  assert.equal(await stock(), 3);

  assert.equal((await cust('GET', '/api/me/orders')).body.length, 1);
  assert.equal((await cust('POST', `/api/me/orders/${r.body.id}/cancel`, {})).body.status, 'cancelada');
  assert.equal(await stock(), 5);
  assert.equal((await cust('POST', `/api/me/orders/${r.body.id}/cancel`, {})).status, 400, 'no se cancela dos veces');
});

test('no se puede reservar más que el stock', async (t) => {
  const { cust, p, stock } = await setup(t);
  // líneas repetidas se suman: 3 + 3 = 6 > 5
  const r = await cust('POST', '/api/me/orders', { items: [{ product_id: p.id, qty: 3 }, { product_id: p.id, qty: 3 }] });
  assert.equal(r.status, 409);
  assert.equal(await stock(), 5, 'no toca el stock si falla');
});

test('un cliente no ve ni cancela reservas ajenas', async (t) => {
  const { cust, client, p } = await setup(t);
  const { body: o } = await cust('POST', '/api/me/orders', { items: [{ product_id: p.id, qty: 1 }] });
  const otro = client();
  await otro('POST', '/api/auth/register', { email: 'otro@x.com', password: 'secreta123', name: 'Otro' });
  assert.equal((await otro('GET', '/api/me/orders')).body.length, 0);
  assert.equal((await otro('POST', `/api/me/orders/${o.id}/cancel`, {})).status, 404);
  assert.equal((await otro('GET', `${A}/orders`)).status, 403);
});

test('admin: lista → entrega crea la venta con el precio reservado, sin doble descuento de stock', async (t) => {
  const { admin, cust, p, stock } = await setup(t);
  const { body: o } = await cust('POST', '/api/me/orders', { items: [{ product_id: p.id, qty: 2 }] });

  // La promo cambia después de reservar: se respeta el precio reservado.
  const promo = (await admin('GET', `${A}/promotions`)).body[0];
  await admin('DELETE', `${A}/promotions/${promo.id}`);

  const pend = (await admin('GET', `${A}/orders?status=pendiente`)).body.orders;
  assert.equal(pend.length, 1);
  assert.equal(pend[0].customer_phone, '3815551234');
  assert.deepEqual((await admin('GET', `${A}/orders/counts`)).body, { pendiente: 1 });

  assert.equal((await admin('POST', `${A}/orders/${o.id}/ready`, {})).body.status, 'lista');
  const done = (await admin('POST', `${A}/orders/${o.id}/deliver`, { payment_method: 'transferencia' })).body;
  assert.equal(done.status, 'entregada');
  assert.equal(await stock(), 3, 'el stock se descontó una sola vez');

  const sale = (await admin('GET', `${A}/sales/${done.sale_id}`)).body;
  assert.equal(sale.total, 1800);
  assert.equal(sale.customer, 'Ana');
  assert.equal(sale.payment_method, 'transferencia');
  assert.equal(sale.items[0].unit_cost, 400);
  assert.equal((await admin('GET', `${A}/report`)).body.profit, 1000); // 1800 - 2*400

  assert.equal((await admin('POST', `${A}/orders/${o.id}/cancel`, {})).status, 400, 'no se cancela una entregada');
});

test('las reservas vencidas devuelven el stock', async (t) => {
  const { db, admin, cust, p, stock } = await setup(t);
  const { body: o } = await cust('POST', '/api/me/orders', { items: [{ product_id: p.id, qty: 4 }] });
  assert.equal(await stock(), 1);
  db.prepare(`UPDATE orders SET expires_at = datetime('now','localtime','-1 minute') WHERE id=?`).run(o.id);

  const mine = (await cust('GET', '/api/me/orders')).body;
  assert.equal(mine[0].status, 'vencida');
  assert.equal(await stock(), 5);
  assert.equal((await admin('POST', `${A}/orders/${o.id}/deliver`, {})).status, 400);
});

test('configuración de días de reserva', async (t) => {
  const { admin, cust, p } = await setup(t);
  assert.equal((await admin('GET', `${A}/settings`)).body.reserva_dias, 3);
  assert.equal((await admin('PUT', `${A}/settings`, { reserva_dias: 0 })).status, 400);
  await admin('PUT', `${A}/settings`, { reserva_dias: 7 });
  const { body: o } = await cust('POST', '/api/me/orders', { items: [{ product_id: p.id, qty: 1 }] });
  const days = (new Date(o.expires_at.replace(' ', 'T')) - new Date(o.created_at.replace(' ', 'T'))) / 86400000;
  assert.equal(Math.round(days), 7);
});

test('límite de reservas abiertas por cliente', async (t) => {
  const { admin, cust, p } = await setup(t);
  await admin('POST', `${A}/products/${p.id}/stock`, { kind: 'ajuste', delta: 100 });
  for (let i = 0; i < 5; i++) await cust('POST', '/api/me/orders', { items: [{ product_id: p.id, qty: 1 }] });
  assert.equal((await cust('POST', '/api/me/orders', { items: [{ product_id: p.id, qty: 1 }] })).status, 400);
});

test('el costo de envío se suma al total de la venta, no a la ganancia', async (t) => {
  const { admin, cust, p } = await setup(t);
  // Venta directa desde el punto de venta.
  const s = (await admin('POST', `${A}/sales`, { items: [{ product_id: p.id, qty: 1 }], shipping: 500 })).body;
  assert.equal(s.shipping, 500);
  assert.equal(s.total, 900 + 500);
  assert.equal((await admin('POST', `${A}/sales`, { items: [{ product_id: p.id, qty: 1 }], shipping: -1 })).status, 400);

  // Entrega de una reserva con envío.
  const { body: o } = await cust('POST', '/api/me/orders', { items: [{ product_id: p.id, qty: 2 }] });
  const done = (await admin('POST', `${A}/orders/${o.id}/deliver`, { shipping: 700 })).body;
  const sale = (await admin('GET', `${A}/sales/${done.sale_id}`)).body;
  assert.equal(sale.shipping, 700);
  assert.equal(sale.total, 1800 + 700);
  assert.equal(done.shipping, 700, 'la reserva guarda el envío cobrado');

  const rep = (await admin('GET', `${A}/report`)).body;
  assert.equal(rep.shipping, 1200);
  assert.equal(rep.revenue, 900 + 1800 + 1200);
  assert.equal(rep.profit, 2700 - 3 * 400);
});

test('el envío anotado en la reserva se usa al entregarla si no se indica otro', async (t) => {
  const { admin, cust, p } = await setup(t);
  const { body: o } = await cust('POST', '/api/me/orders', { items: [{ product_id: p.id, qty: 1 }] });
  assert.equal((await admin('PUT', `${A}/orders/${o.id}/shipping`, { shipping: -5 })).status, 400);
  assert.equal((await admin('PUT', `${A}/orders/${o.id}/shipping`, { shipping: 600 })).body.shipping, 600);
  const done = (await admin('POST', `${A}/orders/${o.id}/deliver`, {})).body;
  const sale = (await admin('GET', `${A}/sales/${done.sale_id}`)).body;
  assert.equal(sale.shipping, 600);
  assert.equal(sale.total, 900 + 600);
  const mine = (await cust('GET', '/api/me/orders')).body.find((x) => x.id === o.id);
  assert.equal(mine.shipping, 600, 'el cliente ve el envío');
  assert.equal((await admin('PUT', `${A}/orders/${o.id}/shipping`, { shipping: 100 })).status, 400, 'ya entregada');
});

test('el listado de reservas del panel se pagina de a 5', async (t) => {
  const { db, admin, cust, p } = await setup(t);
  const { body: o } = await cust('POST', '/api/me/orders', { items: [{ product_id: p.id, qty: 1 }] });
  // Copias de la misma reserva para no chocar con el máximo de reservas abiertas por cliente.
  for (let i = 0; i < 11; i++) db.prepare('INSERT INTO orders (user_id, expires_at, subtotal, discount, total) SELECT user_id, expires_at, subtotal, discount, total FROM orders WHERE id=?').run(o.id);
  const p1 = (await admin('GET', `${A}/orders?status=pendiente`)).body;
  assert.equal(p1.total, 12);
  assert.equal(p1.pages, 3);
  assert.equal(p1.orders.length, 5);
  const p2 = (await admin('GET', `${A}/orders?status=pendiente&page=3`)).body;
  assert.equal(p2.orders.length, 2);
  assert.equal(p2.orders.at(-1).id, o.id, 'las más viejas al final');
  assert.equal((await admin('GET', `${A}/orders?status=pendiente&page=99`)).body.page, 3, 'una página de más va a la última');
});

test('reserva con envío: usa la dirección del perfil o la indicada, y guarda su propia copia', async (t) => {
  const { admin, cust, p } = await setup(t);
  const reserve = (body) => cust('POST', '/api/me/orders', { items: [{ product_id: p.id, qty: 1 }], ...body });

  const retiro = (await reserve({})).body;
  assert.equal(retiro.delivery, 'retiro', 'por defecto se retira en el local');
  assert.equal(retiro.address, null);
  assert.equal((await reserve({ delivery: 'retiro', address: 'Ignorada 1' })).body.address, null);

  assert.equal((await reserve({ delivery: 'moto' })).status, 400);
  const sinDireccion = await reserve({ delivery: 'envio' });
  assert.equal(sinDireccion.status, 400);
  assert.match(sinDireccion.body.error, /dirección/);

  // Sin dirección en el perfil: la indicada queda guardada en el perfil.
  const primera = (await reserve({ delivery: 'envio', address: ' Laprida 100, Centro ' })).body;
  assert.equal(primera.delivery, 'envio');
  assert.equal(primera.address, 'Laprida 100, Centro');
  assert.equal((await cust('GET', '/api/me/profile')).body.address, 'Laprida 100, Centro');

  // Si no se indica, se usa la del perfil. Otra dirección para un pedido no pisa la del perfil.
  assert.equal((await reserve({ delivery: 'envio' })).body.address, 'Laprida 100, Centro');
  assert.equal((await reserve({ delivery: 'envio', address: 'Casa de mi mamá, Yerba Buena' })).body.address, 'Casa de mi mamá, Yerba Buena');
  assert.equal((await cust('GET', '/api/me/profile')).body.address, 'Laprida 100, Centro');

  // Cambiar la dirección del perfil no cambia la de las reservas ya hechas; el admin la ve.
  await cust('PUT', '/api/me/profile', { address: 'Otra 999' });
  const enPanel = (await admin('GET', `${A}/orders?status=pendiente`)).body.orders.find((o) => o.id === primera.id);
  assert.equal(enPanel.delivery, 'envio');
  assert.equal(enPanel.address, 'Laprida 100, Centro');
  assert.equal((await admin('GET', `${A}/customers`)).body.find((c) => c.email === 'ana@x.com').address, 'Otra 999');
});
