import test from 'node:test';
import assert from 'node:assert/strict';
import { presign, createR2 } from '../src/r2.js';

// Ejemplo oficial de AWS: "Authenticating Requests: Using Query Parameters (AWS Signature Version 4)".
test('firma SigV4 coincide con el ejemplo de la documentación de AWS', () => {
  const url = presign({
    method: 'GET',
    host: 'examplebucket.s3.amazonaws.com',
    path: '/test.txt',
    region: 'us-east-1',
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    expires: 86400,
    date: new Date('2013-05-24T00:00:00Z'),
  });
  assert.equal(new URL(url).searchParams.get('X-Amz-Signature'),
    'aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
  assert.match(url, /X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request/);
});

test('cliente R2: requiere configuración completa y firma subida con tipo y tamaño', () => {
  assert.equal(createR2({}), null);
  const r2 = createR2({
    R2_ACCOUNT_ID: 'acc', R2_ACCESS_KEY_ID: 'id', R2_SECRET_ACCESS_KEY: 'secret',
    R2_BUCKET: 'fotos', R2_PUBLIC_URL: 'https://img.ejemplo.com/',
  });
  assert.equal(r2.publicUrl('products/1-a.webp'), 'https://img.ejemplo.com/products/1-a.webp');
  const u = new URL(r2.uploadUrl('products/1-a.webp', 'image/webp', 1234));
  assert.equal(u.host, 'acc.r2.cloudflarestorage.com');
  assert.equal(u.pathname, '/fotos/products/1-a.webp');
  assert.equal(u.searchParams.get('X-Amz-SignedHeaders'), 'content-length;content-type;host');
  assert.match(u.searchParams.get('X-Amz-Credential'), /\/auto\/s3\/aws4_request$/);
});
