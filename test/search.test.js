import test from 'node:test';
import assert from 'node:assert/strict';
import { matcher } from '../public/lib.js';

const find = (q, names) => names.filter(matcher(q));
const NAMES = ['Hilo rojo', 'Algodón peinado', 'Lana merino azul', 'Botón nácar', 'Ñandú de peluche'];

test('sin búsqueda aparecen todos', () => {
  assert.deepEqual(find('', NAMES), NAMES);
  assert.deepEqual(find('   ', NAMES), NAMES);
});

test('no distingue mayúsculas ni acentos, en ningún sentido', () => {
  assert.deepEqual(find('algodon', NAMES), ['Algodón peinado']);
  assert.deepEqual(find('ALGODÓN', NAMES), ['Algodón peinado']);
  assert.deepEqual(find('boton nacar', NAMES), ['Botón nácar']);
  assert.deepEqual(find('nandu', NAMES), ['Ñandú de peluche'], 'la ñ también se iguala a n');
});

test('las palabras pueden ir en cualquier orden y todas tienen que estar', () => {
  assert.deepEqual(find('rojo hilo', NAMES), ['Hilo rojo']);
  assert.deepEqual(find('  azul   lana ', NAMES), ['Lana merino azul']);
  assert.deepEqual(find('lana rojo', NAMES), [], 'no alcanza con una sola palabra');
  assert.deepEqual(find('mer', NAMES), ['Lana merino azul'], 'sirven las palabras a medio escribir');
});
