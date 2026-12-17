import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { EXTRAS, crearCatalogo } from '../../web/js/codigos.js';

// cie10.js y cpms.js son scripts globales (window.CIE10 / window.REGLA89): se evalúan en un contexto aparte.
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(readFileSync('web/lib/cie10.js', 'utf8'), sandbox);
vm.runInContext(readFileSync('web/lib/cpms.js', 'utf8'), sandbox);
const { CIE10, REGLA89 } = sandbox.window;
const cat = crearCatalogo(CIE10, REGLA89);

test('EXTRAS: los 11 códigos HIS, todos capitados', () => {
  assert.deepEqual(EXTRAS.map((e) => e[0]).sort(), [
    'E6690', 'E6691', 'E6692', 'E6693', 'U262',
    'Z3491', 'Z3492', 'Z3493', 'Z3591', 'Z3592', 'Z3593',
  ]);
  for (const e of EXTRAS) { assert.equal(e[2], 1); assert.ok(e[1].length > 3); }
});

test('codeStatus: extras HIS y CIE capitados son ok', () => {
  assert.equal(cat.codeStatus('Z3491', []), 'ok');
  assert.equal(cat.codeStatus('E6691', []), 'ok');
  assert.equal(cat.codeStatus('U262', []), 'ok');
  assert.equal(cat.codeStatus('J00X', []), 'ok');
});

test('codeStatus: código desconocido es bad', () => {
  assert.equal(cat.codeStatus('ZZZ9', []), 'bad');
});

test('codeStatus: procedimiento depende del Dx asociado (Regla 89)', () => {
  const g = REGLA89.find((x) => x.m !== 'ALL' && x.procs.length);
  const proc = g.procs[0][0];
  const cie = g.m[0][0];
  const todas = REGLA89.filter((x) => x.procs.some((p) => p[0] === proc));
  if (!todas.some((x) => x.m === 'ALL')) assert.equal(cat.codeStatus(proc, []), 'procWarn');
  assert.equal(cat.codeStatus(proc, [cie]), 'proc');
});

test('suggestFor: Z001 sugiere procedimientos; J00X no (los grupos ALL no se sugieren)', () => {
  assert.deepEqual(cat.suggestFor(['J00X']), []);
  const s = cat.suggestFor(['Z001']);
  assert.ok(s.length > 0);
  assert.ok(s[0].c && s[0].d && s[0].g);
});

test('buscar: prefijo y texto', () => {
  assert.equal(cat.buscar('resfri')[0].c, 'J00X');
  assert.equal(cat.buscar('j00x')[0].c, 'J00X');
  assert.ok(cat.buscar('j0').length <= 50);
  assert.equal(cat.buscar('')?.length ?? 0, 0);
  assert.equal(cat.buscar('Z3491')[0].kind, 'CIE');
});

test('get: códigos CPMS con punto se guardan como texto', () => {
  const it = cat.get('99401.13');
  assert.ok(it);
  assert.equal(it.c, '99401.13');
  assert.equal(it.kind, 'CPMS');
  assert.equal(cat.get('NOEXISTE'), undefined);
});

test('EXTRAS no pisa una entrada existente', () => {
  const c2 = crearCatalogo([['AAA1', 'ORIGINAL', 0]], [], [['AAA1', 'OTRA', 1], ['BBB2', 'NUEVA', 1]]);
  assert.equal(c2.get('AAA1').d, 'ORIGINAL');
  assert.equal(c2.codeStatus('AAA1', []), 'nocap');
  assert.equal(c2.codeStatus('BBB2', []), 'ok');
});
