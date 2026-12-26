// Pestaña "Pacientes": lista con filtros, ficha, familia, importación del Excel de HC y exportación.
import { parsearHojasHC, fusionarPadron, nuevoPaciente, normalizarNombre } from '../padron.js';
import { edadHIS } from '../edad.js';
import { esDelEquipo } from '../store.js';
import { fechaDeISO } from '../fecha.js';
import { norm } from '../codigos.js';
import { toast, download } from './atenciones.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const MAX_LISTA = 300; // filas visibles de la lista de pacientes
const COLUMNAS = ['HC', 'PACIENTE', 'DNI', 'FECHA DE NACIMIENTO', 'FICHA FAMILIAR', 'SEXO', 'PARENTESCO', 'TELÉFONO', 'OBSERVACIONES'];
const CAMPOS_FICHA = ['nombre', 'dni', 'hc', 'ff', 'cp', 'fnac', 'sexo', 'parentesco', 'telefono', 'fin', 'etnia', 'obs'];
// campos que trae una fila del padrón y se comparan con el paciente
const CAMPOS_PADRON = [['nombre', 'Nombre'], ['dni', 'DNI'], ['hc', 'HC'], ['ff', 'Ficha'], ['cp', 'Sector'], ['fnac', 'Nacimiento']];
// Filas de pacientes de un Excel de historias clínicas (puede estar vacío; lanza si no es un Excel).
export function leerPadron(buffer) {
  const wb = XLSX.read(buffer, { type: 'array', cellDates: true });
  const hojas = wb.SheetNames.map((nombre) => ({
    nombre, filas: XLSX.utils.sheet_to_json(wb.Sheets[nombre], { header: 1, raw: true, defval: null }),
  }));
  return parsearHojasHC(hojas);
}
const isoADisp = (s) => (s ? s.split('-').reverse().join('/') : '');

function hoyISO() {
  const t = new Date();
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
}
function edadTexto(p) {
  const e = p.fnac ? edadHIS(p.fnac, hoyISO()) : null;
  return e ? `${e.edad} ${{ A: 'años', M: 'meses', D: 'días' }[e.unidad] || ''}` : '';
}

export async function iniciarPacientes({ store, nuevaAtencionDe }) {
  // pend: filtro de pendientes ('sindni' | 'sinfnac' | 'sinsexo' | '')
  const ui = { q: '', sector: '', pend: '' };
  let pacs = [];
  let difs = (await store.kv.get('difPadron')) || [];
  let resumen = '';
  let fichaId = null; // null: paciente nuevo

  async function recargar() { pacs = await store.pacientes.todos(); }

  // ================= lista =================
  function filtrados() {
    const q = norm(ui.q).trim();
    const terms = q ? q.split(/\s+/) : [];
    return pacs.filter((p) => {
      if (ui.pend === 'sindni' && p.dni) return false;
      if (ui.pend === 'sinfnac' && p.fnac) return false;
      if (ui.pend === 'sinsexo' && p.sexo) return false;
      if (ui.sector && p.cp !== ui.sector) return false;
      if (!terms.length) return true;
      const txt = norm(`${p.nombre} ${p.dni} HC${p.hc} ${p.ff} ${p.cp}`);
      return terms.every((t) => txt.includes(t));
    }).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }
  function renderSectores() {
    const sel = $('pacSector');
    const sectores = [...new Set(pacs.map((p) => p.cp).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
    if (ui.sector && !sectores.includes(ui.sector)) ui.sector = '';
    sel.innerHTML = '<option value="">Todos los sectores</option>'
      + sectores.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    sel.value = ui.sector;
  }
  function renderLista() {
    const lista = filtrados();
    $('pacTitulo').textContent = `Pacientes (${lista.length}${lista.length === pacs.length ? '' : ' de ' + pacs.length})`;
    const sin = (k) => pacs.filter((p) => !p[k]).length;
    $('pacResumen').textContent = [resumen, pacs.length ? `${sin('dni')} sin DNI · ${sin('fnac')} sin fecha de nacimiento · ${sin('sexo')} sin sexo` : '',
      lista.length > MAX_LISTA ? `Se muestran los primeros ${MAX_LISTA}: usa el buscador o los filtros.` : ''].filter(Boolean).join(' · ');
    $('pacTbody').innerHTML = lista.length
      ? lista.slice(0, MAX_LISTA).map((p) => `<tr>
        <td>${esc(p.hc)}</td><td>${esc(p.nombre)}</td><td class="c">${esc(p.dni) || '<span class="hint">sin DNI</span>'}</td>
        <td>${esc(edadTexto(p))}</td><td>${esc(p.ff)}</td><td>${esc(p.cp)}</td><td>${esc(p.sexo)}</td>
        <td><button class="btn sm" data-ficha="${esc(p.id)}">Ficha</button></td></tr>`).join('')
      : `<tr><td colspan="8" class="empty">${pacs.length ? 'Ningún paciente coincide con la búsqueda.' : 'Aún no hay pacientes. Importa el Excel de historias clínicas o crea uno nuevo.'}</td></tr>`;
  }

  // ================= diferencias con el padrón =================
  function renderDifs() {
    $('pacDifCard').hidden = !difs.length;
    $('pacDif').innerHTML = difs.map((d, i) => {
      const p = d.pacienteId ? pacs.find((x) => x.id === d.pacienteId) : null;
      const cambios = p ? CAMPOS_PADRON.filter(([k]) => d.fila[k] && (k === 'nombre'
        ? normalizarNombre(p.nombre) !== normalizarNombre(d.fila.nombre) : p[k] !== d.fila[k]))
        .map(([k, et]) => `${et}: <b>${esc(p[k] || '—')}</b> (tuyo) · <b>${esc(d.fila[k])}</b> (padrón)`) : [];
      const quien = `<b>${esc(d.fila.nombre)}</b>${d.fila.dni ? ' · DNI ' + esc(d.fila.dni) : ''}${d.fila.hc ? ' · HC ' + esc(d.fila.hc) : ''}`;
      let texto, botones;
      if (d.motivo === 'editado_en_app') {
        texto = `El padrón trae otros datos para ${esc(p ? p.nombre : 'un paciente que editaste')}, que tú modificaste. ${cambios.join(' · ')}`;
        botones = `<button class="btn sm" data-dif="${i}" data-acc="usar">Usar padrón</button> <button class="btn sm" data-dif="${i}" data-acc="mantener">Mantener mío</button>`;
      } else if (p) {
        // el DNI ya figuraba para otra persona: la fila se creó como paciente aparte
        texto = `${quien}: ese DNI ya figuraba para <b>${esc(p.nombre)}</b>. Se guardó como otra persona; revisa si es un error del padrón.`;
        botones = `<button class="btn sm" data-dif="${i}" data-acc="mantener">Mantener mío</button>`;
      } else {
        texto = `${quien}: coincide con más de un paciente y no se agregó.`;
        botones = `<button class="btn sm" data-dif="${i}" data-acc="usar">Usar padrón</button> <button class="btn sm" data-dif="${i}" data-acc="mantener">Mantener mío</button>`;
      }
      return `<div class="row" style="justify-content:space-between;padding:6px 0;border-top:1px solid var(--line)" data-motivo="${esc(d.motivo)}"><span style="flex:1">${texto}${d.aviso ? `<br><span class="aviso-dif" style="color:var(--err)">${esc(d.aviso)}</span>` : ''}</span><span style="white-space:nowrap">${botones}</span></div>`;
    }).join('');
  }
  async function resolverDif(i, acc) {
    const d = difs[i]; if (!d) return;
    if (acc === 'usar') {
      const ahora = new Date().toISOString();
      if (d.pacienteId) {
        const p = await store.pacientes.porId(d.pacienteId);
        const otro = p && d.fila.dni ? pacs.find((x) => x.dni === d.fila.dni && x.id !== p.id) : null;
        if (otro) {
          d.aviso = `⚠ Ese DNI ya figura para ${otro.nombre}${otro.hc ? ' (HC ' + otro.hc + ')' : ''}. No se aplicó; corrígelo en una de las fichas.`;
          renderDifs();
          return;
        }
        if (p) {
          const nuevo = { ...p };
          for (const [k] of CAMPOS_PADRON) if (d.fila[k]) nuevo[k] = d.fila[k];
          if (d.fila.obs && !String(p.obs).includes(d.fila.obs)) nuevo.obs = p.obs ? `${p.obs}; ${d.fila.obs}` : d.fila.obs;
          await store.pacientes.guardar(nuevo);
        }
      } else {
        await store.pacientes.guardarVarios([nuevoPaciente({ ...d.fila, origen: 'padron' }, ahora)]);
      }
    }
    difs = difs.filter((_, j) => j !== i);
    await store.kv.set('difPadron', difs);
    await recargar(); refrescar();
  }
  $('pacDif').onclick = (e) => {
    const b = e.target.closest('[data-dif]'); if (!b) return;
    resolverDif(+b.dataset.dif, b.dataset.acc).catch((err) => toast('No se pudo guardar: ' + err.message));
  };

  // ================= importar =================
  // Copia interna, fusión con el padrón y escritura solo de las filas que cambian. La usan el
  // botón "Importar" y el instalador (que ya validó las filas con leerPadron).
  async function aplicarPadron(filas, motivo) {
    await store.copia(motivo);
    const antes = await store.pacientes.todos();
    const previo = new Map(antes.map((p) => [p.id, JSON.stringify(p)]));
    const r = fusionarPadron(antes, filas, new Date().toISOString());
    await store.pacientes.guardarVarios(r.pacientes.filter((p) => previo.get(p.id) !== JSON.stringify(p)));
    difs = r.diferencias;
    await store.kv.set('difPadron', difs);
    resumen = `Padrón importado: ${r.nuevos} nuevos · ${r.actualizados} actualizados · ${difs.length} diferencias`;
    await recargar(); refrescar();
    return r;
  }
  async function importar(archivo) {
    const filas = leerPadron(await archivo.arrayBuffer());
    if (!filas.length) { toast('No encontré pacientes en ese Excel. ¿Es el de historias clínicas?'); return; }
    await aplicarPadron(filas, 'antes de importar padrón');
    toast(resumen);
  }
  $('pacArchivo').onchange = (e) => {
    const f = e.target.files[0]; if (!f) return;
    importar(f).catch((err) => { console.error(err); toast('No se pudo leer ese Excel: ' + err.message); }).finally(() => { e.target.value = ''; });
  };

  // ================= exportar =================
  function nombreHoja(cp, usados) {
    let n = (cp || 'Sin sector').replace(/[\\/?*[\]:]/g, ' ').trim().toUpperCase().slice(0, 31) || 'SIN SECTOR';
    let k = 2; const base = n;
    while (usados.has(n)) n = `${base.slice(0, 28)} ${k++}`;
    usados.add(n);
    return n;
  }
  function exportar() {
    if (!pacs.length) { toast('No hay pacientes para exportar.'); return; }
    const porSector = new Map();
    for (const p of pacs) {
      const k = p.cp || '';
      if (!porSector.has(k)) porSector.set(k, []);
      porSector.get(k).push(p);
    }
    const wb = XLSX.utils.book_new();
    const usados = new Set();
    for (const [cp, lista] of [...porSector].sort((a, b) => a[0].localeCompare(b[0], 'es'))) {
      lista.sort((a, b) => a.ff.localeCompare(b.ff, 'es', { numeric: true }) || a.nombre.localeCompare(b.nombre, 'es'));
      const filas = lista.map((p) => [p.hc, p.nombre, p.dni, isoADisp(p.fnac), p.ff, p.sexo, p.parentesco, p.telefono, p.obs]);
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([COLUMNAS, ...filas]), nombreHoja(cp, usados));
    }
    const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    download(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      `Padrón ${new Date().toLocaleDateString('en-CA')}.xlsx`);
    toast(`Padrón exportado: ${pacs.length} pacientes en ${porSector.size} hoja(s).`);
  }
  $('pacExportar').onclick = () => { try { exportar(); } catch (e) { console.error(e); toast('Error al exportar: ' + e.message); } };

  // ================= ficha =================
  const dlg = $('pacDlg');
  const valoresFicha = () => Object.fromEntries(CAMPOS_FICHA.map((k) => [k, $('fp_' + k).value.trim()]));
  let fotoFicha = '';       // valores con los que se abrió o guardó la ficha: si cambian, hay cambios sin guardar
  let avisoFnac = '';       // fecha guardada que no es válida (se avisa al abrir)
  const fichaSucia = () => dlg.open && JSON.stringify(valoresFicha()) !== fotoFicha;
  function pintarAvisos() {
    const dni = $('fp_dni').value.trim(), hc = $('fp_hc').value.trim();
    const otroDni = dni.length >= 8 ? pacs.find((x) => x.dni === dni && x.id !== fichaId) : null;
    const otraHc = hc ? pacs.find((x) => String(x.hc ?? '').trim() === hc && x.id !== fichaId) : null;
    $('fpAviso').textContent = [
      avisoFnac,
      otroDni ? `⚠ Ese DNI ya figura para ${otroDni.nombre}${otroDni.hc ? ' (HC ' + otroDni.hc + ')' : ''}. Confírmalo con el documento.` : '',
      otraHc ? `⚠ Esa HC ya figura para ${otraHc.nombre}${otraHc.dni ? ' (DNI ' + otraHc.dni + ')' : ''}. Revisa el número de la historia.` : '',
    ].filter(Boolean).join(' ');
  }
  $('fp_dni').addEventListener('input', pintarAvisos);
  $('fp_hc').addEventListener('input', pintarAvisos);
  // la ficha pregunta antes de cerrarse (o de cambiar a otra) si tiene cambios sin guardar
  const puedeDescartarFicha = () => !fichaSucia() || confirm('La ficha tiene cambios sin guardar. Si la cierras se perderán.\n¿Cerrar sin guardar?');
  function cerrarFicha() { if (puedeDescartarFicha()) dlg.close(); }
  async function pintarAtenciones(id) {
    const cont = $('fpAtenciones');
    if (!id) { cont.innerHTML = '<div class="hint">Aún no tiene atenciones.</div>'; return; }
    const [mias, ajenas, nombres, equipo] = await Promise.all([store.atenciones.dePaciente(id), store.ajenas.dePaciente(id), store.ajenas.nombres(), store.kv.get('equipoSesion')]);
    const quien = (a) => (!equipo ? '' : `<span class="tag autora">${esc(a.autor ? nombres.get(a.autor) || 'Otra integrante' : 'Tú')}</span>`);
    const ats = [...mias, ...ajenas]
      .sort((a, b) => (b.anio - a.anio) || (b.mes - a.mes) || (b.dia - a.dia) || (b.ts - a.ts));
    cont.innerHTML = ats.length
      ? ats.map((a) => `<div class="row" data-atencion style="padding:3px 0;border-top:1px solid var(--line)"><b>${esc(`${pad(a.dia)}/${pad(a.mes)}/${a.anio}`)}</b><span class="c">${esc(a.dx.map((d) => d.cod).filter(Boolean).join(', '))}</span>${quien(a)}</div>`).join('')
      : '<div class="hint">Aún no tiene atenciones.</div>';
  }
  async function abrirFicha(pacienteId) {
    if (!puedeDescartarFicha()) return;
    const p = pacienteId ? await store.pacientes.porId(pacienteId) : null;
    if (pacienteId && !p) return;
    await recargar();
    fichaId = p ? p.id : null;
    $('fpTitulo').textContent = p ? `Ficha: ${p.nombre}` : 'Nuevo paciente';
    for (const k of CAMPOS_FICHA) $('fp_' + k).value = p ? (p[k] || '') : '';
    // una fecha guardada que no existe (p. ej. 31/02) no se ve en el campo de fecha: se avisa
    // y al guardar pasa a observaciones, así no se pierde sin querer
    avisoFnac = p && p.fnac && !fechaDeISO(p.fnac)
      ? `⚠ La fecha de nacimiento guardada (${p.fnac}) no es una fecha válida. Escribe la correcta; al guardar, la anterior pasará a observaciones.` : '';
    pintarAvisos();
    fotoFicha = JSON.stringify(valoresFicha());
    $('fpFamilia').hidden = true;
    $('fpFamiliaBtn').hidden = !p; $('fpNuevaAtencion').hidden = !p;
    await pintarAtenciones(fichaId);
    if (!dlg.open) dlg.showModal();
    $('fp_nombre').focus();
  }
  async function guardarFicha() {
    const v = valoresFicha();
    if (!v.nombre && !v.dni) { toast('Falta el nombre o el DNI del paciente'); $('fp_nombre').focus(); return; }
    const base = fichaId ? await store.pacientes.porId(fichaId) : nuevoPaciente({ origen: 'app' }, new Date().toISOString());
    if (base.fnac && !fechaDeISO(base.fnac) && !v.fnac) {
      const nota = `Fecha no reconocida: ${base.fnac}`;
      if (!v.obs.includes(nota)) v.obs = v.obs ? `${v.obs}; ${nota}` : nota;
    }
    // solo lo que se cambió en esta ficha: mientras estaba abierta pudo llegar una corrección de otra persona
    const foto = JSON.parse(fotoFicha || '{}');
    if (base.fnac && !fechaDeISO(base.fnac)) foto.fnac = base.fnac; // la fecha inválida no se ve en el campo: aquí se reemplaza
    const cambios = fichaId ? Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== foto[k])) : v;
    const g = await store.pacientes.guardar({ ...base, ...cambios });
    fichaId = g.id;
    avisoFnac = '';
    fotoFicha = JSON.stringify(valoresFicha());
    await recargar(); refrescar();
    $('fpTitulo').textContent = `Ficha: ${g.nombre}`;
    $('fpFamiliaBtn').hidden = false; $('fpNuevaAtencion').hidden = false;
    toast('Paciente guardado');
  }
  $('fpGuardar').onclick = () => guardarFicha().catch((e) => toast('No se pudo guardar: ' + e.message));

  // ---- familia: misma ficha familiar y mismo sector ----
  function verFamilia() {
    const caja = $('fpFamilia');
    const p = pacs.find((x) => x.id === fichaId);
    caja.hidden = false;
    if (!p || !p.ff) { caja.innerHTML = '<div class="hint">Este paciente no tiene ficha familiar.</div>'; return; }
    const fam = pacs.filter((x) => x.ff === p.ff && x.cp === p.cp).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    caja.innerHTML = `<h3 style="font-size:14px;margin:0 0 6px">Familia ${esc(p.ff)}${p.cp ? ' · ' + esc(p.cp) : ''} (${fam.length})</h3>`
      + fam.map((x) => `<div class="row" data-familiar="${esc(x.id)}" style="padding:3px 0;border-top:1px solid var(--line)"><span style="flex:1"><b>${esc(x.nombre)}</b>${x.parentesco ? ' · ' + esc(x.parentesco) : ''}${x.dni ? ' · DNI ' + esc(x.dni) : ' · sin DNI'}${edadTexto(x) ? ' · ' + esc(edadTexto(x)) : ''}</span>${x.id === p.id ? '<span class="pill">este</span>' : `<button class="btn sm" data-abrir="${esc(x.id)}">Ficha</button>`}</div>`).join('');
  }
  $('fpFamiliaBtn').onclick = verFamilia;
  $('fpFamilia').onclick = (e) => { const b = e.target.closest('[data-abrir]'); if (b) abrirFicha(b.dataset.abrir); };

  $('fpNuevaAtencion').onclick = async () => {
    const id = fichaId;
    if (!puedeDescartarFicha()) return;
    if (await nuevaAtencionDe(id)) {
      dlg.close();
      document.querySelector('#tabs [data-tab="atenciones"]').click();
      $('p_nombre').focus();
    }
  };
  dlg.addEventListener('click', (e) => { if (e.target.dataset.close !== undefined || e.target === dlg) cerrarFicha(); });
  // Escape: el navegador cerraría la ficha sin preguntar
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); cerrarFicha(); });

  // ================= eventos de la pantalla =================
  $('pacBuscar').oninput = (e) => { ui.q = e.target.value; renderLista(); };
  $('pacSector').onchange = (e) => { ui.sector = e.target.value; renderLista(); };
  // pendientes: un filtro a la vez; un segundo clic lo quita
  const botonesPend = [...document.querySelectorAll('#pacFiltro button')];
  botonesPend.forEach((b) => {
    b.type = 'button';
    b.onclick = () => { ui.pend = ui.pend === b.dataset.v ? '' : b.dataset.v; botonesPend.forEach((x) => x.classList.toggle('on', x.dataset.v === ui.pend)); renderLista(); };
  });
  $('pacNuevo').onclick = () => abrirFicha(null);
  $('pacTbody').onclick = (e) => { const b = e.target.closest('[data-ficha]'); if (b) abrirFicha(b.dataset.ficha); };

  function refrescar() { renderSectores(); renderLista(); renderDifs(); }
  // cambios hechos en otra pantalla (atenciones, respaldo)
  let pendiente = null;
  store.onCambio((almacen, clave) => {
    if (esDelEquipo(almacen, clave)) return; // handle del respaldo, conexión y estado de la nube
    clearTimeout(pendiente);
    pendiente = setTimeout(async () => {
      try {
        // un respaldo o una copia restaurada traen sus propias diferencias con el padrón
        if (almacen === 'respaldo') difs = (await store.kv.get('difPadron')) || [];
        await recargar(); refrescar();
        if (dlg.open && fichaId) pintarAtenciones(fichaId);
      } catch { /* se reintenta con el próximo cambio */ }
    }, 30);
  });

  await recargar();
  refrescar();
  return { abrirFicha, aplicarPadron };
}
