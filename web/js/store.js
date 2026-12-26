import { normalizarNombre } from './padron.js';
import { entradaRegistro, tituloAtencion } from './historial.js';

export const DEF_CFG = {
  estab: '', ups: 'Medicina', dniResp: '', nombreResp: '', turno: 'M',
  imprimirSello: true, sello1: '', sello2: '', sello3: '',
  defFin: '2', defEtnia: '', defDist: '', defCP: '',
};

const MAX_COPIAS = 10;
// claves de kv que son de este equipo: no viajan en el respaldo ni se reemplazan al restaurar una copia
export const KV_DEL_EQUIPO = ['respaldoHandle', 'configInstalador', 'nubeConexion', 'nubeEstado', 'equipoSesion', 'equipoDuena', 'equipoInicio'];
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
  // ---------- historial de cambios (ver historial.js) ----------
  // la hora de cada línea nunca se repite ni retrocede: así el orden es el mismo en cualquier laptop
  let ultimaMs = 0;
  const sello = () => {
    ultimaMs = Math.max(Date.now(), ultimaMs + 1);
    return { ts: new Date(ultimaMs).toISOString(), id: crypto.randomUUID() };
  };
  const porFecha = (a, b) => (String(a.ts) < String(b.ts) ? -1 : String(a.ts) > String(b.ts) ? 1 : String(a.id) < String(b.id) ? -1 : 1);
  const anotarOperacion = async (accion, datos) => {
    const e = { ...sello(), tipo: 'operacion', accion, datos };
    await db.put('historial', e);
    avisar('historial', e.id);
  };
  // Escribe (o borra, con nuevo = null) un registro y su línea del historial en la misma transacción.
  async function escribir(almacen, tipo, id, nuevo) {
    const e = await db.transaccion([almacen, 'historial'], 'readwrite', async (t) => {
      const st = t.objectStore(almacen);
      const antes = await db.pr(st.get(id));
      if (nuevo) st.put(nuevo); else if (antes) st.delete(id);
      const ent = entradaRegistro(tipo, antes || null, nuevo, sello());
      if (ent) t.objectStore('historial').put(ent);
      return ent;
    });
    avisar(almacen, id);
    if (e) avisar('historial', e.id);
  }

  const pacientes = {
    todos: () => db.getAll('pacientes'),
    porId: (id) => db.get('pacientes', id),
    guardar: async (p) => {
      const o = { ...p, editadoEnApp: true, actualizado: ahora() };
      await escribir('pacientes', 'paciente', o.id, o);
      return o;
    },
    // Escritura en bloque del padrón importado: respeta editadoEnApp tal como viene.
    guardarVarios: async (lista) => {
      if (!lista.length) return;
      await db.putMany('pacientes', lista);
      avisar('pacientes');
      await anotarOperacion('padron', { pacientes: lista.length });
    },
  };
  const atenciones = {
    todas: () => db.getAll('atenciones'),
    guardar: async (a) => { await escribir('atenciones', 'atencion', a.id, a); return a; },
    borrar: async (id) => { await escribir('atenciones', 'atencion', id, null); },
    dePaciente: async (id) => (await db.getAll('atenciones')).filter((a) => a.pacienteId === id),
  };
  // HIS de las demás integrantes del equipo: solo lectura y fuera de respaldos, copias, conteos y exportación
  const ajenas = {
    todas: () => db.getAll('ajenas'),
    dePaciente: async (id) => (await db.getAll('ajenas')).filter((a) => a.pacienteId === id),
    // Map pid → nombre de cada integrante, también de las que ya no están
    nombres: async () => new Map(((await db.get('equipo', 'estado'))?.personas || []).map((p) => [p.pid, p.nombre])),
  };
  // El motor del equipo debe saber que lo local volvió atrás, para no imponerles lo viejo a las demás.
  // en la misma transacción que restaura: si el equipo está sincronizando, se entera y vuelve a empezar
  // quitadas: las HIS que había y que la copia no trae. Cargar un respaldo nunca quita ninguna.
  const marcarRestaurado = async (t, quitadas = []) => {
    const eq = t.objectStore('equipo'), antes = await db.pr(eq.get('restaurado'));
    eq.put({ k: 'restaurado', ausentes: [...new Set([...(antes?.ausentes || []), ...quitadas])] });
  };
  const historial = {
    // de la más vieja a la más nueva
    todas: async () => (await db.getAll('historial')).sort(porFecha),
    // Devuelve una atención borrada. No pisa una que ya existe con ese id.
    restaurar: async (entradaId) => {
      const res = await db.transaccion(['atenciones', 'historial'], 'readwrite', async (t) => {
        const hs = t.objectStore('historial'), st = t.objectStore('atenciones');
        const e = await db.pr(hs.get(entradaId));
        if (!e || e.tipo !== 'atencion' || e.accion !== 'borro' || !esObj(e.antes) || typeof e.antes.id !== 'string' || !e.antes.id || !Array.isArray(e.antes.dx)) return { error: 'esa línea no se puede restaurar' };
        if (await db.pr(st.get(e.antes.id))) return { error: 'esa atención ya existe' };
        const rec = { ...e.antes, actualizado: ahora() };
        st.put(rec);
        const ent = { ...sello(), tipo: 'atencion', accion: 'restauro', refId: rec.id, titulo: tituloAtencion(rec), de: e.id };
        hs.put(ent);
        return { rec, ent };
      });
      if (res.error) throw new Error(res.error);
      avisar('atenciones', res.rec.id);
      avisar('historial', res.ent.id);
      return res.rec;
    },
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
      historial: await historial.todas(),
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
    // el historial no va en las copias internas: restaurar una copia no lo cambia
    const { historial: _h, ...datos } = await exportarRespaldo();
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
    await db.transaccion(['pacientes', 'atenciones', 'kv', 'equipo'], 'readwrite', async (t) => {
      const [pac, ats, kvs] = ['pacientes', 'atenciones', 'kv'].map((n) => t.objectStore(n));
      const trae = new Set(lista(d.atenciones).map((a) => a?.id));
      await marcarRestaurado(t, (await db.pr(ats.getAllKeys())).filter((x) => !trae.has(x)));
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
    const cuenta = { pacientes: lista(d.pacientes).length, atenciones: lista(d.atenciones).length };
    await anotarOperacion('copia', { motivo: c.motivo, ...cuenta });
    return cuenta;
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
      // el historial es opcional: lo que no tenga forma de entrada se descarta sin rechazar el respaldo
      const hist = (Array.isArray(obj.historial) ? obj.historial : []).filter((e) => esObj(e) && typeof e.id === 'string' && e.id !== '');
      return { config: obj.config || {}, pacientes: obj.pacientes, atenciones: obj.atenciones, kv: obj.kv || {}, historial: hist };
    }
    if (Array.isArray(obj.recs)) return desdeV1(obj);
    throw invalido();
  }

  // origen: 'respaldo' (un archivo) o 'nube' (recuperar de la nube); solo cambia la línea del historial.
  async function importarRespaldo(obj, { origen = 'respaldo' } = {}) {
    const d = validar(obj); // nada se escribe si es inválido
    await copia('antes de cargar respaldo');
    const noAplicada = [];
    await db.transaccion(['pacientes', 'atenciones', 'kv', 'historial', 'equipo'], 'readwrite', async (t) => {
      await marcarRestaurado(t);
      // las líneas del historial no cambian nunca: solo se agregan las que faltan
      const hs = t.objectStore('historial');
      const tengo = new Set(await db.pr(hs.getAllKeys()));
      for (const e of d.historial || []) if (!tengo.has(e.id)) { tengo.add(e.id); hs.put(e); }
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
    await anotarOperacion(origen === 'nube' ? 'nube' : 'respaldo', { pacientes: d.pacientes.length, atenciones: d.atenciones.length });
    return { pacientes: d.pacientes.length, atenciones: d.atenciones.length, configNoAplicada: noAplicada };
  }

  return {
    pacientes, atenciones, ajenas, historial, config, kv, archivos, avisar,
    copia, copias, restaurarCopia, exportarRespaldo, importarRespaldo,
    onCambio: (fn) => { oyentes.push(fn); },
  };
}
