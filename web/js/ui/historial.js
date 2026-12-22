// Pestaña "Historial": qué se registró, editó o borró, y cuándo; con buscador y "Restaurar" en los borrados.
import { ordenarYFiltrar, textoDe, cambiosTexto, fechaHora } from '../historial.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const PAGINA = 100;

export async function iniciarHistorial({ store, toast }) {
  let entradas = [];
  let existentes = new Set(); // ids de las atenciones que hay ahora
  let restauradas = new Set(); // líneas de borrado que ya se restauraron
  let limite = PAGINA;
  let sucio = true; // hay que volver a leer la base

  const visible = () => !$('panel-historial').hidden;

  async function leer() {
    const [h, ats] = await Promise.all([store.historial.todas(), store.atenciones.todas()]);
    entradas = h;
    existentes = new Set(ats.map((a) => a.id));
    restauradas = new Set(h.filter((e) => e.accion === 'restauro' && e.de).map((e) => e.de));
    sucio = false;
  }

  const sePuedeRestaurar = (e) => e.tipo === 'atencion' && e.accion === 'borro' && e.antes && e.antes.id && Array.isArray(e.antes.dx) && !existentes.has(e.refId);

  function pintar() {
    const lista = ordenarYFiltrar(entradas, $('histBuscar').value);
    $('histTitulo').textContent = `Historial (${entradas.length})`;
    $('histVacio').hidden = lista.length > 0;
    $('histVacio').textContent = entradas.length
      ? 'Nada coincide con la búsqueda.'
      : 'Todavía no hay cambios anotados. Aquí aparecerá cada atención o paciente que registres, edites o borres.';
    $('histLista').innerHTML = lista.slice(0, limite).map((e) => {
      const cambios = cambiosTexto(e);
      const estado = e.accion === 'borro' && e.tipo === 'atencion'
        ? (sePuedeRestaurar(e) ? `<button class="btn sm" data-restaurar="${esc(e.id)}">Restaurar</button>`
          : `<span class="hint">${restauradas.has(e.id) ? 'restaurada' : 'ya existe de nuevo'}</span>`)
        : '';
      return `<li class="hist-it hist-${esc(e.accion)}" data-id="${esc(e.id)}">
        <div class="hist-cab"><span class="hist-f">${esc(fechaHora(e.ts))}</span><span class="hist-t">${esc(textoDe(e))}</span>${estado}</div>
        ${cambios.length ? `<ul class="hist-cambios">${cambios.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
      </li>`;
    }).join('');
    $('histMas').hidden = lista.length <= limite;
    $('histMas').textContent = `Ver más (${Math.max(0, lista.length - limite)} restantes)`;
  }

  async function refrescar() {
    if (sucio) await leer();
    pintar();
  }

  $('histBuscar').addEventListener('input', () => { limite = PAGINA; pintar(); });
  $('histMas').onclick = () => { limite += PAGINA; pintar(); };
  $('histLista').addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-restaurar]');
    if (!b) return;
    const e = entradas.find((x) => x.id === b.dataset.restaurar);
    if (!e || !confirm(`Se restaurará ${e.titulo}.\n¿Continuar?`)) return;
    b.disabled = true;
    try {
      await store.historial.restaurar(e.id);
      toast('Atención restaurada.');
    } catch (x) {
      toast(x && /ya existe/.test(x.message) ? 'Esa atención ya existe de nuevo.' : 'No se pudo restaurar.');
    }
    sucio = true;
    await refrescar();
  });

  // cualquier cambio de datos puede agregar líneas o cambiar qué se puede restaurar
  store.onCambio((almacen) => {
    if (almacen !== 'historial' && almacen !== 'atenciones' && almacen !== 'respaldo') return;
    sucio = true;
    if (visible()) refrescar().catch(() => {});
  });
  // al abrir la pestaña
  document.querySelector('#tabs [data-tab="historial"]').addEventListener('click', () => { refrescar().catch(() => {}); });
}
