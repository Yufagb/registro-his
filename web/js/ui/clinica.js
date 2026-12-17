// Ayudas clínicas: pestaña "Dosis" con aprobación, panel de dosis pediátrica dentro de la atención,
// edad gestacional con códigos sugeridos, paquetes de filas del modelo HIS y medicamentos sugeridos.
// Todo el contenido viene del instalador (store.archivos 'dosis', 'modelos', 'medicamentos'); sin instalador
// no se muestra nada de eso. Regla de oro: ante cualquier error de cálculo se muestra el motivo, nunca un número.
import { calcularDosis, hashTabla } from '../dosis.js';
import { edadGestacional } from '../gestacion.js';
import { normalizarNombre } from '../padron.js';
import { toast, MAX_FILAS } from './atenciones.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const cap = (s) => s.charAt(0) + s.slice(1).toLowerCase();
const esUrl = (s) => /^https?:\/\//i.test(String(s ?? ''));
const lista = (x) => (Array.isArray(x) ? x : []);
const NO_VERIFICADO = /no verificad|sin verificar/i;
const ERRORES_GENERALES = ['peso_invalido', 'edad_invalida'];

const fuenteHtml = (f) => (!f ? '—' : esUrl(f) ? `<a href="${esc(f)}" target="_blank" rel="noopener noreferrer">${esc(f)}</a>` : esc(f));
const sinVerificar = (m) => NO_VERIFICADO.test(`${m.nota ?? ''} ${(m.revision_v2 || []).join(' ')}`);
const num = (n, d = 1) => Number(Number(n).toFixed(d));
const fmtMl = (v) => (v < 1 ? v.toFixed(2) : v.toFixed(1));
const fmtMg = (v) => String(num(v, 2));
const rango = (a, b, fmt, unidad) => { const x = fmt(a), y = fmt(b); return `${x === y ? x : `${x}–${y}`} ${unidad}`; };
const veces = (t) => (Number.isFinite(t) && t > 0 ? `${num(t)} ${num(t) === 1 ? 'vez' : 'veces'} al día` : 'según indicación');
const MESES_PEDIATRICO = 144; // 12 años

export async function iniciarClinica({ store }) {
  let dosis = [], modelos = [], meds = [];
  let hashActual = null, aprobacion = null, aprobada = false;
  let ctx = null;          // lo que entrega la pantalla de atenciones (conectar)
  let firma = '';          // para no repintar si nada cambió
  let paquetes = [];       // paquetes agregados a la atención en curso: {cur, modelo, refs:[{dx, fila}], opcionales}
  let avisoPaquete = '';
  const indicacion = new Map(); // medicamento -> indicación elegida en el panel de la atención
  let token = 0;

  // ================= carga de contenidos =================
  async function cargar() {
    const mio = ++token;
    const [d, m, med, ap] = await Promise.all([
      store.archivos.get('dosis'), store.archivos.get('modelos'), store.archivos.get('medicamentos'), store.kv.get('dosisAprobada'),
    ]);
    const nueva = Array.isArray(d) ? d.filter((x) => x && typeof x === 'object') : [];
    const h = nueva.length ? await hashTabla(nueva) : null;
    if (mio !== token) return; // llegó otra carga más reciente
    if (h !== hashActual) indicacion.clear(); // una tabla nueva puede renombrar las indicaciones
    dosis = nueva; hashActual = h;
    modelos = lista(m).filter((x) => x && Array.isArray(x.filas));
    meds = lista(med).filter((x) => x && x.nombre);
    aprobacion = ap && typeof ap === 'object' ? ap : null;
    // la aprobación vale solo para la tabla exacta que se revisó
    aprobada = !!(h && aprobacion && aprobacion.hash === h);
    pintarTab();
    pintar();
  }

  // ================= cálculo (único punto que llama a calcularDosis) =================
  function parsePeso(v) { return Number(String(v ?? '').trim().replace(',', '.')); }
  function mesesDe(edad, unidad) {
    const e = Number(String(edad ?? '').trim());
    if (!Number.isFinite(e) || e < 0) return NaN;
    // sin unidad válida no hay edad: NaN (nunca 0 meses por defecto)
    return unidad === 'A' ? e * 12 : unidad === 'M' ? e : unidad === 'D' ? e / 30.4 : NaN;
  }
  const requiereIndicacion = (m) => m.indicaciones && typeof m.indicaciones === 'object';

  function filaDosis(m, kg, meses) {
    const nombre = esc(m.nombre);
    // la nota se muestra siempre; si el texto la marca como no verificada, con advertencia
    const aviso = !m.nota ? '' : sinVerificar(m) ? `<div class="dosis-aviso">⚠ Contiene datos no verificados: ${esc(m.nota)}</div>` : `<div class="hint">Nota: ${esc(m.nota)}</div>`;
    const pie = `<div class="hint">Fuente: ${fuenteHtml(m.fuente)} · <b>verificar antes de indicar</b></div>`;
    let ind = '';
    let elegida = null;
    if (requiereIndicacion(m)) {
      const previa = indicacion.get(m.nombre);
      elegida = typeof previa === 'string' && Object.hasOwn(m.indicaciones, previa) ? previa : '';
      ind = `<div><select data-ind="${esc(m.nombre)}"><option value="">Elige la indicación…</option>${Object.keys(m.indicaciones).map((k) => `<option value="${esc(k)}"${k === elegida ? ' selected' : ''}>${esc(k)}</option>`).join('')}</select></div>`;
      if (!elegida) return `<div class="dosis-fila"><b>${nombre}</b>${ind}<div class="hint">Elige la indicación para calcular (no se promedia el rango).</div>${aviso}${pie}</div>`;
    }
    const r = calcularDosis(m, { kg, meses, indicacion: elegida || undefined });
    let cuerpo;
    const numeros = (r.mg || []).concat(r.ml || []);
    if (r.avisos.some((a) => /indicación desconocida/i.test(a))) {
      cuerpo = '<div class="dosis-no">La indicación elegida no tiene dosis en la tabla: elige otra.</div>';
    } else if ((r.estado === 'ok' || r.estado === 'sin_ml') && (!numeros.every(Number.isFinite) || !(r.tomasDia > 0))) {
      cuerpo = '<div class="dosis-no">No se pudo calcular: faltan datos en la tabla de dosis.</div>';
    } else if (r.estado === 'ok') {
      const extra = [];
      if (r.envases != null && m.dias) extra.push(r.ampollasPorDosis != null ? `${r.ampollasPorDosis} ampolla(s) por dosis · ${r.envases} en ${m.dias} días` : `${r.envases} frasco(s) para ${m.dias} días`);
      const mid = (r.ml[0] + r.ml[1]) / 2;
      cuerpo = `<div class="dosis-ml">${rango(r.ml[0], r.ml[1], fmtMl, 'mL')} por toma · ${veces(r.tomasDia)}</div>
        ${r.ml[0] !== r.ml[1] ? `<div>Punto medio: <b class="dosis-mid">${fmtMl(mid)} mL</b></div>` : ''}
        <div class="hint">${rango(r.mg[0], r.mg[1], fmtMg, 'mg')} por toma${extra.length ? ' · ' + esc(extra.join(' · ')) : ''}</div>
        ${r.avisos.map((a) => `<div class="dosis-aviso">⚠ ${esc(a)}</div>`).join('')}`;
    } else if (r.estado === 'sin_ml') {
      cuerpo = `<div>${rango(r.mg[0], r.mg[1], fmtMg, 'mg')} por toma · ${veces(r.tomasDia)}</div>
        ${r.mg[0] !== r.mg[1] ? `<div>Punto medio: <b class="dosis-mid">${fmtMg((r.mg[0] + r.mg[1]) / 2)} mg</b></div>` : ''}
        <div class="hint">Sin presentación líquida: calcula el volumen según el producto.</div>
        ${r.avisos.map((a) => `<div class="dosis-aviso">⚠ ${esc(a)}</div>`).join('')}`;
    } else {
      // no_usar, fija, peso_invalido, edad_invalida: solo el motivo, nunca un número
      cuerpo = `<div class="dosis-no">${esc(r.motivo)}</div>`;
    }
    return `<div class="dosis-fila"><b>${nombre}</b>${ind}${cuerpo}${aviso}${pie}</div>`;
  }

  // Resultados de todos los medicamentos para un peso y una edad. Si el error es del peso o de la edad
  // se muestra una sola vez el motivo y ningún número.
  function resultadosHtml(kg, meses) {
    if (!dosis.length) return '<p class="hint">La tabla de dosis está vacía.</p>';
    const general = calcularDosis(dosis[0], { kg, meses });
    if (ERRORES_GENERALES.includes(general.estado)) return `<div class="dosis-no">${esc(general.motivo)}</div>`;
    return dosis.map((m) => filaDosis(m, kg, meses)).join('');
  }

  // ================= pestaña Dosis =================
  const lim = (a, b, f) => (a == null && b == null ? '' : a === b || b == null ? f(a) : a == null ? f(b) : `${f(a)}–${f(b)}`);
  function topes(m) {
    const t = [];
    if (m.max_toma_mg) t.push(`máx. ${num(m.max_toma_mg, 2)} mg/toma`);
    if (m.max_dia_mg) t.push(`máx. ${num(m.max_dia_mg, 2)} mg/día`);
    for (const [a, b, c] of lista(m.topes_edad)) t.push(`${num(a, 1)}–${num(b, 1)} meses: máx. ${num(c, 2)} mg/toma`);
    if (m.min_toma_mg) t.push(`mín. ${num(m.min_toma_mg, 2)} mg/toma`);
    if (m.edad_min_meses) t.push(`no usar < ${num(m.edad_min_meses, 1)} meses`);
    if (m.peso_min_kg) t.push(`no usar < ${num(m.peso_min_kg, 1)} kg`);
    return t.join(' · ') || '—';
  }
  function tablaRevision() {
    const filas = dosis.map((m) => {
      const unidad = m.unidad === 'kg_dosis' ? 'por toma' : 'por día';
      const dosisTxt = requiereIndicacion(m)
        ? Object.entries(m.indicaciones).map(([k, v]) => `${esc(k)}: ${num(v, 2)}`).join('<br>') + ` mg/kg ${unidad}`
        : m.dosis_min == null ? 'dosis fija (ver nota)' : `${lim(m.dosis_min, m.dosis_max, (v) => num(v, 2))} mg/kg ${unidad}`;
      const pres = m.ml_pres ? `${num(m.mg_pres, 2)} mg / ${num(m.ml_pres, 2)} mL${m.frasco_ml ? ` · envase ${num(m.frasco_ml, 2)} mL${m.inyectable ? ' (ampolla)' : ''}` : ''}` : 'sin presentación líquida';
      const sv = sinVerificar(m);
      return `<tr class="${sv ? 'sinverif' : ''}"><td><b>${esc(m.nombre)}</b>${sv ? '<br><span class="tag nocap">⚠ No verificado</span>' : ''}</td>
        <td>${dosisTxt}</td><td>${esc(pres)}</td><td>${m.intervalo_h > 0 ? `cada ${num(m.intervalo_h)} h (${veces(24 / m.intervalo_h)})` : 'según indicación'}</td>
        <td>${m.dias != null ? num(m.dias) : '—'}</td><td>${esc(topes(m))}</td>
        <td class="hint">${esc(m.nota)}<br>Fuente: ${fuenteHtml(m.fuente)}</td></tr>`;
    }).join('');
    return `<div class="tabla-scroll"><table class="tabla-dosis"><thead><tr><th>Medicamento</th><th>Dosis</th><th>Presentación</th><th>Frecuencia</th><th>Días</th><th>Dosis máxima y límites</th><th>Nota y fuente</th></tr></thead><tbody>${filas}</tbody></table></div>`;
  }

  async function aprobar() {
    if (!hashActual) return;
    await store.kv.set('dosisAprobada', { hash: hashActual, fecha: new Date().toISOString() });
  }

  function pintarTab() {
    const raiz = $('panel-dosis');
    if (!raiz) return;
    if (!dosis.length) {
      raiz.innerHTML = '<section class="card"><h2>Dosis</h2><p class="hint">Carga el instalador para tener la tabla de dosis pediátrica en esta computadora.</p></section>';
      return;
    }
    if (!aprobada) {
      raiz.innerHTML = `<section class="card"><h2>Dosis pediátrica · revisión pendiente</h2>
        <p>Antes de usar la calculadora revisa la tabla completa. Cada número de abajo alimenta el cálculo: dosis por kg, presentación, frecuencia, días y dosis máxima.
        ${aprobacion ? '<b>La tabla cambió desde la última vez que la aprobaste: vuelve a revisarla.</b>' : ''}</p>
        <p class="hint">Las filas marcadas con ⚠ tienen datos que la fuente no verificó.</p>
        ${tablaRevision()}
        <div class="row" style="margin-top:12px"><button class="btn pri big" id="dosisAprobar" type="button">Revisé y apruebo</button></div></section>`;
      $('dosisAprobar').onclick = () => { aprobar().catch(console.error); };
      return;
    }
    const prev = { kg: $('dosisKg')?.value ?? '', edad: $('dosisEdad')?.value ?? '', u: $('dosisEdadU')?.value ?? 'A' };
    raiz.innerHTML = `<section class="card"><h2>Calculadora de dosis pediátrica</h2>
      <p class="hint">Tabla aprobada el ${esc(new Date(aprobacion.fecha).toLocaleDateString('es-PE'))}. Son cálculos de apoyo: verifica antes de indicar.</p>
      <div class="row"><label class="f">Peso (kg)<input id="dosisKg" inputmode="decimal" value="${esc(prev.kg)}"></label>
        <label class="f">Edad<input id="dosisEdad" type="number" min="0" value="${esc(prev.edad)}"></label>
        <label class="f">Unidad<select id="dosisEdadU"><option value="A">Años</option><option value="M">Meses</option></select></label></div>
      <div id="dosisRes"></div>
      <details style="margin-top:12px"><summary>Ver la tabla aprobada</summary>${tablaRevision()}</details></section>`;
    $('dosisEdadU').value = prev.u;
    const calc = () => {
      const kg = $('dosisKg').value.trim(), ed = $('dosisEdad').value.trim();
      const meses = mesesDe(ed, $('dosisEdadU').value);
      $('dosisRes').innerHTML = !(kg && ed) ? '<p class="hint">Escribe el peso y la edad.</p>'
        : meses >= MESES_PEDIATRICO ? '<div class="dosis-no">Esta calculadora es solo para menores de 12 años.</div>'
          : resultadosHtml(parsePeso(kg), meses);
    };
    ['dosisKg', 'dosisEdad', 'dosisEdadU'].forEach((id) => { $(id).oninput = calc; });
    $('dosisRes').onchange = (e) => { const s = e.target.closest('[data-ind]'); if (s) { indicacion.set(s.dataset.ind, s.value); calc(); } };
    calc();
  }

  // ================= dentro de la atención =================
  const fechaISO = () => (ctx && ctx.cur() && ctx.cur().dia ? ctx.fechaISO() : '');

  function pintarEG() {
    const box = $('cliEG'); if (!box) return;
    const c = ctx.cur();
    const eg = c && c.fur && c.dia ? edadGestacional(c.fur, fechaISO()) : null;
    if (!eg) { box.innerHTML = ''; return; }
    if (eg.error === 'fuera_de_rango') { box.innerHTML = '<div class="dosis-aviso">⚠ Más de 42 semanas desde la FUR: revisa la fecha. No se sugieren códigos.</div>'; return; }
    if (eg.error) { box.innerHTML = '<div class="dosis-aviso">⚠ La FUR es posterior a la atención: revisa las fechas.</div>'; return; }
    const sem = (n, s, p) => `${n} ${n === 1 ? s : p}`;
    const chip = (cod, tipo) => { const it = ctx.catalogo.get(cod); return `<span class="chip proc" data-eg="${esc(cod)}" role="button" tabindex="0" title="${esc(it ? it.d : '')}">${esc(cod)} · ${tipo}</span>`; };
    box.innerHTML = `<div class="eg-bloque"><b>${sem(eg.semanas, 'semana', 'semanas')} ${sem(eg.dias, 'día', 'días')} · ${eg.trimestre}.º trimestre</b>
      <span class="hint">· fecha probable de parto ${esc(eg.fpp.split('-').reverse().join('/'))}</span>
      <div class="chips">${chip(eg.codigos.normal, 'embarazo normal')}${chip(eg.codigos.riesgo, 'con riesgo')}</div></div>`;
  }

  // Agrega filas a la atención en curso. Devuelve las filas (objetos de cur.dx) agregadas.
  function agregarFilas(filas, previas = []) {
    const c = ctx.cur();
    const eg = c.fur && c.dia ? edadGestacional(c.fur, fechaISO()) : null;
    const refs = []; let omitidas = 0, sinLugar = 0;
    for (const f of filas) {
      const cod = String(f.cod ?? '').trim();
      if (!cod) continue;
      // ya está en la atención, o es una fila de este paquete a la que se le cambió el código por una alternativa
      if (c.dx.some((d) => d.cod === cod) || previas.some((r) => r.fila.cod === f.cod && c.dx.includes(r.dx))) { omitidas++; continue; }
      let slot = c.dx.find((d) => !d.cod);
      if (!slot) { if (c.dx.length >= MAX_FILAS) { sinLugar++; continue; } slot = { cod: '', desc: '', tipo: 'D', lab: ['', '', ''] }; c.dx.push(slot); }
      const lab = [], pend = [];
      for (const l of lista(f.lab).slice(0, 3)) { const [v, p] = valorLab(l, eg); lab.push(v); pend.push(p); }
      while (lab.length < 3) { lab.push(''); pend.push(''); }
      slot.cod = cod; slot.desc = String(f.desc ?? ''); slot.tipo = ['P', 'D', 'R'].includes(f.tipo) ? f.tipo : 'D'; slot.lab = lab; slot._auto = false;
      if (pend.some(Boolean)) slot.labPend = pend; else delete slot.labPend;
      refs.push({ dx: slot, fila: f });
    }
    return { refs, omitidas, sinLugar };
  }
  // Valor de laboratorio de una fila del modelo: [valor, pista]. {EG} se reemplaza por las semanas
  // si se pueden calcular; cualquier otro {…} (p. ej. {RN|RP}) deja la celda vacía y sus opciones
  // como pista ("RN o RP"), para que nunca llegue un {…} literal al formato HIS.
  function valorLab(l, eg) {
    let v = String(l ?? '');
    if (eg && !eg.error) v = v.replace(/\{EG\}/g, String(eg.semanas));
    const m = v.match(/\{([^}]*)\}/);
    if (!m) return [v, ''];
    const pista = m[1] === 'EG' ? 'semanas de gestación (falta la FUR)' : m[1].split('|').map((x) => x.trim()).filter(Boolean).join(' o ');
    return ['', pista || 'por completar'];
  }
  function aviso(r) {
    return [r.omitidas ? `${r.omitidas} fila(s) ya estaban en la atención.` : '', r.sinLugar ? `No hubo lugar para ${r.sinLugar} fila(s): el máximo es ${MAX_FILAS}.` : ''].filter(Boolean).join(' ');
  }

  function pintarDosisAtencion() {
    const box = $('cliDosis'); if (!box) return;
    const c = ctx.cur();
    const peso = String(c.peso ?? '').trim(), edad = String(c.edad ?? '').trim();
    const meses = mesesDe(edad, c.edadU);
    // sin tabla de dosis, sin peso, sin edad o con 12 años o más (en cualquier unidad): no hay panel
    if (!dosis.length || !peso || !edad || meses >= MESES_PEDIATRICO) { box.innerHTML = ''; return; }
    if (!aprobada) {
      box.innerHTML = '<div class="clinica-bloque"><b>Dosis pediátrica</b><p class="hint">La calculadora está bloqueada hasta que revises y apruebes la tabla en la pestaña Dosis.</p><button class="btn sm" data-ir-dosis type="button">Ir a la pestaña Dosis</button></div>';
      return;
    }
    if (!['A', 'M', 'D'].includes(c.edadU)) { box.innerHTML = '<div class="clinica-bloque"><div class="dosis-no">Falta la unidad de edad (años, meses o días): no se calcula la dosis.</div></div>'; return; }
    const kg = parsePeso(peso);
    box.innerHTML = `<details class="clinica-bloque" open><summary><b>Dosis pediátrica</b> · ${esc(peso)} kg · ${esc(edad)} ${c.edadU === 'A' ? 'años' : c.edadU === 'M' ? 'meses' : 'días'}</summary>${resultadosHtml(kg, meses)}</details>`;
  }

  // paquetes vigentes de la atención en curso: con alguna fila que sigue o con opcionales por agregar
  function paquetesVivos() {
    const c = ctx.cur();
    paquetes = paquetes.filter((q) => q.cur === c && (q.refs.some((r) => c.dx.includes(r.dx)) || q.opcionales.some((f) => !c.dx.some((d) => d.cod === String(f.cod)))));
    return paquetes;
  }
  function pintarPaquetes() {
    const box = $('cliPaq'); if (!box) return;
    if (!modelos.length) { box.innerHTML = ''; return; }
    const c = ctx.cur(), vivos = paquetesVivos();
    const abierto = !!(box.querySelector('details') && box.querySelector('details').open);
    const extra = vivos.map((q, qi) => {
      const opc = q.opcionales.filter((f) => !c.dx.some((d) => d.cod === String(f.cod)));
      const alts = q.refs.filter((r) => c.dx.includes(r.dx) && lista(r.fila.alt).length);
      return `<div class="clinica-sub"><b>${esc(q.modelo)}</b>
        ${opc.length ? `<div class="hint">Opcionales, un clic para agregar:</div><div class="chips">${opc.map((f) => `<span class="chip" data-opc="${esc(f.cod)}" data-q="${qi}" role="button" tabindex="0">${esc(f.cod)} · ${esc(f.desc)}</span>`).join('')}</div>` : ''}
        ${alts.map((r) => `<div class="hint" style="margin-top:6px">Alternativas para <b>${esc(r.fila.desc)}</b>:</div><div class="chips">${[String(r.fila.cod), ...r.fila.alt.map(String)].map((x) => `<span class="chip ${x === r.dx.cod ? 'on' : ''}" data-alt="${esc(x)}" data-q="${qi}" data-ref="${q.refs.indexOf(r)}" role="button" tabindex="0">${esc(x)}</span>`).join('')}</div>`).join('')}</div>`;
    }).join('');
    box.innerHTML = `<details class="clinica-bloque"${vivos.length || abierto ? ' open' : ''}><summary><b>Paquetes del modelo HIS</b> (${modelos.length})</summary>
      <div class="chips">${modelos.map((m, i) => `<button class="btn sm" type="button" data-paq="${i}" title="${esc(m.cuando)}">${esc(m.modelo)}</button>`).join('')}</div>
      ${avisoPaquete ? `<div class="dosis-aviso">${esc(avisoPaquete)}</div>` : ''}${extra}</details>`;
  }

  // ---- medicamentos ----
  const normTxt = (s) => normalizarNombre(s);
  function sugeridos() {
    const c = ctx.cur();
    const palabras = new Set();
    for (const d of c.dx) {
      if (!d.cod || ctx.catalogo.get(d.cod)?.kind !== 'CIE') continue;
      for (const w of normTxt(d.desc || ctx.catalogo.get(d.cod)?.d || '').split(' ')) if (w.length >= 4) palabras.add(w);
    }
    if (!palabras.size) return [];
    return meds.filter((m) => !m.suspendido && (() => { const e = new Set(normTxt(m.enfermedades).split(' ')); return [...palabras].some((w) => e.has(w)); })());
  }
  function medHtml(m) {
    const corr = m.correccion ? `<div class="dosis-aviso">Corrección${m.gravedad ? ` (${esc(m.gravedad)})` : ''}: ${esc(m.correccion)}${m.fuente ? ` · ${fuenteHtml(m.fuente)}` : ''}</div>` : '';
    const nom = m.suspendido ? `<s>${esc(m.nombre)}</s> <span class="tag bad">SUSPENDIDO</span>` : `<b>${esc(m.nombre)}</b>`;
    return `<div class="med-item">${nom} <span class="hint">${esc([m.forma, m.concentracion].filter(Boolean).join(' · '))}</span>
      ${m.posologia ? `<div class="hint">${esc(m.posologia)}</div>` : ''}${corr}</div>`;
  }
  function pintarMeds() {
    const box = $('cliMed'); if (!box) return;
    if (!meds.length) { box.innerHTML = ''; return; }
    if (!$('medBuscar')) {
      box.innerHTML = '<details class="clinica-bloque"><summary><b>Medicamentos</b></summary><div id="medSug"></div><input id="medBuscar" type="search" placeholder="Buscar un medicamento o enfermedad" autocomplete="off" style="width:100%;max-width:380px"><div id="medRes"></div></details>';
      $('medBuscar').oninput = buscarMed;
    }
    const s = sugeridos();
    $('medSug').innerHTML = s.length ? `<div class="hint">Sugeridos según los diagnósticos:</div>${s.map(medHtml).join('')}` : '';
    box.firstElementChild.open = box.firstElementChild.open || s.length > 0;
  }
  function buscarMed() {
    const q = normTxt($('medBuscar').value).split(' ').filter(Boolean);
    const out = $('medRes');
    if (!q.length) { out.innerHTML = ''; return; }
    const hallados = meds.filter((m) => { const t = normTxt(`${m.nombre} ${m.enfermedades}`); return q.every((w) => t.includes(w)); });
    out.innerHTML = hallados.length ? hallados.slice(0, 30).map(medHtml).join('') : '<p class="hint">Sin resultados.</p>';
  }

  // ---- pintado general ----
  function pintar() {
    if (!ctx || !ctx.cur() || !$('cliEG')) return;
    pintarEG(); pintarDosisAtencion(); pintarPaquetes(); pintarMeds();
    firma = calcFirma();
  }
  function calcFirma() {
    const c = ctx.cur();
    if (!c) return '';
    return JSON.stringify([c.peso, c.edad, c.edadU, c.fur, c.dia, c.dx.map((d) => [d.cod, d.desc, d.lab]), aprobada, token, paquetes.length]);
  }
  function actualizar() {
    if (!ctx || !ctx.cur() || !$('cliEG')) return;
    if (calcFirma() !== firma) pintar();
  }

  function conectar(c) {
    ctx = c;
    const raiz = $('clinicaBox');
    raiz.innerHTML = '<div id="cliEG"></div><div id="cliDosis"></div><div id="cliPaq"></div><div id="cliMed"></div>';
    raiz.onclick = (e) => {
      const t = e.target;
      const eg = t.closest('[data-eg]');
      if (eg) {
        const r = agregarFilas([{ cod: eg.dataset.eg, desc: cap(ctx.catalogo.get(eg.dataset.eg)?.d || eg.dataset.eg), tipo: 'D', lab: ['', '', ''] }]);
        if (r.sinLugar) toast(`No hubo lugar para ${eg.dataset.eg}: el máximo es ${MAX_FILAS} filas por atención.`);
        ctx.redibujar(); return;
      }
      if (t.closest('[data-ir-dosis]')) { document.querySelector('#tabs [data-tab="dosis"]').click(); return; }
      const paq = t.closest('[data-paq]');
      if (paq) {
        const m = modelos[+paq.dataset.paq];
        let q = paquetesVivos().find((x) => x.modelo === m.modelo);
        const r = agregarFilas(m.filas.filter((f) => !f.opcional), q ? q.refs : []);
        if (!q) { q = { cur: ctx.cur(), modelo: m.modelo, refs: [], opcionales: m.filas.filter((f) => f.opcional) }; paquetes.push(q); }
        q.refs.push(...r.refs);
        avisoPaquete = aviso(r);
        if (r.sinLugar) toast(`Se agregaron ${r.refs.length} fila(s); ${r.sinLugar} quedaron fuera: el máximo es ${MAX_FILAS} filas por atención.`);
        ctx.redibujar(); pintar();
        return;
      }
      const opc = t.closest('[data-opc]');
      const q = opc || t.closest('[data-alt]') ? paquetesVivos()[+(opc || t.closest('[data-alt]')).dataset.q] : null;
      if (opc && q) {
        const f = q.opcionales.find((x) => String(x.cod) === opc.dataset.opc);
        if (f) {
          const r = agregarFilas([f]); q.refs.push(...r.refs); avisoPaquete = aviso(r);
          if (r.sinLugar) toast(`No hubo lugar para ${f.cod}: el máximo es ${MAX_FILAS} filas por atención.`);
          ctx.redibujar(); pintar();
        }
        return;
      }
      const alt = t.closest('[data-alt]');
      if (alt && q) {
        const r = q.refs[+alt.dataset.ref];
        if (r) {
          r.dx.cod = alt.dataset.alt;
          const it = ctx.catalogo.get(r.dx.cod);
          if (it) r.dx.desc = cap(it.d);
          ctx.redibujar(); pintar();
        }
      }
    };
    raiz.onkeydown = (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('.chip[role="button"]')) { e.preventDefault(); e.target.click(); } };
    raiz.onchange = (e) => { const s = e.target.closest('[data-ind]'); if (s) { indicacion.set(s.dataset.ind, s.value); pintarDosisAtencion(); } };
    pintar();
  }

  store.onCambio((almacen, clave) => {
    // un respaldo o una copia restaurada pueden traer otra aprobación de la tabla de dosis
    if ((almacen === 'archivos' && ['dosis', 'modelos', 'medicamentos'].includes(clave)) || (almacen === 'kv' && clave === 'dosisAprobada') || almacen === 'respaldo') cargar().catch(console.error);
  });
  await cargar();
  return { conectar, actualizar };
}
