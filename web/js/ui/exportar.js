// Ventana "Exportar": elegir un día, un mes o un rango, y bajar la hoja HIS en PDF, Excel o ambos.
// El Excel y el PDF salen de las mismas hojas llenas (armarHojas), así no pueden decir cosas distintas.
import { planExportacion, nombreArchivo, TURNOS } from '../exportar.js';
import { armarHojas, empaquetarXlsx, partesPlantilla } from '../excel-his.js';
import { construirPdf } from '../pdf-his.js';

const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const CLAVE_FORMATO = 'his.exportarFormato'; // preferencia de pantalla: no es un dato de la doctora
const ENTRE_DESCARGAS_MS = 400;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

function formatoGuardado() {
  try { const f = JSON.parse(localStorage.getItem(CLAVE_FORMATO)); if (f && (f.pdf || f.excel)) return { pdf: !!f.pdf, excel: !!f.excel }; } catch { /* sin preferencia */ }
  return { pdf: true, excel: true };
}

// recs(): todas las atenciones · cfg(): datos generales · vista(): { anio, mes, dia } que se está viendo
// porRevisar(rec): si la atención tiene códigos por revisar · toast y download: los de la app.
export function iniciarExportar({ recs, cfg, vista, porRevisar, toast, download }) {
  const dlg = $('expDlg');
  let ocupado = false;
  const modo = () => (dlg.querySelector('input[name="expModo"]:checked') || {}).value || 'dia';
  const seleccion = () => ({ modo: modo(), fecha: $('expDia').value, mes: $('expMes').value, desde: $('expDesde').value, hasta: $('expHasta').value });

  function pintarCuenta() {
    $('expError').textContent = '';
    const plan = planExportacion(seleccion(), recs(), cfg().turno);
    $('expCuenta').textContent = plan.error ? ''
      : plan.total === 0 ? 'No hay atenciones en esas fechas.'
        : plan.total === 1 ? 'Se exportará 1 atención.'
          : `Se exportarán ${plan.total} atenciones.`;
    if (!plan.error && plan.total) {
      const meses = new Set(plan.partes.map((x) => `${x.anio}-${x.mes}`)).size;
      const turnos = [...new Set(plan.partes.map((x) => x.turno))].map((t) => TURNOS[t].toLowerCase());
      if (meses > 1) $('expCuenta').textContent += ` Sale un archivo por cada mes (${meses} meses).`;
      if (turnos.length > 1) $('expCuenta').textContent += ` Sale un archivo por cada turno (${turnos.join(' y ')}).`;
    }
    // Chrome frena la segunda descarga hasta que se le da permiso: se avisa antes, porque la app no puede saberlo.
    const archivos = plan.error ? 0 : plan.partes.length * (($('expPdf').checked ? 1 : 0) + ($('expExcel').checked ? 1 : 0));
    $('expVarios').textContent = archivos > 1
      ? `Bajarán ${archivos} archivos. Si Chrome pregunta "Descargar varios archivos", pulsa "Permitir".` : '';
  }

  $('btnExportar').onclick = () => {
    const v = vista(), ym = `${v.anio}-${pad(v.mes)}`;
    $('expDia').value = `${ym}-${pad(v.dia)}`;
    $('expMes').value = ym;
    $('expDesde').value = `${ym}-01`;
    $('expHasta').value = `${ym}-${pad(v.dia)}`;
    dlg.querySelector('input[name="expModo"][value="dia"]').checked = true;
    const f = formatoGuardado();
    $('expPdf').checked = f.pdf; $('expExcel').checked = f.excel;
    pintarCuenta();
    dlg.showModal();
  };
  dlg.addEventListener('click', (e) => { if (e.target.dataset.close !== undefined || e.target === dlg) dlg.close(); });
  dlg.addEventListener('change', pintarCuenta);
  // tocar una fecha elige su opción
  [['expDia', 'dia'], ['expMes', 'mes'], ['expDesde', 'rango'], ['expHasta', 'rango']].forEach(([id, m]) => {
    $(id).addEventListener('focus', () => { dlg.querySelector(`input[name="expModo"][value="${m}"]`).checked = true; pintarCuenta(); });
  });

  async function exportar() {
    const pdf = $('expPdf').checked, excel = $('expExcel').checked;
    const plan = planExportacion(seleccion(), recs(), cfg().turno);
    if (plan.error) { $('expError').textContent = plan.error; return; }
    if (!pdf && !excel) { $('expError').textContent = 'Marca PDF, Excel o los dos.'; return; }
    if (plan.total === 0 && !confirm('No hay atenciones en esas fechas. ¿Generar el formato en blanco?')) return;
    const rev = plan.partes.reduce((s, p) => s + p.recs.filter(porRevisar).length, 0);
    if (rev && !confirm(`${rev} atención(es) tienen códigos por revisar (no capitados o no encontrados).\n¿Generar el archivo igual?`)) return;
    try { localStorage.setItem(CLAVE_FORMATO, JSON.stringify({ pdf, excel })); } catch { /* sin almacenamiento: no se recuerda */ }

    const c = cfg(), nombres = [];
    const bajar = async (blob, nombre) => {
      if (nombres.length) await espera(ENTRE_DESCARGAS_MS); // Chrome descarta descargas pegadas
      download(blob, nombre); nombres.push(nombre);
    };
    for (const parte of plan.partes) {
      const { hojas } = armarHojas(parte.recs, { ...c, anio: parte.anio, mes: parte.mes, turno: parte.turno });
      if (excel) await bajar(await empaquetarXlsx(hojas), nombreArchivo(parte.etiqueta, c.estab, 'xlsx'));
      if (pdf) {
        const bytes = await construirPdf(hojas, partesPlantilla().styles);
        await bajar(new Blob([bytes], { type: 'application/pdf' }), nombreArchivo(parte.etiqueta, c.estab, 'pdf'));
      }
    }
    dlg.close();
    if (nombres.length > 1) toast(`Listo: ${nombres.length} archivos en Descargas — ${nombres.join(', ')}. Si falta alguno, pulsa «Permitir» en el aviso de Chrome, arriba a la izquierda.`, 12000);
    else toast(`Listo: 1 archivo en Descargas — ${nombres[0]}.`);
  }

  $('expOk').onclick = async () => {
    if (ocupado) return;
    ocupado = true; $('expOk').disabled = true;
    try { await exportar(); } catch (e) { console.error(e); $('expError').textContent = 'Error al exportar: ' + e.message; toast('Error al exportar: ' + e.message); } finally { ocupado = false; $('expOk').disabled = false; }
  };
}
