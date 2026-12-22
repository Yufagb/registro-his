import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diferencias, entradaRegistro, textoDe, cambiosTexto, mesDe, ordenarYFiltrar, unirHistorial, valorTexto, fechaHora } from '../../web/js/historial.js';

const AT = { id: 'a1', nombre: 'Prueba Uno, Ana', dni: '11111111', dia: 22, mes: 12, anio: 2026, edad: '30', dx: [{ cod: 'J00X', tipo: 'D' }], actualizado: 'x', ts: 1 };
const M = { ts: '2026-12-22T02:51:19.000Z', id: 'h1' };

test('diferencias: solo los campos que cambian, sin sellos de tiempo ni vacíos equivalentes', () => {
  assert.deepEqual(diferencias(AT, { ...AT, actualizado: 'y', ts: 2 }), []);
  assert.deepEqual(diferencias({ ...AT, hc: '' }, { ...AT, hc: undefined }), []);
  assert.deepEqual(diferencias({ ...AT, edad: 30 }, { ...AT, edad: '30' }), []);
  assert.deepEqual(diferencias(AT, { ...AT, dni: '22222222', dia: 23 }), [
    { campo: 'dia', antes: 22, despues: 23 }, { campo: 'dni', antes: '11111111', despues: '22222222' }]);
  assert.deepEqual(diferencias(AT, { ...AT, dx: [{ cod: 'J00X', tipo: 'D' }, { cod: '99401', tipo: 'D', lab1: '1' }] }).map((c) => c.campo), ['dx']);
});

test('entradaRegistro: creación, edición, borrado y nada cuando no cambia', () => {
  assert.deepEqual(entradaRegistro('atencion', null, AT, M),
    { id: 'h1', ts: M.ts, tipo: 'atencion', accion: 'creo', refId: 'a1', titulo: 'Prueba Uno, Ana · atención del 22/12/2026' });
  assert.equal(entradaRegistro('atencion', AT, { ...AT, actualizado: 'z' }, M), null);
  const ed = entradaRegistro('atencion', AT, { ...AT, dni: '22222222' }, M);
  assert.equal(ed.accion, 'edito');
  assert.deepEqual(ed.cambios, [{ campo: 'dni', antes: '11111111', despues: '22222222' }]);
  const b = entradaRegistro('atencion', AT, null, M);
  assert.equal(b.accion, 'borro');
  assert.deepEqual(b.antes, AT, 'guarda la atención completa para poder restaurarla');
  assert.equal(entradaRegistro('paciente', null, { id: 'p1', nombre: 'Prueba Dos, Luis' }, M).titulo, 'Prueba Dos, Luis');
  assert.equal(entradaRegistro('paciente', null, null, M), null);
});

test('textoDe y cambiosTexto: frases que se entienden', () => {
  assert.equal(textoDe(entradaRegistro('atencion', AT, null, M)), 'Se borró la atención de Prueba Uno, Ana · atención del 22/12/2026.');
  assert.equal(textoDe(entradaRegistro('atencion', null, AT, M)), 'Se registró la atención de Prueba Uno, Ana · atención del 22/12/2026.');
  assert.equal(textoDe({ tipo: 'paciente', accion: 'edito', titulo: 'Prueba Dos, Luis' }), 'Se editó el paciente Prueba Dos, Luis.');
  assert.equal(textoDe({ tipo: 'atencion', accion: 'restauro', titulo: 'X' }), 'Se restauró la atención de X.');

  assert.equal(textoDe({ tipo: 'operacion', accion: 'nube', datos: { pacientes: 3, atenciones: 1 } }), 'Se recuperó de la nube una copia con 3 pacientes y 1 atención.');
  assert.equal(textoDe({ tipo: 'operacion', accion: 'copia', datos: { motivo: 'antes de borrar una atención', pacientes: 2, atenciones: 5 } }),
    'Se restauró la copia interna "antes de borrar una atención": 2 pacientes y 5 atenciones.');
  const ed = entradaRegistro('atencion', AT, { ...AT, dni: '', dx: [{ cod: 'J00X', tipo: 'D' }, { cod: '99401', tipo: 'D', lab1: '1' }] }, M);
  assert.deepEqual(cambiosTexto(ed), ['DNI: 11111111 → (vacío)', 'Diagnósticos: J00X (D) → J00X (D), 99401 (D) lab 1']);
  assert.equal(valorTexto('fin', 2), '2');
});

test('mesDe: por la fecha universal de la entrada', () => {
  assert.equal(mesDe({ ts: '2026-12-22T02:51:19.000Z' }), '2026-12');
  assert.equal(mesDe({ ts: '2027-01-01T00:00:00.000Z' }), '2027-01');
  assert.equal(mesDe({ ts: 'nada' }), '0000-00');
  assert.equal(mesDe(null), '0000-00');
});

test('ordenarYFiltrar: lo más reciente arriba y búsqueda sin tildes', () => {
  const l = [
    { id: '1', ts: '2026-12-01T10:00:00.000Z', tipo: 'paciente', accion: 'creo', titulo: 'Núñez, José' },
    { id: '2', ts: '2026-12-03T10:00:00.000Z', tipo: 'atencion', accion: 'borro', titulo: 'Prueba Uno, Ana · atención del 22/12/2026' },
    { id: '3', ts: '2026-12-02T10:00:00.000Z', tipo: 'atencion', accion: 'edito', titulo: 'Otro', cambios: [{ campo: 'dni', antes: '1', despues: '77777777' }] },
    null,
  ];
  assert.deepEqual(ordenarYFiltrar(l).map((e) => e.id), ['2', '3', '1']);
  assert.deepEqual(ordenarYFiltrar(l, 'nunez').map((e) => e.id), ['1']);
  assert.deepEqual(ordenarYFiltrar(l, 'borro ana').map((e) => e.id), ['2']);
  assert.deepEqual(ordenarYFiltrar(l, '77777777').map((e) => e.id), ['3'], 'busca también en los cambios');
  assert.deepEqual(ordenarYFiltrar(l, 'zzz'), []);
  assert.deepEqual(ordenarYFiltrar(null), []);
});

test('unirHistorial: une por id sin duplicar ni aceptar basura', () => {
  const a = [{ id: '1', x: 'local' }], b = [{ id: '1', x: 'otra' }, { id: '2' }, { sin: 'id' }, null, 'texto'];
  assert.deepEqual(unirHistorial(a, b), [{ id: '1', x: 'local' }, { id: '2' }]);
  assert.deepEqual(unirHistorial(null, undefined), []);
});

test('fechaHora: en formato de 12 horas', () => {
  const d = new Date(2026, 11, 21, 21, 51);
  assert.equal(fechaHora(d.toISOString()), '21/12/2026 9:51 p. m.');
  assert.equal(fechaHora(new Date(2026, 0, 5, 0, 7).toISOString()), '05/01/2026 12:07 a. m.');
  assert.equal(fechaHora('nada'), '');
});

// ---------- hallazgos de la revisión ----------
test('una línea dañada no rompe la lista: los cambios que no son objetos se ignoran', () => {
  const rota = { id: 'x', ts: '2026-12-01T00:00:00.000Z', tipo: 'atencion', accion: 'edito', titulo: 'X', cambios: [null, 'texto', { campo: 'dni', antes: '1', despues: '2' }] };
  assert.deepEqual(cambiosTexto(rota), ['DNI: 1 → 2']);
  assert.deepEqual(ordenarYFiltrar([rota], 'dni').map((e) => e.id), ['x']);
});
test('el turno tiene nombre legible y un solo paciente del padrón va en singular', () => {
  assert.deepEqual(cambiosTexto({ cambios: [{ campo: 'turno', antes: '', despues: 'T' }] }), ['Turno: (vacío) → T']);
  assert.equal(textoDe({ tipo: 'operacion', accion: 'padron', datos: { pacientes: 1 } }), 'Se cargó 1 paciente del padrón.');
  assert.equal(textoDe({ tipo: 'operacion', accion: 'padron', datos: { pacientes: 3 } }), 'Se cargaron 3 pacientes del padrón.');
});
