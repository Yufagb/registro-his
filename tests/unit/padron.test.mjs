import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import {
  normalizarNombre, esErrataDeNombre, parsearHojasHC, nuevoPaciente, fusionarPadron,
} from '../../web/js/padron.js';

// xlsx.mini.min.js es un script global (var XLSX), no un módulo: se evalúa en un contexto aparte.
const ctx = { Buffer, console };
ctx.self = ctx;
vm.createContext(ctx);
vm.runInContext(readFileSync('web/lib/xlsx.mini.min.js', 'utf8'), ctx);
const XLSX = ctx.XLSX;

const AHORA = '2026-12-09T10:00:00.000Z';

// Lee el xlsx falso y arma las hojas como lo hará la app.
function leerFixture(cellDates) {
  const wb = XLSX.read(readFileSync('tests/fixtures/hc_falso.xlsx'), { type: 'buffer', cellDates });
  return wb.SheetNames.map((nombre) => ({
    nombre,
    filas: XLSX.utils.sheet_to_json(wb.Sheets[nombre], { header: 1, raw: true }),
  }));
}
const fila = (o = {}) => ({ hc: '', nombre: '', dni: '', fnac: '', ff: '', cp: '', obs: '', ...o });
const porNombre = (filas, n) => filas.find((f) => f.nombre === n);

test('normalizarNombre: mayúsculas, sin tildes, espacios simples', () => {
  assert.equal(normalizarNombre('  José  Ñañez-Pérez, Jr. '), 'JOSE NANEZ PEREZ JR');
});

test('parseo: ficha familiar, sector y orden', () => {
  const f = parsearHojasHC(leerFixture(true));
  const m = porNombre(f, 'Zulema Inventada Perez');
  assert.equal(m.ff, 'A-1');
  assert.equal(m.cp, 'Alfa');
  assert.equal(m.hc, '1001');
  assert.equal(m.dni, '90000001');
  assert.equal(m.fnac, '1990-03-15');
  assert.equal(m.obs, 'Barrio Alto'); // UBICACIÓN va a obs
  assert.equal(porNombre(f, 'Carla Rios Paz').cp, 'Beta');
  assert.equal(porNombre(f, 'Carla Rios Paz').ff, 'B-2');
});

test('parseo: encabezado con texto extra toma solo A-7', () => {
  const f = parsearHojasHC(leerFixture(true));
  assert.equal(porNombre(f, 'Ana Soto Vega').ff, 'A-7');
  assert.equal(porNombre(f, 'Pedro Luna Diaz').ff, 'A-7');
});

test('parseo: Sin dato y 7 dígitos', () => {
  const f = parsearHojasHC(leerFixture(true));
  assert.equal(porNombre(f, 'Rosa Mamani Cruz').dni, '');
  assert.equal(porNombre(f, 'Luis Condori Ramos').dni, '');
  const ana = porNombre(f, 'Ana Soto Vega');
  assert.equal(ana.dni, '');
  assert.ok(ana.obs.includes('DNI dudoso: 1234567'));
});

test('parseo: paréntesis a obs y Tipo Título', () => {
  const f = parsearHojasHC(leerFixture(true));
  const j = porNombre(f, 'Juan Torres');
  assert.ok(j);
  assert.ok(j.obs.includes('papa'));
  assert.ok(porNombre(f, 'Rosa Mamani Cruz')); // ya venía en Tipo Título
});

test('parseo: fecha serie Excel, Date y sin HC', () => {
  const sinFechas = parsearHojasHC(leerFixture(false));
  const conFechas = parsearHojasHC(leerFixture(true));
  for (const f of [sinFechas, conFechas]) {
    assert.equal(porNombre(f, 'Pedro Luna Diaz').fnac, '2023-03-15');
    assert.equal(porNombre(f, 'Zulema Inventada Perez').fnac, '1990-03-15');
    assert.equal(porNombre(f, 'Sin Hc Gomez Rios').hc, '');
    assert.equal(porNombre(f, 'Luis Condori Ramos').fnac, '');
  }
  const d = parsearHojasHC([{ nombre: 'X', filas: [['HC'], [], ['A-1'], [5, 'Ab Cd', 12345678, new Date(2000, 0, 31), 1]] }]);
  assert.equal(d[0].fnac, '2000-01-31');
});

test('parseo: todos los campos son string', () => {
  for (const f of parsearHojasHC(leerFixture(true))) {
    for (const k of ['hc', 'nombre', 'dni', 'fnac', 'ff', 'cp', 'obs']) assert.equal(typeof f[k], 'string');
  }
});

test('nuevoPaciente: valores por defecto', () => {
  const p = nuevoPaciente({ nombre: 'Ana Ruiz', dni: '12345678' }, AHORA);
  assert.match(p.id, /^[0-9a-f-]{36}$/);
  assert.equal(p.editadoEnApp, false);
  assert.equal(p.origen, 'padron');
  assert.equal(p.creado, AHORA);
  assert.equal(p.actualizado, AHORA);
  assert.equal(p.sexo, '');
  assert.equal(p.hc, '');
  assert.notEqual(nuevoPaciente({}, AHORA).id, p.id);
});

test('fusión: mismo DNI y nombre compatible actualiza, no duplica', () => {
  const ex = nuevoPaciente({ nombre: 'Zulema Inventada Perez', dni: '90000001', hc: '' }, '2026-01-01T00:00:00Z');
  const r = fusionarPadron([ex], [fila({ nombre: 'Zulema Inventada', dni: '90000001', hc: '77', ff: 'A-1', cp: 'Alfa' })], AHORA);
  assert.equal(r.pacientes.length, 1);
  assert.equal(r.actualizados, 1);
  assert.equal(r.nuevos, 0);
  assert.equal(r.pacientes[0].id, ex.id);
  assert.equal(r.pacientes[0].hc, '77');
  assert.equal(r.pacientes[0].ff, 'A-1');
  assert.equal(r.pacientes[0].actualizado, AHORA);
});

test('fusión: mismo DNI con nombres sin 2 palabras en común queda aparte y ambiguo', () => {
  const ex = nuevoPaciente({ nombre: 'Zulema Inventada Perez', dni: '90000001' }, AHORA);
  const f = fila({ nombre: 'Carla Rios Paz', dni: '90000001' });
  const r = fusionarPadron([ex], [f], AHORA);
  assert.equal(r.pacientes.length, 2);
  assert.equal(r.nuevos, 1);
  assert.equal(r.actualizados, 0);
  assert.equal(r.diferencias.length, 1);
  assert.equal(r.diferencias[0].motivo, 'ambiguo');
  assert.equal(r.pacientes.find((p) => p.id === ex.id).nombre, 'Zulema Inventada Perez');
});

test('fusión: dos filas del padrón con el mismo DNI y nombres distintos no se mezclan', () => {
  const filas = parsearHojasHC(leerFixture(true)).filter((x) => x.dni === '90000001');
  assert.equal(filas.length, 2);
  const r = fusionarPadron([], filas, AHORA);
  assert.equal(r.pacientes.length, 2);
  assert.equal(r.nuevos, 2);
  assert.ok(r.diferencias.some((d) => d.motivo === 'ambiguo'));
});

test('fusión: misma HC y nombre compatible, sin DNI', () => {
  const ex = nuevoPaciente({ nombre: 'Zulema Inventada Perez', hc: '1001' }, AHORA);
  const r = fusionarPadron([ex], [fila({ nombre: 'Zulema Inventada', hc: '1001', fnac: '1990-03-15' })], AHORA);
  assert.equal(r.actualizados, 1);
  assert.equal(r.nuevos, 0);
  assert.equal(r.pacientes[0].fnac, '1990-03-15');
});

test('fusión: mismo nombre normalizado y misma fnac', () => {
  const ex = nuevoPaciente({ nombre: 'Zulema Inventada Pérez', fnac: '1990-03-15' }, AHORA);
  const r = fusionarPadron([ex], [fila({ nombre: 'Zulema Inventada Perez', fnac: '1990-03-15', hc: '2002' })], AHORA);
  assert.equal(r.actualizados, 1);
  assert.equal(r.nuevos, 0);
  assert.equal(r.pacientes[0].hc, '2002');
});

test('fusión: mismo nombre pero distinta fnac es otra persona', () => {
  const ex = nuevoPaciente({ nombre: 'Zulema Inventada Perez', fnac: '1990-03-15' }, AHORA);
  const r = fusionarPadron([ex], [fila({ nombre: 'Zulema Inventada Perez', fnac: '1999-01-01' })], AHORA);
  assert.equal(r.pacientes.length, 2);
  assert.equal(r.nuevos, 1);
});

test('fusión: paciente editado en la app no se cambia', () => {
  const ex = { ...nuevoPaciente({ nombre: 'Zulema Inventada Perez', dni: '90000001', telefono: '999' }, AHORA), editadoEnApp: true };
  const r = fusionarPadron([ex], [fila({ nombre: 'Zulema Inventada Perez', dni: '90000001', hc: '55' })], AHORA);
  assert.equal(r.pacientes.length, 1);
  assert.equal(r.pacientes[0].hc, '');
  assert.equal(r.pacientes[0].telefono, '999');
  assert.equal(r.actualizados, 0);
  assert.equal(r.diferencias.length, 1);
  assert.equal(r.diferencias[0].motivo, 'editado_en_app');
  assert.equal(r.diferencias[0].pacienteId, ex.id);
});

test('fusión: editado en app con fila idéntica no genera diferencia', () => {
  const ex = { ...nuevoPaciente({ nombre: 'Zulema Inventada Perez', dni: '90000001' }, AHORA), editadoEnApp: true };
  const r = fusionarPadron([ex], [fila({ nombre: 'Zulema Inventada Perez', dni: '90000001' })], AHORA);
  assert.equal(r.diferencias.length, 0);
});

test('fusión: paciente sin DNI al que la app le puso DNI se actualiza, no se duplica', () => {
  const ex = { ...nuevoPaciente({ nombre: 'Rosa Mamani Cruz', hc: '1003' }, AHORA), dni: '90000009', editadoEnApp: false };
  const r = fusionarPadron([ex], [fila({ nombre: 'Rosa Mamani Cruz', dni: '90000009', hc: '1003', cp: 'Alfa' })], AHORA);
  assert.equal(r.actualizados, 1);
  assert.equal(r.nuevos, 0);
  assert.equal(r.pacientes.length, 1);
  assert.equal(r.pacientes[0].id, ex.id);
});

test('fusión: nunca borra pacientes que no están en el padrón', () => {
  const a = nuevoPaciente({ nombre: 'Solo En App', origen: 'app' }, AHORA);
  const r = fusionarPadron([a], [fila({ nombre: 'Otra Persona Mas', dni: '90000003' })], AHORA);
  assert.equal(r.pacientes.length, 2);
  assert.ok(r.pacientes.some((p) => p.id === a.id));
});

test('fusión: dos candidatos no crea paciente, solo diferencia; reimportar tampoco crea', () => {
  const a = nuevoPaciente({ nombre: 'Zulema Inventada Perez', hc: '1001' }, AHORA);
  const b = nuevoPaciente({ nombre: 'Zulema Inventada Perez', hc: '1001' }, AHORA);
  const filas = [fila({ nombre: 'Zulema Inventada Perez', hc: '1001' })];
  const r = fusionarPadron([a, b], filas, AHORA);
  assert.equal(r.pacientes.length, 2);
  assert.equal(r.nuevos, 0);
  assert.equal(r.diferencias.length, 1);
  assert.equal(r.diferencias[0].motivo, 'ambiguo');
  assert.equal(r.diferencias[0].pacienteId, null);
  const r2 = fusionarPadron(r.pacientes, filas, AHORA);
  assert.equal(r2.pacientes.length, 2);
  assert.equal(r2.nuevos, 0);
});

test('fusión: mismo DNI con otro nombre se crea aparte y reimportar no vuelve a crear', () => {
  const ex = nuevoPaciente({ nombre: 'Zulema Inventada Perez', dni: '90000001' }, AHORA);
  const filas = [fila({ nombre: 'Carla Rios Paz', dni: '90000001' })];
  const r1 = fusionarPadron([ex], filas, AHORA);
  assert.equal(r1.nuevos, 1);
  const r2 = fusionarPadron(r1.pacientes, filas, AHORA);
  assert.equal(r2.nuevos, 0);
  assert.equal(r2.pacientes.length, 2);
});

test('fusión: paciente editado con otro DNI sigue emparejando por HC y no se duplica', () => {
  const ex = { ...nuevoPaciente({ nombre: 'Zulema Inventada Perez', dni: '90000099', hc: '1001' }, AHORA), editadoEnApp: true };
  const r = fusionarPadron([ex], [fila({ nombre: 'Zulema Inventada Perez', dni: '90000001', hc: '1001' })], AHORA);
  assert.equal(r.pacientes.length, 1);
  assert.equal(r.nuevos, 0);
  assert.equal(r.pacientes[0].dni, '90000099');
  assert.equal(r.diferencias.length, 1);
  assert.equal(r.diferencias[0].motivo, 'editado_en_app');
});

test('fusión: nombre del padrón más corto no pisa el nombre completo', () => {
  const ex = nuevoPaciente({ nombre: 'Zulema Inventada Perez', hc: '1001' }, AHORA);
  const r = fusionarPadron([ex], [fila({ nombre: 'Zulema Inventada', hc: '1001', cp: 'Alfa' })], AHORA);
  assert.equal(r.pacientes[0].nombre, 'Zulema Inventada Perez');
  assert.equal(r.pacientes[0].cp, 'Alfa');
});

test('parseo: fecha dd/mm/aaaa en texto se lee; texto raro va a obs', () => {
  const h = [{ nombre: 'X', filas: [['HC'], ['A-1'],
    [1, 'Ana Ruiz', 12345678, '15/03/1990', 1],
    [2, 'Eva Diaz', 12345679, 'no se', 1]] }];
  const f = parsearHojasHC(h);
  assert.equal(f[0].fnac, '1990-03-15');
  assert.equal(f[1].fnac, '');
  assert.ok(f[1].obs.includes('Fecha no reconocida: no se'));
});

test('fusión: reimportar el mismo padrón es idempotente', () => {
  const filas = parsearHojasHC(leerFixture(true));
  const r1 = fusionarPadron([], filas, AHORA);
  const r2 = fusionarPadron(r1.pacientes, filas, AHORA);
  assert.equal(r2.pacientes.length, r1.pacientes.length);
  assert.equal(r2.nuevos, 0);
});

test('esErrataDeNombre: solo faltas de ortografía del mismo nombre', () => {
  assert.equal(esErrataDeNombre('Prueba Uno, Anna', 'Prueba Uno, Ana'), true, 'una letra');
  assert.equal(esErrataDeNombre('QUISPE MAMANÍ, JUAN', 'Quispe Mamani, Juan'), true, 'tildes y mayúsculas');
  assert.equal(esErrataDeNombre('Quispe Mamani, Rosa', 'Quispe Mamani, Juan'), false, 'hermano: otro nombre de pila');
  assert.equal(esErrataDeNombre('Quispe Mamani, Juan Carlos', 'Quispe Mamani, Juan'), false, 'segundo nombre agregado');
  assert.equal(esErrataDeNombre('Quispe, Juan', 'Quispe Mamani, Juan'), false, 'palabra de menos');
  assert.equal(esErrataDeNombre('', 'Quispe Mamani, Juan'), false);
});

test('parseo: fecha imposible o fuera de rango queda vacía y su texto pasa a observaciones', () => {
  const h = [{ nombre: 'X', filas: [['HC'], ['A-1'],
    [1, 'Ana Ruiz', 12345678, '31/02/1990', 1],
    [2, 'Eva Diaz', 12345679, '2026-13-45', 1],
    [3, 'Ida Paz', 12345670, '15/03/1850', 1],
    [4, 'Ugo Sol', 12345671, new Date(1850, 0, 1), 1],
    [5, 'Ola Mar', 12345672, '29/02/2024', 1]] }];
  const f = parsearHojasHC(h);
  assert.deepEqual(f.map((x) => x.fnac), ['', '', '', '', '2024-02-29']);
  assert.ok(f[0].obs.includes('Fecha no reconocida: 31/02/1990'));
  assert.ok(f[1].obs.includes('Fecha no reconocida: 2026-13-45'));
  assert.ok(f[2].obs.includes('Fecha no reconocida: 15/03/1850'));
  assert.ok(f[3].obs.includes('Fecha no reconocida: 01/01/1850'));
  assert.equal(f[4].obs, '');
});
