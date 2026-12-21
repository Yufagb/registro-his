import { normalizarNombre } from './padron.js';

export const DEF_CFG = {
  estab: '', ups: 'Medicina', dniResp: '', nombreResp: '', turno: 'M',
  imprimirSello: true, sello1: '', sello2: '', sello3: '',
  defFin: '2', defEtnia: '', defDist: '', defCP: '',
};

const MAX_COPIAS = 10;
// claves de kv que son de este equipo: no viajan en el respaldo ni se reemplazan al restaurar una copia
export const KV_DEL_EQUIPO = ['respaldoHandle', 'configInstalador', 'nubeConexion', 'nubeEstado'];
const CAMPOS_PACIENTE_V1 = ['nombre', 'dni', 'hc', 'ff', 'cp', 'fnac', 'sexo', 'fin', 'etnia'];

// un aviso de onCambio que solo toca datos de este equipo (handle, conexión de la nube...): no es un cambio de datos
export const esDelEquipo = (almacen, clave) => almacen === 'kv' && KV_DEL_EQUIPO.includes(clave);

export function crearStore(db) {
  const oyentes = [];
  // los oyentes reciben (almacén, clave): p. ej. ('kv', 'ultimoRespaldo')
  const avisar = (almacen, clave) => { for (const f of oyentes) { try { f(almacen, clave); } catch { /* el oyente no debe romper la escritura */ } } };
  const ahora = () => new Date().toISOString();

  const put = async (store, o) => { await db.put(store, o); avisar(store, o.k ?? o.id); };

  const kv = {
    get: async (k) => (await db.get('kv', k))?.v,
    set: (k, v) => put('kv', { k, v }),
  };
  const archivos = {
    get: async (k) => (await db.get('archivos', k))?.v,
    set: (k, v) => put('archivos', { k, v }),
    // Varias entradas en una sola transacción: se guardan todas o ninguna.
    guardarVarios: async (entradas) => {
      const lista = Object.entries(entradas).map(([k, v]) => ({ k, v }));
      if (!lista.length) return;
      await db.putMany('archivos', lista);
      for (const e of lista) avisar('archivos', e.k);
    },
  };
  const config = {
    get: async () => ({ ...DEF_CFG, ...((await kv.get('config')) || {}) }),
    set: async (parcial) => kv.set('config', { ...((await kv.get('config')) || {}), ...parcial }),
  };
  const pacientes = {
    todos: () => db.getAll('pacientes'),
    porId: (id) => db.get('pacientes', id),
    guardar: async (p) => {
      const o = { ...p, editadoEnApp: true, actualizado: ahora() };
      await put('pacientes', o);
      return o;
    },
    // Escritura en bloque del padrón importado: respeta editadoEnApp tal como viene.
    guardarVarios: async (lista) => {
      if (!lista.length) return;
      await db.putMany('pacientes', lista);
      avisar('pacientes');
    },
  };
  const atenciones = {
    todas: () => db.getAll('atenciones'),
    guardar: async (a) => { await put('atenciones', a); return a; },
    borrar: async (id) => { await db.delete('atenciones', id); avisar('atenciones', id); },
    dePaciente: async (id) => (await db.getAll('atenciones')).filter((a) => a.pacienteId === id),
  };

  async function exportarRespaldo() {
    const todoKv = await db.getAll('kv');
    // el handle del archivo de respaldo y lo que escribió el instalador son de este equipo: no viajan
    const { config: cfg, ...resto } = Object.fromEntries(todoKv.map((e) => [e.k, e.v]));
    for (const k of KV_DEL_EQUIPO) delete resto[k];
    return {
      formato: 'registroHIS', version: 2, exportado: ahora(),
      config: cfg || {},
      pacientes: await db.getAll('pacientes'),
      atenciones: await db.getAll('atenciones'),
      kv: resto,
    };
  }

  // Copias internas, de la más vieja a la más nueva, cada una con su id: {id, fecha, motivo, datos}.
  async function copias() {
    return db.transaccion('copias', 'readonly', async (t) => {
      const st = t.objectStore('copias');
      const [claves, valores] = await Promise.all([db.pr(st.getAllKeys()), db.pr(st.getAll())]);
      return valores.map((v, i) => ({ id: claves[i], ...v }));
    });
  }

  async function copia(motivo) {
    const datos = await exportarRespaldo();
    await db.put('copias', { fecha: ahora(), motivo, datos });
    const claves = await db.getAllKeys('copias');
    for (const k of claves.slice(0, Math.max(0, claves.length - MAX_COPIAS))) await db.delete('copias', k);
    // No avisa a onCambio: evita bucles con el respaldo automático.
  }

  // Vuelve exactamente al estado de una copia interna: reemplaza pacientes, atenciones, config y kv
  // (salvo las claves de este equipo) en una sola transacción. Nunca toca archivos (manual, dosis).
  // Antes guarda una copia del estado actual, así también se puede deshacer.
  async function restaurarCopia(id) {
    const c = await db.get('copias', id);
    if (!c || !esObj(c.datos)) throw new Error('esa copia no existe');
    const d = c.datos;
    const lista = (x) => (Array.isArray(x) ? x : []);
    await copia('antes de restaurar copia');
    await db.transaccion(['pacientes', 'atenciones', 'kv'], 'readwrite', async (t) => {
      const [pac, ats, kvs] = ['pacientes', 'atenciones', 'kv'].map((n) => t.objectStore(n));
      const propias = (await db.pr(kvs.getAll())).filter((e) => KV_DEL_EQUIPO.includes(e.k));
      await Promise.all([db.pr(pac.clear()), db.pr(ats.clear()), db.pr(kvs.clear())]);
      // un registro dañado hace fallar el put y la transacción se deshace entera
      const pedir = (f) => { try { return db.pr(f()); } catch (e) { return Promise.reject(e); } };
      const kvCopia = Object.entries(esObj(d.kv) ? d.kv : {}).filter(([k]) => !KV_DEL_EQUIPO.includes(k) && k !== 'config');
      await Promise.all([
        ...lista(d.pacientes).map((p) => pedir(() => pac.put(p))),
        ...lista(d.atenciones).map((a) => pedir(() => ats.put(a))),
        ...kvCopia.map(([k, v]) => pedir(() => kvs.put({ k, v }))),
        ...(esObj(d.config) && Object.keys(d.config).length ? [pedir(() => kvs.put({ k: 'config', v: d.config }))] : []),
        ...propias.map((e) => pedir(() => kvs.put(e))),
      ]);
    });
    avisar('respaldo');
    return { pacientes: lista(d.pacientes).length, atenciones: lista(d.atenciones).length };
  }

  const esObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  const invalido = () => new Error('respaldo inválido');
  const ms = (v) => {
    if (typeof v === 'number') return v;
    if (typeof v === 'string' && v) { const t = Date.parse(v); return Number.isNaN(t) ? -Infinity : t; }
    return -Infinity;
  };
  const stamp = (a) => ms(a.actualizado !== undefined && a.actualizado !== '' ? a.actualizado : a.ts);

  function desdeV1(obj) {
    if (obj.cfg !== undefined && !esObj(obj.cfg)) throw invalido();
    const recs = obj.recs;
    if (!recs.every(esObj)) throw invalido();
    const grupos = new Map();
    for (const r of recs) {
      const clave = r.dni ? 'dni:' + r.dni : 'nom:' + normalizarNombre(r.nombre || '');
      if (!grupos.has(clave)) grupos.set(clave, []);
      grupos.get(clave).push(r);
    }
    const t = ahora();
    const pacs = [];
    const ats = [];
    for (const [clave, rs] of grupos) {
      const reciente = rs.reduce((a, b) => ((b.ts || 0) >= (a.ts || 0) ? b : a));
      const f = reciente.ts ? new Date(reciente.ts).toISOString() : '';
      const p = {
        id: 'v1:' + clave, // determinista: reimportar no duplica
        parentesco: '', telefono: '', obs: '',
        editadoEnApp: false, origen: 'respaldo_v1', creado: t, actualizado: f,
      };
      for (const k of CAMPOS_PACIENTE_V1) p[k] = reciente[k] == null ? '' : String(reciente[k]);
      pacs.push(p);
      for (const r of rs) {
        const id = r.id != null && r.id !== '' ? String(r.id) : 'v1:' + (r.ts || 0) + ':' + normalizarNombre(r.nombre || '');
        ats.push({ ...r, id, pacienteId: p.id });
      }
    }
    const cfg = { ...(obj.cfg || {}) };
    delete cfg.anio; delete cfg.mes;
    return { config: cfg, pacientes: pacs, atenciones: ats, kv: {} };
  }

  function validar(obj) {
    if (!esObj(obj)) throw invalido();
    if (obj.formato === 'registroHIS' && obj.version === 2) {
      const lista = (x) => Array.isArray(x) && x.every((e) => esObj(e) && typeof e.id === 'string' && e.id !== '');
      if (!lista(obj.pacientes) || !lista(obj.atenciones)) throw invalido();
      if (obj.config !== undefined && !esObj(obj.config)) throw invalido();
      if (obj.kv !== undefined && !esObj(obj.kv)) throw invalido();
      return { config: obj.config || {}, pacientes: obj.pacientes, atenciones: obj.atenciones, kv: obj.kv || {} };
    }
    if (Array.isArray(obj.recs)) return desdeV1(obj);
    throw invalido();
  }

  async function importarRespaldo(obj) {
    const d = validar(obj); // nada se escribe si es inválido
    await copia('antes de cargar respaldo');
    const noAplicada = [];
    await db.transaccion(['pacientes', 'atenciones', 'kv'], 'readwrite', async (t) => {
      const mezclar = async (nombre, items) => {
        const st = t.objectStore(nombre);
        const locales = new Map((await db.pr(st.getAll())).map((x) => [x.id, x]));
        for (const it of items) {
          const l = locales.get(it.id);
          if (l && stamp(it) <= stamp(l)) continue; // el dato local más nuevo (o igual) gana
          st.put(it);
        }
      };
      await mezclar('pacientes', d.pacientes);
      await mezclar('atenciones', d.atenciones);
      const kvs = t.objectStore('kv');
      for (const [k, v] of Object.entries(d.kv)) {
        if (k === 'config' || KV_DEL_EQUIPO.includes(k)) continue;
        if (!(await db.pr(kvs.get(k)))) kvs.put({ k, v });
      }
      if (Object.keys(d.config).length) {
        const guardada = (await db.pr(kvs.get('config')))?.v || {};
        const inst = (await db.pr(kvs.get('configInstalador')))?.v || {};
        const nueva = { ...guardada };
        // el respaldo gana sobre un valor vacío, genérico o escrito por el instalador; lo que ella
        // escribió en este equipo se mantiene y se informa
        for (const [k, v] of Object.entries(d.config)) {
          const local = guardada[k];
          if (!(k in guardada) || local === DEF_CFG[k] || (k in inst && local === inst[k])) nueva[k] = v;
          else if (local !== v) noAplicada.push(k);
        }
        kvs.put({ k: 'config', v: nueva });
      }
    });
    avisar('respaldo');
    return { pacientes: d.pacientes.length, atenciones: d.atenciones.length, configNoAplicada: noAplicada };
  }

  return {
    pacientes, atenciones, config, kv, archivos,
    copia, copias, restaurarCopia, exportarRespaldo, importarRespaldo,
    onCambio: (fn) => { oyentes.push(fn); },
  };
}
