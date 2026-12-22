import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { abrirDB } from '../../web/js/db.js';
import { crearStore } from '../../web/js/store.js';
import { crearNube, ESPERA_MS, REINTENTOS_MS, ARRANQUE_MS } from '../../web/js/nube.js';
import { armarCodigo, cifrar, derivarClave, descifrar, huellaClave } from '../../web/js/nube-cifrado.js';
import { crearRepoFalso } from '../ayuda/github_falso.mjs';
import { ErrorNube } from '../../web/js/nube-github.js';

const LLAVE = 'llave-de-prueba-0123456789';
const K1 = new Uint8Array(32).fill(7);
const K2 = new Uint8Array(32).fill(9);
const T0 = Date.UTC(2026, 11, 21, 12, 0, 0);

// Reloj falso: poner() guarda las tareas; avanzar(ms) dispara las que vencen, en orden.
function relojFalso() {
  let t = T0;
  let n = 0;
  const tareas = new Map();
  return {
    ahora: () => t,
    poner(fn, ms) { const id = ++n; tareas.set(id, { en: t + ms, fn }); return id; },
    quitar(id) { tareas.delete(id); },
    avanzar(ms) {
      const fin = t + ms;
      for (;;) {
        let sig = null;
        for (const [id, x] of tareas) if (x.en <= fin && (!sig || x.en < sig[1].en)) sig = [id, x];
        if (!sig) break;
        tareas.delete(sig[0]);
        t = sig[1].en;
        sig[1].fn();
      }
      t = fin;
    },
  };
}

// Estas pruebas miden el motor con valores exactos (qué archivos sube y cuántos): por defecto el store
// no entrega el historial, que agregaría una parte h-AAAA-MM.bin a cada subida. El historial en la nube
// tiene sus propias pruebas al final, con { historial: true }.
const nuevoStore = async ({ historial = false, fabrica = new IDBFactory() } = {}) => {
  const s = crearStore(await abrirDB(fabrica));
  if (!historial) {
    const exportar = s.exportarRespaldo;
    s.exportarRespaldo = async () => { const { historial: _h, ...r } = await exportar(); return r; };
  }
  return s;
};
const codigo = (k = K1) => armarCodigo({ repo: 'dueno/datos', token: LLAVE, k });
const ate = (id, pacienteId, anio, mes) => ({ id, pacienteId, anio, mes, dx: 'Prueba diagnóstico' });

async function conDatos(s) {
  await s.pacientes.guardar({ id: 'p1', nombre: 'Prueba Uno, Ana' });
  await s.pacientes.guardar({ id: 'p2', nombre: 'Prueba Dos, Bea' });
  await s.atenciones.guardar(ate('a1', 'p1', 2026, 11));
  await s.atenciones.guardar(ate('a2', 'p2', 2026, 12));
  return s;
}

async function armar({ falso = crearRepoFalso(), store, datos = true, fetch } = {}) {
  store ||= await nuevoStore();
  if (datos) await conDatos(store);
  const reloj = relojFalso();
  const nube = crearNube({ store, fetch: fetch || falso.fetch, reloj });
  await nube.iniciar();
  return { falso, store, reloj, nube };
}

const puts = (f, desde = 0) => f.llamadas.slice(desde).filter((l) => l.metodo === 'PUT').map((l) => l.ruta);

const claves = new Map();
async function leerNube(f, archivo, k = K1) {
  const id = k[0];
  if (!claves.has(id)) claves.set(id, await derivarClave(k));
  return descifrar(claves.get(id), f.archivos.get(archivo).bytes);
}

// ---------- valores exactos ----------

test('primera subida: partes, índice al final, cifrado y cuenta', async () => {
  const { falso, nube } = await armar();
  await nube.conectar(await codigo());
  await nube.enReposo();
  assert.deepEqual([...falso.archivos.keys()].sort(), ['a-2026-11.bin', 'a-2026-12.bin', 'g.bin', 'indice.bin', 'p.bin']);
  const p = puts(falso);
  assert.equal(p.at(-1), 'indice.bin');
  assert.equal(p.length, 5);
  for (const [n, a] of falso.archivos) {
    const texto = Buffer.from(a.bytes).toString('latin1');
    assert.ok(!texto.includes('Prueba'), n);
    assert.ok(!texto.includes(LLAVE), n);
  }
  const ind = await leerNube(falso, 'indice.bin');
  assert.equal(ind.v, 1);
  assert.deepEqual(ind.cuenta, { pacientes: 2, atenciones: 2 });
  assert.equal(ind.generado, new Date(T0).toISOString());
  assert.deepEqual(Object.keys(ind.partes).sort(), ['a-2026-11.bin', 'a-2026-12.bin', 'g.bin', 'p.bin']);
  assert.equal(ind.partes['p.bin'].n, 2);
  assert.equal(ind.partes['a-2026-12.bin'].n, 1);
  assert.match(ind.partes['p.bin'].huella, /^[0-9a-f]{64}$/);
  assert.equal(nube.estado().fase, 'al-dia');
  assert.equal(nube.estado().ultimaSubida, new Date(T0).toISOString());
  assert.equal(nube.estado().pendienteDesde, null);
});

test('una atención más en un mes ya subido: 2 PUT tras 60000 ms', async () => {
  const { falso, store, nube, reloj } = await armar();
  await nube.conectar(await codigo());
  await nube.enReposo();
  const n0 = falso.llamadas.length;
  await store.atenciones.guardar(ate('a3', 'p1', 2026, 12));
  assert.equal(nube.estado().fase, 'pendiente');
  reloj.avanzar(ESPERA_MS);
  await nube.enReposo();
  assert.deepEqual(puts(falso, n0).sort(), ['a-2026-12.bin', 'indice.bin']);
  assert.deepEqual(puts(falso, n0).at(-1), 'indice.bin');
  const mes = await leerNube(falso, 'a-2026-12.bin');
  assert.deepEqual(mes.atenciones.map((a) => a.id).sort(), ['a2', 'a3']);
  assert.equal(nube.estado().fase, 'al-dia');
});

test('59999 ms no sube; un segundo cambio a los 30000 ms reinicia la espera', async () => {
  const { falso, store, nube, reloj } = await armar();
  await nube.conectar(await codigo());
  await nube.enReposo();
  const n0 = falso.llamadas.length;
  await store.atenciones.guardar(ate('a3', 'p1', 2026, 12));
  reloj.avanzar(30000);
  await store.atenciones.guardar(ate('a4', 'p1', 2026, 12));
  reloj.avanzar(ESPERA_MS - 1);
  await nube.enReposo();
  assert.equal(falso.llamadas.length, n0);
  reloj.avanzar(1);
  await nube.enReposo();
  assert.deepEqual(puts(falso, n0).sort(), ['a-2026-12.bin', 'indice.bin']);
});

test('Review Focus 2: cambio durante una subida retenida queda pendiente y sube después', async () => {
  const falso = crearRepoFalso();
  let soltar = null;
  let retener = true;
  const fetch = async (url, init = {}) => {
    if (retener && init.method === 'PUT' && String(url).endsWith('/contents/p.bin')) {
      retener = false;
      await new Promise((r) => { soltar = r; });
    }
    return falso.fetch(url, init);
  };
  const { store, nube, reloj } = await armar({ falso, fetch });
  await nube.conectar(await codigo()); // no espera a la subida que lanza
  while (!soltar) await new Promise((r) => setImmediate(r));
  assert.equal(nube.estado().fase, 'subiendo');
  await store.atenciones.guardar(ate('a9', 'p2', 2027, 1)); // no espera a la subida
  soltar();
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'pendiente');
  assert.notEqual(nube.estado().pendienteDesde, null);
  assert.ok(!falso.archivos.has('a-2027-01.bin'));
  reloj.avanzar(ESPERA_MS);
  await nube.enReposo();
  const mes = await leerNube(falso, 'a-2027-01.bin');
  assert.deepEqual(mes.atenciones.map((a) => a.id), ['a9']);
  assert.equal(nube.estado().fase, 'al-dia');
  assert.equal(nube.estado().pendienteDesde, null);
});

test('Review Focus 3: falla el índice; un motor nuevo termina sin volver a subir las partes', async () => {
  const falso = crearRepoFalso();
  falso.fallarEn = 'indice.bin';
  const { store, nube } = await armar({ falso });
  await nube.conectar(await codigo());
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'sin-red');
  assert.ok(!falso.archivos.has('indice.bin'));
  assert.ok(falso.archivos.has('p.bin'));

  const reloj = relojFalso();
  const otra = crearNube({ store, fetch: falso.fetch, reloj });
  await otra.iniciar();
  assert.equal(otra.estado().fase, 'pendiente');
  const n0 = falso.llamadas.length;
  reloj.avanzar(ARRANQUE_MS - 1);
  await otra.enReposo();
  assert.equal(falso.llamadas.length, n0);
  reloj.avanzar(1);
  await otra.enReposo();
  assert.deepEqual(puts(falso, n0), ['indice.bin']);
  assert.equal(otra.estado().fase, 'al-dia');
  assert.deepEqual((await leerNube(falso, 'indice.bin')).cuenta, { pacientes: 2, atenciones: 2 });
});

test('candado: otro store vacío con el mismo repositorio -> distinta y 0 PUT', async () => {
  const { falso, nube } = await armar();
  await nube.conectar(await codigo());
  await nube.enReposo();
  const otro = await armar({ falso, datos: false });
  const n0 = falso.llamadas.length;
  await otro.nube.conectar(await codigo());
  await otro.nube.enReposo();
  assert.equal(otro.nube.estado().fase, 'distinta');
  assert.deepEqual(puts(falso, n0), []);
  // no reintenta sola, ni con cambios
  await otro.store.pacientes.guardar({ id: 'x', nombre: 'Prueba Tres, Eva' });
  assert.equal(otro.nube.estado().fase, 'distinta');
  otro.reloj.avanzar(3600000);
  await otro.nube.enReposo();
  assert.deepEqual(puts(falso, n0), []);
});

test('sin red -> sin-red; a los 30000 ms con red -> al-dia', async () => {
  const falso = crearRepoFalso();
  falso.sinRed = true;
  const { nube, reloj } = await armar({ falso });
  await nube.conectar(await codigo());
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'sin-red');
  falso.sinRed = false;
  reloj.avanzar(29999);
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'sin-red');
  reloj.avanzar(1);
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'al-dia');
  assert.ok(falso.archivos.has('indice.bin'));
});

test('llave rechazada -> llave y nada de reintentos', async () => {
  const falso = crearRepoFalso();
  falso.llaveRechazada = true;
  const { nube, reloj, store } = await armar({ falso });
  await nube.conectar(await codigo());
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'llave');
  const n0 = falso.llamadas.length;
  await store.atenciones.guardar(ate('a3', 'p1', 2026, 12));
  assert.equal(nube.estado().fase, 'llave');
  nube.vaciar();
  nube.volvioLaRed();
  reloj.avanzar(3600000);
  await nube.enReposo();
  assert.equal(falso.llamadas.length, n0);
});

test('la llave y la clave no aparecen en el respaldo ni en las copias', async () => {
  const { store, nube } = await armar();
  const cod = await codigo();
  await nube.conectar(cod);
  await nube.enReposo();
  await store.copia('prueba');
  const kB64 = Buffer.from(K1).toString('base64url');
  for (const texto of [JSON.stringify(await store.exportarRespaldo()), JSON.stringify(await store.copias())]) {
    assert.ok(!texto.includes('llave-de-prueba'));
    assert.ok(!texto.includes(kB64));
    assert.ok(!texto.includes(cod));
  }
  const con = await store.kv.get('nubeConexion');
  assert.deepEqual(con, { repo: 'dueno/datos', token: LLAVE, k: kB64, huella: await huellaClave(K1) });
});

// ---------- un punto de "Comportamiento" por prueba ----------

test('revisarCodigo: código malo, sin estado previo y clave nueva; no guarda nada', async () => {
  const { store, nube, falso } = await armar();
  await assert.rejects(nube.revisarCodigo('HISN1.basura.00000000'), { message: 'codigo' });
  assert.deepEqual(await nube.revisarCodigo(await codigo()), { repo: 'dueno/datos', claveNueva: false });
  assert.equal(await store.kv.get('nubeConexion'), undefined);
  assert.equal(await store.kv.get('nubeEstado'), undefined);
  assert.equal(nube.estado().conectada, false);
  await nube.conectar(await codigo());
  await nube.enReposo();
  assert.deepEqual(await nube.revisarCodigo(await codigo()), { repo: 'dueno/datos', claveNueva: false });
  assert.deepEqual(await nube.revisarCodigo(await codigo(K2)), { repo: 'dueno/datos', claveNueva: true });
  assert.equal((await store.kv.get('nubeConexion')).huella, await huellaClave(K1));
  falso.llaveRechazada = true;
  await assert.rejects(nube.revisarCodigo(await codigo()), { tipo: 'llave' });
});

test('conectar sin estado previo crea nubeEstado con shaIndice null', async () => {
  const falso = crearRepoFalso();
  falso.sinRed = true;
  const { store, nube } = await armar({ falso });
  await nube.conectar(await codigo());
  await nube.enReposo();
  assert.deepEqual(await store.kv.get('nubeEstado'), {
    huella: await huellaClave(K1), shaIndice: null, shaIndiceEnviado: null, indicePendiente: false,
    partes: {}, ultimaSubida: null, pendienteDesde: new Date(T0).toISOString(),
  });
  assert.equal(nube.estado().conectada, true);
});

test('conectar con otra clave reemplaza solo la copia que salió de esta laptop', async () => {
  const { falso, store, nube, reloj } = await armar();
  await nube.conectar(await codigo());
  await nube.enReposo();
  const antes = await store.kv.get('nubeEstado');
  falso.sinRed = true;
  reloj.avanzar(1000);
  await nube.conectar(await codigo(K2));
  await nube.enReposo();
  assert.deepEqual(await store.kv.get('nubeEstado'), {
    huella: await huellaClave(K2), shaIndice: antes.shaIndice, shaIndiceEnviado: null, indicePendiente: false,
    partes: {}, ultimaSubida: null, pendienteDesde: new Date(T0 + 1000).toISOString(),
  });
  falso.sinRed = false;
  reloj.avanzar(REINTENTOS_MS[0]);
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'al-dia');
  assert.deepEqual((await leerNube(falso, 'indice.bin', K2)).cuenta, { pacientes: 2, atenciones: 2 });
  assert.deepEqual((await leerNube(falso, 'p.bin', K2)).pacientes.length, 2);
});

test('conectar con la misma clave conserva el estado y no sube nada', async () => {
  const { falso, store, nube } = await armar();
  await nube.conectar(await codigo());
  await nube.enReposo();
  const antes = await store.kv.get('nubeEstado');
  const n0 = falso.llamadas.length;
  await nube.conectar(await codigo());
  await nube.enReposo();
  assert.deepEqual(puts(falso, n0), []);
  const despues = await store.kv.get('nubeEstado');
  assert.deepEqual(despues.partes, antes.partes);
  assert.equal(despues.shaIndice, antes.shaIndice);
});

test('subidas simultáneas esperan a la que está en curso', async () => {
  const { falso, nube } = await armar();
  await nube.conectar(await codigo());
  await nube.enReposo();
  const n0 = falso.llamadas.length;
  const a = nube.subirAhora();
  const b = nube.subirAhora();
  assert.equal(a, b);
  await Promise.all([a, b]);
  assert.equal(falso.llamadas.slice(n0).filter((l) => l.ruta === 'indice.bin').length, 1);
});

test('repositorio vaciado: olvida partes y shaIndice y vuelve a subir todo', async () => {
  const { falso, store, nube } = await armar();
  await nube.conectar(await codigo());
  await nube.enReposo();
  falso.archivos.clear();
  const n0 = falso.llamadas.length;
  await nube.subirAhora();
  assert.equal(puts(falso, n0).length, 5);
  assert.equal(puts(falso, n0).at(-1), 'indice.bin');
  assert.equal((await store.kv.get('nubeEstado')).shaIndice, falso.archivos.get('indice.bin').sha);
  assert.equal(nube.estado().fase, 'al-dia');
});

test('conflicto en una parte: lee su sha y reintenta una vez', async () => {
  const { falso, store, nube } = await armar();
  await nube.conectar(await codigo());
  await nube.enReposo();
  falso.archivos.get('p.bin').sha = 'f'.repeat(40);
  await store.pacientes.guardar({ id: 'p3', nombre: 'Prueba Tres, Eva' });
  const n0 = falso.llamadas.length;
  await nube.subirAhora();
  assert.deepEqual(puts(falso, n0), ['p.bin', 'p.bin', 'indice.bin']);
  assert.equal(nube.estado().fase, 'al-dia');
  assert.equal((await leerNube(falso, 'p.bin')).pacientes.length, 3);
});

test('conflicto al escribir el índice -> distinta', async () => {
  const falso = crearRepoFalso();
  let tocar = false;
  const fetch = async (url, init = {}) => {
    if (tocar && init.method === 'PUT' && String(url).endsWith('/contents/indice.bin')) {
      falso.archivos.get('indice.bin').sha = 'e'.repeat(40);
    }
    return falso.fetch(url, init);
  };
  const { store, nube, reloj } = await armar({ falso, fetch });
  await nube.conectar(await codigo());
  await nube.enReposo();
  tocar = true;
  await store.pacientes.guardar({ id: 'p3', nombre: 'Prueba Tres, Eva' });
  await nube.subirAhora();
  assert.equal(nube.estado().fase, 'distinta');
  const n0 = falso.llamadas.length;
  reloj.avanzar(3600000);
  await nube.enReposo();
  assert.equal(falso.llamadas.length, n0);
});

test('un mes que se queda sin atenciones sale del índice y del estado; su archivo se deja', async () => {
  const { falso, store, nube } = await armar();
  await nube.conectar(await codigo());
  await nube.enReposo();
  await store.atenciones.borrar('a1');
  const n0 = falso.llamadas.length;
  await nube.subirAhora();
  assert.deepEqual(puts(falso, n0), ['indice.bin']);
  const ind = await leerNube(falso, 'indice.bin');
  assert.ok(!('a-2026-11.bin' in ind.partes));
  assert.deepEqual(ind.cuenta, { pacientes: 2, atenciones: 1 });
  assert.ok(!('a-2026-11.bin' in (await store.kv.get('nubeEstado')).partes));
  assert.ok(falso.archivos.has('a-2026-11.bin'));
});

test('nubeEstado se guarda después de cada parte', async () => {
  const falso = crearRepoFalso();
  let store;
  const vistos = [];
  const fetch = async (url, init = {}) => {
    if (init.method === 'PUT') vistos.push(Object.keys((await store.kv.get('nubeEstado')).partes).length);
    return falso.fetch(url, init);
  };
  const a = await armar({ falso, fetch });
  store = a.store;
  await a.nube.conectar(await codigo());
  await a.nube.enReposo();
  assert.deepEqual(vistos, [0, 1, 2, 3, 4]);
});

test('errores: límite espera 1800000 ms; otros -> error con la serie de reintentos; un éxito la reinicia', async () => {
  const falso = crearRepoFalso();
  let fallar500 = false;
  let intentos = 0;
  const fetch = async (url, init) => {
    if (!fallar500) return falso.fetch(url, init);
    intentos++;
    return new Response('{}', { status: 500 });
  };
  const { nube, reloj, store } = await armar({ falso, fetch });
  falso.limite = true;
  await nube.conectar(await codigo());
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'sin-red');
  falso.limite = false;
  reloj.avanzar(1800000 - 1);
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'sin-red');
  reloj.avanzar(1);
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'al-dia');

  fallar500 = true;
  await store.pacientes.guardar({ id: 'p3', nombre: 'Prueba Tres, Eva' });
  reloj.avanzar(ESPERA_MS);
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'error');
  // 30000, 120000, 600000, 1800000, 1800000
  for (const ms of [...REINTENTOS_MS, 1800000]) {
    const n = intentos;
    reloj.avanzar(ms - 1);
    await nube.enReposo();
    assert.equal(intentos, n, `antes de ${ms}`);
    reloj.avanzar(1);
    await nube.enReposo();
    assert.equal(intentos, n + 1, `reintento a ${ms}`);
    assert.equal(nube.estado().fase, 'error');
  }
  fallar500 = false;
  reloj.avanzar(1800000);
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'al-dia');
  // tras el éxito la cuenta vuelve a 30000
  falso.sinRed = true;
  await nube.subirAhora();
  assert.equal(nube.estado().fase, 'sin-red');
  falso.sinRed = false;
  reloj.avanzar(REINTENTOS_MS[0]);
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'al-dia');
});

test('subirAhora nunca rechaza', async () => {
  const fetch = async () => { throw new Error('rara'); };
  const { nube } = await armar({ fetch });
  await nube.conectar(await codigo());
  await nube.subirAhora();
  assert.equal(nube.estado().fase, 'sin-red');
  const roto = await armar({ fetch: async () => new Response('no json', { status: 200 }) });
  await roto.nube.conectar(await codigo());
  await roto.nube.subirAhora();
  assert.equal(roto.nube.estado().fase, 'error');
});

test('onCambio: ignora claves propias; otros cambios fijan pendienteDesde y programan', async () => {
  const { falso, store, nube, reloj } = await armar();
  await nube.conectar(await codigo());
  await nube.enReposo();
  const n0 = falso.llamadas.length;
  reloj.avanzar(5000);
  for (const k of ['nubeConexion', 'nubeEstado']) await store.kv.set(k, await store.kv.get(k));
  for (const k of ['ultimoRespaldo', 'respaldoHandle']) await store.kv.set(k, 'x');
  assert.equal(nube.estado().fase, 'al-dia');
  assert.equal(nube.estado().pendienteDesde, null);
  reloj.avanzar(ESPERA_MS * 2);
  await nube.enReposo();
  assert.equal(falso.llamadas.length, n0);

  await store.kv.set('otraCosa', 1);
  const pend = new Date(T0 + 5000 + ESPERA_MS * 2).toISOString();
  assert.equal(nube.estado().fase, 'pendiente');
  assert.equal(nube.estado().pendienteDesde, pend);
  reloj.avanzar(1000);
  await store.pacientes.guardar({ id: 'p3', nombre: 'Prueba Tres, Eva' });
  assert.equal(nube.estado().pendienteDesde, pend); // no se mueve
  await new Promise((r) => setImmediate(r));
  assert.equal((await store.kv.get('nubeEstado')).pendienteDesde, pend);
  reloj.avanzar(ESPERA_MS);
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'al-dia');
});

test('sin conexión no hay red: cambios, vaciar, volvioLaRed y subirAhora', async () => {
  const { falso, store, nube, reloj } = await armar();
  assert.deepEqual(nube.estado(), { conectada: false, fase: 'desconectada', ultimaSubida: null, pendienteDesde: null });
  await store.atenciones.guardar(ate('a3', 'p1', 2026, 12));
  nube.vaciar();
  nube.volvioLaRed();
  await nube.subirAhora();
  reloj.avanzar(3600000);
  await nube.enReposo();
  assert.equal(falso.llamadas.length, 0);
  assert.equal(nube.estado().fase, 'desconectada');
});

test('iniciar: con conexión y nada pendiente queda al-dia y solo comprueba la nube (sin PUT)', async () => {
  const { falso, store, nube } = await armar();
  await nube.conectar(await codigo());
  await nube.enReposo();
  const reloj = relojFalso();
  const otra = crearNube({ store, fetch: falso.fetch, reloj });
  const n0 = falso.llamadas.length;
  await otra.iniciar();
  assert.deepEqual(otra.estado(), {
    conectada: true, fase: 'al-dia', ultimaSubida: new Date(T0).toISOString(), pendienteDesde: null,
  });
  assert.equal(falso.llamadas.length, n0);
  reloj.avanzar(3600000);
  await otra.enReposo();
  assert.deepEqual(falso.llamadas.slice(n0), [{ metodo: 'GET', ruta: 'indice.bin' }]);
  assert.equal(otra.estado().fase, 'al-dia');
});

test('vaciar y volvioLaRed suben ya lo pendiente', async () => {
  const { falso, store, nube } = await armar();
  await nube.conectar(await codigo());
  await nube.enReposo();
  let n0 = falso.llamadas.length;
  nube.vaciar(); // nada pendiente ni programado
  await nube.enReposo();
  assert.equal(falso.llamadas.length, n0);
  await store.atenciones.guardar(ate('a3', 'p1', 2026, 12));
  nube.vaciar();
  await nube.enReposo();
  assert.deepEqual(puts(falso, n0).sort(), ['a-2026-12.bin', 'indice.bin']);
  n0 = falso.llamadas.length;
  await store.atenciones.guardar(ate('a4', 'p1', 2026, 12));
  nube.volvioLaRed();
  await nube.enReposo();
  assert.deepEqual(puts(falso, n0).sort(), ['a-2026-12.bin', 'indice.bin']);
  assert.equal(nube.estado().fase, 'al-dia');
});

test('alCambiar avisa en cada cambio de fase o de fechas', async () => {
  const { store, nube, reloj } = await armar();
  const vistos = [];
  nube.alCambiar((e) => vistos.push({ ...e }));
  await nube.conectar(await codigo());
  await nube.enReposo();
  assert.deepEqual(vistos.map((e) => e.fase), ['pendiente', 'subiendo', 'al-dia']);
  assert.equal(vistos.at(-1).ultimaSubida, new Date(T0).toISOString());
  vistos.length = 0;
  reloj.avanzar(10);
  await store.pacientes.guardar({ id: 'p3', nombre: 'Prueba Tres, Eva' });
  assert.deepEqual(vistos.map((e) => [e.fase, e.pendienteDesde]), [['pendiente', new Date(T0 + 10).toISOString()]]);
  nube.alCambiar(() => { throw new Error('oyente roto'); });
  reloj.avanzar(ESPERA_MS);
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'al-dia');
});

// ---------- Ronda 1 ----------

test('PUT del índice con efecto pero respuesta perdida: el siguiente intento adopta el índice enviado', async () => {
  const falso = crearRepoFalso();
  let perder = true;
  const fetch = async (url, init = {}) => {
    const r = await falso.fetch(url, init);
    if (perder && init.method === 'PUT' && String(url).endsWith('/contents/indice.bin')) {
      perder = false;
      throw new TypeError('Failed to fetch'); // llegó a GitHub, pero la respuesta se perdió
    }
    return r;
  };
  const { store, nube, reloj } = await armar({ falso, fetch });
  const fases = [];
  nube.alCambiar((e) => fases.push(e.fase));
  await nube.conectar(await codigo());
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'sin-red');
  assert.ok(falso.archivos.has('indice.bin'));
  assert.equal((await store.kv.get('nubeEstado')).shaIndiceEnviado, falso.archivos.get('indice.bin').sha);
  const n0 = falso.llamadas.length;
  reloj.avanzar(REINTENTOS_MS[0]);
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'al-dia');
  assert.ok(!fases.includes('distinta'));
  assert.deepEqual(puts(falso, n0), []);
  const e = await store.kv.get('nubeEstado');
  assert.equal(e.shaIndice, falso.archivos.get('indice.bin').sha);
  assert.equal(e.shaIndiceEnviado, null);
  // y sigue funcionando después
  await store.atenciones.guardar(ate('a3', 'p1', 2026, 12));
  await nube.subirAhora();
  assert.equal(nube.estado().fase, 'al-dia');
});

test('conectar con otra clave mientras un PUT está retenido: todo queda con la clave nueva', async () => {
  const falso = crearRepoFalso();
  let soltar = null;
  let retener = true;
  const fetch = async (url, init = {}) => {
    if (retener && init.method === 'PUT' && String(url).endsWith('/contents/p.bin')) {
      retener = false;
      await new Promise((r) => { soltar = r; });
    }
    return falso.fetch(url, init);
  };
  const { nube, reloj } = await armar({ falso, fetch });
  await nube.conectar(await codigo(K1));
  while (!soltar) await new Promise((r) => setImmediate(r));
  const conectando = nube.conectar(await codigo(K2));
  await new Promise((r) => setImmediate(r));
  soltar();
  await conectando;
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'al-dia');
  assert.deepEqual([...falso.archivos.keys()].sort(), ['a-2026-11.bin', 'a-2026-12.bin', 'g.bin', 'indice.bin', 'p.bin']);
  for (const n of falso.archivos.keys()) await leerNube(falso, n, K2); // lanza si alguno sigue con K1
  const n0 = falso.llamadas.length;
  reloj.avanzar(3600000);
  await nube.enReposo();
  assert.equal(falso.llamadas.length, n0, 'sin temporizadores vivos');
});

test('404 pasajero del índice y luego llave rechazada: no se pierde el candado', async () => {
  const falso = crearRepoFalso();
  let indice404 = false;
  let indice401 = false;
  const fetch = async (url, init = {}) => {
    const esIndice = String(url).endsWith('/contents/indice.bin');
    if (indice404 && esIndice && (init.method || 'GET') === 'GET') {
      indice404 = false;
      return new Response('{"message":"Not Found"}', { status: 404 });
    }
    if (indice401 && esIndice && init.method === 'PUT') return new Response('{"message":"Bad credentials"}', { status: 401 });
    return falso.fetch(url, init);
  };
  const { store, nube } = await armar({ falso, fetch });
  await nube.conectar(await codigo());
  await nube.enReposo();
  const antes = await store.kv.get('nubeEstado');
  await store.pacientes.guardar({ id: 'p3', nombre: 'Prueba Tres, Eva' });
  indice404 = true;
  indice401 = true;
  await nube.subirAhora();
  assert.equal(nube.estado().fase, 'llave');
  const medio = await store.kv.get('nubeEstado');
  assert.equal(medio.shaIndice, antes.shaIndice);
  assert.deepEqual(Object.keys(medio.partes).sort(), Object.keys(antes.partes).sort());
  indice401 = false;
  await nube.subirAhora();
  assert.equal(nube.estado().fase, 'al-dia');
  assert.deepEqual((await leerNube(falso, 'indice.bin')).cuenta, { pacientes: 3, atenciones: 2 });
});

test('si el índice falla tras subir partes, el siguiente intento lo escribe aunque las partes no cambien', async () => {
  const { falso, store, nube, reloj } = await armar();
  await nube.conectar(await codigo());
  await nube.enReposo();
  await store.pacientes.guardar({ id: 'p3', nombre: 'Prueba Tres, Eva' });
  falso.fallarEn = 'indice.bin';
  await nube.subirAhora();
  assert.equal(nube.estado().fase, 'sin-red');
  const n0 = falso.llamadas.length;
  reloj.avanzar(REINTENTOS_MS[0]);
  await nube.enReposo();
  assert.deepEqual(puts(falso, n0), ['indice.bin']);
  assert.deepEqual((await leerNube(falso, 'indice.bin')).cuenta, { pacientes: 3, atenciones: 2 });
});

test('en espera por límite un cambio no adelanta el temporizador ni cambia la fase', async () => {
  const falso = crearRepoFalso();
  falso.limite = true;
  const { store, nube, reloj } = await armar({ falso });
  await nube.conectar(await codigo());
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'sin-red');
  falso.limite = false;
  const n0 = falso.llamadas.length;
  await store.atenciones.guardar(ate('a3', 'p1', 2026, 12));
  assert.equal(nube.estado().fase, 'sin-red');
  assert.notEqual(nube.estado().pendienteDesde, null);
  reloj.avanzar(1800000 - 1);
  await nube.enReposo();
  assert.equal(falso.llamadas.length, n0);
  reloj.avanzar(1);
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'al-dia');
  assert.equal((await leerNube(falso, 'a-2026-12.bin')).atenciones.length, 2);
});

test('límite no suma a la cuenta de reintentos', async () => {
  const falso = crearRepoFalso();
  falso.limite = true;
  const { nube, reloj } = await armar({ falso });
  await nube.conectar(await codigo());
  await nube.enReposo();
  falso.limite = false;
  falso.sinRed = true;
  reloj.avanzar(1800000);
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'sin-red');
  falso.sinRed = false;
  reloj.avanzar(REINTENTOS_MS[0] - 1);
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'sin-red');
  reloj.avanzar(1);
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'al-dia');
});

test('un error que no es de GitHub a mitad de subida -> error y reintento', async () => {
  const { falso, store, nube, reloj } = await armar();
  const original = store.exportarRespaldo;
  store.exportarRespaldo = async () => { store.exportarRespaldo = original; throw new Error('idb'); };
  await nube.conectar(await codigo());
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'error');
  assert.ok(!falso.archivos.has('indice.bin'));
  reloj.avanzar(REINTENTOS_MS[0]);
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'al-dia');
  assert.ok(falso.archivos.has('indice.bin'));
});

test('iniciar nunca rechaza: conexión dañada -> conectada en fase llave, sin red ni temporizadores', async () => {
  const { falso, store, reloj } = await armar({ datos: false });
  await store.kv.set('nubeConexion', { repo: 'dueno/datos', token: LLAVE, k: '@@', huella: 'x' });
  await store.kv.set('nubeEstado', { huella: 'x', shaIndice: null, partes: {}, ultimaSubida: null, pendienteDesde: '2026-01-01T00:00:00.000Z' });
  const nube = crearNube({ store, fetch: falso.fetch, reloj });
  await nube.iniciar();
  assert.equal(nube.estado().conectada, true);
  assert.equal(nube.estado().fase, 'llave');
  await store.pacientes.guardar({ id: 'p1', nombre: 'Prueba Uno, Ana' });
  nube.vaciar();
  await nube.subirAhora();
  reloj.avanzar(3600000);
  await nube.enReposo();
  assert.equal(falso.llamadas.length, 0);
  assert.equal(nube.estado().fase, 'llave');
  // un código nuevo la arregla
  await nube.conectar(await codigo());
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'al-dia');
});

test('onCambio ignora el almacén archivos', async () => {
  const { falso, store, nube, reloj } = await armar();
  await nube.conectar(await codigo());
  await nube.enReposo();
  const n0 = falso.llamadas.length;
  await store.archivos.set('dosis', [{ nombre: 'X' }]);
  await store.archivos.guardarVarios({ manual: 'm' });
  assert.equal(nube.estado().fase, 'al-dia');
  assert.equal(nube.estado().pendienteDesde, null);
  reloj.avanzar(ESPERA_MS);
  await nube.enReposo();
  assert.equal(falso.llamadas.length, n0);
});

// ---------- Tarea 5: recuperar y reemplazar ----------

async function laptopA() {
  const a = await armar();
  await a.store.atenciones.guardar(ate('a3', 'p2', 2026, 12));
  await a.nube.conectar(await codigo());
  await a.nube.enReposo();
  assert.equal(a.nube.estado().fase, 'al-dia');
  return a;
}

test('recuperar: B vacía en distinta ve la nube, la recupera y queda al-dia sin subir partes', async () => {
  const A = await laptopA();
  const B = await armar({ falso: A.falso, datos: false });
  await B.nube.conectar(await codigo());
  await B.nube.enReposo();
  assert.equal(B.nube.estado().fase, 'distinta');
  assert.deepEqual(await B.nube.vistaNube(), { pacientes: 2, atenciones: 3, generado: new Date(T0).toISOString() });
  const n0 = A.falso.llamadas.length;
  const r = await B.nube.recuperar();
  assert.equal(r.pacientes, 2);
  assert.equal(r.atenciones, 3);
  assert.ok(Array.isArray(r.configNoAplicada));
  assert.deepEqual(puts(A.falso, n0), []);
  const ids = async (s) => [(await s.pacientes.todos()).map((p) => p.id).sort(), (await s.atenciones.todas()).map((x) => x.id).sort()];
  assert.deepEqual(await ids(B.store), await ids(A.store));
  assert.ok((await B.store.copias()).some((c) => c.motivo === 'antes de cargar respaldo'));
  const e = await B.store.kv.get('nubeEstado');
  assert.equal(e.shaIndice, A.falso.archivos.get('indice.bin').sha);
  assert.equal(e.partes['p.bin'].sha, A.falso.archivos.get('p.bin').sha);
  B.reloj.avanzar(ESPERA_MS);
  await B.nube.enReposo();
  assert.equal(B.nube.estado().fase, 'al-dia');
  assert.deepEqual(puts(A.falso, n0), []);
});

test('recuperar: B conserva su paciente propio y luego sube p.bin e indice.bin', async () => {
  const A = await laptopA();
  const B = await armar({ falso: A.falso, datos: false });
  await B.store.pacientes.guardar({ id: 'pb', nombre: 'Prueba Cuatro, Lia' });
  await B.nube.conectar(await codigo());
  await B.nube.enReposo();
  assert.equal(B.nube.estado().fase, 'distinta');
  await B.nube.recuperar();
  assert.ok(await B.store.pacientes.porId('pb'));
  const n0 = A.falso.llamadas.length;
  B.reloj.avanzar(ESPERA_MS - 1);
  await B.nube.enReposo();
  assert.deepEqual(puts(A.falso, n0), []);
  B.reloj.avanzar(1);
  await B.nube.enReposo();
  assert.deepEqual(puts(A.falso, n0), ['p.bin', 'indice.bin']);
  assert.equal(B.nube.estado().fase, 'al-dia');
  assert.deepEqual((await leerNube(A.falso, 'indice.bin')).cuenta, { pacientes: 3, atenciones: 3 });
  // A, que sí tiene el índice viejo, ahora ve una copia distinta
  await A.nube.subirAhora();
  assert.equal(A.nube.estado().fase, 'distinta');
});

test('vistaNube con otra clave -> ErrorNube clave', async () => {
  const A = await laptopA();
  const B = await armar({ falso: A.falso, datos: false });
  await B.nube.conectar(await codigo(K2));
  await B.nube.enReposo();
  await assert.rejects(B.nube.vistaNube(), (e) => e instanceof ErrorNube && e.tipo === 'clave');
  await assert.rejects(B.nube.recuperar(), (e) => e instanceof ErrorNube && e.tipo === 'clave');
  assert.equal((await B.store.pacientes.todos()).length, 0);
});

test('parte dañada: recuperar rechaza y no escribe nada', async () => {
  const A = await laptopA();
  const mes = A.falso.archivos.get('a-2026-12.bin');
  mes.bytes = mes.bytes.slice();
  mes.bytes[mes.bytes.length - 1] ^= 1;
  const B = await armar({ falso: A.falso, datos: false });
  await B.nube.conectar(await codigo());
  await B.nube.enReposo();
  await assert.rejects(B.nube.recuperar(), (e) => e instanceof ErrorNube && e.tipo === 'otro');
  assert.equal((await B.store.pacientes.todos()).length, 0);
  assert.equal((await B.store.atenciones.todas()).length, 0);
  assert.equal((await B.store.copias()).length, 0);
  assert.equal(B.nube.estado().fase, 'distinta');
});

test('parte que falta o no coincide con la huella del índice: recuperar rechaza sin escribir', async () => {
  const A = await laptopA();
  const B = await armar({ falso: A.falso, datos: false });
  await B.nube.conectar(await codigo());
  await B.nube.enReposo();
  // p.bin reemplazado por otra parte válida (bien cifrada) que no coincide con el índice
  A.falso.archivos.set('p.bin', { ...A.falso.archivos.get('g.bin') });
  await assert.rejects(B.nube.recuperar(), { tipo: 'otro' });
  A.falso.archivos.delete('p.bin');
  await assert.rejects(B.nube.recuperar(), { tipo: 'otro' });
  assert.equal((await B.store.atenciones.todas()).length, 0);
});

test('reemplazarNube desde B vacía: la nube queda en cero y B al-dia', async () => {
  const A = await laptopA();
  const B = await armar({ falso: A.falso, datos: false });
  await B.nube.conectar(await codigo());
  await B.nube.enReposo();
  assert.equal(B.nube.estado().fase, 'distinta');
  await B.nube.reemplazarNube();
  assert.equal(B.nube.estado().fase, 'al-dia');
  const ind = await leerNube(A.falso, 'indice.bin');
  assert.deepEqual(ind.cuenta, { pacientes: 0, atenciones: 0 });
  assert.deepEqual(Object.keys(ind.partes).sort(), ['g.bin', 'p.bin']);
});

test('reemplazarNube sin red: termina en sin-red y reintenta', async () => {
  const A = await laptopA();
  const B = await armar({ falso: A.falso, datos: false });
  await B.nube.conectar(await codigo());
  await B.nube.enReposo();
  A.falso.fallarEn = 'p.bin';
  await B.nube.reemplazarNube();
  assert.equal(B.nube.estado().fase, 'sin-red');
  B.reloj.avanzar(REINTENTOS_MS[0]);
  await B.nube.enReposo();
  assert.equal(B.nube.estado().fase, 'al-dia');
  assert.deepEqual((await leerNube(A.falso, 'indice.bin')).cuenta, { pacientes: 0, atenciones: 0 });
});

test('clave nueva en la misma laptop: se sube todo de nuevo y solo la clave nueva lee el índice', async () => {
  const A = await laptopA();
  const n0 = A.falso.llamadas.length;
  await A.nube.conectar(await codigo(K2));
  await A.nube.enReposo();
  assert.equal(A.nube.estado().fase, 'al-dia');
  // con partes: {} el primer PUT de cada parte va sin sha (409/422) y se reintenta con el sha leído
  assert.deepEqual([...new Set(puts(A.falso, n0))].sort(), ['a-2026-11.bin', 'a-2026-12.bin', 'g.bin', 'indice.bin', 'p.bin']);
  for (const n of A.falso.archivos.keys()) await leerNube(A.falso, n, K2);
  assert.deepEqual((await leerNube(A.falso, 'indice.bin', K2)).cuenta, { pacientes: 2, atenciones: 3 });
  await assert.rejects(leerNube(A.falso, 'indice.bin', K1), { message: 'clave' });
});

test('clave nueva cuando la nube tiene una copia que no salió de esta laptop -> distinta', async () => {
  const A = await laptopA();
  const B = await armar({ falso: A.falso, datos: false });
  await B.nube.conectar(await codigo());
  await B.nube.enReposo();
  await B.nube.reemplazarNube();
  const n0 = A.falso.llamadas.length;
  await A.nube.conectar(await codigo(K2));
  await A.nube.enReposo();
  assert.equal(A.nube.estado().fase, 'distinta');
  assert.deepEqual(puts(A.falso, n0), []);
});

test('repositorio sin indice.bin: vistaNube -> null', async () => {
  const falso = crearRepoFalso();
  falso.sinRed = true;
  const { nube } = await armar({ falso });
  await nube.conectar(await codigo());
  await nube.enReposo();
  falso.sinRed = false;
  assert.equal(await nube.vistaNube(), null);
});

test('recuperar y reemplazar no corren a la vez que una subida', async () => {
  const A = await laptopA();
  let soltar = null;
  let retener = false;
  const fetch = async (url, init = {}) => {
    if (retener && init.method === 'PUT') {
      retener = false;
      await new Promise((r) => { soltar = r; });
    }
    return A.falso.fetch(url, init);
  };
  const B = await armar({ falso: A.falso, datos: false, fetch });
  await B.nube.conectar(await codigo());
  await B.nube.enReposo();
  await B.nube.recuperar();
  await B.store.pacientes.guardar({ id: 'pb', nombre: 'Prueba Cuatro, Lia' });
  retener = true;
  const sub = B.nube.subirAhora();
  while (!soltar) await new Promise((r) => setImmediate(r));
  let listo = false;
  const rec = B.nube.recuperar().then((x) => { listo = true; return x; });
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  assert.equal(listo, false, 'recuperar espera a la subida en curso');
  soltar();
  await sub;
  await rec;
  assert.ok(await B.store.pacientes.porId('pb'));
  const e = await B.store.kv.get('nubeEstado');
  assert.equal(e.shaIndice, A.falso.archivos.get('indice.bin').sha);
  B.reloj.avanzar(ESPERA_MS);
  await B.nube.enReposo();
  assert.equal(B.nube.estado().fase, 'al-dia');
});

test('sin conexión: vistaNube, recuperar y reemplazarNube rechazan sin red', async () => {
  const { falso, nube } = await armar();
  await assert.rejects(nube.vistaNube(), (e) => e instanceof ErrorNube);
  await assert.rejects(nube.recuperar(), (e) => e instanceof ErrorNube);
  await assert.rejects(nube.reemplazarNube(), (e) => e instanceof ErrorNube);
  assert.equal(falso.llamadas.length, 0);
});

// ---------- Tarea 5, ronda 1 ----------

const ticks = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

test('si recuperar o reemplazarNube fallan, se repone el temporizador del límite sin adelantarlo', async () => {
  const A = await laptopA();
  A.falso.limite = true;
  const B = await armar({ falso: A.falso, datos: false });
  await B.nube.conectar(await codigo());
  await B.nube.enReposo();
  assert.equal(B.nube.estado().fase, 'sin-red'); // esperando por el límite (vence en T0 + 1800000)
  B.reloj.avanzar(1000);
  await assert.rejects(B.nube.recuperar(), { tipo: 'limite' });
  await assert.rejects(B.nube.reemplazarNube(), { tipo: 'limite' });
  A.falso.limite = false;
  const n0 = A.falso.llamadas.length;
  B.reloj.avanzar(ESPERA_MS);
  await B.nube.enReposo();
  assert.equal(A.falso.llamadas.length, n0, 'no se adelantó a ESPERA_MS');
  B.reloj.avanzar(1800000 - 1000 - ESPERA_MS - 1);
  await B.nube.enReposo();
  assert.equal(A.falso.llamadas.length, n0);
  B.reloj.avanzar(1);
  await B.nube.enReposo();
  assert.ok(A.falso.llamadas.length > n0);
  assert.equal(B.nube.estado().fase, 'distinta');
});

test('si recuperar falla durante un reintento largo, el reintento conserva su vencimiento', async () => {
  const A = await laptopA();
  const B = await armar({ falso: A.falso, datos: false });
  await B.nube.conectar(await codigo());
  await B.nube.enReposo();
  A.falso.sinRed = true;
  for (const ms of [0, REINTENTOS_MS[0], REINTENTOS_MS[1]]) { // fallos 1, 2 y 3: el siguiente es a 600000
    if (ms === 0) await B.nube.subirAhora(); else { B.reloj.avanzar(ms); await B.nube.enReposo(); }
  }
  assert.equal(B.nube.estado().fase, 'sin-red');
  await assert.rejects(B.nube.recuperar(), { tipo: 'red' });
  A.falso.sinRed = false;
  const n0 = A.falso.llamadas.length;
  B.reloj.avanzar(REINTENTOS_MS[2] - 1);
  await B.nube.enReposo();
  assert.equal(A.falso.llamadas.length, n0);
  B.reloj.avanzar(1);
  await B.nube.enReposo();
  assert.ok(A.falso.llamadas.length > n0);
});

test('un índice sin generado se trata como dañado', async () => {
  const { falso, nube } = await armar();
  await nube.conectar(await codigo());
  await nube.enReposo();
  const cl = await derivarClave(K1);
  const ind = await leerNube(falso, 'indice.bin');
  delete ind.generado;
  falso.archivos.get('indice.bin').bytes = await cifrar(cl, ind);
  await assert.rejects(nube.vistaNube(), (e) => e instanceof ErrorNube && e.tipo === 'otro');
  await assert.rejects(nube.recuperar(), (e) => e instanceof ErrorNube && e.tipo === 'otro');
});

test('iniciar va por la cola: un conectar temprano no queda pisado por la conexión vieja', async () => {
  const A = await laptopA();
  const store = A.store;
  // la lectura de nubeEstado de iniciar queda retenida hasta que conectar haya podido avanzar
  const get = store.kv.get;
  let soltar = null;
  let retenida = false;
  store.kv.get = async (k) => {
    if (k === 'nubeEstado' && !retenida) { retenida = true; await new Promise((r) => { soltar = r; }); }
    return get(k);
  };
  const set = store.kv.set;
  store.kv.set = async (k, v) => { if (k === 'nubeConexion' && soltar) soltar(); return set(k, v); };
  const reloj = relojFalso();
  const nube = crearNube({ store, fetch: A.falso.fetch, reloj });
  const cod2 = await codigo(K2);
  const ini = nube.iniciar();
  const con = nube.conectar(cod2);
  await derivarClave(K2); // da tiempo a que conectar derive su clave
  await ticks(50);
  if (soltar) soltar(); // con la cola, conectar espera a iniciar: se suelta a mano
  await ini;
  await con;
  await nube.enReposo();
  reloj.avanzar(ARRANQUE_MS);
  await nube.enReposo();
  store.kv.get = get;
  store.kv.set = set;
  assert.equal((await store.kv.get('nubeConexion')).huella, await huellaClave(K2));
  assert.equal((await store.kv.get('nubeEstado')).huella, await huellaClave(K2));
  assert.equal(nube.estado().fase, 'al-dia');
  for (const n of A.falso.archivos.keys()) await leerNube(A.falso, n, K2);
});

test('iniciar con huella distinta conserva shaIndice y shaIndiceEnviado', async () => {
  const { store, falso } = await armar({ datos: false });
  await store.kv.set('nubeConexion', { repo: 'dueno/datos', token: LLAVE, k: Buffer.from(K2).toString('base64url'), huella: await huellaClave(K2) });
  await store.kv.set('nubeEstado', {
    huella: await huellaClave(K1), shaIndice: 'a'.repeat(40), shaIndiceEnviado: 'b'.repeat(40), indicePendiente: true,
    partes: { 'p.bin': { huella: 'x', sha: 'c' } }, ultimaSubida: '2026-01-01T00:00:00.000Z', pendienteDesde: null,
  });
  const nube = crearNube({ store, fetch: falso.fetch, reloj: relojFalso() });
  await nube.iniciar();
  assert.deepEqual(await store.kv.get('nubeEstado'), {
    huella: await huellaClave(K2), shaIndice: 'a'.repeat(40), shaIndiceEnviado: 'b'.repeat(40), indicePendiente: false,
    partes: {}, ultimaSubida: null, pendienteDesde: new Date(T0).toISOString(),
  });
  assert.equal(nube.estado().fase, 'pendiente');
});

test('iniciar: un error de IndexedDB al leer el estado -> error y se reintenta, no llave', async () => {
  const A = await laptopA();
  const get = A.store.kv.get;
  let fallar = true;
  A.store.kv.get = async (k) => {
    if (k === 'nubeEstado' && fallar) { fallar = false; throw new Error('idb'); }
    return get(k);
  };
  const reloj = relojFalso();
  const nube = crearNube({ store: A.store, fetch: A.falso.fetch, reloj });
  await nube.iniciar();
  assert.equal(nube.estado().fase, 'error');
  reloj.avanzar(REINTENTOS_MS[0] - 1);
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'error');
  reloj.avanzar(1);
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'al-dia');
  assert.equal(nube.estado().conectada, true);
  A.store.kv.get = get;
});

test('reemplazarNube no corre a la vez que una subida', async () => {
  const A = await laptopA();
  let soltar = null;
  let retener = false;
  const fetch = async (url, init = {}) => {
    if (retener && init.method === 'PUT') {
      retener = false;
      await new Promise((r) => { soltar = r; });
    }
    return A.falso.fetch(url, init);
  };
  const B = await armar({ falso: A.falso, fetch });
  await B.nube.conectar(await codigo());
  await B.nube.enReposo();
  assert.equal(B.nube.estado().fase, 'distinta');
  await B.nube.recuperar();
  await B.store.pacientes.guardar({ id: 'pb', nombre: 'Prueba Cuatro, Lia' });
  retener = true;
  const sub = B.nube.subirAhora();
  while (!soltar) await ticks(1);
  const n0 = A.falso.llamadas.length;
  let listo = false;
  const rem = B.nube.reemplazarNube().then(() => { listo = true; });
  await ticks(10);
  assert.equal(listo, false);
  assert.equal(A.falso.llamadas.length, n0, 'reemplazar no leyó nada mientras sube');
  soltar();
  await sub;
  await rem;
  assert.equal(B.nube.estado().fase, 'al-dia');
  assert.equal((await leerNube(A.falso, 'indice.bin')).cuenta.pacientes, 3);
});

test('otro equipo sube entre la lectura de reemplazarNube y su subida -> distinta, sin pisar esa copia', async () => {
  const A = await laptopA();
  let tocar = false;
  const fetch = async (url, init = {}) => {
    const r = await A.falso.fetch(url, init);
    if (tocar && (init.method || 'GET') === 'GET' && String(url).endsWith('/contents/indice.bin')) {
      tocar = false;
      // otra laptop escribe su índice justo después de esta lectura
      const otro = A.falso.archivos.get('indice.bin');
      A.falso.archivos.set('indice.bin', { bytes: otro.bytes, sha: 'd'.repeat(40) });
    }
    return r;
  };
  const B = await armar({ falso: A.falso, datos: false, fetch });
  await B.nube.conectar(await codigo());
  await B.nube.enReposo();
  const n0 = A.falso.llamadas.length;
  tocar = true;
  await B.nube.reemplazarNube();
  assert.equal(B.nube.estado().fase, 'distinta');
  assert.deepEqual(puts(A.falso, n0), []);
  assert.equal(A.falso.archivos.get('indice.bin').sha, 'd'.repeat(40));
});

// ---------- revisión final: I2, M1, M2, C1 ----------

const falso2 = crearRepoFalso();
const ticks2 = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

test('I2: al iniciar con conexión siempre comprueba; un cambio que el motor no vio se sube', async () => {
  const fabrica = new IDBFactory();
  const { falso, store, nube } = await armar({ store: await nuevoStore({ fabrica }) });
  await nube.conectar(await codigo());
  await nube.enReposo();
  // un cambio escrito sin motor escuchando (otra pestaña, o antes de arrancar la nube)
  const sinMotor = crearStore(await abrirDB(fabrica));
  await sinMotor.atenciones.guardar(ate('a9', 'p1', 2026, 12));
  const reloj = relojFalso();
  const otra = crearNube({ store, fetch: falso.fetch, reloj });
  await otra.iniciar();
  const n0 = falso.llamadas.length;
  reloj.avanzar(ARRANQUE_MS);
  await otra.enReposo();
  assert.deepEqual(puts(falso, n0).sort(), ['a-2026-12.bin', 'indice.bin']);
  assert.equal(otra.estado().fase, 'al-dia');
});

test('I2: un cambio durante un recuperar que falla deja pendiente y programa la subida', async () => {
  const { falso, store, nube, reloj } = await armar({ falso: falso2, fetch: (...a) => falso2.fetch(...a) });
  await nube.conectar(await codigo());
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'al-dia');
  const original = falso2.fetch;
  falso2.fetch = async () => {
    falso2.fetch = original;
    await store.atenciones.guardar(ate('a8', 'p2', 2026, 12)); // ella registra mientras tanto
    throw new TypeError('Failed to fetch');
  };
  await assert.rejects(nube.recuperar(), { tipo: 'red' });
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'pendiente');
  assert.ok(nube.estado().pendienteDesde);
  const n0 = falso.llamadas.length;
  reloj.avanzar(ESPERA_MS);
  await nube.enReposo();
  assert.deepEqual(puts(falso, n0).sort(), ['a-2026-12.bin', 'indice.bin']);
  assert.equal(nube.estado().fase, 'al-dia');
});

test('M1: un 409 del índice que sí se aplicó cuenta como éxito', async () => {
  const falso = crearRepoFalso();
  let truco = false;
  const fetch = async (url, init = {}) => {
    const r = await falso.fetch(url, init);
    if (truco && init.method === 'PUT' && String(url).endsWith('/indice.bin') && r.status < 300) {
      truco = false;
      return new Response(JSON.stringify({ message: 'conflict' }), { status: 409 });
    }
    return r;
  };
  const { store, nube, reloj } = await armar({ falso, fetch });
  await nube.conectar(await codigo());
  await nube.enReposo();
  truco = true;
  await store.atenciones.guardar(ate('a3', 'p1', 2026, 12));
  reloj.avanzar(ESPERA_MS);
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'al-dia');
  assert.equal((await store.kv.get('nubeEstado')).shaIndice, falso.archivos.get('indice.bin').sha);
  await store.atenciones.guardar(ate('a4', 'p1', 2026, 12));
  reloj.avanzar(ESPERA_MS);
  await nube.enReposo();
  assert.equal(nube.estado().fase, 'al-dia');
});

test('M2: con un 404 pasajero del índice, un conflicto en una parte no pisa la copia ajena', async () => {
  const A = await armar();
  await A.nube.conectar(await codigo());
  await A.nube.enReposo();
  const antes = new Map([...A.falso.archivos].map(([n, a]) => [n, a.sha]));
  let primero = true;
  const fetch = async (url, init = {}) => {
    if (primero && (init.method || 'GET') === 'GET' && String(url).endsWith('/indice.bin')) {
      primero = false;
      return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
    }
    return A.falso.fetch(url, init);
  };
  const B = await armar({ falso: A.falso, fetch });
  await B.store.pacientes.guardar({ id: 'p1', nombre: 'Prueba Uno, Ana Otra' });
  await B.nube.conectar(await codigo());
  await B.nube.enReposo();
  assert.equal(B.nube.estado().fase, 'distinta');
  for (const [n, sha] of antes) assert.equal(A.falso.archivos.get(n).sha, sha, n);
});

// Candado compartido en memoria (como navigator.locks) y un bus que entrega a las demás pestañas.
function candadoCompartido() {
  let cola = Promise.resolve();
  return (fn) => { const p = cola.then(() => fn()); cola = p.catch(() => {}); return p; };
}
function busCompartido() {
  const miembros = [];
  return () => {
    const yo = { fn: null };
    miembros.push(yo);
    return {
      enviar: (m) => { for (const o of miembros) if (o !== yo && o.fn) setImmediate(() => o.fn(structuredClone(m))); },
      alRecibir: (fn) => { yo.fn = fn; },
    };
  };
}

test('C1: dos pestañas sobre los mismos datos suben por turnos y la copia se recupera', async () => {
  const fabrica = new IDBFactory();
  const sA = crearStore(await abrirDB(fabrica));
  const sB = crearStore(await abrirDB(fabrica));
  await conDatos(sA);
  const falso = crearRepoFalso();
  const candado = candadoCompartido();
  const bus = busCompartido();
  const rA = relojFalso();
  const rB = relojFalso();
  const A = crearNube({ store: sA, fetch: falso.fetch, reloj: rA, candado, canal: bus() });
  const B = crearNube({ store: sB, fetch: falso.fetch, reloj: rB, candado, canal: bus() });
  await A.iniciar();
  await B.iniciar();
  const reposo = async () => { for (let i = 0; i < 4; i++) { await ticks2(10); await A.enReposo(); await B.enReposo(); } };

  await A.conectar(await codigo());
  await reposo();
  assert.equal(B.estado().conectada, true, 'B adopta la conexión hecha en A');

  // cambios en las dos pestañas y subidas a la vez
  await sB.atenciones.guardar(ate('b1', 'p2', 2026, 12));
  await sA.pacientes.guardar({ id: 'p3', nombre: 'Prueba Tres, Eva' });
  await reposo();
  rA.avanzar(ESPERA_MS);
  rB.avanzar(ESPERA_MS);
  await reposo();
  await sB.atenciones.guardar(ate('b2', 'p3', 2026, 11));
  await reposo();
  rB.avanzar(ESPERA_MS);
  rA.avanzar(ESPERA_MS);
  await reposo();
  rA.avanzar(ARRANQUE_MS);
  rB.avanzar(ARRANQUE_MS);
  await reposo();

  assert.notEqual(A.estado().fase, 'distinta');
  assert.notEqual(B.estado().fase, 'distinta');
  assert.equal(A.estado().fase, 'al-dia');
  assert.equal(B.estado().fase, 'al-dia');

  // el índice describe las partes que hay de verdad
  const ind = await leerNube(falso, 'indice.bin');
  const { huella } = await import('../../web/js/nube-partes.js');
  for (const [n, p] of Object.entries(ind.partes)) assert.equal(await huella(await leerNube(falso, n)), p.huella, n);
  assert.deepEqual(ind.cuenta, { pacientes: 3, atenciones: 4 });

  // una tercera laptop recupera todo
  const C = await armar({ falso, datos: false });
  await C.nube.conectar(await codigo());
  await C.nube.enReposo();
  assert.equal(C.nube.estado().fase, 'distinta');
  await C.nube.recuperar();
  assert.equal((await C.store.atenciones.todas()).length, 4);
  assert.equal((await C.store.pacientes.todos()).length, 3);
});

test('C1: guardar lo pendiente no pisa el estado que otra pestaña acaba de guardar', async () => {
  const fabrica = new IDBFactory();
  const sA = crearStore(await abrirDB(fabrica));
  const sB = crearStore(await abrirDB(fabrica));
  await conDatos(sA);
  const falso = crearRepoFalso();
  const candado = candadoCompartido();
  const rA = relojFalso();
  const rB = relojFalso();
  const A = crearNube({ store: sA, fetch: falso.fetch, reloj: rA, candado });
  await A.iniciar();
  await A.conectar(await codigo());
  await A.enReposo();
  const B = crearNube({ store: sB, fetch: falso.fetch, reloj: rB, candado }); // sin canal
  await B.iniciar();
  await sA.atenciones.guardar(ate('a5', 'p1', 2026, 12));
  rA.avanzar(ESPERA_MS);
  await A.enReposo();
  const sha = (await sA.kv.get('nubeEstado')).shaIndice;
  // B, con su copia vieja en memoria, ve un cambio propio
  await sB.atenciones.guardar(ate('b5', 'p2', 2026, 12));
  await ticks2(10);
  assert.equal((await sB.kv.get('nubeEstado')).shaIndice, sha);
  rB.avanzar(ESPERA_MS);
  await B.enReposo();
  assert.equal(B.estado().fase, 'al-dia');
});

// ---------- historial en la nube ----------
const mesHist = async (s) => `h-${(await s.historial.todas())[0].ts.slice(0, 7)}.bin`;

test('historial: la primera subida lleva la parte del mes y el índice la cuenta', async () => {
  const { falso, nube, store } = await armar({ store: await nuevoStore({ historial: true }) });
  await nube.conectar(await codigo());
  await nube.enReposo();
  const h = await mesHist(store);
  assert.deepEqual(puts(falso).map((r) => r.split('/').pop()), ['a-2026-11.bin', 'a-2026-12.bin', 'g.bin', h, 'p.bin', 'indice.bin']);
  const parte = await leerNube(falso, h);
  assert.deepEqual(parte.historial.map((e) => `${e.tipo}/${e.accion}`), ['paciente/creo', 'paciente/creo', 'atencion/creo', 'atencion/creo']);
  const ind = await leerNube(falso, 'indice.bin');
  assert.equal(ind.partes[h].n, 4);
  assert.deepEqual(ind.cuenta, { pacientes: 2, atenciones: 2 }, 'el historial no cuenta como atenciones');
  assert.equal(nube.estado().fase, 'al-dia');
});

test('historial: borrar una atención sube su mes, la parte del historial y el índice', async () => {
  const { falso, nube, store, reloj } = await armar({ store: await nuevoStore({ historial: true }) });
  await nube.conectar(await codigo());
  await nube.enReposo();
  const n0 = falso.llamadas.length;
  await store.atenciones.borrar('a2');
  reloj.avanzar(ESPERA_MS);
  await nube.enReposo();
  const h = await mesHist(store);
  assert.deepEqual(puts(falso, n0).map((r) => r.split('/').pop()).sort(), [h, 'indice.bin'].sort(), 'el mes vacío sale del índice; su archivo se deja');
  const parte = await leerNube(falso, h);
  assert.equal(parte.historial.at(-1).accion, 'borro');
  assert.equal(parte.historial.at(-1).antes.id, 'a2', 'la atención borrada queda guardada en la nube');
});

test('historial: al recuperar, la otra laptop recibe las líneas, anota la recuperación y la sube', async () => {
  const A = await armar({ store: await nuevoStore({ historial: true }) });
  await A.nube.conectar(await codigo());
  await A.nube.enReposo();
  const B = await armar({ falso: A.falso, datos: false, store: await nuevoStore({ historial: true }) });
  await B.nube.conectar(await codigo());
  await B.nube.enReposo();
  assert.equal(B.nube.estado().fase, 'distinta');
  await B.nube.recuperar();
  const hb = await B.store.historial.todas();
  const idsA = (await A.store.historial.todas()).map((e) => e.id);
  assert.ok(idsA.every((id) => hb.some((e) => e.id === id)), 'B tiene todas las líneas de A');
  assert.deepEqual(hb.filter((e) => e.tipo === 'operacion').map((e) => e.accion), ['nube']);
  B.reloj.avanzar(ESPERA_MS);
  await B.nube.enReposo();
  assert.equal(B.nube.estado().fase, 'al-dia');
  const h = await mesHist(A.store);
  assert.equal((await leerNube(A.falso, h)).historial.length, idsA.length + 1, 'la línea de B ya está en la nube');
});
