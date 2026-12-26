// Respaldos: descarga manual, restauración (v1/v2), respaldo automático a un archivo
// (File System Access API) y recordatorio semanal cuando el automático no está disponible.
import { toast, download } from './atenciones.js';
import { esDelEquipo } from '../store.js';

const $ = (id) => document.getElementById(id);
const ESPERA_MS = 2000;           // la escritura espera 2 s sin cambios
const SEMANA_MS = 7 * 86400000;
const ETIQUETAS_CFG = {
  estab: 'Establecimiento', ups: 'UPS', dniResp: 'DNI responsable', nombreResp: 'Nombre del responsable', turno: 'Turno',
  imprimirSello: 'Escribir el sello', sello1: 'Sello línea 1', sello2: 'Sello línea 2', sello3: 'Sello línea 3',
  defFin: 'Financiador', defEtnia: 'Etnia', defDist: 'Distrito', defCP: 'Centro poblado',
};
// frase del aviso tras cargar un respaldo (también tras recuperar de la nube)
export function textoConfigNoAplicada(claves) {
  const no = (claves || []).map((k) => ETIQUETAS_CFG[k] || k);
  return no.length ? ` No se cambiaron estos datos generales porque ya los escribiste en este equipo: ${no.join(', ')}.` : '';
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fechaHora = (iso) => { const d = new Date(iso); return isNaN(d) ? String(iso || '') : d.toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' }); };
const cuenta = (d) => ({ p: Array.isArray(d?.pacientes) ? d.pacientes.length : 0, a: Array.isArray(d?.atenciones) ? d.atenciones.length : 0 });

export async function iniciarRespaldo({ store }) {
  const hayPicker = typeof window.showSaveFilePicker === 'function';
  // El handle vive en kv (IndexedDB lo clona). Un handle que no se pueda clonar se queda
  // solo en memoria durante la sesión.
  let handle = null;
  let timer = null;       // escritura pendiente (espera de 2 s sin cambios)
  let cola = Promise.resolve();
  let rev = 0;            // sube con cada cambio de datos; una escritura que quedó atrás se repite
  let caducado = false;   // el navegador pide confirmar el permiso del archivo
  let fallo = false;      // la última escritura automática falló

  const handleValido = (h) => h && typeof h.createWritable === 'function';
  try { const h = await store.kv.get('respaldoHandle'); if (handleValido(h)) handle = h; } catch { /* sin handle */ }

  const anotarFecha = () => store.kv.set('ultimoRespaldo', new Date().toISOString());
  async function permiso(pedir) {
    if (!handle) return 'denied';
    const opc = { mode: 'readwrite' };
    try {
      if (typeof handle.queryPermission === 'function' && (await handle.queryPermission(opc)) === 'granted') return 'granted';
      if (pedir && typeof handle.requestPermission === 'function') return await handle.requestPermission(opc);
    } catch { /* se trata como permiso caducado */ }
    return 'prompt';
  }

  async function actualizarAvisos() {
    $('avisoRespaldoPermiso').hidden = !(handle && caducado);
    $('avisoRespaldoFallo').hidden = !(handle && fallo);
    $('btnRespaldoAuto').hidden = !hayPicker;
    $('respaldoEstado').textContent = !handle
      ? (hayPicker ? 'Respaldo automático desactivado.' : 'Este navegador no permite respaldo automático: guarda un respaldo cada semana.')
      : fallo ? 'El último respaldo automático falló: tus datos recientes no están respaldados.'
        : caducado ? 'Respaldo automático detenido: falta confirmar el permiso.'
          : `Respaldo automático activo: ${handle.name || 'archivo elegido'}.`;
    const ultimo = await store.kv.get('ultimoRespaldo');
    const ms = ultimo ? Date.parse(ultimo) : NaN;
    const vencido = Number.isNaN(ms) ? (await store.atenciones.todas()).length > 0 : Date.now() - ms > SEMANA_MS;
    $('avisoRespaldoSemana').hidden = !vencido;
  }

  // Nunca rechaza: un error deja el aviso persistente hasta que una escritura posterior funcione.
  async function escribirArchivo() {
    if (!handle) return;
    const capturada = rev;
    try {
      if ((await permiso(false)) !== 'granted') { caducado = true; await actualizarAvisos(); return; }
      caducado = false;
      const datos = await store.exportarRespaldo();
      const w = await handle.createWritable();
      await w.write(JSON.stringify(datos, null, 1));
      await w.close();
      await anotarFecha();
      fallo = false;
    } catch (e) {
      fallo = true;
      toast('No se pudo escribir el respaldo automático: ' + (e && e.message ? e.message : e));
    }
    await actualizarAvisos();
    if (!fallo && !caducado && rev !== capturada) programar(); // hubo cambios durante la escritura
  }
  const encolar = () => { cola = cola.then(escribirArchivo); return cola; };
  function programar() {
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; encolar(); }, ESPERA_MS);
  }
  // al cerrar o esconder la ventana no se espera el resto de los 2 s
  function vaciar() { if (timer) { clearTimeout(timer); timer = null; encolar(); } }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') vaciar(); });
  window.addEventListener('pagehide', vaciar);

  store.onCambio((almacen, clave) => {
    // anotar la fecha o una clave del equipo (handle, nube) no es un cambio de datos: no provoca otra escritura
    if (almacen === 'ajenas' || (almacen === 'kv' && clave === 'ultimoRespaldo') || esDelEquipo(almacen, clave)) return;
    rev++;
    if (handle) programar();
  });

  // ---------- descarga manual ----------
  async function guardarRespaldo() {
    const datos = await store.exportarRespaldo();
    download(new Blob([JSON.stringify(datos, null, 1)], { type: 'application/json' }), `respaldo HIS ${new Date().toLocaleDateString('en-CA')}.json`);
    await anotarFecha();
    await actualizarAvisos();
  }
  const manual = () => guardarRespaldo().catch((e) => toast('No se pudo guardar el respaldo: ' + e.message));
  $('btnBackup').onclick = manual;
  $('btnRespaldoAviso').onclick = manual;
  $('btnRespaldoSemana').onclick = manual;
  $('btnDescargarFallo').onclick = manual;

  // Con el equipo, las HIS que entran se comparten a nombre de quien está conectada.
  const enEquipo = () => store.kv.get('equipoSesion');
  async function avisoAutora(obj) {
    const s = await enEquipo(); if (!s) return '';
    const hay = new Set([...await store.atenciones.todas(), ...await store.ajenas.todas()].map((a) => a.id));
    const n = (Array.isArray(obj?.atenciones) ? obj.atenciones : Array.isArray(obj?.recs) ? obj.recs : []).filter((a) => !hay.has(a?.id)).length;
    return n ? `\n\nAtención: ${n} de esas HIS se compartirán con el equipo como hechas por ${s.nombre}. Carga solo un respaldo tuyo, no el de otra persona.` : '';
  }

  // ---------- restaurar (v1 o v2) ----------
  $('fileRestore').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    e.target.value = '';
    let obj;
    try { obj = JSON.parse(await f.text()); } catch { toast('Ese archivo no es un respaldo válido'); return; }
    const n = Array.isArray(obj?.atenciones) ? obj.atenciones.length : Array.isArray(obj?.recs) ? obj.recs.length : 0;
    if (!confirm(`Se cargarán ${n} atenciones del respaldo. Lo que ya está en este equipo no se borra (si un registro está en los dos, se queda el más nuevo).${await avisoAutora(obj)}\n\n¿Continuar?`)) return;
    try {
      const r = await store.importarRespaldo(obj);
      toast(`Respaldo cargado: ${r.atenciones} atenciones, ${r.pacientes} pacientes.` + textoConfigNoAplicada(r.configNoAplicada));
    } catch { toast('Ese archivo no es un respaldo válido'); }
  };

  // ---------- copias internas (en ⚙ Datos generales) ----------
  let copiasVistas = [];
  async function pintarCopias() {
    copiasVistas = (await store.copias()).reverse(); // la más nueva primero
    $('cfgCopias').innerHTML = copiasVistas.length
      ? copiasVistas.map((c, i) => { const n = cuenta(c.datos); return `<div class="row" data-copia="${i}" style="justify-content:space-between;padding:4px 0;border-top:1px solid var(--line)">
          <span style="flex:1"><b>${esc(fechaHora(c.fecha))}</b> · ${esc(c.motivo)} · ${n.p} pacientes · ${n.a} atenciones</span>
          <span style="white-space:nowrap"><button class="btn sm" type="button" data-acc="descargar">Descargar</button> <button class="btn sm" type="button" data-acc="restaurar">Restaurar esta copia</button></span></div>`; }).join('')
      : '<div class="hint">Todavía no hay copias internas.</div>';
  }
  $('btnCfg').addEventListener('click', () => { pintarCopias().catch((e) => toast('No se pudieron leer las copias: ' + e.message)); });
  $('cfgCopias').onclick = async (e) => {
    const b = e.target.closest('[data-acc]'); if (!b) return;
    const c = copiasVistas[+b.closest('[data-copia]').dataset.copia]; if (!c) return;
    if (b.dataset.acc === 'descargar') {
      download(new Blob([JSON.stringify(c.datos, null, 1)], { type: 'application/json' }), `copia HIS ${new Date(c.fecha).toLocaleDateString('en-CA')} ${c.motivo}.json`);
      return;
    }
    const n = cuenta(c.datos);
    const hayDosis = !document.querySelector('#tabs [data-tab="dosis"]').hidden;
    if (!confirm(`Se reemplazarán TODOS los pacientes, las atenciones y los datos generales de este equipo por los de la copia del ${fechaHora(c.fecha)} (${c.motivo}): ${n.p} pacientes y ${n.a} atenciones.\n\n`
      + (await enEquipo() ? '• Estás en el equipo: vuelve lo que habías borrado, pero lo registrado o corregido después de esa copia se conserva.\n'
        : '• Lo que registraste después de esa copia dejará de verse.\n')
      + '• Antes se guarda lo de ahora como una copia nueva en "Copias internas" ("antes de restaurar copia"): desde ahí puedes volver a restaurarlo.\n'
      + '• Lo que trajo el instalador no cambia.\n'
      + '• Si tienes el respaldo automático activo, ese archivo se volverá a escribir con los datos restaurados.\n'
      + (hayDosis ? '• Quizás tengas que volver a aprobar la tabla de dosis en la pestaña Dosis.\n' : '')
      + '\n¿Restaurar esta copia?')) return;
    try {
      const r = await store.restaurarCopia(c.id);
      toast(`Copia restaurada: ${r.atenciones} atenciones, ${r.pacientes} pacientes.`);
    } catch (err) {
      toast('No se pudo restaurar la copia (no cambió nada): ' + err.message);
    }
    await pintarCopias().catch(() => {});
  };

  // ---------- respaldo automático ----------
  async function elegirArchivo() {
    let h;
    try {
      h = await window.showSaveFilePicker({ suggestedName: 'respaldo HIS.json', types: [{ description: 'Respaldo HIS', accept: { 'application/json': ['.json'] } }] });
    } catch (e) { if (e && e.name !== 'AbortError') toast('No se pudo elegir el archivo: ' + e.message); return; }
    handle = h; caducado = false; fallo = false;
    try { await store.kv.set('respaldoHandle', h); } catch { /* handle no clonable: queda solo en esta sesión */ }
    await encolar();
    if (!fallo && !caducado) toast('Respaldo automático activado.');
  }
  $('btnRespaldoAuto').onclick = elegirArchivo;
  $('btnOtroArchivo').onclick = elegirArchivo;
  $('btnReintentarRespaldo').onclick = () => { clearTimeout(timer); timer = null; encolar(); };
  $('btnReactivarRespaldo').onclick = async () => {
    if ((await permiso(true)) !== 'granted') { toast('El navegador no dio permiso para escribir el archivo.'); return; }
    caducado = false;
    await encolar();
  };

  // al abrir: si el permiso caducó (el navegador lo pierde al cerrarse) el aviso queda visible
  caducado = !!handle && (await permiso(false)) !== 'granted';
  await actualizarAvisos();
}
