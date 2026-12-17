import { test } from 'node:test';
import assert from 'node:assert/strict';
import { edadHIS } from '../../web/js/edad.js';

test('5 meses', () => assert.deepEqual(edadHIS('2026-05-26', '2026-10-29'), { edad: 5, unidad: 'M' }));
test('1 año', () => assert.deepEqual(edadHIS('2025-05-26', '2026-10-29'), { edad: 1, unidad: 'A' }));
test('28 días', () => assert.deepEqual(edadHIS('2026-01-31', '2026-02-28'), { edad: 28, unidad: 'D' }));
test('un día antes del cumpleaños', () => assert.deepEqual(edadHIS('2002-04-12', '2026-04-11'), { edad: 23, unidad: 'A' }));
test('el día del cumpleaños', () => assert.deepEqual(edadHIS('2002-04-12', '2026-04-12'), { edad: 24, unidad: 'A' }));
test('falta fecha de nacimiento', () => assert.equal(edadHIS('', '2026-01-01'), null));
test('falta fecha de atención', () => assert.equal(edadHIS('2026-01-01', ''), null));
test('nacimiento posterior a la atención', () => assert.equal(edadHIS('2026-02-01', '2026-01-01'), null));
test('fecha imposible: null, nunca un número', () => {
  assert.equal(edadHIS('2026-02-31', '2026-03-05'), null);
  assert.equal(edadHIS('2020-01-01', '2026-02-30'), null);
  assert.equal(edadHIS('1850-01-01', '2026-01-01'), null);
});
