// Dos o tres computadoras contra el servidor falso.
import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { abrirDB } from '../../web/js/db.js';
import { crearStore } from '../../web/js/store.js';
import { crearEquipo } from '../../web/js/equipo.js';
import { nuevaClave } from '../../web/js/equipo-clave.js';
import { nuevoPaciente } from '../../web/js/padron.js';
import { emparejar, unirCampos } from '../../web/js/equipo-union.js';
import { crearServidor } from '../ayuda/firebase_falso.mjs';

const T = (n) => new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString();
const pac = (id, nombre, mas = {}) => ({ ...nuevoPaciente({ nombre, ...mas }, T(0)), id });
const his = (id, pacienteId, mas = {}) => ({ id, pacienteId, anio: 2026, mes: 12, dia: 26, nombre: 'Prueba', dx: [{ cod: 'J00X', desc: 'Resfrío', tipo: 'D', lab: ['', '', ''] }], ts: 1, actualizado: T(1), ...mas });
const reloj = { poner: () => 0, quitar: () => {} };
function mundo() {
  const srv = crearServidor(), k = nuevaClave();
  const abrir = async (pid, idb = new IDBFactory()) => {
    const db = await abrirDB(idb), store = crearStore(db);
    if (!srv.docs.has(`personas/${pid}`)) srv.persona(pid, `Nombre ${pid}`);
    const eq = crearEquipo({ store, db, fb: srv.fb, token: async () => pid, sesion: { pid, uid: pid, k }, reloj });
    return { db, store, eq, idb, pid, sync: async () => { await eq.sincronizar(); return eq.estado().fase; }, pacs: async () => (await store.pacientes.todos()).sort((a, b) => (a.nombre < b.nombre ? -1 : 1)) };
  };
  return { srv, k, abrir };
}
const poblar = (c, ps) => c.db.putMany('pacientes', ps);

test('un paciente nuevo o corregido llega a las demás, y vuelve', async () => {
  const { abrir } = mundo(), a = await abrir('yad'), b = await abrir('obs');
  await a.store.pacientes.guardar(pac('p1', 'Prueba Uno, Ana', { dni: '11111111' }));
  assert.equal(await a.sync(), 'al-dia'); await b.sync();
  const [p] = await b.pacs(); assert.deepEqual([p.id, p.nombre, p.dni], ['p1', 'Prueba Uno, Ana', '11111111']);
  await b.store.pacientes.guardar({ ...p, telefono: '999' }); await b.sync(); await a.sync();
  assert.equal((await a.pacs())[0].telefono, '999');
  await a.store.pacientes.guardar({ ...(await a.pacs())[0], telefono: '' }); await a.sync(); await b.sync();
  assert.equal((await b.pacs())[0].telefono, ''); // borrar un dato equivocado también llega
});

test('punto 1: el mismo padrón con otros identificadores no se duplica, ni con homónimos', async () => {
  const { abrir, srv } = mundo(), a = await abrir('yad'), b = await abrir('obs');
  const padron = (x) => [pac(`${x}1`, 'ZULEMA INVENTADA PEREZ', { dni: '90000001', hc: '1001', fnac: '1990-03-15' }), pac(`${x}2`, 'ZULEMA INVENTADA PEREZ', { fnac: '1990-03-15', hc: '2002' }),
    pac(`${x}3`, 'Rosa Mamani Cruz', { hc: '1003' }), pac(`${x}4`, 'Rosa Mamani Cruz', { hc: '1003' })];
  await poblar(a, padron('a')); await poblar(b, padron('b'));
  await b.store.pacientes.guardar({ ...(await b.store.pacientes.porId('b3')), telefono: '987' });
  await b.store.atenciones.guardar(his('h1', 'b1'));
  await a.sync(); await b.sync(); await a.sync(); await b.sync();
  assert.equal((await a.pacs()).length, 4); assert.equal((await b.pacs()).length, 4);
  assert.equal([...srv.docs.keys()].filter((r) => r.startsWith('pacientes/')).length, 4);
  assert.equal((await a.pacs()).filter((p) => p.telefono === '987').length, 1);
  assert.equal((await a.store.ajenas.dePaciente('a1')).length, 1); // la HIS cae en la ficha correcta
  assert.equal((await b.store.atenciones.todas())[0].pacienteId, 'b1'); // y lo propio no se tocó
});

test('la misma persona registrada a la vez en dos computadoras termina en una sola ficha, con sus HIS', async () => {
  const { abrir, srv } = mundo(), a = await abrir('yad'), b = await abrir('obs'), c = await abrir('enf');
  await a.store.pacientes.guardar(pac('z9', 'Luna Diaz, Pedro', { dni: '90000006' })); await a.store.atenciones.guardar(his('ha', 'z9'));
  await b.store.pacientes.guardar(pac('b1', 'Luna Diaz Pedro', { dni: '90000006', telefono: '955' })); await b.store.atenciones.guardar(his('hb', 'b1'));
  srv.enMedio(async () => { await b.sync(); }); // b sube la suya entre la bajada y la subida de a
  await a.sync();
  assert.equal([...srv.docs.keys()].filter((r) => r.startsWith('pacientes/')).length, 2); // las dos llegaron
  for (const x of [c, b, a, c, b, a]) assert.equal(await x.sync(), 'al-dia');
  for (const x of [a, b, c]) { const ps = await x.pacs(); assert.equal(ps.length, 1, x.pid); assert.equal(ps[0].telefono, '955', x.pid); }
  await a.store.pacientes.guardar({ ...(await a.pacs())[0], hc: '88' }); // y desde ahí todas siguen en la misma
  for (const x of [a, b, c]) await x.sync();
  for (const x of [a, b, c]) {
    const [p] = await x.pacs(); assert.equal(p.hc, '88', x.pid);
    const n = (await x.store.ajenas.dePaciente(p.id)).length + (await x.store.atenciones.dePaciente(p.id)).length;
    assert.equal(n, 2, x.pid);
  }
  const n = srv.enviado.length; for (const x of [a, b, c, a, b, c]) await x.sync();
  assert.equal(srv.enviado.length, n); // no se quedan corrigiéndose entre ellas
});

test('choque: dos computadoras corrigen campos distintos del mismo paciente a la vez y quedan los dos', async () => {
  const { abrir, srv } = mundo(), a = await abrir('yad'), b = await abrir('obs');
  await a.store.pacientes.guardar(pac('p1', 'Prueba Uno, Ana')); await a.sync(); await b.sync();
  await a.store.pacientes.guardar({ ...(await a.pacs())[0], hc: '77' });
  await b.store.pacientes.guardar({ ...(await b.pacs())[0], telefono: '911' });
  srv.enMedio(async () => { await b.sync(); }); // b sube justo entre la bajada y la subida de a
  assert.equal(await a.sync(), 'pendiente');
  assert.equal(await a.sync(), 'al-dia'); await b.sync();
  for (const x of [a, b]) { const [p] = await x.pacs(); assert.deepEqual([p.hc, p.telefono], ['77', '911']); }
});

test('dudas: mismo DNI con otro nombre, o DNI distintos con el mismo nombre, no se unen', () => {
  const l = [pac('l1', 'Quispe Rojas, Maria', { dni: '1' }), pac('l2', 'Condori Ramos, Luis', { dni: '2', hc: '5' })];
  const r = [{ ...pac('r1', 'Torres Paz, Juan', { dni: '1' }), eq: 'x' }, { ...pac('r2', 'Condori Ramos, Luis', { dni: '3', hc: '5' }), eq: 'x' }];
  assert.equal(emparejar(l, new Map(), r).size, 0);
  const u = unirCampos(null, { nombre: 'A', dni: '1', hc: '', actualizado: T(5) }, { nombre: 'B', dni: '', hc: '9', actualizado: T(9) });
  assert.deepEqual([u.nombre, u.dni, u.hc], ['B', '1', '9']); // sin historia común, un vacío no borra
});

test('las HIS ajenas se ven con su autora, se actualizan y se borran; y no salen en respaldos ni copias', async () => {
  const { abrir } = mundo(), a = await abrir('yad'), b = await abrir('obs');
  await a.store.pacientes.guardar(pac('p1', 'Prueba Uno, Ana')); await a.store.atenciones.guardar(his('h1', 'p1'));
  await a.sync(); await b.sync();
  const [x] = await b.store.ajenas.todas(); assert.deepEqual([x.id, x.autor, x.pacienteId, x.dx[0].cod], ['h1', 'yad', 'p1', 'J00X']);
  assert.equal(b.eq.estado().personas.find((p) => p.pid === 'yad').nombre, 'Nombre yad');
  assert.equal((await b.store.atenciones.todas()).length, 0);
  await b.store.copia('prueba');
  assert.ok(!JSON.stringify([await b.store.exportarRespaldo(), await b.store.copias()]).includes('J00X'));
  await a.store.atenciones.guardar(his('h1', 'p1', { dia: 27 })); await a.sync(); await b.sync();
  assert.equal((await b.store.ajenas.todas())[0].dia, 27);
  await a.store.atenciones.borrar('h1'); await a.sync(); await b.sync();
  assert.equal((await b.store.ajenas.todas()).length, 0);
});

test('nada viaja legible, ni lo que trajo el instalador', async () => {
  const { abrir, srv } = mundo(), a = await abrir('yad');
  await a.store.archivos.guardarVarios({ dosis: [{ nombre: 'JARABEX' }], medicamentos: [{ nombre: 'JARABEX' }], 'manual-indice': { paginas: [] } });
  await a.store.pacientes.guardar(pac('p1', 'Prueba Uno, Ana', { dni: '11111111' })); await a.store.atenciones.guardar(his('h1', 'p1')); await a.sync();
  const visto = srv.enviado.join('') + srv.enviado.join('').replace(/"bytesValue":"([^"]*)"/g, (_, b) => Buffer.from(b, 'base64').toString('latin1'));
  for (const s of ['Prueba', '11111111', 'J00X', 'JARABEX', 'dosis', 'medicament']) assert.ok(!visto.includes(s), s);
});

test('punto 2: con el reloj de una computadora muy adelantado o atrasado no se pierde ningún cambio ajeno', async () => {
  const { abrir, srv } = mundo(), a = await abrir('yad'), b = await abrir('obs');
  await a.store.pacientes.guardar(pac('p1', 'Prueba Uno, Ana')); await a.sync(); await b.sync();
  await poblar(a, [{ ...(await a.pacs())[0], hc: '1', actualizado: '2031-01-01T00:00:00.000Z' }]); await a.sync(); await b.sync();
  await poblar(b, [{ ...(await b.pacs())[0], telefono: '922', actualizado: '2001-01-01T00:00:00.000Z' }]); await b.sync();
  srv.pasa(600000); await a.sync();
  const [p] = await a.pacs(); assert.deepEqual([p.hc, p.telefono], ['1', '922']);
  await poblar(b, [{ ...(await b.pacs())[0], hc: '2', actualizado: '2001-01-02T00:00:00.000Z' }]); await b.sync(); await a.sync();
  assert.equal((await a.pacs())[0].hc, '2');
});

test('punto 3: dos pestañas de la misma computadora no suben dos veces ni se pisan', async () => {
  const { abrir, srv } = mundo(), a = await abrir('yad'), a2 = await abrir('yad', a.idb), b = await abrir('obs');
  await a.store.pacientes.guardar(pac('p1', 'Prueba Uno, Ana')); await a.store.atenciones.guardar(his('h1', 'p1'));
  await Promise.all([a.sync(), a2.sync()]); await a.sync(); await a2.sync();
  assert.equal(await a.sync(), 'al-dia'); await b.sync();
  assert.equal((await a.pacs()).length, 1); assert.equal((await b.pacs()).length, 1); assert.equal((await b.store.ajenas.todas()).length, 1);
  const n = srv.enviado.length; await a.sync(); await a2.sync(); assert.equal(srv.enviado.length, n); // sin cambios no sube nada
});

test('punto 4: restaurar una copia vieja no hace retroceder a las demás', async () => {
  const { abrir } = mundo(), a = await abrir('yad'), b = await abrir('obs');
  await a.store.pacientes.guardar(pac('p1', 'Prueba Uno, Ana')); await a.store.copia('vieja'); await a.sync(); await b.sync();
  await b.store.pacientes.guardar({ ...(await b.pacs())[0], telefono: '933' }); await b.store.pacientes.guardar(pac('p2', 'Prueba Dos, Luis')); await b.sync(); await a.sync();
  await a.store.restaurarCopia((await a.store.copias()).find((c) => c.motivo === 'vieja').id);
  assert.equal((await a.pacs()).length, 1);
  await a.sync(); await b.sync();
  for (const x of [a, b]) { const ps = await x.pacs(); assert.equal(ps.length, 2); assert.equal(ps.find((p) => p.id === 'p1').telefono, '933'); }
});

test('punto 5: la quitan sin internet y con una HIS sin subir: conserva lo suyo y se borra lo ajeno', async () => {
  const { abrir, srv } = mundo(), a = await abrir('yad'), b = await abrir('obs');
  await a.store.pacientes.guardar(pac('p1', 'Prueba Uno, Ana')); await a.store.pacientes.guardar(pac('p2', 'Prueba Dos, Luis')); await a.store.atenciones.guardar(his('h1', 'p1'));
  await a.sync(); await b.sync(); await b.store.kv.set('equipoSesion', { pid: 'obs' });
  srv.red(false);
  await b.store.atenciones.guardar(his('h2', 'p2')); await b.store.pacientes.guardar(pac('p3', 'Prueba Tres, Eva'));
  assert.equal(await b.sync(), 'sin-red'); assert.equal((await b.store.ajenas.todas()).length, 1);
  srv.quitar('obs'); srv.red(true);
  assert.equal(await b.sync(), 'quitada');
  assert.equal((await b.store.ajenas.todas()).length, 0);
  assert.deepEqual((await b.store.atenciones.todas()).map((h) => h.id), ['h2']);
  assert.deepEqual((await b.pacs()).map((p) => p.id), ['p2', 'p3']);
  assert.equal(await b.store.kv.get('equipoSesion'), undefined);
});

test('sin internet se trabaja igual y sube al volver; un registro dañado no frena al resto', async () => {
  const { abrir, srv } = mundo(), a = await abrir('yad'), b = await abrir('obs');
  srv.red(false); await a.store.pacientes.guardar(pac('p1', 'Prueba Uno, Ana')); await a.store.atenciones.guardar(his('h1', 'p1')); await a.store.atenciones.guardar(his('h2', 'p1'));
  assert.equal(await a.sync(), 'sin-red'); srv.red(true); assert.equal(await a.sync(), 'al-dia');
  srv.docs.get('his/h1').datos.c[20] ^= 1;
  assert.equal(await b.sync(), 'al-dia');
  assert.deepEqual((await b.store.ajenas.todas()).map((h) => h.id), ['h2']); assert.equal(b.eq.estado().danados, 1);
});

test('entrar en otra computadora trae sus propias HIS como propias', async () => {
  const { abrir } = mundo(), a = await abrir('yad'), a2 = await abrir('yad');
  await a.store.pacientes.guardar(pac('p1', 'Prueba Uno, Ana')); await a.store.atenciones.guardar(his('h1', 'p1')); await a.sync(); await a2.sync();
  assert.deepEqual((await a2.store.atenciones.todas()).map((h) => h.id), ['h1']); assert.equal((await a2.store.ajenas.todas()).length, 0);
  await a2.store.atenciones.guardar(his('h1', 'p1', { dia: 5 })); await a2.sync(); await a.sync();
  assert.equal((await a.store.atenciones.todas())[0].dia, 5);
  await a.store.atenciones.borrar('h1'); await a.sync(); await a2.sync();
  assert.equal((await a2.store.atenciones.todas()).length, 0);
});

test('la base versión 2 pasa a la 3 sin perder nada', async () => {
  const idb = new IDBFactory();
  await new Promise((ok, mal) => { const r = idb.open('registroHIS', 2); r.onupgradeneeded = () => { for (const [n, o] of [['pacientes', { keyPath: 'id' }], ['atenciones', { keyPath: 'id' }], ['kv', { keyPath: 'k' }], ['archivos', { keyPath: 'k' }], ['copias', { autoIncrement: true }], ['historial', { keyPath: 'id' }]]) r.result.createObjectStore(n, o).put(o.keyPath ? { id: 'x', k: 'x' } : { a: 1 }); }; r.onsuccess = () => { r.result.close(); ok(); }; r.onerror = () => mal(r.error); });
  const db = await abrirDB(idb);
  for (const n of ['pacientes', 'atenciones', 'kv', 'archivos', 'copias', 'historial']) assert.equal((await db.getAll(n)).length, 1);
  assert.deepEqual(await db.getAll('ajenas'), []);
});

// ---- hallazgos de la revisión ----
const par = (a, b) => emparejar([pac('l', a[0], a[1])], new Map(), [{ ...pac('r', b[0], b[1]), eq: 'x' }]).size === 1;
test('unir con prudencia: hermanos, homónimos sin datos y sexo distinto no se funden; una errata sí es la misma', () => {
  const Q = 'Quispe Mamani, ';
  assert.equal(par([`${Q}Rosa`, { hc: '55', sexo: 'F', fnac: '2015-01-01' }], [`${Q}Juan`, { hc: '55', sexo: 'M', fnac: '2019-01-01' }]), false);
  assert.equal(par([`${Q}Rosa`, { hc: '55' }], [`${Q}Juan`, { hc: '55' }]), false);
  assert.equal(par([`${Q}Rosa`, { dni: '1' }], [`${Q}Juan`, { dni: '1' }]), false); // el DNI de la madre
  assert.equal(par([`${Q}Rosa`, { sexo: 'F' }], [`${Q}Rosa`, { sexo: 'M' }]), false);
  assert.equal(par([`${Q}Rosa`, {}], [`${Q}Rosa`, {}]), false);
  assert.equal(par([`${Q}Rosa`, { fnac: '2015-01-01', hc: '1' }], [`${Q}Rosa`, { fnac: '2015-01-01', hc: '2' }]), false);
  assert.equal(par([`${Q}Rosa`, { hc: '55' }], ['Mamani Quispe Rosa', { hc: '55', telefono: '9' }]), true); // otro orden
  // nombres de pila parecidos: hermanos o gemelos, con la misma historia, fecha o DNI de la madre
  for (const [x, y] of [['Luis', 'Luisa'], ['Ana', 'Eva'], ['José', 'Rosa'], ['Juan', 'Iván'], ['Mario', 'María'], ['Daniel', 'Daniela']]) {
    for (const d of [{ hc: '55' }, { dni: '1' }, { fnac: '2015-01-01' }, { hc: '55', dni: '1', fnac: '2015-01-01' }]) assert.equal(par([Q + x, d], [Q + y, d]), false, `${x}/${y}`);
  }
  assert.equal(par([`${Q}Rosa Elena`, { dni: '1' }], ['Rosa Quispe Mamani', { dni: '1', hc: '3' }]), true);
  assert.equal(par([`${Q}Rosa`, { dni: '1', fnac: '2015-01-01' }], [`${Q}Rosa`, { dni: '1', fnac: '2015-10-01' }]), true);
  const u = unirCampos(null, { obs: 'Alergia a penicilina', actualizado: T(1) }, { obs: 'Vive lejos', actualizado: T(2) });
  assert.equal(u.obs, 'Vive lejos; Alergia a penicilina');
  const v = unirCampos(null, { obs: 'BBB; AAA', actualizado: T(1) }, { obs: 'AAA; BBB', actualizado: T(1) }); assert.equal(v.obs, 'AAA; BBB'); // no se repite
});

test('restaurar una copia vieja en plena sincronización no impone lo viejo ni borra las HIS nuevas', async () => {
  const { abrir, srv } = mundo(), a = await abrir('yad'), b = await abrir('obs');
  await a.store.pacientes.guardar(pac('p1', 'Prueba Uno, Ana')); await a.store.copia('vieja'); await a.sync(); await b.sync();
  await b.store.pacientes.guardar({ ...(await b.pacs())[0], telefono: '944' }); await b.sync();
  await a.store.atenciones.guardar(his('h1', 'p1')); await a.sync();
  const id = (await a.store.copias()).find((c) => c.motivo === 'vieja').id;
  await a.store.pacientes.guardar(pac('p2', 'Prueba Dos, Luis'));
  srv.enMedio(async () => { await a.store.restaurarCopia(id); });
  await a.sync(); await a.sync(); await b.sync();
  for (const x of [a, b]) assert.equal((await x.pacs()).find((p) => p.id === 'p1').telefono, '944', x.pid);
  assert.deepEqual((await a.store.atenciones.todas()).map((h) => h.id), ['h1']); assert.equal((await b.store.ajenas.todas()).length, 1);
});

test('una HIS de otra (de su respaldo) o un registro enorme se apartan y lo demás sube', async () => {
  const { abrir, srv } = mundo(), a = await abrir('yad'), b = await abrir('obs');
  await a.store.pacientes.guardar(pac('p1', 'Prueba Uno, Ana')); await a.store.atenciones.guardar(his('h1', 'p1')); await a.sync();
  const respaldo = await a.store.exportarRespaldo();
  await b.store.importarRespaldo(respaldo);
  await b.store.pacientes.guardar(pac('p9', 'Prueba Enorme, Luz', { obs: 'x'.repeat(70000) }));
  await b.store.atenciones.guardar(his('h2', 'p1'));
  assert.equal(await b.sync(), 'al-dia'); assert.equal(b.eq.estado().rechazados, 1);
  await a.sync(); assert.deepEqual((await a.store.ajenas.todas()).map((h) => h.id), ['h2']);
  assert.equal(srv.docs.get('his/h1').datos.autor, 'yad');
  const n = srv.enviado.length; await b.sync(); assert.equal(srv.enviado.length, n); // no insiste
  const p = await b.store.pacientes.porId('p9'); await b.store.pacientes.guardar({ ...p, obs: 'corta' }); await b.sync(); await a.sync();
  assert.equal((await a.pacs()).length, 2); assert.equal(b.eq.estado().rechazados, 0);
});

test('una HIS ajena con otra forma no entra; los números son números', async () => {
  const { abrir } = mundo(), a = await abrir('yad'), b = await abrir('obs');
  await a.db.putMany('atenciones', [his('mala1', '', { anio: '<img src=x>' }), his('mala2', '', { dx: [null] }), his('buena', '', { dia: '7', nombre: { x: 1 } })]);
  await a.sync(); assert.equal(await b.sync(), 'al-dia');
  const [h, ...mas] = await b.store.ajenas.todas(); assert.equal(mas.length, 0);
  assert.deepEqual([h.id, h.dia, h.nombre], ['buena', 7, '']); assert.equal(b.eq.estado().danados, 2);
  await a.store.atenciones.guardar(his('mala2', '')); await a.sync(); await b.sync(); assert.equal(b.eq.estado().danados, 1);
});

test('salir y volver: no se duplica nadie, lo borrado sigue borrado y vuelve lo ajeno', async () => {
  const { abrir, srv } = mundo(), a = await abrir('yad'), b = await abrir('obs');
  await a.store.pacientes.guardar(pac('p1', 'Solo Nombre, Ana')); await a.store.atenciones.guardar(his('h1', 'p1')); await a.store.atenciones.guardar(his('h2', 'p1'));
  await a.sync(); await b.sync(); await b.store.atenciones.guardar(his('hb', 'p1')); await b.sync(); await a.sync();
  await a.eq.salir(); assert.equal((await a.store.ajenas.todas()).length, 0);
  await a.store.atenciones.borrar('h1');
  await b.store.pacientes.guardar({ ...(await b.pacs())[0], dni: '12345678' }); await b.sync();
  const otra = await abrir('yad', a.idb); await otra.sync(); await b.sync();
  assert.equal((await otra.pacs()).length, 1); assert.equal((await otra.pacs())[0].dni, '12345678');
  assert.deepEqual((await otra.store.atenciones.todas()).map((h) => h.id), ['h2']);
  assert.deepEqual((await otra.store.ajenas.todas()).map((h) => h.id), ['hb']);
  assert.equal(srv.docs.get('his/h1').datos.borrada, true);
});

test('un respaldo anterior al borrado, en una computadora nueva, no revive la HIS', async () => {
  const { abrir } = mundo(), a = await abrir('yad');
  await a.store.pacientes.guardar(pac('p1', 'Prueba Uno, Ana')); await a.db.putMany('atenciones', [his('h1', 'p1')]); await a.sync();
  const respaldo = await a.store.exportarRespaldo(); await a.store.atenciones.borrar('h1'); await a.sync();
  const n = await abrir('yad'); await n.store.importarRespaldo(respaldo); await n.sync();
  assert.equal((await n.store.atenciones.todas()).length, 0);
});

test('un choque que no se resuelve se espacia, pero se sigue bajando cada 5 minutos', async () => {
  const srv = crearServidor(), db = await abrirDB(new IDBFactory()), store = crearStore(db); srv.persona('yad', 'Y');
  const esperas = [], eq = crearEquipo({ store, db, fb: srv.fb, token: async () => 'yad', sesion: { pid: 'yad', uid: 'yad', k: nuevaClave() }, reloj: { poner: (f, ms) => { esperas.push(ms); return 0; }, quitar: () => {} } });
  srv.docs.set('pacientes/p1', { version: 'v', datos: { t: '2026-12-26T12:00:00Z', c: new Uint8Array(40), por: 'x' } });
  await store.pacientes.guardar(pac('p1', 'Prueba Uno, Ana')); await eq.iniciar();
  for (let i = 0; i < 4; i++) await eq.sincronizar();
  assert.deepEqual(esperas.slice(0, 5), [30000, 120000, 300000, 300000, 300000]); eq.parar();
});

test('borrar una HIS y cargar después un respaldo que no la trae: sigue borrada', async () => {
  const { abrir } = mundo(), a = await abrir('yad'), b = await abrir('obs');
  await a.store.pacientes.guardar(pac('p1', 'Prueba Uno, Ana')); const respaldo = await a.store.exportarRespaldo();
  await a.store.atenciones.guardar(his('h1', 'p1')); await a.sync(); await b.sync();
  await a.store.atenciones.borrar('h1'); await a.store.importarRespaldo(respaldo); await a.sync(); await b.sync();
  assert.equal((await a.store.atenciones.todas()).length, 0); assert.equal((await b.store.ajenas.todas()).length, 0);
  // igual si se restauró una copia que sí la traía y se borró después
  await a.store.atenciones.guardar(his('h2', 'p1')); await a.sync(); await a.store.copia('con h2');
  const id = (await a.store.copias()).find((c) => c.motivo === 'con h2').id;
  await a.store.restaurarCopia(id); await a.store.atenciones.borrar('h2'); await a.sync();
  assert.equal((await a.store.atenciones.todas()).length, 0);
});

test('restaurar una copia anterior a una corrección no revierte la HIS en el equipo', async () => {
  const { abrir } = mundo(), a = await abrir('yad'), b = await abrir('obs');
  await a.store.pacientes.guardar(pac('p1', 'Prueba Uno, Ana')); await a.store.atenciones.guardar(his('h1', 'p1', { dia: 5 })); await a.sync(); await a.store.copia('vieja');
  await new Promise((r) => setTimeout(r, 5));
  await a.store.atenciones.guardar({ ...(await a.store.atenciones.todas())[0], dia: 6 }); await a.sync();
  await a.store.restaurarCopia((await a.store.copias()).find((c) => c.motivo === 'vieja').id); await a.sync(); await b.sync();
  assert.equal((await a.store.atenciones.todas())[0].dia, 6); assert.equal((await b.store.ajenas.todas())[0].dia, 6);
});

test('una HIS propia que ya figura a nombre de otra se cuenta y se avisa', async () => {
  const { abrir } = mundo(), a = await abrir('yad'), b = await abrir('obs');
  await a.store.pacientes.guardar(pac('p1', 'Prueba Uno, Ana')); await a.store.atenciones.guardar(his('h1', 'p1'));
  await b.store.importarRespaldo(await a.store.exportarRespaldo()); await b.sync(); await a.sync();
  assert.equal(a.eq.estado().deOtras, 1); assert.equal(b.eq.estado().deOtras, 0);
});
