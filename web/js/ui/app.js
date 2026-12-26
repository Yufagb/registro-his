// Arranque de la app: base de datos, pestañas, service worker y avisos.
import { abrirDB, pedirPersistencia } from '../db.js';
import { crearStore } from '../store.js';
import { VERSION, CAMBIOS } from '../version.js';
import { iniciarAtenciones, toast } from './atenciones.js';
import { iniciarPacientes } from './pacientes.js';
import { iniciarRespaldo } from './respaldo.js';
import { iniciarNube } from './nube.js';
import { iniciarHistorial } from './historial.js';
import { iniciarTema } from './tema.js';
import { iniciarInstalador } from './instalar.js';
import { iniciarManual } from './manual.js';
import { iniciarClinica } from './clinica.js';
import { iniciarEquipo } from './equipo.js';

const $ = (id) => document.getElementById(id);

// ---------- pestañas ----------
function iniciarPestanas() {
  const botones = [...document.querySelectorAll('#tabs [data-tab]')];
  botones.forEach((b) => {
    b.type = 'button';
    b.onclick = () => {
      botones.forEach((x) => x.classList.toggle('on', x === b));
      document.querySelectorAll('.panel').forEach((p) => { p.hidden = p.id !== 'panel-' + b.dataset.tab; });
    };
  });
}

// Manual y Dosis solo se ven si el instalador cargado los trae (hay instaladores sin ellos).
// En index.html empiezan ocultas: así no aparecen un instante al abrir.
async function iniciarPestanasOpcionales(store) {
  const mostrar = (tab, visible) => {
    const b = document.querySelector(`#tabs [data-tab="${tab}"]`);
    b.hidden = !visible;
    if (!visible && b.classList.contains('on')) document.querySelector('#tabs [data-tab="atenciones"]').click();
  };
  const pintar = async () => {
    const [indice, dosis] = await Promise.all([store.archivos.get('manual-indice'), store.archivos.get('dosis')]);
    const hayDosis = Array.isArray(dosis) && dosis.length > 0;
    mostrar('manual', !!(indice && Array.isArray(indice.paginas) && indice.paginas.length));
    mostrar('dosis', hayDosis);
    $('lnkGuia').href = hayDosis ? 'LEEME.html' : 'LEEME.html?basica';
  };
  store.onCambio((almacen, clave) => {
    if (almacen === 'archivos' && ['manual-indice', 'dosis'].includes(clave)) pintar().catch(console.error);
  });
  await pintar();
}

// Pregunta a un service worker su versión: { VERSION, CAMBIOS, BUILD }.
function preguntarVersion(worker) {
  const canal = new MessageChannel();
  return new Promise((ok, mal) => {
    canal.port1.onmessage = (e) => ok(e.data);
    worker.postMessage('version', [canal.port2]);
    setTimeout(() => mal(new Error('sin respuesta')), 2000);
  });
}

// ---------- versión en ⚙ Datos generales: "VERSION (BUILD)" del worker que sirve la app ----------
function iniciarVersionEnConfig() {
  $('cfgVersion').textContent = `Versión ${VERSION}`;
  $('btnCfg').addEventListener('click', async () => {
    try {
      const sw = navigator.serviceWorker;
      const w = sw && (sw.controller || (await sw.getRegistration())?.active);
      if (!w) return;
      const r = await preguntarVersion(w);
      if (r && r.VERSION) $('cfgVersion').textContent = `Versión ${r.VERSION} (${r.BUILD || '?'})`;
    } catch { /* se queda la versión de la página */ }
  });
}

// ---------- aviso de versión nueva (Foco 1: nunca recarga sola) ----------
function iniciarActualizaciones(formularioSucio) {
  if (!('serviceWorker' in navigator)) return;
  let reg = null, actualizando = false;

  async function mostrarAviso(worker) {
    $('avisoVersion').hidden = false;
    $('avisoVersionTxt').textContent = ` · ${CAMBIOS}`;
    // pregunta al worker nuevo su versión y sus cambios
    try {
      const r = await preguntarVersion(worker);
      if (r && r.VERSION) $('avisoVersionTxt').textContent = ` · versión ${r.VERSION}: ${r.CAMBIOS}`;
    } catch { /* se queda el texto de esta versión */ }
  }
  function vigilar(worker) {
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) mostrarAviso(worker);
    });
  }

  $('btnActualizar').onclick = () => {
    if (formularioSucio() && !confirm('Tienes una atención sin guardar. Si actualizas ahora se perderá lo que escribiste.\n¿Actualizar igual?')) return;
    const w = reg && reg.waiting;
    if (!w) { location.reload(); return; }
    actualizando = true;
    w.postMessage('activar');
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (actualizando) location.reload();
  });

  navigator.serviceWorker.register('sw.js').then((r) => {
    reg = r;
    if (r.waiting && navigator.serviceWorker.controller) mostrarAviso(r.waiting);
    if (r.installing) vigilar(r.installing);
    r.addEventListener('updatefound', () => { if (r.installing) vigilar(r.installing); });
  }).catch((e) => console.warn('No se pudo registrar el service worker', e));
}

async function iniciar() {
  iniciarPestanas();
  iniciarTema();
  iniciarVersionEnConfig();
  let sucio = false;
  document.addEventListener('his:formulario-sucio', (e) => { sucio = !!e.detail; });
  // el service worker se registra aunque falle la base: así una versión nueva puede corregirlo
  iniciarActualizaciones(() => sucio);
  const db = await abrirDB(indexedDB, {
    alCambiarVersion: () => { $('avisoOtraVersion').hidden = false; },
    alBloquear: (b) => { $('avisoBloqueo').hidden = !b; },
  });
  const store = crearStore(db);
  window.HIS = { store, db, VERSION, listo: false };
  await iniciarPestanasOpcionales(store).catch(console.error);
  // si un módulo opcional falla al cargar, la pantalla de atenciones arranca igual con el estado vacío
  const manual = await iniciarManual({ store }).catch((e) => { console.error(e); return { paginasPara: () => [], abrirPagina() {}, botonPara: () => null }; });
  const clinica = await iniciarClinica({ store }).catch((e) => { console.error(e); return { conectar() {}, actualizar() {} }; });
  const at = await iniciarAtenciones({ store, manual, clinica });
  const pac = await iniciarPacientes({ store, nuevaAtencionDe: at.nuevaAtencionDe });
  window.HIS.abrirFicha = pac.abrirFicha;

  // almacenamiento persistente: si el navegador lo niega, aviso que no se cierra
  pedirPersistencia().then((r) => { if (r === 'negada') $('avisoPersistencia').hidden = false; });
  // el historial es de solo lectura: si falla al arrancar, la app abre igual
  await iniciarHistorial({ store, toast }).catch((e) => console.error('historial:', e && e.message));
  await iniciarRespaldo({ store });
  // la nube es opcional: si falla al arrancar, la app abre igual
  await iniciarNube({ store }).catch((e) => console.error('nube:', e && e.message));
  // el equipo también: sin él se sigue trabajando con lo de esta computadora
  const eq = await iniciarEquipo({ store, db, toast }).catch((e) => { console.error('equipo:', e && e.message); return { pregunto: false }; });
  await iniciarInstalador({ store, aplicarPadron: pac.aplicarPadron, autoabrir: !eq.pregunto });

  window.HIS.listo = true;
}

iniciar().catch((e) => {
  console.error(e);
  toast('No se pudo abrir la base de datos de este navegador: ' + e.message);
});
