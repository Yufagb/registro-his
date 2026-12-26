// El motor completo con las reglas reales y un padrón de tamaño real (inventado).
import 'fake-indexeddb/auto';
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { fb, cargarReglas, limpiar, PROYECTO, CODIGO } from './ayuda.mjs';
import { crearCuentas } from '../../web/js/equipo-cuentas.js';
import { crearEquipo } from '../../web/js/equipo.js';
import { abrirDB } from '../../web/js/db.js';
import { crearStore } from '../../web/js/store.js';
import { nuevoPaciente } from '../../web/js/padron.js';

before(cargarReglas);
beforeEach(limpiar);
const N = 1349, CL = 'clave-larga-1';
const L = 'ABCDEFGHIJ';
const palabra = (i) => [...String(i).padStart(4, '0')].map((d) => L[d]).join('');
const padron = () => Array.from({ length: N }, (_, i) => nuevoPaciente({ nombre: `${palabra(i)} ${palabra(i * 7 % 9973)} Prueba`, dni: i % 5 ? String(90000000 + i) : '', hc: String(i), fnac: '1990-01-01' }, '2026-12-01T00:00:00.000Z'));

test('dos computadoras con el mismo padrón: se emparejan, comparten HIS y quitar corta el acceso', async () => {
  const C = crearCuentas({ fb, proyecto: PROYECTO });
  const jefa = await C.prepararEquipo({ codigo: CODIGO, nombre: 'Jefa', area: 'Medicina', usuario: 'jefa', contrasena: CL }), tj = C.crearToken(jefa);
  const inv = await C.invitar(jefa, tj, { nombre: 'Obste', area: 'Obstetricia' });
  const obs = await C.aceptar({ invitacion: inv.texto, usuario: 'obste', contrasena: CL });
  const compu = async (sesion, lista) => {
    const db = await abrirDB(new IDBFactory()), store = crearStore(db); await db.putMany('pacientes', lista);
    return { db, store, eq: crearEquipo({ store, db, fb, token: C.crearToken(sesion), sesion, reloj: { poner: () => 0, quitar: () => {} } }) };
  };
  const a = await compu(jefa, padron()), b = await compu(obs, padron()), nueva = await compu(obs, []);
  const pid = (await a.store.pacientes.todos())[0].id;
  await a.store.atenciones.guardar({ id: 'h1', pacienteId: pid, anio: 2026, mes: 12, dia: 26, dx: [{ cod: 'J00X' }] });
  const tiempos = [];
  for (const x of [a, b, nueva, a]) { const t = Date.now(); await x.eq.sincronizar(); tiempos.push(Date.now() - t); assert.equal(x.eq.estado().fase, 'al-dia'); }
  console.log('ms por vuelta:', tiempos.join(' · '));
  for (const x of [a, b, nueva]) assert.equal((await x.store.pacientes.todos()).length, N);
  const [h] = await b.store.ajenas.todas(); const p = await b.store.pacientes.porId(h.pacienteId), q = await a.store.pacientes.porId(pid);
  assert.equal(p.nombre, q.nombre); assert.equal(h.autor, jefa.pid);
  await C.quitar(tj, obs.pid);
  await b.eq.sincronizar(); await nueva.eq.sincronizar();
  assert.equal(b.eq.estado().fase, 'quitada'); assert.equal((await b.store.ajenas.todas()).length, 0);
  assert.equal((await b.store.pacientes.todos()).length, N); // su padrón era suyo
  assert.equal((await nueva.store.pacientes.todos()).length, 0); // esta lo había recibido del equipo
});
