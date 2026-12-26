// Pestaña "Atenciones": calendario, resumen, formulario y lista. Exportar vive en exportar.js.
// Portado de Registro HIS.html; los datos viven en IndexedDB a través del Store.
import { edadHIS } from '../edad.js';
import { esDelEquipo } from '../store.js';
import { crearCatalogo, norm } from '../codigos.js';
import { nuevoPaciente, normalizarNombre, esErrataDeNombre } from '../padron.js';
import { MESES } from '../excel-his.js';
import { iniciarExportar } from './exportar.js';

const $ = (id) => document.getElementById(id);
const cap = (s) => s.charAt(0) + s.slice(1).toLowerCase();
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const TAGS = {
  ok: '<span class="tag cap">CAPITADO</span>', nocap: '<span class="tag nocap">NO CAPITADO – revisar</span>',
  proc: '<span class="tag proc">PROC / LAB</span>', procWarn: '<span class="tag nocap">PROC sin Dx asociado (Regla 89) – revisar</span>',
  bad: '<span class="tag bad">No está en las listas – revisar</span>',
  labPend: '<span class="tag nocap">Falta el laboratorio – revisar</span>',
};
// Campos de la atención (forma heredada del registro v1) además de id, anio, mes, dia, ts, dx, pacienteId, actualizado.
const REC_KEYS = ['nombre', 'dni', 'hc', 'ff', 'fin', 'etnia', 'dist', 'cp', 'fnac', 'edad', 'edadU', 'sexo',
  'peso', 'talla', 'hb', 'pc', 'pab', 'fhb', 'fur', 'estab', 'serv', 'turno'];
// Máximo de filas (diagnósticos, procedimientos, laboratorio) por atención. Lo usa también clinica.js.
export const MAX_FILAS = 9;
// Una fila de un paquete con un laboratorio por elegir (p. ej. {RN|RP}) guarda la pista en labPend[j]
// y deja la celda vacía: la atención queda "por revisar" hasta que se escriba el valor.
export const labPendiente = (d) => (d.labPend || []).some((p, j) => p && !String((d.lab || [])[j] ?? '').trim());
const CONFIRMAR_DESCARTE = 'Tienes una atención sin guardar. Si empiezas otra se perderá lo que escribiste.\n¿Continuar?';

export function toast(t, ms = 3500) {
  const e = $('toast'); e.textContent = t; e.style.display = 'block';
  clearTimeout(e._t); e._t = setTimeout(() => { e.style.display = 'none'; }, ms);
}
export function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 3000);
}

export async function iniciarAtenciones({ store, manual, clinica }) {
  const CAT = crearCatalogo(window.CIE10, window.REGLA89);
  const today = new Date();
  // anio/mes visibles: estado de la pantalla, no se guardan en la configuración.
  const state = { cfg: {}, recs: [], ajenas: [], nombres: new Map(), pacs: [], lastBackup: null, anio: today.getFullYear(), mes: today.getMonth() + 1 };
  async function recargar() {
    // recs: las propias. ajenas: las de las demás del equipo; se ven, pero no se cuentan ni se exportan
    [state.cfg, state.recs, state.pacs, state.lastBackup, state.ajenas, state.nombres, state.equipo] = await Promise.all([
      store.config.get(), store.atenciones.todas(), store.pacientes.todos(), store.kv.get('ultimoRespaldo'),
      store.ajenas.todas(), store.ajenas.nombres(), store.kv.get('equipoSesion').then((s) => !!s),
    ]);
    const mias = new Set(state.recs.map((r) => r.id)); // de un respaldo de otra: ya sale una vez
    state.ajenas = state.ajenas.filter((r) => !mias.has(r.id));
  }
  await recargar();

  const ym = () => ({ anio: state.anio, mes: state.mes });
  // mes de la atención del formulario: al editar, el de la atención (aunque se mire otro mes)
  let editYM = null;
  const ymForm = () => editYM || ym();
  const daysIn = (y, m) => new Date(y, m, 0).getDate();
  const fechaISO = (dia) => { const { anio, mes } = ymForm(); return `${anio}-${pad(mes)}-${pad(dia)}`; };
  const delMes = (recs) => { const { anio, mes } = ym(); return recs.filter((r) => r.anio == anio && r.mes == mes).sort((a, b) => a.dia - b.dia || a.ts - b.ts); };
  const monthRecs = () => delMes(state.recs);
  const ui = { day: null, view: 'dia', q: '', quien: 'todas' };

  // ================= botones segmentados =================
  function bindSeg(el, get, set) { el.querySelectorAll('button').forEach((b) => { b.type = 'button'; b.onclick = () => { set(get() === b.dataset.v ? '' : b.dataset.v); paintSeg(el, get()); }; }); }
  function paintSeg(el, v) { el.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === v)); }

  // ================= datos generales =================
  const CFG_FIELDS = ['estab', 'ups', 'dniResp', 'nombreResp', 'sello1', 'sello2', 'sello3', 'defFin', 'defEtnia', 'defDist', 'defCP'];
  const setCfg = (k, v) => { state.cfg[k] = v; store.config.set({ [k]: v }).catch(() => toast('No se pudo guardar la configuración.')); };
  CFG_FIELDS.forEach((k) => { const el = $('c_' + k); el.value = state.cfg[k] ?? ''; el.oninput = () => { setCfg(k, el.value); refreshHeader(); }; });
  $('c_imprimirSello').checked = !!state.cfg.imprimirSello;
  $('c_imprimirSello').onchange = (e) => setCfg('imprimirSello', e.target.checked);
  const turnoSeg = document.querySelector('[data-cfg="turno"]');
  bindSeg(turnoSeg, () => state.cfg.turno, (v) => { setCfg('turno', v); refreshHeader(); }); paintSeg(turnoSeg, state.cfg.turno);
  $('btnCfg').onclick = () => {
    // la configuración pudo cambiar (p. ej. al cargar un respaldo): se muestra la actual
    CFG_FIELDS.forEach((k) => { $('c_' + k).value = state.cfg[k] ?? ''; });
    $('c_imprimirSello').checked = !!state.cfg.imprimirSello; paintSeg(turnoSeg, state.cfg.turno);
    $('cfgDlg').showModal();
  };
  $('cfgDlg').addEventListener('click', (e) => { if (e.target.dataset.close !== undefined || e.target === $('cfgDlg')) $('cfgDlg').close(); });
  function refreshHeader() {
    const c = state.cfg, { anio, mes } = ym();
    const datos = [c.estab, c.ups, c.nombreResp].filter(Boolean).join(' · ');
    $('subTitle').textContent = `${datos || 'Completa los Datos generales'} · Turno ${c.turno || '-'}`;
    $('mLabel').textContent = `${cap(MESES[mes - 1])} ${anio}`;
  }
  function moveMonth(d) {
    let { anio, mes } = ym(); mes += d; if (mes < 1) { mes = 12; anio--; } if (mes > 12) { mes = 1; anio++; }
    state.anio = anio; state.mes = mes; ui.day = defaultDay(); refreshAll(); if (!editId && !sucio) startNew();
  }
  $('mPrev').onclick = () => moveMonth(-1); $('mNext').onclick = () => moveMonth(1);

  // ================= calendario =================
  function defaultDay() {
    const { anio, mes } = ym();
    if (today.getFullYear() === anio && today.getMonth() + 1 === mes) return today.getDate();
    const rs = monthRecs(); return rs.length ? rs[rs.length - 1].dia : 1;
  }
  function renderCal() {
    const { anio, mes } = ym(), n = daysIn(anio, mes), first = (new Date(anio, mes - 1, 1).getDay() + 6) % 7;
    const cnt = {}; monthRecs().forEach((r) => { cnt[r.dia] = (cnt[r.dia] || 0) + 1; });
    let h = ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'].map((d) => `<div class="dow">${d}</div>`).join('');
    for (let i = 0; i < first; i++) h += '<div></div>';
    for (let d = 1; d <= n; d++) {
      const sun = (first + d - 1) % 7 === 6, isT = today.getFullYear() === anio && today.getMonth() + 1 === mes && today.getDate() === d;
      h += `<button data-d="${d}" class="${cnt[d] ? 'has' : ''} ${ui.day === d ? 'sel' : ''} ${sun ? 'sun' : ''} ${isT ? 'today' : ''}" title="${cnt[d] || 0} atenciones">${d}${cnt[d] ? `<span class="cnt">${cnt[d]}</span>` : ''}</button>`;
    }
    $('cal').innerHTML = h;
    $('calHint').textContent = `${Object.keys(cnt).length} día(s) con atenciones`;
  }
  $('cal').onclick = (e) => {
    const b = e.target.closest('[data-d]'); if (!b) return;
    ui.day = +b.dataset.d; ui.view = 'dia'; paintSeg($('viewSeg'), 'dia');
    if (!editId) { const limpio = !sucio; cur.dia = ui.day; $('p_dia').value = ui.day; $('formDay').textContent = dayLabel(cur.dia); recalcEdad(); if (limpio) marcarLimpio(); }
    refreshAll();
  };
  $('btnHoy').onclick = () => {
    state.anio = today.getFullYear(); state.mes = today.getMonth() + 1; ui.day = today.getDate(); ui.view = 'dia';
    paintSeg($('viewSeg'), 'dia'); refreshAll(); if (!editId && !sucio) startNew();
  };

  // ================= resumen =================
  const ciesDe = (dx) => dx.map((d) => d.cod).filter((c) => CAT.get(c)?.kind === 'CIE');
  function needsReview(r) { const cies = ciesDe(r.dx); return r.dx.some((d) => labPendiente(d) || (d.cod && ['nocap', 'bad', 'procWarn'].includes(CAT.codeStatus(d.cod, cies)))); }
  function renderStats() {
    const rs = monthRecs(), pac = new Set(rs.map((r) => r.pacienteId || r.dni || norm(r.nombre)));
    const nuevos = rs.filter((r) => r.estab === 'N').length, rev = rs.filter(needsReview).length;
    $('kpis').innerHTML = `<div class="kpi"><b>${rs.length}</b><span>atenciones</span></div><div class="kpi"><b>${pac.size}</b><span>pacientes distintos</span></div>
      <div class="kpi"><b>${nuevos}</b><span>nuevos en el estab.</span></div><div class="kpi" style="${rev ? 'border-color:var(--warn);background:var(--warn-bg)' : ''}"><b>${rev}</b><span>por revisar</span></div>`;
    const c = {}; rs.forEach((r) => r.dx.forEach((d) => { if (d.cod) c[d.cod] = (c[d.cod] || 0) + 1; }));
    const top = Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 6);
    $('topDx').innerHTML = top.length ? top.map(([k, n]) => `<li><b>${esc(k)}</b><span title="${esc(CAT.get(k)?.d || '')}">${esc(CAT.get(k)?.d || '')}</span>${n}</li>`).join('') : '<li class="hint">Sin datos este mes</li>';
    $('lastBackup').textContent = state.lastBackup ? `Último respaldo: ${new Date(state.lastBackup).toLocaleDateString('es-PE')}` : 'Aún no guardaste un respaldo.';
  }

  // ================= pacientes (store.pacientes) =================
  const orden = (a, b) => (a.anio - b.anio) || (a.mes - b.mes) || (a.dia - b.dia) || (a.ts - b.ts);
  function ultimaAtencion(pid) {
    const rs = [...state.recs, ...state.ajenas].filter((r) => r.pacienteId === pid && r.id !== editId).sort(orden);
    return rs[rs.length - 1] || null;
  }
  function edadHoy(p) {
    const iso = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
    const e = p.fnac ? edadHIS(p.fnac, iso) : null;
    if (e) return { edad: String(e.edad), edadU: e.unidad };
    const u = ultimaAtencion(p.id);
    return u ? { edad: u.edad, edadU: u.edadU } : { edad: '', edadU: '' };
  }
  // continuador si el paciente tiene otra atención en el mismo año, entre las que se pasan
  function seenThisYear(p, recs) {
    const { anio } = ym();
    return recs.some((r) => r.id !== editId && r.anio == anio && r.pacienteId === p.id);
  }
  function applyPatient(p) {
    const u = ultimaAtencion(p.id), c = state.cfg;
    cur.pacienteId = p.id;
    ['nombre', 'dni', 'hc', 'ff', 'cp', 'fnac', 'sexo'].forEach((k) => { cur[k] = p[k] || (u && u[k]) || ''; });
    nombreCargado = cur.nombre;
    cur.fin = (u && u.fin) || p.fin || c.defFin; cur.etnia = (u && u.etnia) || p.etnia || c.defEtnia;
    cur.dist = (u && u.dist) || c.defDist; if (!cur.cp) cur.cp = c.defCP;
    if (!cur.fnac) { cur.edad = (u && u.edad) || ''; cur.edadU = (u && u.edadU) || 'A'; }
    // en el servicio cuentan las propias; en el establecimiento, las de todo el equipo
    cur.serv = seenThisYear(p, state.recs) ? 'C' : 'N';
    cur.estab = cur.serv === 'C' || seenThisYear(p, state.ajenas) ? 'C' : 'N';
    fillForm(cur, true); recalcEdad();
    const extra = [p.hc && 'HC ' + p.hc, p.ff && 'FF ' + p.ff, p.cp, p.obs].filter(Boolean).join(' · ');
    const origen = u ? `Paciente conocido · última atención ${u.dia}/${u.mes}/${u.anio}`
      : `${p.origen === 'padron' ? 'Del padrón de historias clínicas' : 'Paciente registrado'}${extra ? ' · ' + extra : ''}`;
    $('patHit').textContent = origen
      + ` · marcado como ${cur.estab === 'C' ? 'continuador' : 'nuevo'}${cur.estab !== cur.serv ? ' en el establecimiento y nuevo en el servicio' : ''}${!p.dni ? ' · DNI PENDIENTE: pídelo y escríbelo' : ''}${!cur.fnac && !cur.edad ? ' · sin fecha de nac.: pídela o escribe la edad' : ''}${!cur.sexo ? ' · elige el sexo' : ''}`;
    revisarSucio();
  }
  (function patientSearch() {
    const inp = $('p_nombre'), list = $('patList'); let items = [], act = -1;
    inp.addEventListener('input', () => {
      const q = norm(inp.value).trim();
      if (q.length < 2) { list.style.display = 'none'; return; }
      const terms = q.split(/\s+/);
      items = state.pacs.filter((p) => terms.every((t) => norm(p.nombre + ' ' + p.dni + ' HC' + (p.hc || '')).includes(t))).slice(0, 10); act = items.length ? 0 : -1;
      list.innerHTML = items.map((p, j) => { const e = edadHoy(p); return `<div data-j="${j}" class="${j ? '' : 'act'}"><b>${esc(p.dni || '—')}</b><span style="flex:1">${esc(p.nombre)}</span><small>${p.hc ? 'HC ' + esc(p.hc) + ' · ' : ''}${esc(p.cp || '')}${p.ff ? ' ' + esc(p.ff) : ''} · ${esc(e.edad || '?')} ${esc(e.edadU || '')}${p.sexo ? ' · ' + esc(p.sexo) : ''}</small></div>`; }).join('');
      list.style.display = items.length ? 'block' : 'none';
    });
    inp.addEventListener('keydown', (e) => {
      if (list.style.display !== 'block') return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); act = (act + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; list.querySelectorAll('div').forEach((d, j) => d.classList.toggle('act', j === act)); }
      else if (e.key === 'Enter' && act >= 0) { e.preventDefault(); list.style.display = 'none'; applyPatient(items[act]); }
      else if (e.key === 'Escape') list.style.display = 'none';
    });
    // el cierre diferido por blur se cancela si se vuelve a escribir: si no, ocultaba la lista recién abierta
    let cierre = null;
    inp.addEventListener('blur', () => { clearTimeout(cierre); cierre = setTimeout(() => { list.style.display = 'none'; }, 150); });
    inp.addEventListener('input', () => clearTimeout(cierre));
    inp.addEventListener('focus', () => clearTimeout(cierre));
    list.onmousedown = (e) => { const d = e.target.closest('[data-j]'); if (d) { e.preventDefault(); list.style.display = 'none'; applyPatient(items[+d.dataset.j]); } };
  })();
  // Si después de elegir un paciente se escribe otro nombre, la atención ya no es de ese paciente:
  // se guardará como paciente nuevo (o el que se elija en el buscador). Mayúsculas y tildes no cuentan.
  function soltarPacienteSiCambiaNombre() {
    if (!cur.pacienteId) return;
    const p = state.pacs.find((x) => x.id === cur.pacienteId);
    if (p && normalizarNombre(cur.nombre) === normalizarNombre(p.nombre)) return;
    // una corrección de ortografía (nombre aún compatible) sigue siendo la misma persona:
    // al guardar se actualiza el nombre de ese mismo paciente
    if (p && esErrataDeNombre(cur.nombre, p.nombre)) { $('patHit').textContent = `Se actualizará el nombre de ${p.nombre}`; return; }
    cur.pacienteId = '';
    $('patHit').textContent = `⚠ Cambiaste el nombre: se guardará como otro paciente${p ? ', no como ' + p.nombre : ''}. Revisa el DNI y los demás datos.`;
  }
  $('p_dni').addEventListener('change', () => {
    const v = $('p_dni').value.trim(); if (v.length < 8 || editId) return;
    const elegido = cur.pacienteId ? state.pacs.find((x) => x.id === cur.pacienteId) : null;
    const p = state.pacs.find((x) => x.dni === v && x.id !== cur.pacienteId);
    if (p && !elegido && (!cur.nombre.trim() || normalizarNombre(cur.nombre) === normalizarNombre(p.nombre))) applyPatient(p);
    else if (p) $('patHit').textContent = `⚠ Ese DNI ya figura para ${p.nombre}${p.hc ? ' (HC ' + p.hc + ')' : ''}. Confírmalo con el documento.`;
    else if (elegido && !elegido.dni) $('patHit').textContent = 'DNI completado · se guardará en el registro de este paciente';
    else if (elegido && elegido.dni !== v) $('patHit').textContent = `⚠ El DNI registrado para este paciente es ${elegido.dni}. Confírmalo con el documento.`;
    else if (!elegido) { cur.estab = 'N'; cur.serv = 'N'; paintSeg(segs.estab, 'N'); paintSeg(segs.serv, 'N'); $('patHit').textContent = 'Paciente nuevo (no está registrado antes)'; }
  });

  // ================= formulario =================
  const P_FIELDS = ['dia', 'nombre', 'dni', 'hc', 'ff', 'fin', 'etnia', 'dist', 'cp', 'fnac', 'edad', 'peso', 'talla', 'hb', 'pc', 'pab', 'fhb', 'fur'];
  let cur = null, editId = null;
  // nombre con el que se cargó el formulario: solo si ella lo cambia se corrige el nombre del paciente
  let nombreCargado = '';
  const emptyDx = () => ({ cod: '', desc: '', tipo: 'D', lab: ['', '', ''] });
  function blank() {
    const c = state.cfg;
    return {
      pacienteId: '', dia: ui.day || defaultDay(), nombre: '', dni: '', hc: '', ff: '', fin: c.defFin, etnia: c.defEtnia, dist: c.defDist, cp: c.defCP,
      fnac: '', edad: '', edadU: 'A', sexo: '', peso: '', talla: '', hb: '', pc: '', pab: '', fhb: '', fur: '', estab: 'N', serv: 'N',
      turno: ui.turno || c.turno || 'M', // el último turno usado en esta sesión, o el de los datos generales
      dx: [emptyDx(), emptyDx(), emptyDx()],
    };
  }
  // ---- formulario sucio: avisa con el evento 'his:formulario-sucio' (detail: boolean) ----
  let sucio = false, foto = '';
  const fotoDe = (c) => JSON.stringify(c, (k, v) => (k === '_auto' ? undefined : v));
  function fijarSucio(v) { if (v !== sucio) { sucio = v; document.dispatchEvent(new CustomEvent('his:formulario-sucio', { detail: v })); } }
  function marcarLimpio() { foto = fotoDe(cur); fijarSucio(false); }
  function revisarSucio() { if (cur) fijarSucio(fotoDe(cur) !== foto); }
  ['input', 'click', 'keyup', 'change'].forEach((t) => $('formCard').addEventListener(t, () => setTimeout(() => { revisarSucio(); clinica.actualizar(); }, 0)));

  const segs = {};
  document.querySelectorAll('[data-p]').forEach((el) => { const k = el.dataset.p; segs[k] = el; bindSeg(el, () => cur[k], (v) => { cur[k] = v; }); });
  // fechas: se escriben solo números (22032000 o 220300) y se ponen las barras solas; se guardan como aaaa-mm-dd
  const DATE_FIELDS = ['fnac', 'fhb', 'fur'];
  const isoToDisp = (s) => { if (!s) return ''; const [y, m, d] = s.split('-'); return `${d}/${m}/${y}`; };
  function dispToIso(v) {
    const g = v.replace(/\D/g, ''); if (g.length !== 8 && g.length !== 6) return '';
    let d = +g.slice(0, 2), m = +g.slice(2, 4), y = +g.slice(4);
    if (g.length === 6) y += y <= today.getFullYear() % 100 ? 2000 : 1900;
    const dt = new Date(y, m - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d || dt > today) return '';
    return `${y}-${pad(m)}-${pad(d)}`;
  }
  function dateInput(k) {
    const el = $('p_' + k);
    el.addEventListener('input', () => {
      const g = el.value.replace(/\D/g, '').slice(0, 8);
      el.value = g.length > 4 ? `${g.slice(0, 2)}/${g.slice(2, 4)}/${g.slice(4)}` : g.length > 2 ? `${g.slice(0, 2)}/${g.slice(2)}` : g;
      cur[k] = dispToIso(el.value);
      el.style.borderColor = g.length >= 6 && !cur[k] && g.length !== 7 ? 'var(--err)' : '';
      if (k === 'fnac') recalcEdad();
      if (k === 'fur') renderEG();
    });
    el.addEventListener('blur', () => { if (cur[k]) el.value = isoToDisp(cur[k]); else if (el.value) el.style.borderColor = 'var(--err)'; });
  }
  DATE_FIELDS.forEach(dateInput);
  P_FIELDS.filter((k) => !DATE_FIELDS.includes(k)).forEach((k) => {
    $('p_' + k).addEventListener('input', () => {
      cur[k] = $('p_' + k).value;
      if (k === 'dia') { recalcEdad(); renderEG(); $('formDay').textContent = dayLabel(cur.dia); }
      if (k === 'nombre') soltarPacienteSiCambiaNombre();
    });
  });
  function dayLabel(d) { const { anio, mes } = ymForm(); if (!d) return ''; const dt = new Date(anio, mes - 1, d); return dt.toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'long' }); }
  function recalcEdad() {
    if (!cur || !cur.fnac || !cur.dia) return;
    const r = edadHIS(cur.fnac, fechaISO(cur.dia));
    if (!r) return;
    cur.edad = String(r.edad); cur.edadU = r.unidad; $('p_edad').value = r.edad; paintSeg(segs.edadU, r.unidad);
  }
  // la edad gestacional y sus códigos se muestran en clinica.js
  function renderEG() { clinica.actualizar(); }
  function fillForm(r, keepDx) {
    if (!keepDx) cur = JSON.parse(JSON.stringify(r));
    // una atención anterior a los turnos muestra el de los datos generales (el que usa al exportar)
    if (!cur.turno) cur.turno = state.cfg.turno || 'M';
    while (cur.dx.length < 3) cur.dx.push(emptyDx());
    P_FIELDS.forEach((k) => { const el = $('p_' + k); el.value = DATE_FIELDS.includes(k) ? isoToDisp(cur[k]) : (cur[k] ?? ''); el.style.borderColor = ''; });
    Object.keys(segs).forEach((k) => paintSeg(segs[k], cur[k]));
    $('formDay').textContent = dayLabel(cur.dia);
    renderEG();
    if (!keepDx) { $('patHit').textContent = ''; renderDx(); }
  }
  const cieCodes = () => ciesDe(cur.dx);

  // ---------- filas de diagnóstico con autocompletado ----------
  function renderDx() {
    const box = $('dxBox'); box.innerHTML = '';
    cur.dx.forEach((dx, i) => {
      const w = document.createElement('div'); w.className = 'dx';
      w.innerHTML = `<div class="n">${i + 1}</div>
        <div class="ac"><input placeholder="Código CIE / CPMS" class="cod" autocomplete="off"><div class="ac-list"></div><div class="msg"></div></div>
        <input placeholder="Texto que va en el formato" class="desc">
        <span class="seg tipo" title="Tipo de diagnóstico: Presuntivo · Definitivo · Repetido"><button data-v="P">P</button><button data-v="D">D</button><button data-v="R">R</button></span>
        <div class="lab3"><input class="l0"><input class="l1"><input class="l2"></div>
        <button class="xbtn" title="Quitar fila">×</button>`;
      box.appendChild(w);
      const cod = w.querySelector('.cod'), desc = w.querySelector('.desc'), list = w.querySelector('.ac-list'), msg = w.querySelector('.msg'), tipo = w.querySelector('.tipo');
      cod.value = dx.cod; desc.value = dx.desc;
      ['l0', 'l1', 'l2'].forEach((c, j) => {
        const e = w.querySelector('.' + c), pista = (dx.labPend || [])[j];
        e.value = dx.lab[j] || '';
        // un laboratorio por elegir del paquete: la celda queda vacía y las opciones van de pista
        e.placeholder = pista || `Lab ${j + 1}º`;
        e.title = pista ? `Por completar: ${pista}` : '';
        e.classList.toggle('lab-pend', !!pista);
        e.oninput = () => { dx.lab[j] = e.value; };
      });
      bindSeg(tipo, () => dx.tipo, (v) => { dx.tipo = v; }); paintSeg(tipo, dx.tipo);
      desc.oninput = () => { dx.desc = desc.value; dx._auto = false; };
      w.querySelector('.xbtn').type = 'button';
      w.querySelector('.xbtn').onclick = () => { cur.dx.splice(i, 1); while (cur.dx.length < 3) cur.dx.push(emptyDx()); renderDx(); };
      let items = [], act = -1;
      const showMsg = () => { const k = norm(cod.value).trim(); msg.innerHTML = k ? TAGS[CAT.codeStatus(k, cieCodes())] : ''; const bm = k && manual && manual.botonPara(k); if (bm) msg.appendChild(bm); };
      const pick = (it) => { dx.cod = it.c; cod.value = it.c; if (!dx.desc || dx._auto) { dx.desc = cap(it.d); desc.value = dx.desc; dx._auto = true; } list.style.display = 'none'; showMsg(); renderSugg(); refreshMsgs(); revisarSucio(); };
      const search = () => {
        const q = norm(cod.value).trim(); dx.cod = q;
        if (!q) { list.style.display = 'none'; showMsg(); renderSugg(); return; }
        items = CAT.buscar(q, 50); act = items.length ? 0 : -1;
        list.innerHTML = items.map((it, j) => `<div data-j="${j}" class="${j === act ? 'act' : ''}"><b>${esc(it.c)}</b><span style="flex:1">${esc(it.d)}</span>${it.kind === 'CPMS' ? '<span class="tag proc">PROC/LAB</span>' : it.cap ? '<span class="tag cap">CAP</span>' : '<span class="tag nocap">NO CAP</span>'}</div>`).join('');
        list.style.display = items.length ? 'block' : 'none';
        if (items.length && !CAT.get(q)) msg.innerHTML = ''; else showMsg();
      };
      cod.oninput = search;
      cod.onfocus = () => { if (cod.value && !CAT.get(norm(cod.value))) search(); };
      cod.onblur = () => setTimeout(() => { list.style.display = 'none'; showMsg(); const f = CAT.get(dx.cod); if (f && !dx.desc) { dx.desc = cap(f.d); desc.value = dx.desc; dx._auto = true; } renderSugg(); refreshMsgs(); }, 150);
      cod.onkeydown = (e) => {
        if (list.style.display !== 'block') return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault(); act = (act + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
          list.querySelectorAll('div').forEach((d, j) => d.classList.toggle('act', j === act)); list.children[act].scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'Enter' && act >= 0) { e.preventDefault(); e.stopPropagation(); pick(items[act]); }
        else if (e.key === 'Escape') list.style.display = 'none';
      };
      list.onmousedown = (e) => { const d = e.target.closest('[data-j]'); if (d) { e.preventDefault(); pick(items[+d.dataset.j]); } };
      w._showMsg = showMsg; showMsg();
    });
    renderSugg();
  }
  document.addEventListener('his:manual-cambio', () => refreshMsgs());
  function refreshMsgs() { [...$('dxBox').children].forEach((w) => w._showMsg && w._showMsg()); }
  function addCode(code) {
    const it = CAT.get(code); let slot = cur.dx.find((d) => !d.cod);
    if (!slot) { if (cur.dx.length >= MAX_FILAS) { toast(`Máximo ${MAX_FILAS} filas por atención`); return; } slot = emptyDx(); cur.dx.push(slot); }
    slot.cod = it.c; slot.desc = cap(it.d); slot._auto = true; renderDx(); revisarSucio();
  }
  $('btnAddDx').onclick = () => { if (cur.dx.length < MAX_FILAS) { cur.dx.push(emptyDx()); renderDx(); } };
  function renderSugg() {
    clinica.actualizar();
    const cies = cieCodes(), s = CAT.suggestFor(cies).filter((p) => !cur.dx.some((d) => d.cod === p.c));
    $('sugg').style.display = s.length ? 'block' : 'none';
    if (!s.length) return;
    $('suggFor').textContent = `Para ${cies.join(', ')} · clic para agregar`;
    $('suggChips').innerHTML = s.slice(0, 40).map((p) => `<span class="chip proc" data-c="${esc(p.c)}" title="${esc(p.d)}">${esc(p.c)} · ${esc(p.d.slice(0, 38))}</span>`).join('') + (s.length > 40 ? `<span class="hint">… y ${s.length - 40} más (búscalos por nombre)</span>` : '');
  }
  $('suggChips').onclick = (e) => { const c = e.target.closest('.chip'); if (c) addCode(c.dataset.c); };
  function renderChips() {
    const cnt = {}; state.recs.forEach((r) => r.dx.forEach((d) => { if (d.cod) cnt[d.cod] = (cnt[d.cod] || 0) + 1; }));
    const top = Object.entries(cnt).sort((a, b) => b[1] - a[1]).map((e) => e[0]).slice(0, 12);
    ['J00X', 'A09X', 'J029', 'J069', 'Z001', '99401'].forEach((c) => { if (top.length < 12 && !top.includes(c)) top.push(c); });
    $('chips').innerHTML = top.filter((c) => CAT.get(c)).map((c) => { const it = CAT.get(c); return `<span class="chip ${it.kind === 'CPMS' ? 'proc' : ''}" data-c="${esc(c)}" title="${esc(it.d)}">${esc(c)} · ${esc(cap(it.d).slice(0, 26))}</span>`; }).join('');
  }
  $('chips').onclick = (e) => { const c = e.target.closest('.chip'); if (c) addCode(c.dataset.c); };

  // ================= guardar / lista =================
  function startNew() {
    editId = null; editYM = null; nombreCargado = ''; fillForm(blank()); $('formTitle').textContent = 'Nueva atención'; $('formCard').classList.remove('editing'); $('btnSave').textContent = 'Guardar atención';
    marcarLimpio();
  }
  // Devuelve el id del paciente de la atención; crea o completa el paciente si hace falta.
  async function resolverPaciente(ahora) {
    const datos = {
      nombre: cur.nombre.trim(), dni: cur.dni.trim(), hc: cur.hc, ff: cur.ff, cp: cur.cp, fnac: cur.fnac,
      sexo: cur.sexo, fin: cur.fin, etnia: cur.etnia,
    };
    let p = cur.pacienteId ? state.pacs.find((x) => x.id === cur.pacienteId) : null;
    // DNI escrito a mano de un paciente ya registrado con el mismo nombre: es la misma persona
    if (!p && datos.dni) p = state.pacs.find((x) => x.dni === datos.dni && normalizarNombre(x.nombre) === normalizarNombre(datos.nombre));
    if (p) {
      // completa lo que le falte al paciente (p. ej. el DNI que obtuvo después); no pisa datos
      const cambios = {};
      for (const k of Object.keys(datos)) if (!p[k] && datos[k]) cambios[k] = String(datos[k]);
      // nombre corregido pero compatible: se actualiza el nombre del mismo paciente, solo si ella
      // cambió el nombre en este formulario (el nombre viejo de una atención editada no renombra)
      const tocado = datos.nombre !== String(nombreCargado || '').trim();
      if (tocado && datos.nombre && normalizarNombre(datos.nombre) !== normalizarNombre(p.nombre) && esErrataDeNombre(datos.nombre, p.nombre)) cambios.nombre = datos.nombre;
      if (Object.keys(cambios).length) await store.pacientes.guardar({ ...p, ...cambios });
      return p.id;
    }
    const nuevo = nuevoPaciente({ ...datos, origen: 'app' }, ahora);
    await store.pacientes.guardar(nuevo);
    return nuevo.id;
  }
  let guardando = false;
  async function saveCur() {
    if (guardando) return;
    if (!cur.nombre.trim() && !cur.dni.trim()) { toast('Falta el nombre o DNI del paciente'); $('p_nombre').focus(); return; }
    // una atención editada conserva su mes y año aunque se esté mirando otro mes
    const { anio, mes } = ymForm();
    if (!cur.dia || cur.dia < 1 || cur.dia > daysIn(anio, mes)) { toast('Revisa el día'); $('p_dia').focus(); return; }
    if (!cur.dx.some((d) => d.cod)) { toast('Agrega al menos un diagnóstico'); return; }
    const bad = cur.dx.filter((d) => d.cod && !CAT.get(d.cod)).map((d) => d.cod);
    if (bad.length && !confirm(`El código ${bad.join(', ')} no está en las listas.\n¿Guardar igual?`)) return;
    guardando = true;
    try {
      const ahora = new Date().toISOString();
      const rec = { anio, mes, dia: +cur.dia };
      for (const k of REC_KEYS) rec[k] = cur[k] ?? '';
      rec.dx = cur.dx.filter((d) => d.cod || d.desc).map(({ _auto, ...d }) => d);
      rec.pacienteId = await resolverPaciente(ahora);
      rec.actualizado = ahora;
      const editando = editId;
      if (editando) { const o = state.recs.find((r) => r.id === editando); rec.id = editando; rec.ts = o ? o.ts : Date.now(); }
      else { rec.id = crypto.randomUUID(); rec.ts = Date.now(); }
      await store.atenciones.guardar(rec);
      ui.day = rec.dia;
      if (!editando) ui.turno = rec.turno; // editar una atención vieja no cambia el turno de las nuevas
      await recargar();
      toast(editando ? 'Atención actualizada' : `Atención guardada · día ${rec.dia}`);
      startNew(); refreshAll(); $('p_nombre').focus();
    } catch (e) {
      console.error(e); toast('No se pudo guardar la atención: ' + e.message);
    } finally {
      guardando = false;
    }
  }
  function visibleRecs() {
    // "Por revisar" es siempre de las propias: las ajenas no se pueden corregir aquí
    let rs = ui.quien === 'todas' && ui.view !== 'rev' ? delMes([...state.recs, ...state.ajenas]) : monthRecs();
    if (ui.view === 'dia') rs = rs.filter((r) => r.dia === ui.day);
    if (ui.view === 'rev') rs = rs.filter(needsReview);
    const q = norm(ui.q).trim();
    if (q) rs = rs.filter((r) => norm(r.nombre + ' ' + r.dni + ' ' + r.dx.map((d) => d.cod + ' ' + d.desc).join(' ')).includes(q));
    return rs;
  }
  const autora = (r) => state.nombres.get(r.autor) || 'Otra integrante';
  function renderList() {
    const rs = visibleRecs(), { anio, mes } = ym(), mias = rs.filter((r) => !r.autor).length;
    const n = mias === rs.length ? rs.length : `${rs.length}, ${mias} ${mias === 1 ? 'tuya' : 'tuyas'}`;
    $('quienSeg').hidden = !state.equipo;
    $('listTitle').textContent = ui.view === 'dia' ? `Atenciones del ${ui.day} de ${cap(MESES[mes - 1])} (${n})`
      : ui.view === 'rev' ? `Por revisar (${rs.length})` : `Atenciones de ${cap(MESES[mes - 1])} ${anio} (${n})`;
    $('tbody').innerHTML = rs.length ? rs.map((r) => {
      const cies = ciesDe(r.dx);
      return `<tr>
      <td>${esc(r.dia)}${r.turno ? ` <span class="hint" title="Turno">${esc(r.turno)}</span>` : ''}</td><td>${esc(r.nombre)}${r.autor ? ` <span class="tag autora" title="La registró ${esc(autora(r))}">${esc(autora(r))}</span>` : ''}</td><td class="c">${esc(r.dni)}</td><td>${esc(r.edad)} ${esc(r.edadU || '')}</td><td>${esc(r.sexo || '')}</td><td>${esc(r.estab || '-')}/${esc(r.serv || '-')}</td>
      <td>${r.dx.filter((d) => d.cod).map((d) => { const st = CAT.codeStatus(d.cod, cies); return `<span class="c">${esc(d.cod)}</span> ${esc(d.desc)} ${['nocap', 'bad', 'procWarn'].includes(st) ? TAGS[st] : ''}${labPendiente(d) ? TAGS.labPend : ''}`; }).join('<br>')}</td>
      <td style="white-space:nowrap">${r.autor ? '' : `<button class="btn sm" data-ed="${esc(r.id)}">Editar</button> `}<button class="btn sm" data-rep="${esc(r.id)}" title="Nueva atención del mismo paciente">Repetir</button>${r.autor ? '' : ` <button class="btn sm danger" data-del="${esc(r.id)}">Borrar</button>`}</td></tr>`;
    }).join('')
      : `<tr><td colspan="8" class="empty">${ui.view === 'dia' ? 'No hay atenciones este día.' : ui.view === 'rev' ? 'Nada por revisar 🎉' : 'Todavía no hay atenciones este mes.'}</td></tr>`;
  }
  $('tbody').onclick = async (e) => {
    const t = e.target, id = t.dataset.ed || t.dataset.rep || t.dataset.del; if (!id) return;
    // las ajenas solo se pueden repetir (una atención nueva y propia del mismo paciente)
    const r = state.recs.find((x) => x.id === id) || (t.dataset.rep && state.ajenas.find((x) => x.id === id)); if (!r) return;
    // Editar y Repetir reemplazan el formulario: si tiene algo sin guardar, se pregunta antes
    if ((t.dataset.ed || t.dataset.rep) && sucio && !confirm(CONFIRMAR_DESCARTE)) return;
    if (t.dataset.ed) {
      editId = id; editYM = { anio: +r.anio, mes: +r.mes }; nombreCargado = r.nombre || ''; fillForm(r); marcarLimpio();
      $('formTitle').textContent = 'Editando: ' + (r.nombre || r.dni); $('formCard').classList.add('editing'); $('btnSave').textContent = 'Actualizar atención'; $('formCard').scrollIntoView({ behavior: 'smooth' });
    }
    if (t.dataset.rep) {
      startNew();
      const p = state.pacs.find((x) => x.id === r.pacienteId);
      if (p) applyPatient(p);
      else { // paciente no encontrado: copia los datos de la atención, como la versión anterior
        ['nombre', 'dni', 'hc', 'ff', 'fin', 'etnia', 'dist', 'cp', 'fnac', 'sexo', 'edad', 'edadU'].forEach((k) => { cur[k] = r[k] ?? ''; });
        nombreCargado = cur.nombre;
        fillForm(cur, true); recalcEdad(); revisarSucio();
      }
      $('formCard').scrollIntoView({ behavior: 'smooth' }); toast('Datos del paciente copiados. Agrega los diagnósticos de hoy.');
    }
    if (t.dataset.del && confirm(`¿Borrar la atención de ${r.nombre || r.dni}?`)) {
      await store.copia('antes de borrar una atención');
      await store.atenciones.borrar(id); await recargar(); refreshAll(); if (editId === id) startNew();
    }
  };
  $('q').oninput = (e) => { ui.q = e.target.value; renderList(); };
  bindSeg($('viewSeg'), () => ui.view, (v) => { ui.view = v || 'dia'; renderList(); });
  bindSeg($('quienSeg'), () => ui.quien, (v) => { ui.quien = v || 'todas'; renderList(); }); paintSeg($('quienSeg'), ui.quien);
  $('btnSave').onclick = saveCur;
  $('btnClear').onclick = startNew;
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.key === 'Enter' && !$('panel-atenciones').hidden) { e.preventDefault(); saveCur(); }
  });
  function refreshAll() { clinica.actualizar(); refreshHeader(); renderCal(); renderStats(); renderList(); renderChips(); paintSeg($('viewSeg'), ui.view); }

  // ================= Exportar (PDF / Excel) =================
  iniciarExportar({
    recs: () => state.recs, cfg: () => state.cfg, vista: () => ({ ...ym(), dia: ui.day }),
    porRevisar: needsReview, toast, download,
  });

  // cambios hechos fuera de esta pantalla (otra pestaña de la app, respaldo, padrón)
  let pendiente = null;
  store.onCambio((almacen, clave) => {
    if (esDelEquipo(almacen, clave)) return; // handle del respaldo, conexión y estado de la nube
    clearTimeout(pendiente);
    pendiente = setTimeout(() => { recargar().then(refreshAll).catch(() => {}); }, 30);
  });

  // ================= inicio =================
  ui.day = defaultDay();
  paintSeg($('viewSeg'), ui.view);
  clinica.conectar({ catalogo: CAT, cur: () => cur, fechaISO: () => fechaISO(cur.dia), redibujar: () => { renderDx(); revisarSucio(); } });
  startNew(); refreshAll();
  // "Nueva atención de este paciente" desde la pestaña Pacientes. Devuelve false si no se hizo.
  async function nuevaAtencionDe(pacienteId) {
    if (sucio && !confirm(CONFIRMAR_DESCARTE)) return false;
    await recargar();
    const p = state.pacs.find((x) => x.id === pacienteId);
    if (!p) return false;
    startNew(); applyPatient(p); refreshAll();
    return true;
  }
  return { nuevaAtencionDe, formularioSucio: () => sucio };
}
