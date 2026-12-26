// Pantalla "Cargar instalador": primer arranque y "Actualizar instalador" (menú ⚙).
// Todo se valida antes de escribir: con contraseña equivocada o un archivo que no es un
// instalador la base de datos no cambia (ni siquiera se crea una copia interna).
import { leerInstalador } from '../instalador.js';
import { leerPadron } from './pacientes.js';
import { DEF_CFG } from '../store.js';

const $ = (id) => document.getElementById(id);
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
const SIN_INSTALADOR = 'his-sin-instalador'; // sessionStorage: "Continuar" vale hasta cerrar la pestaña
// version.json trae la fecha del instalador al inicio ('2026-12-09' o '2026-12-09-algo')
const fechaDeVersion = (v) => (/^\d{4}-\d{2}-\d{2}/.exec(String(v ?? '')) || [''])[0];
const verFecha = (v) => { const f = fechaDeVersion(v); return f ? f.split('-').reverse().join('/') : String(v || 'sin fecha'); };

export function mensajeDeError(e) {
  const m = String((e && e.message) || e);
  if (m === 'contraseña') return 'Contraseña incorrecta';
  if (m === 'formato') return 'Ese archivo no es un instalador';
  return 'Ese instalador está incompleto o dañado. Pide uno nuevo.';
}

// Lee y valida las 7 partes. No escribe nada.
async function validar(buffer, clave) {
  const inst = await leerInstalador(buffer, clave, window.JSZip);
  const cfg = inst.version && inst.version.config;
  if (!inst.version || typeof inst.version !== 'object' || (cfg !== undefined && (cfg === null || typeof cfg !== 'object'))) throw new Error('version.json');
  if (!inst.manualIndice || !Array.isArray(inst.manualIndice.paginas) || !Array.isArray(inst.dosis) || !Array.isArray(inst.medicamentos) || !Array.isArray(inst.modelos)) throw new Error('contenido');
  const filas = leerPadron(inst.hcXlsx);
  if (!filas.length) throw new Error('sin pacientes');
  return { inst, filas };
}

// autoabrir: false si la pantalla del equipo ya preguntó cómo empezar
export async function iniciarInstalador({ store, aplicarPadron, autoabrir = true }) {
  const dlg = $('instDlg');
  let instalado = !!(await store.archivos.get('instalador-version'));
  let ocupado = false;

  function pintar() {
    $('instTitulo').textContent = instalado ? 'Actualizar instalador' : 'Cargar instalador';
    $('btnInstalador').textContent = instalado ? 'Actualizar instalador' : 'Cargar instalador';
    $('instContinuar').textContent = instalado ? 'Cerrar' : 'Continuar sin instalador';
  }
  function abrir() {
    $('instMsg').textContent = '';
    $('instClave').value = '';
    $('instArchivo').value = '';
    pintar();
    if (!dlg.open) dlg.showModal();
  }

  // Los valores de version.json.config solo llenan los campos que siguen como los genéricos.
  // Se anota lo que escribió el instalador (kv configInstalador): al cargar después un respaldo,
  // los datos generales del respaldo ganan sobre esos valores (store.importarRespaldo).
  async function aplicarConfig(nueva) {
    const actual = await store.config.get();
    const parcial = {};
    for (const [k, v] of Object.entries(nueva || {})) {
      if (k in DEF_CFG && actual[k] === DEF_CFG[k] && actual[k] !== v) parcial[k] = v;
    }
    if (Object.keys(parcial).length) {
      await store.config.set(parcial);
      await store.kv.set('configInstalador', { ...((await store.kv.get('configInstalador')) || {}), ...parcial });
    }
  }

  async function instalar() {
    const archivo = $('instArchivo').files[0];
    const clave = $('instClave').value;
    if (!archivo) { $('instMsg').textContent = 'Elige primero el archivo del instalador.'; return; }
    if (!clave) { $('instMsg').textContent = 'Escribe la contraseña del instalador.'; return; }
    ocupado = true; $('instInstalar').disabled = true;
    $('instMsg').textContent = 'Leyendo el instalador…';
    try {
      let datos;
      try {
        datos = await validar(await archivo.arrayBuffer(), clave);
      } catch (e) {
        if (!['contraseña', 'formato'].includes(e.message)) console.error(e);
        $('instMsg').textContent = mensajeDeError(e);
        return;
      }
      const { inst, filas } = datos;
      // un instalador más viejo que el instalado volvería atrás el manual y las dosis: se pregunta
      const previo = await store.archivos.get('instalador-version');
      const nuevaF = fechaDeVersion(inst.version.version), previaF = fechaDeVersion(previo && previo.version);
      if (nuevaF && previaF && nuevaF < previaF && !confirm(`Este instalador es del ${verFecha(inst.version.version)} y el instalado es del ${verFecha(previo.version)}: es más viejo.\n`
        + 'Si sigues, todo lo que trae vuelve a esa versión anterior. ¿Instalar igual?')) {
        $('instMsg').textContent = `No se instaló: el instalado (del ${verFecha(previo.version)}) es más nuevo.`;
        return;
      }
      $('instMsg').textContent = 'Guardando…';
      // desde aquí todo está validado: se escribe
      await aplicarPadron(filas, 'antes de instalar');
      await store.archivos.guardarVarios({
        'manual.pdf': inst.manualPdf,
        'manual-indice': inst.manualIndice,
        dosis: inst.dosis,
        medicamentos: inst.medicamentos,
        modelos: inst.modelos,
        'instalador-version': { version: String(inst.version.version || ''), fecha: new Date().toISOString() },
      });
      await aplicarConfig(inst.version.config);
      instalado = true; pintar();
      const n = (await store.pacientes.todos()).length;
      // solo se nombra lo que este instalador trae
      const paginas = inst.manualIndice.paginas.length, meds = inst.medicamentos.length;
      const partes = [plural(n, 'paciente', 'pacientes'), paginas && `manual de ${plural(paginas, 'página', 'páginas')}`,
        meds && plural(meds, 'medicamento', 'medicamentos'), `${plural(inst.modelos.length, 'modelo', 'modelos')} de HIS`].filter(Boolean);
      $('instMsg').textContent = `Instalado: ${partes.slice(0, -1).join(', ')} y ${partes.at(-1)}.`;
      $('instClave').value = ''; $('instArchivo').value = '';
    } catch (e) {
      console.error(e);
      $('instMsg').textContent = 'No se pudo instalar: ' + e.message;
    } finally {
      ocupado = false; $('instInstalar').disabled = false;
    }
  }

  $('instInstalar').onclick = instalar;
  $('instContinuar').onclick = () => { if (!instalado) sessionStorage.setItem(SIN_INSTALADOR, '1'); dlg.close(); };
  dlg.addEventListener('cancel', (e) => { if (ocupado) e.preventDefault(); });
  $('btnInstalador').onclick = () => { $('cfgDlg').close(); abrir(); };
  pintar();
  if (autoabrir && !instalado && !sessionStorage.getItem(SIN_INSTALADOR)) abrir();
}
