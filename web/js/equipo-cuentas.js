// Cuentas del equipo: preparar, invitar, aceptar, entrar, quitar y cambiar la contraseña. Sin DOM.
// Una persona (pid) es quien firma las HIS; su cuenta de Firebase puede cambiar con otra invitación.
import { ErrorEquipo } from './equipo-firebase.js';
import {
  derivar, nuevaClave, envolver, desenvolver, nuevaInvitacion, leerInvitacion, huellaTexto, normalizarUsuario,
} from './equipo-clave.js';

const DIAS_INVITACION = 7;
export const MIN_CONTRASENA = 8;
// motivo: 'usuario' | 'contrasena-corta' | 'ocupado' | 'credenciales' | 'quitada' | 'invitacion' | 'codigo'
export class ErrorCuenta extends Error { constructor(motivo) { super(motivo); this.name = 'ErrorCuenta'; this.motivo = motivo; } }
const esMotivo = (e, ...m) => e instanceof ErrorEquipo && m.includes(e.motivo);
const texto = (v) => String(v ?? '').trim().slice(0, 80);

export function crearCuentas({ fb, proyecto, ahora = () => Date.now() }) {
  const correoNuevo = () => `u-${crypto.randomUUID()}@registro-his.example`;

  function validar(usuario, contrasena) {
    const u = normalizarUsuario(usuario);
    if (u.length < 3) throw new ErrorCuenta('usuario');
    if (String(contrasena ?? '').length < MIN_CONTRASENA) throw new ErrorCuenta('contrasena-corta');
    return u;
  }
  const armarSesion = (c, pid, p, usuario, k) => ({ pid, uid: c.uid, refresh: c.refresh, usuario, k, nombre: p.nombre, area: p.area, admin: p.admin === true });

  // idToken vigente; lo renueva cuando falta poco para que venza. alRenovar(sesion): para guardarla.
  function crearToken(sesion, alRenovar = async () => {}) {
    let actual = null, vence = 0, enCurso = null;
    return () => {
      if (actual && ahora() < vence) return Promise.resolve(actual);
      enCurso ||= (async () => {
        const r = await fb.renovar(sesion.refresh);
        actual = r.idToken; vence = ahora() + r.dura - 300000;
        if (r.refresh !== sesion.refresh) { sesion.refresh = r.refresh; await alRenovar(sesion); }
        return actual;
      })().finally(() => { enCurso = null; });
      return enCurso;
    };
  }

  async function prepararEquipo({ codigo, nombre, area, usuario, contrasena }) {
    const u = validar(usuario, contrasena);
    const { secreto, llave } = await derivar(u, contrasena, proyecto);
    const k = nuevaClave(), correo = correoNuevo(), pid = crypto.randomUUID();
    const p = { nombre: texto(nombre), area: texto(area), activa: true, admin: true, usuario: u, invitacion: '' };
    const c = await fb.registrar(correo, secreto);
    try {
      await fb.confirmar([
        fb.poner('equipo/actual', { codigo: String(codigo ?? '').trim() }, { existe: false, conHora: 'creado' }),
        fb.poner(`personas/${pid}`, { ...p, uid: c.uid }, { existe: false }),
        fb.poner(`cuentas/${c.uid}`, { persona: pid, clave: await envolver(llave, k) }, { existe: false }),
        fb.poner(`nombres/${u}`, { correo, persona: pid }, { existe: false }),
      ], c.idToken);
    } catch (e) { throw esMotivo(e, 'permiso', 'choque') ? new ErrorCuenta('codigo') : e; }
    return armarSesion(c, pid, p, u, k);
  }

  async function documentoInvitacion(sesion, pid, nombre) {
    const inv = await nuevaInvitacion();
    return {
      inv, huella: await huellaTexto(inv.id),
      escritura: fb.poner(`invitaciones/${inv.id}`, { persona: pid, nombre, clave: await envolver(inv.llave, sesion.k), vence: new Date(ahora() + DIAS_INVITACION * 86400000) }, { existe: false }),
    };
  }
  async function invitar(sesion, token, { nombre, area }) {
    const pid = crypto.randomUUID(), n = texto(nombre);
    const { inv, huella, escritura } = await documentoInvitacion(sesion, pid, n);
    await fb.confirmar([
      fb.poner(`personas/${pid}`, { nombre: n, area: texto(area), activa: true, admin: false, uid: '', usuario: '', invitacion: huella }, { existe: false }),
      escritura,
    ], await token());
    return { pid, texto: inv.texto };
  }
  const cambiarPersona = async (token, pid, campos) => { await fb.confirmar([fb.poner(`personas/${pid}`, campos, { mascara: true, existe: true })], await token()); };
  // Invitación nueva para la misma persona: sirve para cambiarle la contraseña u otra computadora.
  async function reinvitar(sesion, token, pid) {
    const p = await fb.leer(`personas/${pid}`, await token());
    if (!p) throw new ErrorCuenta('invitacion');
    const { inv, huella, escritura } = await documentoInvitacion(sesion, pid, p.datos.nombre);
    await fb.confirmar([fb.poner(`personas/${pid}`, { invitacion: huella }, { mascara: true, existe: true }), escritura], await token());
    return { pid, texto: inv.texto };
  }

  // Para mostrar a quién va dirigida antes de pedirle usuario y contraseña.
  async function verInvitacion(t) {
    let inv;
    try { inv = await leerInvitacion(t); } catch { throw new ErrorCuenta('invitacion'); }
    // las usadas, vencidas o que no existen no se pueden leer
    const d = await fb.leer(`invitaciones/${inv.id}`).catch((e) => { throw esMotivo(e, 'permiso') ? new ErrorCuenta('invitacion') : e; });
    if (!d || Date.parse(d.datos.vence) <= ahora()) throw new ErrorCuenta('invitacion');
    return { ...inv, pid: d.datos.persona, nombre: d.datos.nombre, clave: d.datos.clave };
  }
  async function aceptar({ invitacion, usuario, contrasena }) {
    const u = validar(usuario, contrasena);
    const inv = await verInvitacion(invitacion);
    const tomado = await fb.leer(`nombres/${u}`);
    if (tomado && tomado.datos.persona !== inv.pid) throw new ErrorCuenta('ocupado');
    const k = await desenvolver(inv.llave, inv.clave);
    const { secreto, llave } = await derivar(u, contrasena, proyecto);
    const correo = correoNuevo(), c = await fb.registrar(correo, secreto);
    try {
      await fb.confirmar([
        fb.poner(`personas/${inv.pid}`, { uid: c.uid, usuario: u, invitacion: '', aceptada: inv.id }, { mascara: true, existe: true }),
        fb.poner(`cuentas/${c.uid}`, { persona: inv.pid, clave: await envolver(llave, k) }, { existe: false }),
        fb.poner(`nombres/${u}`, { correo, persona: inv.pid }),
      ], c.idToken);
    } catch (e) { throw esMotivo(e, 'permiso', 'choque') ? new ErrorCuenta('invitacion') : e; }
    const p = await fb.leer(`personas/${inv.pid}`, c.idToken);
    return armarSesion(c, inv.pid, p.datos, u, k);
  }

  async function abrirCuenta(u, contrasena) {
    const n = u && await fb.leer(`nombres/${u}`);
    if (!n) throw new ErrorCuenta('credenciales');
    const { secreto, llave } = await derivar(u, contrasena, proyecto);
    try { return { c: await fb.entrar(n.datos.correo, secreto), llave }; } catch (e) { throw esMotivo(e, 'credenciales') ? new ErrorCuenta('credenciales') : e; }
  }
  async function entrar({ usuario, contrasena }) {
    const u = normalizarUsuario(usuario), { c, llave } = await abrirCuenta(u, contrasena);
    const cta = await fb.leer(`cuentas/${c.uid}`, c.idToken);
    let p;
    try { p = cta && await fb.leer(`personas/${cta.datos.persona}`, c.idToken); } catch (e) { if (!esMotivo(e, 'permiso')) throw e; }
    if (!p) throw new ErrorCuenta('quitada');
    // un corte a mitad de cambiar la contraseña deja las dos versiones: abre la que corresponda
    const k = await desenvolver(llave, cta.datos.clave).catch((e) => { if (!cta.datos.claveNueva) throw e; return desenvolver(llave, cta.datos.claveNueva); });
    return armarSesion(c, cta.datos.persona, p.datos, u, k);
  }

  // Pide la actual: así no la cambia quien encuentre la computadora abierta, y Firebase exige haber entrado hace
  // poco. Devuelve la sesión con la que seguir (Firebase anula la anterior).
  async function cambiarContrasena(sesion, actual, nueva) {
    validar(sesion.usuario, nueva);
    const id = (await abrirCuenta(sesion.usuario, actual)).c.idToken;
    const { secreto, llave } = await derivar(sesion.usuario, nueva, proyecto);
    const clave = await envolver(llave, sesion.k), ruta = `cuentas/${sesion.uid}`;
    await fb.confirmar([fb.poner(ruta, { claveNueva: clave }, { mascara: true, existe: true })], id);
    const c = await fb.cambiarSecreto(id, secreto);
    await fb.confirmar([fb.poner(ruta, { clave }, { mascara: true, existe: true })], c.idToken);
    return { ...sesion, refresh: c.refresh };
  }

  return {
    crearToken, prepararEquipo, invitar, reinvitar, verInvitacion, aceptar, entrar, cambiarContrasena,
    personas: async (token) => (await fb.listar('personas', await token())).map((d) => ({ pid: d.id, ...d.datos })),
    // sin la invitación pendiente: una vieja no debe servir si luego la vuelven a activar
    quitar: (token, pid) => cambiarPersona(token, pid, { activa: false, invitacion: '' }),
    volver: (token, pid) => cambiarPersona(token, pid, { activa: true }),
    editar: (token, pid, { nombre, area }) => cambiarPersona(token, pid, { nombre: texto(nombre), area: texto(area) }),
  };
}
