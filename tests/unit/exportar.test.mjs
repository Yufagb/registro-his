import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planExportacion, nombreArchivo } from '../../web/js/exportar.js';

let ts = 0;
const at = (anio, mes, dia) => ({ anio, mes, dia, ts: ++ts, nombre: `P ${anio}-${mes}-${dia}` });
const RECS = [at(2026, 12, 5), at(2026, 12, 1), at(2026, 12, 15), at(2026, 12, 5), at(2026, 11, 25), at(2026, 11, 30), at(2026, 11, 3), at(2026, 9, 9), at(2027, 1, 2)];
const dias = (p) => p.recs.map((r) => r.dia);

test('un día', () => {
  const r = planExportacion({ modo: 'dia', fecha: '2026-12-05' }, RECS);
  assert.equal(r.partes.length, 1);
  assert.deepEqual([r.partes[0].anio, r.partes[0].mes, r.partes[0].etiqueta, r.total], [2026, 12, '05-12-2026', 2]);
  assert.ok(r.partes[0].recs[0].ts < r.partes[0].recs[1].ts, 'mismo día: por orden de registro');
});

test('un mes, ordenado por día', () => {
  const r = planExportacion({ modo: 'mes', mes: '2026-12' }, RECS);
  assert.equal(r.partes[0].etiqueta, 'DICIEMBRE 2026');
  assert.deepEqual(dias(r.partes[0]), [1, 5, 5, 15]);
  assert.equal(r.total, 4);
});

test('rango dentro de un mes incluye los dos extremos', () => {
  const r = planExportacion({ modo: 'rango', desde: '2026-12-01', hasta: '2026-12-05' }, RECS);
  assert.equal(r.partes[0].etiqueta, '01-12-2026 a 05-12-2026');
  assert.deepEqual(dias(r.partes[0]), [1, 5, 5]);
});

test('rango entre dos meses: una parte por mes con su tramo', () => {
  const r = planExportacion({ modo: 'rango', desde: '2026-11-25', hasta: '2026-12-05' }, RECS);
  assert.deepEqual(r.partes.map((p) => p.etiqueta), ['25-11-2026 a 30-11-2026', '01-12-2026 a 05-12-2026']);
  assert.deepEqual(r.partes.map(dias), [[25, 30], [1, 5, 5]]);
  assert.equal(r.total, 5);
});

test('un mes intermedio sin atenciones se salta; un mes entero lleva su nombre', () => {
  const r = planExportacion({ modo: 'rango', desde: '2026-09-09', hasta: '2026-11-30' }, RECS);
  assert.deepEqual(r.partes.map((p) => p.etiqueta), ['09-09-2026 a 30-09-2026', 'NOVIEMBRE 2026']);
});

test('rango de un año al siguiente', () => {
  const r = planExportacion({ modo: 'rango', desde: '2026-12-15', hasta: '2027-01-31' }, RECS);
  assert.deepEqual(r.partes.map((p) => [p.anio, p.mes, p.etiqueta]), [[2026, 12, '15-12-2026 a 31-12-2026'], [2027, 1, 'ENERO 2027']]);
});

test('rango de un solo día usa la etiqueta de día', () => {
  const r = planExportacion({ modo: 'rango', desde: '2026-12-15', hasta: '2026-12-15' }, RECS);
  assert.equal(r.partes[0].etiqueta, '15-12-2026');
});

test('sin atenciones: una sola parte vacía, del primer mes', () => {
  const r = planExportacion({ modo: 'rango', desde: '2026-05-10', hasta: '2026-07-02' }, RECS);
  assert.equal(r.total, 0);
  assert.equal(r.partes.length, 1);
  assert.deepEqual([r.partes[0].anio, r.partes[0].mes, r.partes[0].etiqueta, r.partes[0].recs.length], [2026, 5, '10-05-2026 a 31-05-2026', 0]);
  assert.equal(planExportacion({ modo: 'dia', fecha: '2026-02-02' }, RECS).partes[0].etiqueta, '02-02-2026');
});

test('errores de la selección', () => {
  assert.deepEqual(planExportacion({ modo: 'dia', fecha: '' }, RECS), { error: 'Elige una fecha.' });
  assert.deepEqual(planExportacion({ modo: 'dia', fecha: '2026-02-30' }, RECS), { error: 'Elige una fecha.' });
  assert.deepEqual(planExportacion({ modo: 'mes', mes: '' }, RECS), { error: 'Elige un mes.' });
  assert.deepEqual(planExportacion({ modo: 'rango', desde: '2026-12-01', hasta: '' }, RECS), { error: 'Elige las dos fechas.' });
  assert.deepEqual(planExportacion({ modo: 'rango', desde: '2026-12-05', hasta: '2026-12-01' }, RECS), { error: 'La fecha "desde" es posterior a "hasta".' });
});

test('nombreArchivo', () => {
  assert.equal(nombreArchivo('05-12-2026', 'P.S. DE PRUEBA', 'pdf'), 'HIS 05-12-2026 - P.S. DE PRUEBA.pdf');
  assert.equal(nombreArchivo('DICIEMBRE 2026', '', 'xlsx'), 'HIS DICIEMBRE 2026.xlsx');
});

test('un año mal escrito (0202) no cuelga la ventana: solo se recorren los meses con atenciones', () => {
  const muchas = Array.from({ length: 5000 }, (_, i) => at(2026, 1 + (i % 12), 1 + (i % 28)));
  const t0 = performance.now();
  const r = planExportacion({ modo: 'rango', desde: '0202-12-01', hasta: '2026-12-31' }, muchas);
  const ms = performance.now() - t0;
  assert.equal(r.partes.length, 12);
  assert.equal(r.total, 5000);
  assert.equal(r.partes[0].etiqueta, 'ENERO 2026');
  assert.ok(ms < 300, `tardó ${Math.round(ms)} ms`);
});

// ---------- por turno ----------
const T = (id, dia, turno, mes = 12) => ({ id, anio: 2026, mes, dia, ts: dia, ...(turno === undefined ? {} : { turno }) });

test('turnos: un día con mañana y tarde da un archivo por turno, con el turno en el nombre', () => {
  const p = planExportacion({ modo: 'dia', fecha: '2026-12-21' }, [T('a', 21, 'T'), T('b', 21, 'M'), T('c', 21, 'T'), T('d', 22, 'M')]);
  assert.deepEqual(p.partes.map((x) => [x.etiqueta, x.turno, x.recs.map((r) => r.id).join('')]),
    [['21-12-2026 - Mañana', 'M', 'b'], ['21-12-2026 - Tarde', 'T', 'ac']]);
  assert.equal(p.total, 3);
});

test('turnos: con un solo turno el nombre no cambia y la parte dice cuál es', () => {
  const p = planExportacion({ modo: 'dia', fecha: '2026-12-21' }, [T('a', 21, 'T'), T('b', 21, 'T')]);
  assert.deepEqual(p.partes.map((x) => [x.etiqueta, x.turno]), [['21-12-2026', 'T']]);
});

test('turnos: una atención sin turno (anterior a esta función) usa el turno de los datos generales', () => {
  const recs = [T('a', 21), T('b', 21, ''), T('c', 21, 'T'), T('d', 21, 'X')];
  assert.deepEqual(planExportacion({ modo: 'dia', fecha: '2026-12-21' }, recs).partes.map((x) => [x.turno, x.recs.length]), [['M', 3], ['T', 1]]);
  assert.deepEqual(planExportacion({ modo: 'dia', fecha: '2026-12-21' }, recs, 'T').partes.map((x) => [x.turno, x.recs.length]), [['T', 4]]);
});

test('turnos: un rango entre dos meses da mes por mes y, dentro de cada mes, turno por turno', () => {
  const recs = [T('a', 30, 'M', 11), T('b', 1, 'N'), T('c', 2, 'M'), T('d', 2, 'T')];
  const p = planExportacion({ modo: 'rango', desde: '2026-11-30', hasta: '2026-12-02' }, recs);
  assert.deepEqual(p.partes.map((x) => x.etiqueta),
    ['30-11-2026 - Mañana', '01-12-2026 a 02-12-2026 - Mañana', '01-12-2026 a 02-12-2026 - Tarde', '01-12-2026 a 02-12-2026 - Noche']);
});

test('turnos: sin atenciones, el formato en blanco sale con el turno de los datos generales', () => {
  const p = planExportacion({ modo: 'dia', fecha: '2026-12-21' }, [], 'T');
  assert.deepEqual(p.partes.map((x) => [x.etiqueta, x.turno, x.recs.length]), [['21-12-2026', 'T', 0]]);
});
