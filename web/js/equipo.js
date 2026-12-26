// Motor del equipo: baja y sube pacientes y HIS, cifrados. Sin DOM. Primero se guarda aquí; la red va después
// y nunca bloquea una escritura. Los identificadores locales no cambian: los remotos se traducen.
// Almacén 'equipo': 'p:<local>' {base, act, v, r, eq, rec} · 'a:<remoto>' {l, v} · 'h:<id>' {j, v, borrada} ·
// 'estado' {pid, cp, ch, eq, personas, ultima, malos} · 'restaurado' {ausentes} · 'salida' {pid, eq} (lo que queda al salir).
import { claveDeRegistros, cifrarRegistro, descifrarRegistro } from './equipo-clave.js';
import { ErrorEquipo } from './equipo-firebase.js';
import { camposDe, iguales, masNuevo, unirCampos, emparejar, buscarPersona } from './equipo-union.js';

export const CADA_MS = 300000;
const ESPERA_MS = 4000, REINTENTOS_MS = [30000, 120000, 300000], HORA_MS = 3600000, MARGEN_MS = 120000, PAGINA = 300, LOTE = 200;
const TODOS = ['pacientes', 'atenciones', 'ajenas', 'equipo'];
const relojReal = { poner: (f, ms) => setTimeout(f, ms), quitar: (id) => clearTimeout(id) };
const vacio = new Uint8Array(0);
const RESTAURADO = new Error('se restauró una copia durante la vuelta');

// Lo que escribió otra persona se muestra en esta pantalla: solo entra con la forma de una atención.
const plano = (v) => (typeof v === 'boolean' || typeof v === 'number' ? v : typeof v === 'string' ? v : '');
function limpiarHis(o) {
  const out = {};
  for (const [k, v] of Object.entries(o)) if (k !== 'dx') out[k] = plano(v);
  for (const k of ['anio', 'mes', 'dia']) { out[k] = Number(o[k]); if (!Number.isInteger(out[k])) throw new Error('forma'); }
  out.ts = Number(o.ts) || 0;
  out.dx = o.dx.map((d) => {
    if (!d || typeof d !== 'object') throw new Error('forma');
    const x = {}; for (const [k, v] of Object.entries(d)) x[k] = plano(v);
    return { ...x, cod: String(x.cod ?? ''), desc: String(x.desc ?? ''), lab: [0, 1, 2].map((i) => String(plano(d.lab?.[i]))) };
  });
  return out;
}

export function crearEquipo({ store, db, fb, token, sesion, reloj = relojReal, candado = (f) => f(), recursos = null }) {
  let timer = null, enCurso = null, otra = false, fallos = 0, atascos = 0, activo = false, mio = false;
  let estado = { fase: 'pendiente', ultima: '', personas: [], danados: 0, rechazados: 0, deOtras: 0 };
  const rechazados = new Map(); // fila → contenido que el servidor no aceptó: no se reintenta hasta que cambie
  const oyentes = [];
  const poner = (x) => { estado = { ...estado, ...x }; for (const f of oyentes) { try { f(estado); } catch { /* el oyente no frena */ } } };
  const avisar = (...a) => { mio = true; try { store.avisar(...a); } finally { mio = false; } };
  const clave = claveDeRegistros(sesion.k);

  const filas = async (t) => new Map((await db.pr(t.objectStore('equipo').getAll())).map((x) => [x.k, x]));
  // Al volver a entrar la misma persona sigue con lo que ya sabía; si es otra, se empieza de cero.
  async function prepararEstado() {
    const e = await db.get('equipo', 'estado');
    if (e && e.pid === sesion.pid) return;
    if (!e) await store.copia('antes de compartir con el equipo');
    await db.transaccion(['equipo', 'ajenas'], 'readwrite', async (t) => {
      const eq = t.objectStore('equipo'), s = await db.pr(eq.get('salida')), sigue = !e && s && s.pid === sesion.pid;
      if (!sigue) { eq.clear(); t.objectStore('ajenas').clear(); }
      eq.delete('salida');
      eq.put({ k: 'estado', pid: sesion.pid, eq: sigue ? s.eq : crypto.randomUUID() });
    });
  }
  const sinRestaurar = async (t) => { if (await db.pr(t.objectStore('equipo').get('restaurado'))) throw RESTAURADO; };
  const guardarEstado = (e) => db.put('equipo', e);

  // Todo lo nuevo de una colección. El próximo cursor es la hora del servidor menos un margen: no depende
  // del reloj de esta computadora ni vuelve a leer lo viejo.
  async function bajar(coleccion, desdeT) {
    const docs = []; let cursor = desdeT ? { t: desdeT } : null, leido = '';
    for (;;) {
      const p = await fb.desde(coleccion, cursor, PAGINA, await token());
      leido ||= p.leido; docs.push(...p.docs);
      if (p.docs.length < PAGINA) break;
      cursor = { t: p.docs.at(-1).datos.t, id: p.docs.at(-1).id };
    }
    return { docs, t: leido ? new Date(Date.parse(leido) - MARGEN_MS).toISOString() : desdeT };
  }
  // Un registro que no se puede abrir se salta y se cuenta: no frena a los demás.
  async function abrir(tipo, docs) {
    const k = await clave, out = [], malos = [];
    for (const d of docs) {
      if (d.datos.borrada) { out.push({ ...d, obj: null }); continue; }
      try {
        let obj = await descifrarRegistro(k, tipo, d.id, d.datos.c);
        if (!obj || typeof obj !== 'object' || (tipo === 'his' && !Array.isArray(obj.dx))) throw new Error('forma');
        if (tipo === 'pacientes') obj = { ...camposDe(obj), ...Object.fromEntries(['actualizado', 'creado', 'origen', 'eq'].map((c) => [c, String(obj[c] ?? '')])) };
        else if (d.datos.autor !== sesion.pid) obj = limpiarHis(obj);
        out.push({ ...d, obj });
      } catch { malos.push(d.id); }
    }
    return { docs: out, malos };
  }

  // Tras restaurar una copia o un respaldo, lo local puede ser más viejo que lo compartido: gana lo más nuevo.
  // Y las HIS que la copia no tenía vuelven: que falten en una copia vieja no es haberlas borrado.
  async function trasRestaurar() {
    const marca = await db.get('equipo', 'restaurado');
    if (!marca) return;
    await db.transaccion(['pacientes', 'atenciones', 'equipo'], 'readwrite', async (t) => {
      const ps = t.objectStore('pacientes'), eq = t.objectStore('equipo'), fs = await filas(t);
      const locales = new Map((await db.pr(ps.getAll())).map((p) => [p.id, p]));
      for (const f of fs.values()) {
        if (!f.k.startsWith('p:')) continue;
        const id = f.k.slice(2), l = locales.get(id);
        if (!l) ps.put({ editadoEnApp: true, origen: 'equipo', creado: f.act, ...f.base, id, actualizado: f.act });
        else if (!iguales(camposDe(l), f.base) && !masNuevo(l.actualizado, f.act)) ps.put({ ...l, ...f.base, actualizado: f.act });
      }
      const at = t.objectStore('atenciones'), aqui = new Map((await db.pr(at.getAll())).map((a) => [a.id, a]));
      const { localDe, remotoDe } = mapas(fs), ausentes = new Set(fs.get('restaurado')?.ausentes || marca.ausentes);
      for (const f of fs.values()) {
        if (!f.k.startsWith('h:') || f.borrada || !f.j) continue;
        const id = f.k.slice(2), l = aqui.get(id), h = JSON.parse(f.j);
        if (l ? contenidoHis(l, remotoDe) === f.j || masNuevo(l.actualizado, h.actualizado) : !ausentes.has(id)) continue;
        at.put({ ...h, id, pacienteId: localDe.get(h.pacienteId) || h.pacienteId });
      }
      eq.delete('restaurado');
    });
    avisar('pacientes'); avisar('atenciones');
  }

  async function recibirPacientes(docs) {
    if (!docs.length) return false;
    return db.transaccion(['pacientes', 'equipo', 'ajenas'], 'readwrite', async (t) => {
      await sinRestaurar(t);
      const ps = t.objectStore('pacientes'), eq = t.objectStore('equipo'), aj = t.objectStore('ajenas');
      const fs = await filas(t), locales = new Map((await db.pr(ps.getAll())).map((p) => [p.id, p]));
      const localDe = new Map(), usados = new Map();
      for (const f of fs.values()) {
        if (f.k.startsWith('p:')) { localDe.set(f.r, f.k.slice(2)); usados.set(f.k.slice(2), f); }
        if (f.k.startsWith('a:')) localDe.set(f.k.slice(2), f.l);
      }
      for (const d of docs) if (!localDe.has(d.id) && locales.has(d.id)) { localDe.set(d.id, d.id); if (!usados.has(d.id)) usados.set(d.id, { eq: d.obj.eq }); }
      const remoto = (d) => ({ ...camposDe(d.obj), id: d.id, eq: d.obj.eq, actualizado: d.obj.actualizado });
      for (const [r, l] of emparejar([...locales.values()], usados, docs.filter((d) => !localDe.has(d.id)).map(remoto))) localDe.set(r, l);
      // dos fichas de la misma persona, hechas en computadoras distintas, pueden llegar juntas: cada una que
      // entra se compara con las que ya están (solo con las que comparten DNI, HC o fecha de nacimiento)
      const indice = new Map(), llaves = (p) => ['dni', 'hc', 'fnac'].filter((k) => p[k]).map((k) => `${k}:${p[k]}`);
      const indexar = (p) => { for (const c of llaves(p)) { if (!indice.has(c)) indice.set(c, new Set()); indice.get(c).add(p.id); } };
      for (const p of locales.values()) indexar(p);
      const repetida = (r) => {
        const ids = new Set(llaves(r).flatMap((c) => [...(indice.get(c) || [])]));
        return buscarPersona([...ids].filter((id) => fs.has(`p:${id}`) && fs.get(`p:${id}`).eq !== r.eq).map((id) => locales.get(id)), r)?.id;
      };
      let cambio = false;
      const guardar = (f) => { fs.set(f.k, f); eq.put(f); };
      for (const d of docs) {
        const r = remoto(d), id = localDe.get(d.id) || repetida(r) || d.id, local = locales.get(id), f = fs.get(`p:${id}`), a = fs.get(`a:${d.id}`);
        if ((f && f.r === d.id && f.v === d.version) || (a && a.v === d.version)) continue;
        const nueva = { k: `p:${id}`, base: camposDe(r), act: r.actualizado, v: d.version, r: d.id, eq: d.obj.eq, rec: f ? f.rec : !local };
        if (!local) {
          const p = { editadoEnApp: true, origen: d.obj.origen || 'equipo', creado: d.obj.creado || r.actualizado, ...camposDe(r), id, actualizado: r.actualizado };
          ps.put(p); locales.set(id, p); indexar(p); cambio = true;
        } else {
          const misma = f && f.r === d.id;
          const u = unirCampos(misma ? f.base : null, local, r);
          if (!iguales(u, camposDe(local))) { const p = { ...local, ...u, editadoEnApp: true }; ps.put(p); locales.set(id, p); cambio = true; }
        }
        localDe.set(d.id, id);
        // dos fichas remotas de la misma persona: todas las computadoras siguen escribiendo en la de menor id
        const principal = !f || f.r === d.id || d.id < f.r;
        if (principal) { if (f && f.r !== d.id) guardar({ k: `a:${f.r}`, l: id, v: f.v }); guardar(nueva); }
        if (d.id !== id || !principal) guardar({ k: `a:${d.id}`, l: id, v: d.version });
        if (d.id !== id) for (const h of await db.pr(aj.index('pacienteId').getAll(d.id))) aj.put({ ...h, pacienteId: id });
      }
      return cambio;
    });
  }

  const contenidoHis = (a, remotoDe) => JSON.stringify({ ...a, pacienteId: remotoDe.get(a.pacienteId) || a.pacienteId });
  const mapas = (fs) => {
    const localDe = new Map(), remotoDe = new Map();
    for (const f of fs.values()) {
      if (f.k.startsWith('p:')) { remotoDe.set(f.k.slice(2), f.r); localDe.set(f.r, f.k.slice(2)); }
      if (f.k.startsWith('a:')) localDe.set(f.k.slice(2), f.l);
    }
    return { localDe, remotoDe };
  };

  // Las ajenas van a su almacén. Las propias cambian aquí si esta computadora no las tocó o las tocó antes.
  async function recibirHis(docs) {
    const r = { ajenas: false, propias: false, borrar: [] };
    if (!docs.length) return r;
    await db.transaccion(['atenciones', 'equipo', 'ajenas'], 'readwrite', async (t) => {
      await sinRestaurar(t);
      const at = t.objectStore('atenciones'), eq = t.objectStore('equipo'), aj = t.objectStore('ajenas');
      const fs = await filas(t), { localDe, remotoDe } = mapas(fs);
      for (const d of docs) {
        const aqui = d.obj && { ...d.obj, id: d.id, pacienteId: localDe.get(d.obj.pacienteId) || d.obj.pacienteId };
        if (d.datos.autor !== sesion.pid) {
          const previa = await db.pr(aj.get(d.id));
          if (!aqui) { if (previa) { aj.delete(d.id); r.ajenas = true; } continue; }
          if (previa && previa.v === d.version) continue;
          aj.put({ ...aqui, autor: d.datos.autor, v: d.version }); r.ajenas = true;
          continue;
        }
        const f = fs.get(`h:${d.id}`);
        if (f && f.v === d.version) continue;
        const local = await db.pr(at.get(d.id)), jr = d.obj ? JSON.stringify(d.obj) : '';
        const limpia = local ? !!f && !f.borrada && contenidoHis(local, remotoDe) === f.j : !f || !!f.borrada;
        const fila = { k: `h:${d.id}`, j: jr, v: d.version, borrada: !d.obj };
        eq.put(fila); fs.set(fila.k, fila);
        // una borrada que aquí aparece sin historia (de un respaldo viejo) sigue borrada, salvo que sea más nueva
        const entra = limpia || (local && d.obj && !masNuevo(local.actualizado, d.obj.actualizado))
          || (local && !f && !d.obj && !masNuevo(local.actualizado, d.datos.t));
        if (!entra) continue;
        if (aqui) { if (!local || contenidoHis(local, remotoDe) !== jr) { at.put(aqui); r.propias = true; } } else if (local) r.borrar.push(d.id);
      }
    });
    return r;
  }

  // Sube en lotes. Si alguien cambió algo en medio, va de a uno y lo que choca queda para la próxima vuelta; lo
  // que el servidor no acepta (muy grande, o una HIS que ya es de otra) se aparta y no frena a los demás.
  async function subir(todos) {
    const firma = (x) => x.fila.j ?? JSON.stringify(x.fila.base);
    const items = todos.filter((x) => rechazados.get(x.fila.k) !== firma(x));
    let faltan = 0;
    const enviar = async (grupo) => {
      const res = await fb.confirmar(grupo.map((x) => x.escritura), await token());
      await db.putMany('equipo', grupo.map((x, i) => ({ ...x.fila, v: res[i].version })));
      for (const x of grupo) rechazados.delete(x.fila.k);
    };
    for (let i = 0; i < items.length; i += LOTE) {
      const grupo = items.slice(i, i + LOTE);
      try { await enviar(grupo); } catch (e) {
        if (e.motivo !== 'choque' && (e.motivo !== 'permiso' || await laQuitaron())) throw e;
        for (const x of grupo) {
          try { await enviar([x]); } catch (e2) {
            if (e2.motivo === 'choque') faltan++;
            else if (e2.motivo === 'permiso' && !(await laQuitaron())) rechazados.set(x.fila.k, firma(x));
            else throw e2;
          }
        }
      }
    }
    return faltan;
  }

  // Todo lo local en una sola lectura, y nunca justo después de restaurar una copia.
  const foto = () => db.transaccion(TODOS, 'readonly', async (t) => {
    await sinRestaurar(t);
    const [ps, ats, aj, fs] = await Promise.all([...['pacientes', 'atenciones'].map((n) => db.pr(t.objectStore(n).getAll())), db.pr(t.objectStore('ajenas').getAllKeys()), filas(t)]);
    return { ps, ats, fs, deOtras: new Set(aj) };
  });
  async function subirPacientes(eqId) {
    const { ps, fs } = await foto(), k = await clave, items = [];
    for (const p of ps) {
      const f = fs.get(`p:${p.id}`), c = camposDe(p);
      if (f && iguales(c, f.base)) continue;
      const act = p.actualizado || new Date(0).toISOString(), r = f ? f.r : p.id, eq = f ? f.eq : eqId;
      const obj = { ...c, actualizado: act, creado: p.creado || act, origen: p.origen || '', eq };
      items.push({
        fila: { k: `p:${p.id}`, base: c, act, r, eq, rec: f ? f.rec : false },
        escritura: fb.poner(`pacientes/${r}`, { c: await cifrarRegistro(k, 'pacientes', r, obj), por: sesion.pid }, { conHora: 't', ...(f ? { version: f.v } : { existe: false }) }),
      });
    }
    return subir(items);
  }
  async function subirHis() {
    const { ps, ats, fs, deOtras } = await foto(), k = await clave;
    const { remotoDe } = mapas(fs), hay = new Set(ps.map((p) => p.id)), items = [];
    let esperan = 0;
    poner({ deOtras: ats.filter((a) => deOtras.has(a.id)).length });
    const agregar = async (id, obj, f) => items.push({
      fila: { k: `h:${id}`, j: obj ? JSON.stringify(obj) : '', borrada: !obj },
      escritura: fb.poner(`his/${id}`, { c: obj ? await cifrarRegistro(k, 'his', id, obj) : vacio, autor: sesion.pid, borrada: !obj }, { conHora: 't', ...(f ? { version: f.v } : { existe: false }) }),
    });
    for (const a of ats) {
      if (deOtras.has(a.id)) continue; // vino en un respaldo de otra integrante: es de ella (se avisa)
      // su paciente todavía no subió (chocó): la HIS espera, para no apuntar a alguien que no existe
      if (hay.has(a.pacienteId) && !remotoDe.has(a.pacienteId)) { esperan++; continue; }
      const f = fs.get(`h:${a.id}`), j = contenidoHis(a, remotoDe);
      if (!f || f.borrada || f.j !== j) await agregar(a.id, JSON.parse(j), f);
    }
    const mias = new Set(ats.map((a) => a.id));
    for (const f of fs.values()) if (f.k.startsWith('h:') && !f.borrada && !mias.has(f.k.slice(2))) await agregar(f.k.slice(2), null, f);
    return esperan + await subir(items);
  }

  async function vuelta() {
    await prepararEstado();
    await trasRestaurar();
    const e = await db.get('equipo', 'estado');
    const personas = (await fb.listar('personas', await token())).map((d) => ({ pid: d.id, nombre: d.datos.nombre, area: d.datos.area, activa: d.datos.activa, admin: d.datos.admin, usuario: d.datos.usuario, invitada: !!d.datos.invitacion }));
    const bp = await bajar('pacientes', e.cp), p = await abrir('pacientes', bp.docs);
    if (await recibirPacientes(p.docs)) avisar('pacientes');
    const bh = await bajar('his', e.ch), h = await abrir('his', bh.docs);
    const r = await recibirHis(h.docs);
    for (const id of r.borrar) { mio = true; try { await store.atenciones.borrar(id); } finally { mio = false; } }
    if (r.propias) avisar('atenciones');
    const malos = new Set(e.malos || []);
    for (const [col, x] of [['p', p], ['h', h]]) { for (const d of x.docs) malos.delete(`${col}:${d.id}`); for (const id of x.malos) malos.add(`${col}:${id}`); }
    e.malos = [...malos];
    Object.assign(e, { cp: bp.t, ch: bh.t, personas });
    await guardarEstado(e);
    if (r.ajenas || JSON.stringify(personas) !== JSON.stringify(estado.personas)) { poner({ personas }); avisar('ajenas'); }
    const faltan = await subirPacientes(e.eq) + await subirHis();
    if (recursos) await recursos({ fb, token, clave: await clave, sesion });
    e.ultima = new Date().toISOString();
    await guardarEstado(e);
    poner({ ultima: e.ultima, danados: e.malos.length, rechazados: rechazados.size });
    return faltan;
  }

  async function vueltaEntera() {
    for (let i = 0; ; i++) {
      try { return await vuelta(); } catch (e) { if (e !== RESTAURADO || i >= 4) throw e; }
    }
  }

  // ¿De verdad la quitaron (o entró con otra invitación)? Su propia cuenta se lee siempre; su persona, no.
  async function laQuitaron() {
    const id = await token();
    try { if (!(await fb.leer(`cuentas/${sesion.uid}`, id))) return false; } catch { return false; }
    try { await fb.leer(`personas/${sesion.pid}`, id); return false; } catch (e) { return e.motivo === 'permiso'; }
  }

  // Borra lo que vino de las demás. Se queda con sus HIS y sus pacientes, y con lo que no llegó a subir. También
  // con lo que sabe de ellos, para que al volver a entrar no se dupliquen ni revivan los borrados.
  async function salir() {
    parar();
    await candado(vaciar);
    avisar('ajenas'); avisar('pacientes');
  }
  async function vaciar() {
    await db.transaccion(TODOS, 'readwrite', async (t) => {
      const fs = await filas(t), ps = t.objectStore('pacientes');
      const quitados = new Set(), conHis = new Set((await db.pr(t.objectStore('atenciones').getAll())).map((a) => a.pacienteId));
      for (const p of await db.pr(ps.getAll())) {
        const f = fs.get(`p:${p.id}`);
        if (f && f.rec && !conHis.has(p.id) && iguales(camposDe(p), f.base)) { ps.delete(p.id); quitados.add(p.id); }
      }
      t.objectStore('ajenas').clear();
      const eq = t.objectStore('equipo'), e = fs.get('estado');
      for (const f of fs.values()) if ((f.k.startsWith('p:') && quitados.has(f.k.slice(2))) || (f.k.startsWith('a:') && quitados.has(f.l))) eq.delete(f.k);
      eq.delete('estado');
      if (e) eq.put({ k: 'salida', pid: e.pid, eq: e.eq });
    });
    await db.delete('kv', 'equipoSesion');
  }

  function programar(ms) { reloj.quitar(timer); if (activo) timer = reloj.poner(() => { sincronizar(); }, ms); }
  function parar() { activo = false; reloj.quitar(timer); }

  function sincronizar() {
    if (enCurso) { otra = true; return enCurso; }
    enCurso = (async () => {
      poner({ fase: 'sincronizando' });
      try {
        const faltan = await candado(vueltaEntera);
        fallos = 0; atascos = faltan ? atascos + 1 : 0; poner({ fase: faltan ? 'pendiente' : 'al-dia' });
        programar(otra ? ESPERA_MS : (faltan && REINTENTOS_MS[atascos - 1]) || CADA_MS); // nunca más de CADA_MS: hay que seguir bajando
      } catch (e) {
        const motivo = e instanceof ErrorEquipo ? e.motivo : 'otro';
        if (motivo === 'permiso' && await laQuitaron().catch(() => false)) { await salir(); poner({ fase: 'quitada', personas: [] }); return; }
        if (motivo === 'otro') console.error('equipo:', e && e.message);
        poner({ fase: motivo === 'red' ? 'sin-red' : motivo === 'credenciales' ? 'credenciales' : motivo === 'cupo' ? 'cupo' : 'error' });
        programar(motivo === 'cupo' ? HORA_MS : REINTENTOS_MS[Math.min(fallos++, REINTENTOS_MS.length - 1)]);
      }
    })().finally(() => { enCurso = null; otra = false; });
    return enCurso;
  }

  return {
    async iniciar() {
      activo = true;
      const e = await db.get('equipo', 'estado');
      if (e) poner({ personas: e.personas || [], ultima: e.ultima || '', danados: (e.malos || []).length });
      store.onCambio((almacen) => { if (!mio && activo && ['pacientes', 'atenciones', 'respaldo'].includes(almacen)) { if (estado.fase === 'al-dia') poner({ fase: 'pendiente' }); if (enCurso) otra = true; else programar(ESPERA_MS); } });
      return sincronizar();
    },
    sincronizar, salir, parar,
    estado: () => estado,
    onEstado: (f) => { oyentes.push(f); },
  };
}
