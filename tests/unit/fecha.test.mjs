import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isoDe, fechaDeISO } from '../../web/js/fecha.js';

const AÑO = new Date().getFullYear();

test('isoDe: solo fechas que existen', () => {
  assert.equal(isoDe(2024, 2, 29), '2024-02-29');
  assert.equal(isoDe(2026, 2, 29), '');
  assert.equal(isoDe(2026, 2, 31), '');
  assert.equal(isoDe(2026, 4, 31), '');
  assert.equal(isoDe(2026, 13, 1), '');
  assert.equal(isoDe(2026, 0, 1), '');
  assert.equal(isoDe(2026, 1, 0), '');
  assert.equal(isoDe(2026, 12, 31), '2026-12-31');
});

test('isoDe: año entre 1900 y el año actual + 1', () => {
  assert.equal(isoDe(1899, 12, 31), '');
  assert.equal(isoDe(1900, 1, 1), '1900-01-01');
  assert.equal(isoDe(AÑO + 1, 1, 1), `${AÑO + 1}-01-01`);
  assert.equal(isoDe(AÑO + 2, 1, 1), '');
  assert.equal(isoDe(2000.5, 1, 1), '');
});

test('fechaDeISO: estricta, sin desbordes', () => {
  assert.equal(fechaDeISO('2026-02-28').toISOString(), '2026-02-28T00:00:00.000Z');
  for (const malo of ['2026-02-31', '2026-13-45', '2026-00-10', '1850-01-01', `${AÑO + 2}-01-01`, '2026-2-3', '2026-02-28x', '', null, undefined, 20260228]) {
    assert.equal(fechaDeISO(malo), null, String(malo));
  }
});
