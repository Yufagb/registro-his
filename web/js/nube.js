// Motor de subida del respaldo en la nube: sube sola, cifrada y por partes, una copia de los datos
// a un repositorio privado de GitHub. Sin DOM. Nunca bloquea una escritura del store ni abre diálogos.
// La llave y la clave solo viven en kv.nubeConexion (clave del equipo: no viaja en el respaldo).
import { leerCodigo, huellaClave, derivarClave, cifrar, descifrar } from './nube-cifrado.js';
import { dividir, unir, huella, contar } from './nube-partes.js';
import { crearGitHub, ErrorNube } from './nube-github.js';
import { KV_DEL_EQUIPO } from './store.js';

const NOMBRE_PARTE = /^(p|g|[ah]-\d{4}-\d{2})\.bin$/;

export const ESPERA_MS = 60000;
export const REINTENTOS_MS = [30000, 120000, 600000, 1800000];
export const ARRANQUE_MS = 5000;
const LIMITE_MS = 1800000;
const INDICE = 'indice.bin';
// cambios de kv que no son datos de ella: el propio motor, la fecha del respaldo y el handle
const IGNORADAS = ['ultimoRespaldo', ...KV_DEL_EQUIPO.filter((k) => k !== 'configInstalador')];

const relojReal = {
  ahora: () => Date.now(),
  poner: (fn, ms) => setTimeout(fn, ms),
  quitar: (id) => clearTimeout(id),
};

function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function deB64url(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]+$/.test(s)) throw new Error('clave');
  const t = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
  const k = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  if (k.length !== 32) throw new Error('clave');
  return k;
}

// sha de git de los bytes (el que GitHub devuelve como `sha` del archivo)
async function shaGit(bytes) {
  const cab = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const m = new Uint8Array(cab.length + bytes.length);
  m.set(cab); m.set(bytes, cab.length);
  const h = new Uint8Array(await crypto.subtle.digest('SHA-1', m));
  return Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('');
}

const esObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const copiar = (o) => JSON.parse(JSON.stringify(o));
const texto = (x) => (typeof x === 'string' ? x : null);

function estadoValido(e) {
  if (!esObj(e)) return null;
  return {
    huella: texto(e.huella),
    shaIndice: texto(e.shaIndice),
    // sha de git del último índice enviado cuya respuesta pudo perderse
    shaIndiceEnviado: texto(e.shaIndiceEnviado),
    // se subieron partes pero el índice todavía no las describe
    indicePendiente: e.indicePendiente === true,
    partes: esObj(e.partes) ? e.partes : {},
    ultimaSubida: texto(e.ultimaSubida),
    pendienteDesde: texto(e.pendienteDesde),
  };
}

const estadoNuevo = (huellaK, shaIndice, ahora) => ({
  huella: huellaK, shaIndice, shaIndiceEnviado: null, indicePendiente: false,
  partes: {}, ultimaSubida: null, pendienteDesde: ahora,
});


const firmaDe = (con) => JSON.stringify([con.repo, con.token, con.k]);

// candado(fn): una sola pestaña a la vez sube o hace una operación exclusiva (la pantalla lo da con
// navigator.locks). canal: {enviar(msg), alRecibir(fn)} para avisar a las otras pestañas (BroadcastChannel).
// Los mensajes del canal nunca llevan datos: solo {t: 'cambio'} o {t: 'estado'}.
export function crearNube({ store, fetch = globalThis.fetch, reloj = relojReal, candado = (fn) => fn(), canal = null, limiteMs }) {
  let conectada = false;
  let gh = null; // cliente de GitHub; null si no hay conexión utilizable
  let clave = null; // CryptoKey derivada una sola vez por conexión
  let conFirma = null; // qué conexión guardada están usando gh y clave (solo en memoria)
  let est = null; // copia en memoria de kv.nubeEstado
  let gen = 0; // sube con cada conexión: una subida de otra conexión descarta su resultado
  let fase = 'desconectada';
  let programado = null;
  let enCurso = null;
  let subiendo = false;
  let bloqueos = 0; // conectar, recuperar o reemplazar en marcha: ninguna subida arranca sola
  let cola = Promise.resolve();
  let esperandoLimite = false;
  let cambiosDurante = false;
  let intentos = 0;
  const oyentes = [];
  let ultimoAviso = '';

  const iso = () => new Date(reloj.ahora()).toISOString();
  const nuevoGh = (repo, token) => crearGitHub({ repo, token, fetch, limiteMs });
  const enviar = (t) => { if (canal) { try { canal.enviar({ t }); } catch { /* sin otras pestañas */ } } };

  function estado() {
    return {
      conectada,
      fase,
      ultimaSubida: est ? est.ultimaSubida : null,
      pendienteDesde: est ? est.pendienteDesde : null,
    };
  }

  function avisar() {
    const e = estado();
    const firma = JSON.stringify(e);
    if (firma === ultimoAviso) return;
    ultimoAviso = firma;
    for (const f of oyentes) { try { f({ ...e }); } catch { /* un oyente roto no detiene el motor */ } }
  }

  // Solo guarda si la subida sigue perteneciendo a la conexión actual.
  const guardarDe = (ctx) => (ctx.g === gen ? store.kv.set('nubeEstado', copiar(ctx.e)) : Promise.resolve());
  // Anota en kv cuándo empezó lo pendiente sin pisar lo que otra pestaña haya guardado.
  function guardarSuelto() {
    if (!est) return;
    const desde = est.pendienteDesde;
    const h = est.huella;
    Promise.resolve().then(() => candado(async () => {
      const g = estadoValido(await store.kv.get('nubeEstado'));
      if (!g || g.huella !== h || g.pendienteDesde || !desde) return;
      g.pendienteDesde = desde;
      await store.kv.set('nubeEstado', g);
    })).catch(() => {});
  }

  let programadoEn = 0; // cuándo vence el temporizador
  let programadoFn = null; // qué hace al vencer (subir, o volver a cargar al iniciar)

  function desprogramar() {
    if (programado !== null) { reloj.quitar(programado); programado = null; }
  }

  function programar(ms, fn = () => { subirAhora(); }) {
    desprogramar();
    programadoEn = reloj.ahora() + ms;
    programadoFn = fn;
    programado = reloj.poner(() => { programado = null; fn(); }, ms);
  }

  // Prepara gh y clave para una conexión guardada; si está dañada quedan en null.
  async function prepararConexion(con) {
    conFirma = firmaDe(con);
    try {
      if (typeof con.repo !== 'string' || typeof con.token !== 'string' || !con.token) throw new Error('conexion');
      clave = await derivarClave(deB64url(con.k));
      gh = nuevoGh(con.repo, con.token);
    } catch {
      gh = null;
      clave = null;
    }
  }

  // Dentro del candado: adopta la conexión y el estado que otra pestaña haya guardado.
  // Devuelve true si la conexión cambió. Nunca lanza.
  async function releer() {
    let con;
    let guardado;
    try {
      con = await store.kv.get('nubeConexion');
      guardado = estadoValido(await store.kv.get('nubeEstado'));
    } catch {
      return false;
    }
    if (!esObj(con)) return false;
    let cambio = false;
    if (firmaDe(con) !== conFirma) {
      cambio = true;
      await prepararConexion(con);
      gen++;
      conectada = true;
      intentos = 0;
      esperandoLimite = false;
    }
    if (guardado && guardado.huella === con.huella) {
      // lo pendiente que esta pestaña vio y quizá la otra no subió todavía se conserva
      const mio = est && est.huella === guardado.huella ? est.pendienteDesde : null;
      est = guardado;
      if (mio && (!est.pendienteDesde || mio < est.pendienteDesde)) est.pendienteDesde = mio;
    } else if (!est || est.huella !== con.huella) {
      est = { ...estadoNuevo(con.huella, guardado ? guardado.shaIndice : null, iso()),
        shaIndiceEnviado: guardado ? guardado.shaIndiceEnviado : null };
    }
    return cambio;
  }

  async function trabajo(ctx) {
    const { gh: g, clave: cl, e } = ctx;
    // 1. candado: el índice remoto debe ser el último que salió de esta laptop
    const ini = await g.leer(INDICE);
    if (ini && ini.sha !== e.shaIndice) {
      if (!e.shaIndiceEnviado || ini.sha !== e.shaIndiceEnviado) return 'distinta';
      // el PUT anterior llegó aunque su respuesta se perdió: ese índice es nuestro
      e.shaIndice = ini.sha;
      e.shaIndiceEnviado = null;
      e.indicePendiente = false;
      await guardarDe(ctx);
    }
    const aceptables = [e.shaIndice, e.shaIndiceEnviado].filter(Boolean);

    // Sin índice: solo cuentan las partes que siguen allí tal cual las dejó esta laptop. Copia local:
    // el estado guardado no se poda ni pierde shaIndice hasta escribir el índice con éxito.
    const base = { ...e.partes };
    if (!ini) {
      for (const [n, p] of Object.entries(base)) {
        const r = await g.leer(n);
        if (!r || !esObj(p) || r.sha !== p.sha) delete base[n];
      }
    }

    // 2. partes
    const respaldo = await store.exportarRespaldo();
    const partes = dividir(respaldo);
    const nombres = Object.keys(partes).sort();
    const huellas = {};
    for (const n of nombres) huellas[n] = await huella(partes[n]);

    let escribirIndice = !ini || e.indicePendiente;
    for (const n of nombres) {
      const prev = base[n];
      if (esObj(prev) && prev.huella === huellas[n]) continue;
      const bytes = await cifrar(cl, partes[n]);
      let sha;
      try {
        sha = await g.escribir(n, bytes, esObj(prev) && prev.sha ? prev.sha : null);
      } catch (x) {
        if (!x || x.tipo !== 'conflicto') throw x;
        // se creía que no había índice (¿un 404 pasajero?): si ahora hay uno ajeno, no se toca la parte
        if (!ini) {
          const otro = await g.leer(INDICE);
          if (otro && !aceptables.includes(otro.sha)) return 'distinta';
        }
        const r = await g.leer(n);
        sha = await g.escribir(n, bytes, r ? r.sha : null);
      }
      base[n] = { huella: huellas[n], sha };
      e.partes[n] = base[n];
      e.indicePendiente = true;
      await guardarDe(ctx);
      escribirIndice = true;
    }
    if (Object.keys(base).some((n) => !(n in partes))) escribirIndice = true;

    // 3. índice, al final
    if (escribirIndice) {
      const indice = {
        v: 1,
        generado: iso(),
        cuenta: { pacientes: respaldo.pacientes.length, atenciones: respaldo.atenciones.length },
        partes: Object.fromEntries(nombres.map((n) => [n, { huella: huellas[n], n: contar(n, partes[n]) }])),
      };
      const bytes = await cifrar(cl, indice);
      e.shaIndiceEnviado = await shaGit(bytes);
      await guardarDe(ctx);
      let sha;
      try {
        sha = await g.escribir(INDICE, bytes, ini ? ini.sha : null);
      } catch (x) {
        if (!x || x.tipo !== 'conflicto') throw x;
        const r = await g.leer(INDICE);
        if (r && r.sha === e.shaIndiceEnviado) {
          // el PUT sí se aplicó aunque respondió conflicto: el índice es el que acabamos de enviar
          sha = r.sha;
        } else {
          // un 404 pasajero pudo hacernos creer que no había índice: si el que hay es nuestro, se reintenta
          if (!r || !aceptables.includes(r.sha)) return 'distinta';
          try {
            sha = await g.escribir(INDICE, bytes, r.sha);
          } catch (y) {
            if (y && y.tipo === 'conflicto') return 'distinta';
            throw y;
          }
        }
      }
      e.shaIndice = sha;
      e.shaIndiceEnviado = null;
      e.indicePendiente = false;
      e.partes = Object.fromEntries(nombres.map((n) => [n, base[n]]));
    }
    return 'ok';
  }

  function fallo(x) {
    const tipo = x && x.tipo;
    if (tipo === 'llave') { fase = 'llave'; return; }
    if (tipo === 'limite') { fase = 'sin-red'; esperandoLimite = true; programar(LIMITE_MS); return; }
    // la red y cualquier otro error siguen la serie de reintentos
    fase = tipo === 'red' ? 'sin-red' : 'error';
    programar(REINTENTOS_MS[Math.min(intentos, REINTENTOS_MS.length - 1)]);
    intentos++;
  }

  async function subir() {
    desprogramar();
    subiendo = true;
    esperandoLimite = false;
    cambiosDurante = false;
    fase = 'subiendo';
    avisar();
    try {
      await candado(async () => {
        let ctx = null;
        let r;
        try {
          await releer(); // otra pestaña pudo subir o cambiar el código mientras tanto
          cambiosDurante = false; // lo anterior a este momento entra en la exportación
          if (!gh || !clave || !est) r = 'nada';
          else {
            ctx = { g: gen, gh, clave, e: est };
            r = await trabajo(ctx);
          }
        } catch (x) { r = x; }
        // decisión síncrona: un cambio que llegue a partir de aquí ya ve subiendo = false
        subiendo = false;
        if (ctx && ctx.g !== gen) return; // la conexión cambió: se descarta el resultado
        if (r === 'nada') {
          fase = conectada ? 'llave' : 'desconectada';
          avisar();
          return;
        }
        if (r === 'distinta') {
          fase = 'distinta';
        } else if (r === 'ok') {
          intentos = 0;
          est.ultimaSubida = iso();
          if (cambiosDurante) { fase = 'pendiente'; programar(ESPERA_MS); } else { est.pendienteDesde = null; fase = 'al-dia'; }
        } else {
          fallo(r);
        }
        avisar();
        try { await guardarDe(ctx); } catch { /* se reintenta en la próxima subida */ }
        enviar('estado');
      });
    } catch (x) {
      // el candado mismo falló
      if (subiendo) { subiendo = false; fallo(x); avisar(); }
    }
  }

  // Arranca una subida sin mirar los bloqueos (lo usan conectar y reemplazarNube desde dentro).
  function lanzar() {
    if (enCurso) return enCurso;
    if (!gh || !clave || !est) return Promise.resolve();
    const p = subir().catch(() => {});
    enCurso = p;
    p.then(() => { if (enCurso === p) enCurso = null; });
    return enCurso;
  }

  function subirAhora() {
    if (enCurso) return enCurso;
    if (bloqueos > 0) return Promise.resolve();
    return lanzar();
  }

  // Tras una operación exclusiva: si quedó algo pendiente sin subida a la vista, se programa una.
  function reponer() {
    if (!gh || !est || !est.pendienteDesde || programado !== null || enCurso || bloqueos > 0) return;
    if (fase === 'llave' || fase === 'distinta' || esperandoLimite) return;
    fase = 'pendiente';
    programar(ESPERA_MS);
    avisar();
  }

  // Una operación a la vez (conectar, recuperar, reemplazar): espera a la subida en curso y, mientras
  // dura, ninguna subida arranca sola. Corre dentro del candado, después de releer lo guardado.
  // fn recibe la generación de la conexión al empezar.
  function exclusivo(fn, { releerAntes = true, avisarOtras = true } = {}) {
    const p = cola.then(async () => {
      bloqueos++;
      let habia = null;
      try {
        while (enCurso) await enCurso;
        if (programado !== null) habia = { en: programadoEn, fn: programadoFn };
        desprogramar();
        return await candado(async () => {
          if (releerAntes) await releer();
          return fn(gen);
        });
      } catch (x) {
        // si falla, se repone el temporizador que había, con el mismo vencimiento (límite, reintento largo)
        if (habia && programado === null && !enCurso) programar(Math.max(0, habia.en - reloj.ahora()), habia.fn);
        throw x;
      } finally {
        bloqueos--;
        reponer();
        if (avisarOtras) enviar('estado');
      }
    });
    cola = p.catch(() => {});
    return p;
  }

  // Carga la conexión guardada (dentro de la cola). Nunca lanza.
  // Conexión dañada → conectada en 'llave'. Fallo de IndexedDB → 'error' y se vuelve a cargar más tarde.
  // Con conexión, siempre programa una comprobación: un cambio que este motor no vio también sube.
  async function cargar() {
    const errorAlCargar = () => {
      fase = 'error';
      programar(REINTENTOS_MS[Math.min(intentos, REINTENTOS_MS.length - 1)], () => { exclusivo(cargar, SIN_RELEER).catch(() => {}); });
      intentos++;
      avisar();
    };
    let con;
    let guardado;
    try {
      con = await store.kv.get('nubeConexion');
      if (esObj(con)) guardado = estadoValido(await store.kv.get('nubeEstado'));
    } catch {
      errorAlCargar();
      return;
    }
    if (!esObj(con)) { avisar(); return; }
    conectada = true;
    if (guardado && guardado.huella === con.huella) {
      est = guardado;
    } else {
      // como en conectar: se conserva el índice que salió de esta laptop, también el enviado sin respuesta
      est = { ...estadoNuevo(con.huella, guardado ? guardado.shaIndice : null, iso()),
        shaIndiceEnviado: guardado ? guardado.shaIndiceEnviado : null };
      try { await store.kv.set('nubeEstado', copiar(est)); } catch { errorAlCargar(); return; }
    }
    await prepararConexion(con);
    if (!gh) {
      desprogramar();
      fase = 'llave';
      avisar();
      return;
    }
    gen++;
    intentos = 0;
    fase = est.pendienteDesde ? 'pendiente' : 'al-dia';
    programar(ARRANQUE_MS);
    avisar();
  }
  const SIN_RELEER = { releerAntes: false, avisarOtras: false };

  const sinConexion = () => new ErrorNube('llave');
  const mismaConexion = (g) => { if (g !== gen) throw new ErrorNube('otro'); };
  // la copia de la nube existe pero no se puede leer con este código (otra clave o índice dañado)
  const ilegible = (tipo) => { const x = new ErrorNube(tipo); x.ilegible = true; return x; };

  // Lee y descifra el índice. null si no hay; ErrorNube('clave') si no se descifra con esta clave.
  async function leerIndice(g, cl) {
    const r = await g.leer(INDICE);
    if (!r) return null;
    let ind;
    try {
      ind = await descifrar(cl, r.bytes);
    } catch (x) {
      throw ilegible(x && x.message === 'clave' ? 'clave' : 'otro');
    }
    const ok = esObj(ind) && ind.v === 1 && typeof ind.generado === 'string' && ind.generado !== ''
      && esObj(ind.cuenta) && esObj(ind.partes)
      && Object.entries(ind.partes).every(([n, p]) => NOMBRE_PARTE.test(n) && esObj(p) && typeof p.huella === 'string');
    if (!ok) throw ilegible('otro');
    return { sha: r.sha, ind };
  }

  function siHayAlgo() {
    if (!gh || !est || bloqueos > 0 || fase === 'llave' || fase === 'distinta' || esperandoLimite) return;
    if (programado !== null || est.pendienteDesde) subirAhora();
  }

  // Un cambio de datos, hecho en esta pestaña o avisado por otra.
  function marcarCambio() {
    if (!conectada || !est) return;
    if (subiendo) cambiosDurante = true;
    if (!est.pendienteDesde) { est.pendienteDesde = iso(); guardarSuelto(); }
    // en 'llave', 'distinta', esperando el límite o durante una subida: solo se anota
    if (fase !== 'llave' && fase !== 'distinta' && !esperandoLimite && !subiendo && bloqueos === 0) {
      fase = 'pendiente';
      programar(ESPERA_MS);
    }
    avisar();
  }

  store.onCambio((almacen, k) => {
    if (almacen === 'archivos' || almacen === 'ajenas') return; // lo del instalador y las HIS ajenas: no forman parte del respaldo
    if (almacen === 'kv' && IGNORADAS.includes(k)) return;
    enviar('cambio');
    marcarCambio();
  });

  // Otra pestaña guardó estado o cambió el código: se adopta y se repinta.
  async function alEstadoAjeno() {
    if (subiendo || bloqueos > 0) return; // lo releerá al entrar en el candado
    const shaAntes = est ? est.shaIndice : null;
    const conCambio = await releer();
    if (subiendo || bloqueos > 0) return;
    if (!gh) { desprogramar(); fase = 'llave'; avisar(); return; }
    const shaCambio = !!est && est.shaIndice !== shaAntes;
    const detenida = (fase === 'llave' && !conCambio) || (fase === 'distinta' && !conCambio && !shaCambio);
    if (!detenida && !esperandoLimite) {
      if (!est.pendienteDesde) { desprogramar(); intentos = 0; fase = 'al-dia'; } else if (fase === 'al-dia' || fase === 'llave' || fase === 'distinta' || programado === null) {
        fase = 'pendiente';
        if (programado === null) programar(ESPERA_MS);
      }
    }
    avisar();
  }

  if (canal) {
    canal.alRecibir((m) => {
      const t = m && m.t;
      if (t === 'cambio') marcarCambio();
      else if (t === 'estado') {
        if (!conectada) exclusivo(cargar, SIN_RELEER).catch(() => {});
        else Promise.resolve(candado(alEstadoAjeno)).catch(() => {});
      }
    });
  }

  return {
    // Nunca rechaza. Conexión guardada dañada: queda conectada en 'llave' para pedir un código nuevo.
    // Va por la cola de operaciones exclusivas para no pisarse con un conectar temprano.
    iniciar() {
      return exclusivo(cargar, SIN_RELEER).catch(() => {});
    },

    estado,

    alCambiar(fn) { oyentes.push(fn); },

    async revisarCodigo(t) {
      const { repo, token, k } = await leerCodigo(t);
      await nuevoGh(repo, token).comprobar();
      const h = await huellaClave(k);
      const previo = estadoValido(await store.kv.get('nubeEstado'));
      return { repo, claveNueva: !!previo && previo.huella !== h };
    },

    // Guarda la conexión, lanza una subida y resuelve sin esperarla.
    async conectar(t) {
      const { repo, token, k } = await leerCodigo(t);
      const h = await huellaClave(k);
      const nuevaClave = await derivarClave(k);
      await exclusivo(async () => {
        const con = { repo, token, k: b64url(k), huella: h };
        await store.kv.set('nubeConexion', con);
        const previo = estadoValido(await store.kv.get('nubeEstado'));
        if (!previo) {
          est = estadoNuevo(h, null, iso());
        } else if (previo.huella !== h) {
          // permiso para reemplazar solo la copia que salió de esta laptop (el índice que ella escribió)
          est = { ...estadoNuevo(h, previo.shaIndice, iso()), shaIndiceEnviado: previo.shaIndiceEnviado };
        } else {
          est = previo;
        }
        await store.kv.set('nubeEstado', copiar(est));
        gen++;
        clave = nuevaClave;
        gh = nuevoGh(repo, token);
        conFirma = firmaDe(con);
        conectada = true;
        intentos = 0;
        esperandoLimite = false;
        fase = est.pendienteDesde ? 'pendiente' : 'al-dia';
        avisar();
        lanzar(); // sin esperarla
      });
    },

    // Lo que hay en la nube, sin bajar las partes. null si no hay índice.
    // Si la copia no se puede leer con este código, el error lleva ilegible = true.
    async vistaNube() {
      if (!gh || !clave) throw sinConexion();
      const r = await leerIndice(gh, clave);
      if (!r) return null;
      const { cuenta, generado } = r.ind;
      return { pacientes: Number(cuenta.pacientes) || 0, atenciones: Number(cuenta.atenciones) || 0, generado: String(generado) };
    },

    // Baja índice y partes, comprueba todas contra el índice y solo entonces fusiona en el store.
    async recuperar() {
      if (!gh || !clave) throw sinConexion();
      return exclusivo(async (g0) => {
        if (!gh || !clave) throw sinConexion();
        const g = gh;
        const cl = clave;
        const r = await leerIndice(g, cl);
        if (!r) throw new ErrorNube('otro');
        const partes = {};
        const shas = {};
        for (const [n, p] of Object.entries(r.ind.partes)) {
          const f = await g.leer(n);
          if (!f) throw new ErrorNube('otro');
          let obj;
          try { obj = await descifrar(cl, f.bytes); } catch { throw new ErrorNube('otro'); }
          if (await huella(obj) !== p.huella) throw new ErrorNube('otro');
          partes[n] = obj;
          shas[n] = f.sha;
        }
        mismaConexion(g0);
        const res = await store.importarRespaldo(unir(partes), { origen: 'nube' });
        mismaConexion(g0);
        est.shaIndice = r.sha;
        est.shaIndiceEnviado = null;
        est.indicePendiente = false;
        est.partes = Object.fromEntries(Object.entries(r.ind.partes).map(([n, p]) => [n, { huella: p.huella, sha: shas[n] }]));
        if (!est.pendienteDesde) est.pendienteDesde = iso();
        await store.kv.set('nubeEstado', copiar(est));
        intentos = 0;
        esperandoLimite = false;
        fase = 'pendiente';
        programar(ESPERA_MS); // sube lo que haya quedado distinto tras la fusión
        avisar();
        return res;
      });
    },

    // Adopta el índice actual de la nube, olvida las partes y sube todo. Resuelve al terminar la subida
    // (fase 'al-dia' o la de error que corresponda); rechaza solo si no pudo leer el índice.
    // No descifra nada: sirve también cuando la copia de la nube no se puede leer con este código.
    async reemplazarNube() {
      if (!gh || !clave) throw sinConexion();
      const subida = await exclusivo(async (g0) => {
        if (!gh || !clave) throw sinConexion();
        const ini = await gh.leer(INDICE);
        mismaConexion(g0);
        est.shaIndice = ini ? ini.sha : null;
        est.shaIndiceEnviado = null;
        est.indicePendiente = false;
        est.partes = {};
        if (!est.pendienteDesde) est.pendienteDesde = iso();
        await store.kv.set('nubeEstado', copiar(est));
        intentos = 0;
        esperandoLimite = false;
        return { p: lanzar() }; // envuelta: exclusivo no debe esperarla
      });
      await subida.p;
    },

    subirAhora,
    vaciar: siHayAlgo,
    volvioLaRed: siHayAlgo,

    // resuelve cuando no hay subida en curso (para las pruebas y para la interfaz)
    // (también espera a las operaciones exclusivas en marcha: iniciar, conectar, recuperar, reemplazar)
    async enReposo() {
      for (;;) {
        await cola;
        if (enCurso) await enCurso;
        else if (bloqueos === 0) return;
      }
    },
  };
}
