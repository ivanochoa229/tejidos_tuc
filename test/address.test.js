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

  const o = (await cust('POST', '/api/me/orders', { items: [{ product_id: p.id, qty: 1 }], delivery: 'envio', address: SHARED })).body;
  assert.equal(o.address, SHARED, 'se guarda tal cual, con el enlace');
  assert.equal((await cust('GET', '/api/me/profile')).body.address, SHARED);
});
