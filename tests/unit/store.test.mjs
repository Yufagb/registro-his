import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IDBFactory } from 'fake-indexeddb';
import { abrirDB, pedirPersistencia } from '../../web/js/db.js';
import { crearStore } from '../../web/js/store.js';

const v1 = () => JSON.parse(readFileSync(new URL('../fixtures/respaldo_v1.json', import.meta.url), 'utf8'));
async function nuevo() {
  const db = await abrirDB(new IDBFactory());
  return crearStore(db);
}

test('guardar y listar pacientes y atenciones', async () => {
  const s = await nuevo();
  await s.pacientes.guardar({ id: 'p1', nombre: 'X' });
  const p = await s.pacientes.porId('p1');
  assert.equal(p.editadoEnApp, true);
  assert.ok(p.actualizado);
  assert.equal((await s.pacientes.todos()).length, 1);
  await s.atenciones.guardar({ id: 'a1', pacienteId: 'p1' });
  await s.atenciones.guardar({ id: 'a2', pacienteId: 'p2' });
  assert.equal((await s.atenciones.todas()).length, 2);
  assert.equal((await s.atenciones.dePaciente('p1')).length, 1);
  await s.atenciones.borrar('a1');
  assert.equal((await s.atenciones.todas()).length, 1);
});

test('config fusiona con valores genericos', async () => {
  const s = await nuevo();
  const c = await s.config.get();
  assert.equal(c.ups, 'Medicina');
  assert.equal(c.dniResp, '');
  await s.config.set({ estab: 'E' });
  assert.equal((await s.config.get()).estab, 'E');
  assert.equal((await s.config.get()).turno, 'M');
});

test('kv y archivos', async () => {
  const s = await nuevo();
  await s.kv.set('a', 1);
  assert.equal(await s.kv.get('a'), 1);
  assert.equal(await s.kv.get('nada'), undefined);
  await s.archivos.set('m', new Uint8Array([1, 2]));
  assert.deepEqual([...(await s.archivos.get('m'))], [1, 2]);
});

test('importar respaldo v1', async () => {
  const s = await nuevo();
  const r = await s.importarRespaldo(v1());
  assert.deepEqual(r, { pacientes: 4, atenciones: 4, configNoAplicada: [] });
  const ps = await s.pacientes.todos();
  const ids = new Set(ps.map((p) => p.id));
  assert.equal(ps.length, 4);
  assert.ok(ps.every((p) => p.origen === 'respaldo_v1'));
  const as = await s.atenciones.todas();
  assert.equal(as.length, 4);
  assert.ok(as.every((a) => ids.has(a.pacienteId)));
  const cfg = await s.config.get();
  assert.equal(cfg.estab, 'Establecimiento de Prueba');
  assert.equal(cfg.anio, undefined);
  assert.equal(cfg.mes, undefined);
});

test('importar v1 dos veces no duplica', async () => {
  const s = await nuevo();
  await s.importarRespaldo(v1());
  await s.importarRespaldo(v1());
  assert.equal((await s.atenciones.todas()).length, 4);
  assert.equal((await s.pacientes.todos()).length, 4);
});

test('v1 agrupa por DNI y toma datos de la atencion mas reciente', async () => {
  const s = await nuevo();
  const b = v1();
  b.recs.push({ ...b.recs[0], id: 'r5', ts: b.recs[0].ts + 5, hc: '9999', nombre: 'Prueba Uno, Ana M' });
  const r = await s.importarRespaldo(b);
  assert.equal(r.pacientes, 4);
  assert.equal(r.atenciones, 5);
  const p = (await s.pacientes.todos()).find((x) => x.dni === '90000011');
  assert.equal(p.hc, '9999');
});

test('copia() deja solo las 10 ultimas', async () => {
  const s = await nuevo();
  for (let i = 0; i < 12; i++) await s.copia('m' + i);
  const cs = await s.copias();
  assert.equal(cs.length, 10);
  assert.equal(cs[cs.length - 1].motivo, 'm11');
  assert.ok(cs[0].datos.formato === 'registroHIS');
});

test('ida y vuelta exportar/importar', async () => {
  const a = await nuevo();
  await a.importarRespaldo(v1());
  await a.kv.set('x', 5);
  const exp = a.exportarRespaldo ? await a.exportarRespaldo() : null;
  assert.equal(exp.formato, 'registroHIS');
  assert.equal(exp.version, 2);
  const b = await nuevo();
  const r = await b.importarRespaldo(JSON.parse(JSON.stringify(exp)));
  assert.deepEqual(r, { pacientes: 4, atenciones: 4, configNoAplicada: [] });
  assert.equal(await b.kv.get('x'), 5);
  assert.equal((await b.config.get()).estab, 'Establecimiento de Prueba');
});

test('onCambio tras escrituras, no tras lecturas', async () => {
  const s = await nuevo();
  let n = 0;
  s.onCambio(() => n++);
  await s.pacientes.todos();
  await s.config.get();
  assert.equal(n, 0);
  await s.pacientes.guardar({ id: 'p' });
  await s.atenciones.guardar({ id: 'a' });
  await s.atenciones.borrar('a');
  await s.importarRespaldo(v1());
  assert.ok(n >= 4);
});

test('onCambio recibe el almacén y la clave que cambió', async () => {
  const s = await nuevo();
  const vistos = [];
  s.onCambio((almacen, clave) => vistos.push([almacen, clave]));
  await s.kv.set('ultimoRespaldo', 'x');
  await s.config.set({ estab: 'E' });
  await s.pacientes.guardar({ id: 'p' });
  await s.atenciones.guardar({ id: 'a' });
  await s.atenciones.borrar('a');
  assert.deepEqual(vistos.filter(([a]) => a !== 'historial'), [['kv', 'ultimoRespaldo'], ['kv', 'config'], ['pacientes', 'p'], ['atenciones', 'a'], ['atenciones', 'a']]);
  assert.equal(vistos.filter(([a]) => a === 'historial').length, 3, 'cada cambio de datos deja su línea');
});

test('importar formato desconocido falla', async () => {
  const s = await nuevo();
  await assert.rejects(() => s.importarRespaldo({ foo: 1 }));
});

test('pedirPersistencia', async () => {
  assert.equal(await pedirPersistencia({ storage: { persist: async () => false } }), 'negada');
  assert.equal(await pedirPersistencia({ storage: { persist: async () => true } }), 'concedida');
  assert.equal(await pedirPersistencia({}), 'no_soportado');
});

test('v2 malformado: lanza y no escribe nada', async () => {
  const s = await nuevo();
  await s.importarRespaldo(v1());
  const antes = await s.exportarRespaldo();
  const malo = JSON.parse(JSON.stringify(antes));
  malo.pacientes.push({ id: 'pnuevo', nombre: 'Z' });
  malo.atenciones.push({ pacienteId: 'pnuevo' }); // sin id
  await assert.rejects(() => s.importarRespaldo(malo), /respaldo inválido/);
  const despues = await s.exportarRespaldo();
  assert.equal(despues.pacientes.length, 4);
  assert.equal(despues.atenciones.length, 4);
  assert.equal((await s.copias()).length, 1); // solo la del primer import
  await assert.rejects(() => s.importarRespaldo({ recs: 'x' }), /respaldo inválido/);
  await assert.rejects(() => s.importarRespaldo({ formato: 'registroHIS', version: 2, pacientes: [], atenciones: [], config: [] }), /respaldo inválido/);
});

test('importar no pisa datos locales mas nuevos; si el respaldo es mas nuevo, reemplaza', async () => {
  const s = await nuevo();
  await s.importarRespaldo(v1());
  const local = (await s.atenciones.todas()).find((a) => a.id === 'r1');
  await s.atenciones.guardar({ ...local, peso: '99', actualizado: '2030-01-01T00:00:00.000Z' });
  await s.importarRespaldo(v1());
  assert.equal((await s.atenciones.todas()).find((a) => a.id === 'r1').peso, '99');
  const b = v1();
  b.recs[1].peso = '21'; b.recs[1].ts += 1000;
  await s.importarRespaldo(b);
  assert.equal((await s.atenciones.todas()).find((a) => a.id === 'r2').peso, '21');
  // paciente editado en la app gana al respaldo
  const p = (await s.pacientes.todos()).find((x) => x.dni === '90000022');
  await s.pacientes.guardar({ ...p, nombre: 'Editado' });
  await s.importarRespaldo(v1());
  assert.equal((await s.pacientes.porId(p.id)).nombre, 'Editado');
});

test('config importada solo llena campos aun por defecto; queda copia previa', async () => {
  const s = await nuevo();
  await s.config.set({ estab: 'Local' });
  await s.importarRespaldo(v1());
  const c = await s.config.get();
  assert.equal(c.estab, 'Local');
  assert.equal(c.defFin, '2');
  const cs = await s.copias();
  assert.equal(cs.length, 1);
  assert.equal(cs[0].motivo, 'antes de cargar respaldo');
});

test('copia() no dispara onCambio', async () => {
  const s = await nuevo();
  let n = 0;
  s.onCambio(() => n++);
  await s.copia('x');
  assert.equal(n, 0);
});

test('transaccion: fn que falla rechaza limpio, sin rechazo sin manejar', async () => {
  const db = await abrirDB(new IDBFactory());
  let sin = 0;
  const h = () => sin++;
  process.on('unhandledRejection', h);
  await assert.rejects(() => db.transaccion(['kv'], 'readwrite', async (t) => {
    t.objectStore('kv').put({ k: 'a', v: 1 });
    throw new Error('boom');
  }), /boom/);
  await new Promise((r) => setTimeout(r, 20));
  process.off('unhandledRejection', h);
  assert.equal(sin, 0);
  assert.equal(await db.get('kv', 'a'), undefined);
});

test('guardarVarios escribe pacientes sin marcarlos como editados en la app', async () => {
  const s = await nuevo();
  let avisos = 0;
  s.onCambio((almacen) => { if (almacen !== 'historial') avisos++; });
  await s.pacientes.guardarVarios([
    { id: 'a', nombre: 'A', editadoEnApp: false }, { id: 'b', nombre: 'B', editadoEnApp: false },
  ]);
  assert.equal(avisos, 1);
  const todos = await s.pacientes.todos();
  assert.equal(todos.length, 2);
  assert.ok(todos.every((p) => p.editadoEnApp === false));
  await s.pacientes.guardarVarios([]);
  assert.equal(avisos, 1);
});

test('el respaldo no incluye el almacén archivos (manual, dosis) ni el handle', async () => {
  const s = await nuevo();
  await s.archivos.set('manual.pdf', new ArrayBuffer(8));
  await s.archivos.set('dosis', { a: 1 });
  await s.kv.set('respaldoHandle', {});
  const exp = await s.exportarRespaldo();
  assert.ok(!('archivos' in exp));
  assert.ok(!JSON.stringify(exp).includes('manual.pdf'));
  assert.ok(!('respaldoHandle' in exp.kv));
});

test('archivos.guardarVarios guarda todas las entradas y avisa de cada una', async () => {
  const s = await nuevo();
  const avisos = [];
  s.onCambio((a, k) => avisos.push(`${a}:${k}`));
  await s.archivos.guardarVarios({ dosis: { a: 1 }, 'manual.pdf': new ArrayBuffer(4) });
  assert.deepEqual(await s.archivos.get('dosis'), { a: 1 });
  assert.equal((await s.archivos.get('manual.pdf')).byteLength, 4);
  assert.deepEqual(avisos.sort(), ['archivos:dosis', 'archivos:manual.pdf']);
  await s.archivos.guardarVarios({});
});

test('versión nueva de la base en otra ventana: esta conexión se cierra y avisa; la nueva abre', async () => {
  const idb = new IDBFactory();
  const avisos = [];
  const vieja = await abrirDB(idb, { alCambiarVersion: () => avisos.push('versionchange') });
  const bloqueos = [];
  const nueva = await abrirDB(idb, { version: 4, alBloquear: (b) => bloqueos.push(b) });
  assert.deepEqual(avisos, ['versionchange']);
  assert.deepEqual(bloqueos, [], 'la vieja se cerró sola: no hubo bloqueo');
  assert.equal(nueva.raw.version, 4);
  assert.throws(() => vieja.raw.transaction('kv', 'readonly'), (e) => e.name === 'InvalidStateError', 'la conexión vieja quedó cerrada');
  // la nueva sigue con sus datos y sus almacenes
  await nueva.put('kv', { k: 'x', v: 1 });
  assert.equal((await nueva.get('kv', 'x')).v, 1);
});

test('apertura bloqueada por otra ventana: avisa y termina cuando la otra se cierra', async () => {
  const idb = new IDBFactory();
  // una conexión "de otra ventana" que no se cierra sola
  const otra = await new Promise((ok) => { const r = idb.open('registroHIS', 1); r.onsuccess = () => ok(r.result); });
  const bloqueos = [];
  let abierta = false;
  const p = abrirDB(idb, { version: 4, alBloquear: (b) => bloqueos.push(b) }).then((d) => { abierta = true; return d; });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(bloqueos, [true]);
  assert.equal(abierta, false);
  otra.close();
  const db = await p;
  assert.equal(db.raw.version, 4);
  assert.deepEqual(bloqueos, [true, false], 'al desbloquearse se quita el aviso');
});

// ---------- copias internas: restaurar ----------
async function nuevoConDb() {
  const db = await abrirDB(new IDBFactory());
  return { s: crearStore(db), db };
}
async function estado(s, db) {
  const kv = Object.fromEntries((await db.getAll('kv')).map((e) => [e.k, e.v]));
  const orden = (l) => [...l].sort((a, b) => a.id.localeCompare(b.id));
  return { pacientes: orden(await s.pacientes.todos()), atenciones: orden(await s.atenciones.todas()), kv };
}

test('copias() trae el id de cada copia', async () => {
  const s = await nuevo();
  await s.copia('uno'); await s.copia('dos');
  const cs = await s.copias();
  assert.equal(cs.length, 2);
  assert.ok(cs.every((c) => c.id !== undefined));
  assert.notEqual(cs[0].id, cs[1].id);
});

test('restaurarCopia reemplaza exactamente pacientes, atenciones, config y kv; no toca archivos ni el handle', async () => {
  const { s, db } = await nuevoConDb();
  await s.pacientes.guardar({ id: 'p1', nombre: 'Prueba Uno' });
  await s.atenciones.guardar({ id: 'a1', pacienteId: 'p1', dx: [] });
  await s.config.set({ estab: 'Antes' });
  await s.kv.set('difPadron', [{ x: 1 }]);
  await s.copia('punto de control');
  const antes = await estado(s, db);
  const id = (await s.copias()).at(-1).id;
  // cambios posteriores
  await s.pacientes.guardar({ id: 'p1', nombre: 'Prueba Uno Cambiada' });
  await s.pacientes.guardar({ id: 'p2', nombre: 'Prueba Dos' });
  await s.atenciones.borrar('a1');
  await s.atenciones.guardar({ id: 'a2', pacienteId: 'p2', dx: [] });
  await s.config.set({ estab: 'Despues', ups: 'Otra' });
  await s.kv.set('difPadron', []);
  await s.kv.set('nuevaClave', 1);
  await s.kv.set('respaldoHandle', { nombre: 'archivo de este equipo' });
  await s.kv.set('configInstalador', { estab: 'Del instalador' });
  await s.archivos.set('dosis', [{ nombre: 'X' }]);

  await s.restaurarCopia(id);
  const despues = await estado(s, db);
  assert.deepEqual(despues.pacientes, antes.pacientes);
  assert.deepEqual(despues.atenciones, antes.atenciones);
  assert.equal((await s.config.get()).estab, 'Antes');
  assert.equal((await s.config.get()).ups, 'Medicina');
  assert.deepEqual(despues.kv.difPadron, [{ x: 1 }]);
  assert.equal('nuevaClave' in despues.kv, false);
  assert.deepEqual(despues.kv.respaldoHandle, { nombre: 'archivo de este equipo' }, 'el handle es de este equipo');
  assert.deepEqual(despues.kv.configInstalador, { estab: 'Del instalador' });
  assert.deepEqual(await s.archivos.get('dosis'), [{ nombre: 'X' }], 'archivos no cambia');
});

test('nubeConexion es de este equipo: no viaja en el respaldo y sobrevive a restaurarCopia', async () => {
  const s = await nuevo();
  await s.pacientes.guardar({ id: 'p1', nombre: 'Prueba Uno, Ana' });
  await s.copia('punto de control');
  const id = (await s.copias()).at(-1).id;
  await s.kv.set('nubeConexion', { token: 'x' });
  await s.kv.set('nubeEstado', { huella: 'h' });
  const r = await s.exportarRespaldo();
  assert.equal('nubeConexion' in r.kv, false);
  assert.equal('nubeEstado' in r.kv, false);
  await s.restaurarCopia(id);
  assert.deepEqual(await s.kv.get('nubeConexion'), { token: 'x' });
  assert.deepEqual(await s.kv.get('nubeEstado'), { huella: 'h' });
});

test('restaurarCopia toma antes una copia del estado actual y avisa el cambio', async () => {
  const s = await nuevo();
  await s.copia('vieja');
  const id = (await s.copias())[0].id;
  await s.pacientes.guardar({ id: 'p9', nombre: 'Prueba Nueve' });
  const cambios = [];
  s.onCambio((a) => cambios.push(a));
  await s.restaurarCopia(id);
  const cs = await s.copias();
  assert.equal(cs.length, 2);
  assert.equal(cs[1].motivo, 'antes de restaurar copia');
  assert.deepEqual(cs[1].datos.pacientes.map((p) => p.id), ['p9']);
  assert.deepEqual(await s.pacientes.todos(), []);
  assert.ok(cambios.includes('respaldo'));
});

test('restaurarCopia es atómica: si falla, nada cambia', async () => {
  const { s, db } = await nuevoConDb();
  await s.pacientes.guardar({ id: 'p1', nombre: 'Prueba Uno' });
  await s.atenciones.guardar({ id: 'a1', pacienteId: 'p1', dx: [] });
  const antes = await estado(s, db);
  // una copia dañada: la segunda atención no tiene id
  const mala = { formato: 'registroHIS', version: 2, config: {}, kv: {}, pacientes: [{ id: 'px', nombre: 'X' }], atenciones: [{ id: 'ax' }, { sinId: true }] };
  const id = await db.transaccion('copias', 'readwrite', (t) => db.pr(t.objectStore('copias').add({ fecha: '2026-01-01T00:00:00.000Z', motivo: 'dañada', datos: mala })));
  await assert.rejects(s.restaurarCopia(id));
  const despues = await estado(s, db);
  assert.deepEqual(despues.pacientes, antes.pacientes);
  assert.deepEqual(despues.atenciones, antes.atenciones);
  await assert.rejects(s.restaurarCopia(987654), /no existe/);
});

// ---------- restaurar respaldo después de instalar ----------
test('respaldo: gana sobre lo vacío, lo genérico y lo que escribió el instalador; informa lo que no aplicó', async () => {
  const s = await nuevo();
  // el instalador escribió estab y defDist; ella cambió a mano nombreResp en este equipo
  await s.config.set({ estab: 'Del instalador', defDist: 'DISTRITO INST', nombreResp: 'Escrito aquí' });
  await s.kv.set('configInstalador', { estab: 'Del instalador', defDist: 'DISTRITO INST' });
  const r = await s.importarRespaldo({
    formato: 'registroHIS', version: 2, pacientes: [], atenciones: [], kv: {},
    config: { estab: 'Del respaldo', defDist: 'DISTRITO RESP', nombreResp: 'Del respaldo', sello1: 'Sello del respaldo', ups: 'Medicina' },
  });
  const c = await s.config.get();
  assert.equal(c.estab, 'Del respaldo');
  assert.equal(c.defDist, 'DISTRITO RESP');
  assert.equal(c.sello1, 'Sello del respaldo');
  assert.equal(c.nombreResp, 'Escrito aquí', 'lo que ella escribió en este equipo se mantiene');
  assert.deepEqual(r.configNoAplicada, ['nombreResp']);
});

test('configInstalador es de este equipo: no viaja en el respaldo', async () => {
  const s = await nuevo();
  await s.kv.set('configInstalador', { estab: 'X' });
  const r = await s.exportarRespaldo();
  assert.equal('configInstalador' in r.kv, false);
});

// ---------- historial de cambios ----------
const AT1 = { id: 'a1', pacienteId: 'p1', nombre: 'Prueba Uno, Ana', dni: '11111111', anio: 2026, mes: 12, dia: 22, dx: [{ cod: 'J00X', tipo: 'D' }] };

test('historial: anota creación, edición y borrado; guardar sin cambios no anota nada', async () => {
  const s = await nuevo();
  const vistos = [];
  s.onCambio((almacen) => vistos.push(almacen));
  await s.pacientes.guardar({ id: 'p1', nombre: 'Prueba Uno, Ana', dni: '11111111' });
  await s.atenciones.guardar(AT1);
  await s.atenciones.guardar({ ...AT1, actualizado: 'otro sello' });
  await s.atenciones.guardar({ ...AT1, dni: '22222222' });
  await s.atenciones.borrar('a1');
  await s.atenciones.borrar('no-existe');
  const h = await s.historial.todas();
  assert.deepEqual(h.map((e) => `${e.tipo}/${e.accion}`), ['paciente/creo', 'atencion/creo', 'atencion/edito', 'atencion/borro']);
  assert.deepEqual(h[2].cambios, [{ campo: 'dni', antes: '11111111', despues: '22222222' }]);
  assert.equal(h[3].antes.dni, '22222222');
  assert.ok(h.every((e) => typeof e.id === 'string' && e.id && !Number.isNaN(Date.parse(e.ts))));
  assert.ok(vistos.includes('historial'), 'avisa para que el respaldo y la nube se enteren');
});

test('historial: restaurar devuelve la atención borrada y lo anota; no pisa una que ya existe', async () => {
  const s = await nuevo();
  await s.atenciones.guardar(AT1);
  await s.atenciones.borrar('a1');
  const borrado = (await s.historial.todas()).find((e) => e.accion === 'borro');
  const r = await s.historial.restaurar(borrado.id);
  assert.equal(r.id, 'a1');
  const [a] = await s.atenciones.todas();
  assert.equal(a.dni, '11111111');
  assert.ok(a.actualizado, 'queda como el dato más nuevo');
  const h = await s.historial.todas();
  assert.equal(h.at(-1).accion, 'restauro');
  assert.equal(h.at(-1).de, borrado.id);
  await assert.rejects(() => s.historial.restaurar(borrado.id), /ya existe/);
  await assert.rejects(() => s.historial.restaurar('nada'), /no se puede restaurar/);
  assert.equal((await s.atenciones.todas()).length, 1);
});

test('historial: viaja en el respaldo, se une por id al cargarlo y no va en las copias internas', async () => {
  const a = await nuevo();
  await a.atenciones.guardar(AT1);
  const resp = await a.exportarRespaldo();
  assert.equal(resp.historial.length, 1);
  const b = await nuevo();
  await b.atenciones.guardar({ ...AT1, id: 'b1' });
  await b.importarRespaldo(resp);
  await b.importarRespaldo(resp); // dos veces: no duplica
  const h = await b.historial.todas();
  assert.equal(h.filter((e) => e.id === resp.historial[0].id).length, 1);
  assert.deepEqual(h.filter((e) => e.tipo === 'operacion').map((e) => e.accion), ['respaldo', 'respaldo']);
  assert.deepEqual(h.find((e) => e.tipo === 'operacion').datos, { pacientes: 0, atenciones: 1 });
  const copias = await b.copias();
  assert.ok(copias.length && copias.every((c) => c.datos.historial === undefined));
});

test('historial: un respaldo sin historial o con historial dañado se carga igual', async () => {
  const s = await nuevo();
  const base = { formato: 'registroHIS', version: 2, pacientes: [], atenciones: [AT1] };
  await s.importarRespaldo(base);
  await s.importarRespaldo({ ...base, historial: 'roto' });
  await s.importarRespaldo({ ...base, historial: [null, 5, { sin: 'id' }, { id: 'ok1', ts: '2026-12-01T00:00:00.000Z', tipo: 'paciente', accion: 'creo', titulo: 'X' }] });
  const h = await s.historial.todas();
  assert.equal(h.filter((e) => e.id === 'ok1').length, 1);
  assert.equal(h.filter((e) => e.tipo !== 'operacion' && e.id !== 'ok1').length, 0);
});

test('historial: recuperar de la nube, cargar el padrón y restaurar una copia quedan como una línea', async () => {
  const s = await nuevo();
  await s.importarRespaldo({ formato: 'registroHIS', version: 2, pacientes: [{ id: 'p9', nombre: 'Z' }], atenciones: [] }, { origen: 'nube' });
  await s.pacientes.guardarVarios([{ id: 'p1', nombre: 'A' }, { id: 'p2', nombre: 'B' }]);
  await s.pacientes.guardarVarios([]);
  const [c] = await s.copias();
  await s.restaurarCopia(c.id);
  const h = await s.historial.todas();
  assert.deepEqual(h.map((e) => e.accion), ['nube', 'padron', 'copia'], 'restaurar la copia no borra el historial');
  assert.deepEqual(h[1].datos, { pacientes: 2 });
  assert.equal(h[2].datos.motivo, 'antes de cargar respaldo');
});

test('historial: una base de la versión anterior se abre y gana el almacén nuevo sin perder datos', async () => {
  const idb = new IDBFactory();
  await new Promise((ok, mal) => {
    const r = idb.open('registroHIS', 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('pacientes', { keyPath: 'id' });
      db.createObjectStore('atenciones', { keyPath: 'id' }).createIndex('pacienteId', 'pacienteId');
      db.createObjectStore('kv', { keyPath: 'k' });
      db.createObjectStore('archivos', { keyPath: 'k' });
      db.createObjectStore('copias', { autoIncrement: true });
    };
    r.onsuccess = () => {
      const t = r.result.transaction('atenciones', 'readwrite');
      t.objectStore('atenciones').put(AT1);
      t.oncomplete = () => { r.result.close(); ok(); };
    };
    r.onerror = () => mal(r.error);
  });
  const s = crearStore(await abrirDB(idb));
  assert.equal((await s.atenciones.todas()).length, 1);
  assert.deepEqual(await s.historial.todas(), []);
  await s.atenciones.borrar('a1');
  assert.equal((await s.historial.todas()).length, 1);
});

test('historial: no se restaura una línea de borrado sin id o sin diagnósticos (respaldo dañado)', async () => {
  const s = await nuevo();
  const base = { formato: 'registroHIS', version: 2, pacientes: [], atenciones: [] };
  const linea = (id, antes) => ({ id, ts: '2026-12-01T00:00:00.000Z', tipo: 'atencion', accion: 'borro', refId: antes.id, titulo: 'X', antes });
  await s.importarRespaldo({ ...base, historial: [linea('sinId', { id: '', dx: [] }), linea('sinDx', { id: 'a7' }), linea('buena', { id: 'a8', dx: [] })] });
  await assert.rejects(() => s.historial.restaurar('sinId'), /no se puede restaurar/);
  await assert.rejects(() => s.historial.restaurar('sinDx'), /no se puede restaurar/);
  assert.equal((await s.atenciones.todas()).length, 0);
  await s.historial.restaurar('buena');
  assert.deepEqual((await s.atenciones.todas()).map((a) => a.id), ['a8']);
  await s.importarRespaldo(await s.exportarRespaldo()); // el respaldo propio sigue siendo válido
});
