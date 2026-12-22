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

test('EXTRAS: los 11 códigos HIS capitados y los 6 del manual de no transmisibles, no capitados', () => {
  const NOCAP = ['I16X', 'N181', 'N182', 'N183', 'N184', 'N185'];
  assert.deepEqual(EXTRAS.map((e) => e[0]).sort(), [
    'E6690', 'E6691', 'E6692', 'E6693', 'I16X', 'N181', 'N182', 'N183', 'N184', 'N185', 'U262',
    'Z3491', 'Z3492', 'Z3493', 'Z3591', 'Z3592', 'Z3593',
  ]);
  for (const e of EXTRAS) { assert.equal(e[2], NOCAP.includes(e[0]) ? 0 : 1); assert.ok(e[1].length > 3); }
  assert.equal(cat.codeStatus('N183', []), 'nocap');
  assert.equal(cat.get('N181').d, 'ENFERMEDAD RENAL CRONICA, ETAPA 1');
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

test('EXTRAS_PROC: telemedicina, emergencia y heridas salen en el buscador y valen con cualquier diagnóstico', async () => {
  const { EXTRAS_PROC } = await import('../../web/js/codigos.js');
  assert.deepEqual(EXTRAS_PROC.map((e) => e[0]), [
    '99499.01', '99499.02', '99499.03', '99499.04', '99499.05', '99499.06',
    '99499.07', '99499.08', '99499.09', '99499.10', '99499.11', '99499.12',
    '99285.01', '99284.01', '99283', '99282', '99281', '97597', '15849',
    '82043', '83036', '92133', '92225', '92226', '92235', '92250', '93000', '93005', '93010', '99214.07', 'C0009', 'C0010', 'C0012']);
  assert.equal(cat.get('83036').d, 'Dosaje de hemoglobina glucosilada (HbA1c)');
  assert.equal(cat.codeStatus('99214.07', ['E119']), 'proc');
  assert.ok(cat.buscar('electrocardiograma').length >= 3);
  assert.equal(cat.get('C0009').kind, 'CPMS');
  assert.equal(cat.get('99285.01').d, 'Prioridad I');
  assert.equal(cat.get('99284.01').d, 'Prioridad II');
  assert.equal(cat.get('99283').d, 'Prioridad III (moderada severidad)');
  assert.equal(cat.get('99281').d, 'Prioridad IV');
  assert.deepEqual(cat.buscar('prioridad').map((x) => x.c).sort(), ['99281', '99282', '99283', '99284.01', '99285.01']);
  assert.deepEqual(cat.get('99282'), { c: '99282', d: 'Prioridad III (baja severidad)', kind: 'CPMS' });
  assert.equal(cat.codeStatus('97597', ['S019']), 'proc');
  assert.ok(cat.buscar('retiro de puntos').some((x) => x.c === '15849'));
  assert.ok(cat.buscar('curacion').some((x) => x.c === '97597'));
  assert.deepEqual(cat.get('99499.08'), { c: '99499.08', d: 'Teleorientación síncrona', kind: 'CPMS' });
  assert.equal(cat.get('99499.10').d, 'Telemonitoreo');
  assert.equal(cat.codeStatus('99499.01', ['R51X']), 'proc');
  assert.equal(cat.codeStatus('99499.11', []), 'proc');
  assert.equal(cat.buscar('99499').length, 12);
  assert.equal(cat.buscar('99499')[0].c, '99499.01');
  assert.ok(cat.buscar('telemonitoreo').some((x) => x.c === '99499.10'));
  assert.ok(cat.buscar('teleorientacion').some((x) => x.c === '99499.09'), 'se encuentra sin tilde');
});

test('EXTRAS_PROC no pisa un procedimiento que ya trae el catálogo', () => {
  const c2 = crearCatalogo([], [{ label: 'G', m: [['Z001', 'Z001']], procs: [['11111', 'ORIGINAL']] }], [], [['11111', 'OTRA'], ['22222', 'Nueva']]);
  assert.equal(c2.get('11111').d, 'ORIGINAL');
  assert.equal(c2.codeStatus('11111', ['A000']), 'procWarn', 'el del catálogo sigue con su regla');
  assert.equal(c2.codeStatus('22222', ['A000']), 'proc');
});
