// Pantalla de la copia en la nube: línea de estado, botones del cuadro "Respaldo", avisos y el
// diálogo donde se pega el código de conexión. El motor (../nube.js) no toca la pantalla.
// La llave y la clave nunca se escriben aquí: el campo del código se vacía siempre al cerrar.
import { crearNube } from '../nube.js';
import { toast } from './atenciones.js';
import { textoConfigNoAplicada } from './respaldo.js';

const $ = (id) => document.getElementById(id);
const DIA_MS = 86400000;
const dos = (n) => String(n).padStart(2, '0');

const TEXTO = {
  sinConectar: 'Nube: sin conectar.',
  pendiente: 'Nube: pendiente de subir',
  sinRed: 'Nube: pendiente de subir (sin internet)',
  subiendo: 'Nube: subiendo…',
  llave: 'Nube: no se pudo subir — la llave fue rechazada. Pide un código nuevo a quien te dio el código.',
  distinta: 'Nube: detenida — hay una copia distinta en la nube',
  error: 'Nube: no se pudo subir. Se volverá a intentar.',
  codigoMalo: 'El código no es válido o está incompleto. Cópialo de nuevo, completo.',
  llaveMala: 'GitHub rechazó la llave de este código. Pide un código nuevo a quien te dio el código.',
  sinInternet: 'No hay conexión a internet. Inténtalo cuando tengas señal.',
  claveNueva: 'Este código usa una clave distinta. La copia que ya está en la nube dejará de usarse y se subirá todo de nuevo. ¿Continuar?',
};

function fechaCorta(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const hm = `${dos(d.getHours())}:${dos(d.getMinutes())}`;
  const h = new Date();
  const hoy = d.getFullYear() === h.getFullYear() && d.getMonth() === h.getMonth() && d.getDate() === h.getDate();
  return hoy ? hm : `${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${d.getFullYear()} ${hm}`;
}

function textoEstado(e) {
  if (!e.conectada) return TEXTO.sinConectar;
  switch (e.fase) {
    case 'al-dia': {
      if (e.pendienteDesde) return TEXTO.pendiente; // nunca "al día" con cambios sin subir
      const f = e.ultimaSubida ? fechaCorta(e.ultimaSubida) : '';
      return 'Nube: al día' + (f ? ` · ${f}` : '');
    }
    case 'pendiente': return TEXTO.pendiente;
    case 'sin-red': return TEXTO.sinRed;
    case 'subiendo': return TEXTO.subiendo;
    case 'llave': return TEXTO.llave;
    case 'distinta': return TEXTO.distinta;
    default: return TEXTO.error;
  }
}

// Lo que el motor necesita del navegador para varias pestañas: un candado (Web Locks) y un canal
// (BroadcastChannel). Sin soporte, el motor funciona como antes, una pestaña a la vez.
function deLaPagina() {
  const o = {};
  const locks = typeof navigator !== 'undefined' && navigator.locks;
  if (locks && typeof locks.request === 'function') o.candado = (fn) => locks.request('his-nube', () => fn());
  if (typeof BroadcastChannel === 'function') {
    const bc = new BroadcastChannel('his-nube');
    o.canal = { enviar: (m) => bc.postMessage(m), alRecibir: (fn) => { bc.onmessage = (ev) => fn(ev.data); } };
  }
  return o;
}

export async function iniciarNube({ store }) {
  const nube = crearNube({ store, ...deLaPagina() });
  window.HIS.nube = nube;
  const dlg = $('nubeDlg');
  let ocupado = false; // una acción larga en marcha: los botones no se repiten

  function pintar() {
    const e = nube.estado();
    $('nubeEstado').textContent = textoEstado(e);
    $('btnNubeConectar').textContent = e.conectada ? 'Cambiar código' : 'Conectar con la nube';
    $('btnNubeSubir').hidden = !e.conectada;
    $('btnNubeRecuperar').hidden = !e.conectada;
    const desde = e.pendienteDesde ? Date.parse(e.pendienteDesde) : NaN;
    const viejo = !Number.isNaN(desde) && Date.now() - desde > DIA_MS;
    $('avisoNubeLlave').hidden = !(e.conectada && e.fase === 'llave');
    $('avisoNubeDistinta').hidden = !(e.conectada && e.fase === 'distinta');
    $('avisoNubePendiente').hidden = !(e.conectada && viejo && e.fase !== 'llave' && e.fase !== 'distinta');
  }

  // Un botón nunca deja una promesa rechazada: el error va al toast, sin datos de la conexión.
  const ESPERA = 'Espera un momento, la nube está trabajando.';
  const accion = (fn) => async () => {
    if (ocupado) { toast(ESPERA); return; }
    ocupado = true;
    try { await fn(); } catch (x) { toast(mensajeDe(x)); } finally { ocupado = false; }
  };
  function mensajeDe(x) {
    const t = x && x.tipo;
    if (t === 'red') return TEXTO.sinInternet;
    if (t === 'llave') return TEXTO.llaveMala;
    if (t === 'clave') return 'Esa copia se hizo con otro código: no se puede leer con este.';
    if (x && x.message === 'codigo') return TEXTO.codigoMalo;
    return 'No se pudo completar la operación con la nube. Inténtalo de nuevo.';
  }

  const cuentasLaptop = async () => ({
    p: (await store.pacientes.todos()).length,
    a: (await store.atenciones.todas()).length,
  });

  // ---------- diálogo del código ----------
  function cerrarDialogo() {
    $('nubeCodigo').value = '';
    $('nubeDlgError').textContent = '';
    if (dlg.open) dlg.close();
  }
  dlg.addEventListener('close', () => { $('nubeCodigo').value = ''; $('nubeDlgError').textContent = ''; });
  dlg.addEventListener('click', (e) => { if (e.target.dataset.close !== undefined || e.target === dlg) cerrarDialogo(); });
  $('btnNubeConectar').onclick = () => {
    if (ocupado) { toast(ESPERA); return; }
    $('nubeCodigo').value = '';
    $('nubeDlgError').textContent = '';
    dlg.showModal();
    $('nubeCodigo').focus();
  };
  $('nubeCodigo').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('nubeDlgOk').click(); } });
  $('nubeDlgOk').onclick = async () => {
    if (ocupado) { toast(ESPERA); return; }
    ocupado = true;
    $('nubeDlgError').textContent = '';
    const texto = $('nubeCodigo').value;
    try {
      let rev;
      try { rev = await nube.revisarCodigo(texto); } catch (x) {
        $('nubeDlgError').textContent = mensajeDe(x);
        return;
      }
      if (rev.claveNueva && !confirm(TEXTO.claveNueva)) return;
      await nube.conectar(texto);
      cerrarDialogo();
      toast('Conectada con la nube.');
    } catch (x) {
      $('nubeDlgError').textContent = mensajeDe(x);
    } finally {
      ocupado = false;
    }
  };

  // ---------- subir, recuperar, reemplazar ----------
  const subir = accion(async () => { await nube.subirAhora(); });
  $('btnNubeSubir').onclick = subir;
  $('btnNubeSubirAviso').onclick = subir;

  const recuperar = accion(async () => {
    const v = await nube.vistaNube();
    if (!v) { toast('No hay ninguna copia en la nube todavía.'); return; }
    const l = await cuentasLaptop();
    const cuando = fechaCorta(v.generado);
    const msg = `En la nube hay ${v.pacientes} pacientes y ${v.atenciones} atenciones${cuando ? ` (copia del ${cuando})` : ''}. `
      + `En esta laptop hay ${l.p} pacientes y ${l.a} atenciones.\n\n`
      + 'Se cargará lo de la nube sin borrar lo de esta laptop: si un registro está en los dos, se queda el más nuevo. '
      + 'Algo que borraste aquí puede volver a aparecer. Antes se guarda una copia interna.\n\n¿Recuperar de la nube?';
    if (!confirm(msg)) return;
    const r = await nube.recuperar();
    toast(`Recuperado de la nube: ${r.atenciones} atenciones, ${r.pacientes} pacientes.` + textoConfigNoAplicada(r.configNoAplicada));
  });
  $('btnNubeRecuperar').onclick = recuperar;
  $('btnNubeRecuperarAviso').onclick = recuperar;

  $('btnNubeReemplazar').onclick = accion(async () => {
    let v = null;
    let ilegible = false;
    try { v = await nube.vistaNube(); } catch (x) { if (x && x.ilegible) ilegible = true; else throw x; }
    const l = await cuentasLaptop();
    // una laptop sin datos nunca reemplaza una copia que existe: sería borrarla (p. ej. con un código equivocado)
    if (l.p === 0 && l.a === 0 && (ilegible || v)) {
      toast(ilegible
        ? 'Esta laptop no tiene datos y la copia de la nube no se puede leer con este código. Si esa copia se hizo con otro código, pégalo en "Cambiar código".'
        : 'Esta laptop no tiene datos: no hay nada con qué reemplazar la copia de la nube. Usa "Recuperar de la nube".');
      return;
    }
    const msg = ilegible
      ? 'La copia de la nube no se puede leer con este código. Si esa copia se hizo con otro código, cancela y pégalo en "Cambiar código".\n\n'
        + `Si continúas, esa copia se reemplazará por lo de esta laptop (${l.p} pacientes y ${l.a} atenciones) y ya no se podrá recuperar desde la app. ¿Reemplazar?`
      : `En la nube hay ${v ? v.pacientes : 0} pacientes y ${v ? v.atenciones : 0} atenciones. `
        + `En esta laptop hay ${l.p} pacientes y ${l.a} atenciones.\n\n`
        + 'La copia de la nube se reemplazará por lo de esta laptop. ¿Reemplazar?';
    if (!confirm(msg)) return;
    await nube.reemplazarNube();
  });

  // ---------- eventos de la página ----------
  // el motor no debe dejar nunca una promesa rechazada sin atender
  const sinFallo = (fn) => { try { Promise.resolve(fn()).catch(() => {}); } catch { /* nada que hacer */ } };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') sinFallo(() => nube.vaciar());
    else pintar();
  });
  window.addEventListener('pagehide', () => sinFallo(() => nube.vaciar()));
  window.addEventListener('online', () => { pintar(); sinFallo(() => nube.volvioLaRed()); });
  // el aviso de más de un día se reevalúa aunque la app lleve días abierta sin cambios de estado
  setInterval(pintar, 5 * 60 * 1000);

  nube.alCambiar(pintar);
  try { await nube.iniciar(); } finally { pintar(); }
}
