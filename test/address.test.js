import test from 'node:test';
import assert from 'node:assert/strict';
import { splitAddress, addressText, mapsLink } from '../public/lib.js';
import { start } from './helpers.js';

const SHARED = 'Pasaje Hugo Ginel 1418, T4000 San Miguel de Tucumán, Tucumán\nhttps://maps.app.goo.gl/AbC123xyz';

test('separa la dirección del enlace copiado de Google Maps', () => {
  assert.deepEqual(splitAddress(SHARED),
    { text: 'Pasaje Hugo Ginel 1418, T4000 San Miguel de Tucumán, Tucumán', url: 'https://maps.app.goo.gl/AbC123xyz' });
  assert.deepEqual(splitAddress('https://maps.app.goo.gl/AbC123xyz'), { text: '', url: 'https://maps.app.goo.gl/AbC123xyz' });
  assert.equal(splitAddress('https://www.google.com/maps/place/-26.83,-65.21').url, 'https://www.google.com/maps/place/-26.83,-65.21');
  assert.equal(splitAddress('https://maps.google.com.ar/?q=-26.83,-65.21').url, 'https://maps.google.com.ar/?q=-26.83,-65.21');
  // Pin marcado a mano: Maps pone "Marcador colocado" en lugar de la dirección.
  assert.deepEqual(splitAddress('Marcador colocado https://maps.app.goo.gl/AbC123xyz'), { text: '', url: 'https://maps.app.goo.gl/AbC123xyz' });
  // Con una referencia escrita después de pegar.
  assert.equal(splitAddress(`${SHARED} - portón verde`).text, 'Pasaje Hugo Ginel 1418, T4000 San Miguel de Tucumán, Tucumán - portón verde');
});

test('solo toma enlaces de Google Maps', () => {
  assert.deepEqual(splitAddress('Laprida 100 https://otro-sitio.com/maps'), { text: 'Laprida 100 https://otro-sitio.com/maps', url: null });
  assert.equal(splitAddress('https://google.com.evil.com/maps').url, null);
  assert.deepEqual(splitAddress('Laprida 100, Centro'), { text: 'Laprida 100, Centro', url: null });
});

test('texto para mostrar y enlace al mapa', () => {
  assert.equal(addressText(SHARED), 'Pasaje Hugo Ginel 1418, T4000 San Miguel de Tucumán, Tucumán');
  assert.equal(addressText('https://maps.app.goo.gl/AbC123xyz'), 'Ubicación en Google Maps');
  assert.equal(mapsLink(SHARED), 'https://maps.app.goo.gl/AbC123xyz');
  assert.equal(mapsLink('Laprida 100, Centro'), 'https://www.google.com/maps/search/?api=1&query=Laprida%20100%2C%20Centro');
});

test('se puede reservar con la ubicación pegada de Google Maps', async (t) => {
  const { client } = await start(t);
  const admin = client();
  await admin.login();
  const p = (await admin('POST', '/api/gestion/products', { name: 'Lana', price: 1000 })).body;
  await admin('POST', `/api/gestion/products/${p.id}/stock`, { delta: 5, cost: 400 });
  const cust = client();
  await cust('POST', '/api/auth/register', { email: 'ana@x.com', password: 'secreta123', name: 'Ana' });

  const reserve = (address) => cust('POST', '/api/me/orders', { items: [{ product_id: p.id, qty: 1 }], delivery: 'envio', address });

  // Solo el enlace (ubicación actual o pin): trae coordenadas, no la calle. No alcanza para el envío.
  const soloLink = await reserve('https://maps.app.goo.gl/FReWe6rVZZ936Adm7');
  assert.equal(soloLink.status, 400);
  assert.match(soloLink.body.error, /calle y el número/);
  assert.equal((await reserve('Marcador colocado https://maps.app.goo.gl/FReWe6rVZZ936Adm7')).status, 400);
  assert.equal((await cust('GET', '/api/me/profile')).body.address, null, 'no se guarda en el perfil si falla');

  // El enlace más la calle escrita a mano sí.
  const conCalle = 'https://maps.app.goo.gl/FReWe6rVZZ936Adm7 Laprida 100, timbre B';
  assert.equal((await reserve(conCalle)).body.address, conCalle);

  const o = (await reserve(SHARED)).body;
  assert.equal(o.address, SHARED, 'se guarda tal cual, con el enlace');
  assert.equal((await cust('GET', '/api/me/profile')).body.address, conCalle, 'el perfil guarda la primera');

  // En el perfil es opcional: ahí se acepta solo el enlace.
  assert.equal((await cust('PUT', '/api/me/profile', { address: 'https://maps.app.goo.gl/FReWe6rVZZ936Adm7' })).status, 200);
  // Pero para reservar con la del perfil hace falta la calle.
  assert.equal((await cust('POST', '/api/me/orders', { items: [{ product_id: p.id, qty: 1 }], delivery: 'envio' })).status, 400);
});

test('el cliente cambia la dirección de una reserva con envío que todavía no se entregó', async (t) => {
  const { client } = await start(t);
  const admin = client();
  await admin.login();
  const p = (await admin('POST', '/api/gestion/products', { name: 'Lana', price: 1000 })).body;
  await admin('POST', `/api/gestion/products/${p.id}/stock`, { delta: 5, cost: 400 });
  const cust = client();
  await cust('POST', '/api/auth/register', { email: 'ana@x.com', password: 'secreta123', name: 'Ana' });
  const reserve = (body) => cust('POST', '/api/me/orders', { items: [{ product_id: p.id, qty: 1 }], ...body });
  const envio = (await reserve({ delivery: 'envio', address: 'Pasaje Hugo Ginel 1418' })).body;
  const retiro = (await reserve({})).body;
  const put = (id, address, c = cust) => c('PUT', `/api/me/orders/${id}/address`, { address });

  const r = await put(envio.id, 'https://maps.app.goo.gl/EaWeDZ4Fj7zzrqk68\nCalle Ciudad de Madrid 26');
  assert.equal(r.status, 200);
  assert.equal(r.body.address, 'https://maps.app.goo.gl/EaWeDZ4Fj7zzrqk68\nCalle Ciudad de Madrid 26');
  assert.equal((await cust('GET', '/api/me/profile')).body.address, 'Pasaje Hugo Ginel 1418', 'no toca el perfil');
  // El admin ve la dirección nueva.
  const enPanel = (await admin('GET', '/api/gestion/orders?status=pendiente')).body.orders.find((o) => o.id === envio.id);
  assert.match(enPanel.address, /Ciudad de Madrid 26/);

  assert.equal((await put(envio.id, '')).status, 400);
  assert.equal((await put(envio.id, 'https://maps.app.goo.gl/EaWeDZ4Fj7zzrqk68')).status, 400, 'solo el enlace no alcanza');
  assert.equal((await put(retiro.id, 'Laprida 100')).status, 400, 'la de retiro no tiene dirección');

  const otro = client();
  await otro('POST', '/api/auth/register', { email: 'otro@x.com', password: 'secreta123', name: 'Otro' });
  assert.equal((await put(envio.id, 'Laprida 100', otro)).status, 404, 'no se cambia la de otro');

  await admin('POST', `/api/gestion/orders/${envio.id}/deliver`, { payment_method: 'efectivo' });
  assert.equal((await put(envio.id, 'Laprida 100')).status, 400, 'ya entregada');
});
