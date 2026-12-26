// Envoltorio mínimo de IndexedDB con promesas. Sin librerías.
const NOMBRE = 'registroHIS';
const VERSION = 3;

const pr = (req) => new Promise((ok, mal) => {
  req.onsuccess = () => ok(req.result);
  req.onerror = () => mal(req.error);
});

const fin = (tx) => new Promise((ok, mal) => {
  tx.oncomplete = () => ok();
  tx.onerror = () => mal(tx.error);
  tx.onabort = () => mal(tx.error || new Error('transacción cancelada'));
});

// Migraciones: solo agregan stores; nunca borran nada.
function migrar(db) {
  const tiene = (n) => db.objectStoreNames.contains(n);
  if (!tiene('pacientes')) db.createObjectStore('pacientes', { keyPath: 'id' });
  if (!tiene('atenciones')) {
    const s = db.createObjectStore('atenciones', { keyPath: 'id' });
    s.createIndex('pacienteId', 'pacienteId');
  }
  if (!tiene('kv')) db.createObjectStore('kv', { keyPath: 'k' });
  if (!tiene('archivos')) db.createObjectStore('archivos', { keyPath: 'k' });
  if (!tiene('copias')) db.createObjectStore('copias', { autoIncrement: true });
  if (!tiene('historial')) db.createObjectStore('historial', { keyPath: 'id' }); // versión 2
  // versión 3: lo del equipo (equipo.js). ajenas: HIS de las demás, solo lectura; equipo: estado de la sincronización
  if (!tiene('ajenas')) db.createObjectStore('ajenas', { keyPath: 'id' }).createIndex('pacienteId', 'pacienteId');
  if (!tiene('equipo')) db.createObjectStore('equipo', { keyPath: 'k' });
}

// alCambiarVersion(): otra ventana abrió una versión nueva de la base; esta conexión ya se cerró.
// alBloquear(true|false): esta apertura espera a que se cierren otras ventanas (y cuando terminan).
// version: solo para pruebas (una versión futura de la base).
export async function abrirDB(idb = indexedDB, { alCambiarVersion = () => {}, alBloquear = () => {}, version = VERSION } = {}) {
  const req = idb.open(NOMBRE, version);
  let bloqueada = false;
  req.onupgradeneeded = () => migrar(req.result);
  req.onblocked = () => { bloqueada = true; alBloquear(true); };
  const db = await pr(req);
  if (bloqueada) alBloquear(false);
  // sin esto, una versión nueva abierta en otra ventana quedaría bloqueada sin mensaje
  db.onversionchange = () => { db.close(); alCambiarVersion(); };

  async function tx(store, modo, fn) {
    const t = db.transaction(store, modo);
    const hecho = fin(t);
    hecho.catch(() => {}); // evita rechazo sin manejar si fn falla
    let r;
    try {
      r = await fn(t);
    } catch (e) {
      try { t.abort(); } catch { /* ya terminada */ }
      throw e;
    }
    await hecho;
    return r;
  }

  return {
    raw: db,
    transaccion: tx,
    pr,
    get: (store, key) => tx(store, 'readonly', (t) => pr(t.objectStore(store).get(key))),
    getAll: (store) => tx(store, 'readonly', (t) => pr(t.objectStore(store).getAll())),
    getAllKeys: (store) => tx(store, 'readonly', (t) => pr(t.objectStore(store).getAllKeys())),
    put: (store, obj) => tx(store, 'readwrite', (t) => pr(t.objectStore(store).put(obj))).then(() => undefined),
    putMany: (store, objs) => tx(store, 'readwrite', (t) => {
      const s = t.objectStore(store);
      return Promise.all(objs.map((o) => pr(s.put(o))));
    }).then(() => undefined),
    delete: (store, key) => tx(store, 'readwrite', (t) => pr(t.objectStore(store).delete(key))).then(() => undefined),
  };
}

export async function pedirPersistencia(nav = (typeof navigator !== 'undefined' ? navigator : {})) {
  if (!nav || !nav.storage || typeof nav.storage.persist !== 'function') return 'no_soportado';
  try {
    return (await nav.storage.persist()) ? 'concedida' : 'negada';
  } catch {
    return 'negada';
  }
}
