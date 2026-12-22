import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { abrirDB } from '../../web/js/db.js';
import { crearStore } from '../../web/js/store.js';
import { dividir, unir, huella, contar } from '../../web/js/nube-partes.js';

const R = { formato: 'registroHIS', version: 2, exportado: 'x', config: { ups: 'Medicina' },
  kv: { ultimoRespaldo: '2026-01-01', dosisAprobada: 'si' },
  pacientes: [{ id: 'p2' }, { id: 'p1' }],
  atenciones: [{ id: 'a1', anio: 2026, mes: 12 }, { id: 'a2', anio: 2026, mes: 3 }, { id: 'a3', anio: '2026', mes: '3' }, { id: 'a4' }, { id: 'a5', anio: 'x', mes: 99 }] };

test('divide por meses y saca ultimoRespaldo', () => {
  const p = dividir(R);
  assert.deepEqual(Object.keys(p).sort(), ['a-0000-00.bin', 'a-2026-03.bin', 'a-2026-12.bin', 'g.bin', 'p.bin']);
  assert.deepEqual(p['a-2026-03.bin'].atenciones.map((a) => a.id), ['a2', 'a3']);
  assert.deepEqual(p['a-0000-00.bin'].atenciones.map((a) => a.id), ['a4', 'a5']);
  assert.deepEqual(p['g.bin'], { config: { ups: 'Medicina' }, kv: { dosisAprobada: 'si' } });
});
test('sin datos da solo p.bin y g.bin', () => { assert.deepEqual(Object.keys(dividir({ pacientes: [], atenciones: [] })).sort(), ['g.bin', 'p.bin']); });
test('dividir no modifica el respaldo y tolera campos ausentes', () => {
  const copia = JSON.parse(JSON.stringify(R));
  dividir(R);
  assert.deepEqual(R, copia);
  const p = dividir({});
  assert.deepEqual(p['p.bin'], { pacientes: [] });
  assert.deepEqual(p['g.bin'], { config: {}, kv: {} });
});
test('unir deshace dividir', () => {
  const u = unir(dividir(R));
  assert.equal(u.formato, 'registroHIS'); assert.equal(u.version, 2);
  assert.deepEqual(u.pacientes.map((x) => x.id).sort(), ['p1', 'p2']);
  assert.deepEqual(u.atenciones.map((x) => x.id).sort(), ['a1', 'a2', 'a3', 'a4', 'a5']);
  assert.deepEqual(u.kv, { dosisAprobada: 'si' });
});
test('unir tolera partes que faltan', () => { const u = unir({ 'p.bin': { pacientes: [{ id: 'p1' }] } }); assert.deepEqual(u.atenciones, []); assert.deepEqual(u.config, {}); });
test('la huella no depende del orden y sí del contenido', async () => {
  const a = await huella({ pacientes: [{ id: 'p1', n: 1, m: 2 }, { id: 'p2' }] });
  assert.equal(a, await huella({ pacientes: [{ id: 'p2' }, { m: 2, n: 1, id: 'p1' }] }));
  assert.notEqual(a, await huella({ pacientes: [{ id: 'p1', n: 1, m: 3 }, { id: 'p2' }] }));
  assert.match(a, /^[0-9a-f]{64}$/);
});
test('contar', () => { const p = dividir(R); assert.equal(contar('p.bin', p['p.bin']), 2); assert.equal(contar('a-2026-03.bin', p['a-2026-03.bin']), 2); assert.equal(contar('g.bin', p['g.bin']), 1); });
test('unir de un respaldo real del store pasa importarRespaldo', async () => {
  const s = await crearStore(await abrirDB(new IDBFactory()));
  await s.pacientes.guardar({ id: 'p1', nombre: 'X' });
  await s.atenciones.guardar({ id: 'a1', pacienteId: 'p1', anio: 2026, mes: 5 });
  const r = await s.exportarRespaldo();
  const u = unir(dividir(r));
  const s2 = await crearStore(await abrirDB(new IDBFactory()));
  await s2.importarRespaldo(u);
  const e = await s2.exportarRespaldo();
  assert.equal(e.pacientes.length, 1);
  assert.deepEqual(e.atenciones.map((a) => a.id), ['a1']);
});
test('huella estable con registros sin id, con id repetido y con undefined', async () => {
  const x = { n: 1 }, y = { n: 2 };
  assert.equal(await huella({ atenciones: [x, y] }), await huella({ atenciones: [y, x] }));
  const d1 = { id: 'a', n: 1 }, d2 = { id: 'a', n: 2 };
  assert.equal(await huella({ pacientes: [d1, d2] }), await huella({ pacientes: [d2, d1] }));
  assert.equal(await huella({ pacientes: [{ id: 'p1', x: undefined }] }), await huella({ pacientes: [{ id: 'p1' }] }));
});
test('dividir con anio/mes raros', () => {
  const raros = [{ mes: 0 }, { mes: 13 }, { mes: -1 }, { mes: 3.5 }, { mes: '3.0' }, { mes: ' 3 ' }].map((m, i) => ({ id: 'r' + i, anio: 2026, ...m }));
  const p = dividir({ atenciones: [...raros, { id: 'b1', anio: 2026, mes: '03' }, { id: 'b2', anio: 2026, mes: 3 }, { id: 'c', anio: 202, mes: 3 }] });
  assert.deepEqual(Object.keys(p).sort(), ['a-0000-00.bin', 'a-2026-03.bin', 'g.bin', 'p.bin']);
  assert.equal(p['a-0000-00.bin'].atenciones.length, 7);
  assert.deepEqual(p['a-2026-03.bin'].atenciones.map((a) => a.id), ['b1', 'b2']);
});

// ---------- historial ----------
const H = [
  { id: 'h2', ts: '2026-12-22T02:51:19.000Z', tipo: 'atencion', accion: 'borro', titulo: 'X' },
  { id: 'h1', ts: '2026-12-22T02:49:41.000Z', tipo: 'atencion', accion: 'creo', titulo: 'X' },
  { id: 'h3', ts: '2027-01-02T10:00:00.000Z', tipo: 'paciente', accion: 'creo', titulo: 'Y' },
];
test('historial: una parte por mes, en orden de hora, y unir lo devuelve', () => {
  const p = dividir({ pacientes: [], atenciones: [], historial: H });
  assert.deepEqual(Object.keys(p).sort(), ['g.bin', 'h-2026-12.bin', 'h-2027-01.bin', 'p.bin']);
  assert.deepEqual(p['h-2026-12.bin'].historial.map((e) => e.id), ['h1', 'h2']);
  assert.equal(contar('h-2026-12.bin', p['h-2026-12.bin']), 2);
  assert.deepEqual(unir(p).historial.map((e) => e.id), ['h1', 'h2', 'h3']);
  assert.deepEqual(unir({}).historial, []);
});
test('historial: la huella de un mes no depende del orden en que llegan las líneas ni de otro mes', async () => {
  const a = dividir({ historial: H }), b = dividir({ historial: [H[1], H[0]] });
  assert.equal(await huella(a['h-2026-12.bin']), await huella(b['h-2026-12.bin']));
  assert.equal(Object.keys(b).includes('h-2027-01.bin'), false);
});
test('historial: sin historial no aparece ninguna parte h- y lo que no es una entrada se descarta', () => {
  assert.deepEqual(Object.keys(dividir({ pacientes: [], atenciones: [] })).sort(), ['g.bin', 'p.bin']);
  assert.deepEqual(Object.keys(dividir({ historial: [null, 'x', 3] })).sort(), ['g.bin', 'p.bin']);
  assert.deepEqual(Object.keys(dividir({ historial: [{ id: 'z' }] })).sort(), ['g.bin', 'h-0000-00.bin', 'p.bin']);
});
