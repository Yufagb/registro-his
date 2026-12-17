import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calcularDosis, hashTabla } from '../../web/js/dosis.js';

const meds = JSON.parse(readFileSync(new URL('../fixtures/dosis_v2.json', import.meta.url), 'utf8'));
const med = (n) => {
  const m = meds.find((x) => x.nombre.startsWith(n));
  assert.ok(m, 'no existe ' + n);
  return m;
};
const r1 = (a) => a.map((v) => Math.round(v * 10) / 10);

test('Paracetamol jarabe 14 kg 36 m', () => {
  const r = calcularDosis(med('Paracetamol jarabe'), { kg: 14, meses: 36 });
  assert.equal(r.estado, 'ok');
  assert.deepEqual(r.mg, [140, 210]);
  assert.deepEqual(r1(r.ml), [5.8, 8.8]);
  assert.equal(r.tomasDia, 4);
  assert.equal(Math.round(r.volumenTotal), 146);
  assert.equal(r.envases, 3);
});

test('Clorfenamina jarabe aplica tope', () => {
  const r = calcularDosis(med('Clorfenamina jarabe'), { kg: 14, meses: 36 });
  assert.deepEqual(r.mg, [1, 1]);
  assert.deepEqual(r1(r.ml), [2.5, 2.5]);
  assert.ok(r.avisos.includes('tope 1 mg/toma'));
});

test('Ibuprofeno < 6 meses no usar', () => {
  const r = calcularDosis(med('Ibuprofeno'), { kg: 4, meses: 1 });
  assert.equal(r.estado, 'no_usar');
  assert.ok(r.motivo.includes('6 meses'));
});

test('Metamizol < 5 kg no usar', () => {
  const r = calcularDosis(med('Metamizol'), { kg: 4.5, meses: 4 });
  assert.equal(r.estado, 'no_usar');
  assert.ok(r.motivo.includes('5 kg'));
});

test('Amikacina ampollas', () => {
  const r = calcularDosis(med('Amikacina'), { kg: 14, meses: 36 });
  assert.equal(r.ampollasPorDosis, 3);
  assert.equal(r.envases, 21);
  assert.ok(r.avisos.includes('usar presentación más concentrada'));
});

test('Salbutamol 4 kg', () => {
  const r = calcularDosis(med('Salbutamol'), { kg: 4, meses: 1 });
  assert.deepEqual(r.mg, [2.5, 2.5]);
  assert.deepEqual(r1(r.ml), [0.5, 0.5]);
  assert.equal(r.volumenTotal, null);
});

test('Prednisona 20 kg', () => {
  assert.deepEqual(calcularDosis(med('Prednisona'), { kg: 20, meses: 72 }).mg, [20, 40]);
});

test('Hierro gotas con indicación', () => {
  const r = calcularDosis(med('Hierro gotas'), { kg: 10, meses: 12, indicacion: 'prevencion' });
  assert.deepEqual(r.mg, [20, 20]);
});

test('Loratadina fija, Polietilenglicol sin_ml', () => {
  assert.equal(calcularDosis(med('Loratadina'), { kg: 14, meses: 36 }).estado, 'fija');
  assert.equal(calcularDosis(med('Polietilenglicol'), { kg: 14, meses: 36 }).estado, 'sin_ml');
});

test('peso inválido', () => {
  for (const kg of [0, 9500, NaN]) {
    for (const m of meds) {
      assert.equal(calcularDosis(m, { kg, meses: 36 }).estado, 'peso_invalido');
    }
  }
});

test('edad inválida', () => {
  for (const meses of [undefined, NaN, -1]) {
    assert.equal(calcularDosis(med('Ibuprofeno'), { kg: 10, meses }).estado, 'edad_invalida');
  }
});

test('indicación desconocida avisa', () => {
  const r = calcularDosis(med('Hierro gotas'), { kg: 10, meses: 12, indicacion: 'xyz' });
  assert.equal(r.estado, 'ok');
  assert.ok(r.avisos.includes('indicación desconocida: xyz'));
});

test('hashTabla estable y sensible', async () => {
  const a = await hashTabla(meds);
  assert.equal(a, await hashTabla(meds));
  assert.match(a, /^[0-9a-f]{64}$/);
  const c = structuredClone(meds);
  c[0].dosis_max = (c[0].dosis_max ?? 0) + 1;
  assert.notEqual(a, await hashTabla(c));
});
