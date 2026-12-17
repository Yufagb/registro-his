import { test } from 'node:test';
import assert from 'node:assert/strict';
import { edadGestacional } from '../../web/js/gestacion.js';

test('12+0, trimestre 1, códigos y FPP', () => {
  const r = edadGestacional('2026-01-01', '2026-03-26');
  assert.equal(r.semanas, 12);
  assert.equal(r.dias, 0);
  assert.equal(r.trimestre, 1);
  assert.deepEqual(r.codigos, { normal: 'Z3491', riesgo: 'Z3591' });
  assert.equal(r.fpp, '2026-10-08');
});
test('14+0 es trimestre 2', () => {
  const r = edadGestacional('2026-01-01', '2026-04-09');
  assert.deepEqual([r.semanas, r.dias, r.trimestre], [14, 0, 2]);
});
test('28+0 es trimestre 3', () => {
  const r = edadGestacional('2026-01-01', '2026-07-16');
  assert.deepEqual([r.semanas, r.dias, r.trimestre], [28, 0, 3]);
});
test('27+6 es trimestre 2', () => {
  const r = edadGestacional('2026-01-01', '2026-07-15');
  assert.deepEqual([r.semanas, r.dias, r.trimestre], [27, 6, 2]);
});
test('sin FUR devuelve null', () => assert.equal(edadGestacional('', '2026-01-01'), null));
test('FUR futura', () => assert.deepEqual(edadGestacional('2026-05-01', '2026-04-01'), { error: 'fur_futura' }));
test('más de 42+0 está fuera de rango', () => assert.deepEqual(edadGestacional('2025-01-01', '2026-01-01'), { error: 'fuera_de_rango' }));
test('42+0 exacto aún es válido', () => {
  const r = edadGestacional('2026-01-01', '2026-10-22');
  assert.deepEqual([r.semanas, r.dias, r.trimestre], [42, 0, 3]);
});
test('42+1 fuera de rango', () => assert.deepEqual(edadGestacional('2026-01-01', '2026-10-23'), { error: 'fuera_de_rango' }));
test('fecha imposible: null, nunca un número', () => {
  assert.equal(edadGestacional('2026-02-31', '2026-04-01'), null);
  assert.equal(edadGestacional('2026-01-01', '2026-13-45'), null);
});
