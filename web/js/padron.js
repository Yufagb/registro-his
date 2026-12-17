// Padrón de pacientes: lectura del Excel de historias clínicas (HC) y fusión sin pérdidas.
// Módulo puro: no toca el DOM ni IndexedDB. Reglas de parseo portadas de parseo_padron_build.py.

import { isoDe } from './fecha.js';

const RE_FICHA = /^\s*([A-Z])\s*-\s*(\d+)\b/i;

// Mayúsculas, sin tildes, solo letras A-Z y espacios simples.
export function normalizarNombre(s) {
  return String(s ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z]+/g, ' ')
    .trim();
}

const tokens = (s) => normalizarNombre(s).split(' ').filter((t) => t.length >= 3);

// Nombre compatible: al menos 2 palabras de 3 o más letras en común.
export function compatibles(a, b) {
  const tb = new Set(tokens(b));
  let n = 0;
  for (const t of new Set(tokens(a))) if (tb.has(t)) n++;
  return n >= 2;
}

function levenshtein(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

// ¿Es el mismo nombre con una falta de ortografía? Mismo número de palabras, emparejadas en orden,
// y a lo sumo 2 letras de diferencia en total. Otro nombre de pila o una palabra de más: no.
export function esErrataDeNombre(a, b) {
  const ta = normalizarNombre(a).split(' ').filter(Boolean);
  const tb = normalizarNombre(b).split(' ').filter(Boolean);
  if (!ta.length || ta.length !== tb.length) return false;
  return ta.reduce((n, t, i) => n + levenshtein(t, tb[i]), 0) <= 2;
}

function tipoTitulo(s) {
  return s.split(' ').map((w) => (w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w)).join(' ');
}

const pad2 = (n) => String(n).padStart(2, '0');

const esDate = (v) => Object.prototype.toString.call(v) === '[object Date]';

// Acepta Date (SheetJS con cellDates), serie de Excel o texto ISO o dd/mm/aaaa; devuelve ISO o ''.
// Estricta (fecha.js): una fecha que no existe o fuera de 1900..año actual+1 devuelve ''.
function aISO(v) {
  if (esDate(v)) {
    if (isNaN(v)) return '';
    // SheetJS entrega la hora de pared como hora local del Date
    return isoDe(v.getFullYear(), v.getMonth() + 1, v.getDate());
  }
  if (typeof v === 'number' && isFinite(v)) {
    const f = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
    return isoDe(f.getUTCFullYear(), f.getUTCMonth() + 1, f.getUTCDate());
  }
  if (typeof v !== 'string') return '';
  let m = /^\s*(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (m) return isoDe(+m[1], +m[2], +m[3]);
  m = /^\s*(\d{1,2})[/-](\d{1,2})[/-](\d{4})\s*$/.exec(v);
  if (m) return isoDe(+m[3], +m[2], +m[1]);
  return '';
}
// Texto original de la fecha para las observaciones (un Date se muestra como dd/mm/aaaa).
const textoFecha = (v) => (esDate(v) && !isNaN(v)
  ? `${pad2(v.getDate())}/${pad2(v.getMonth() + 1)}/${v.getFullYear()}` : String(v).trim());

function limpiarNombre(s) {
  s = String(s).replace(/\s+/g, ' ').trim();
  let obs = '';
  const m = s.match(/\(([^)]*)\)/);
  if (m) {
    obs = m[1].trim();
    s = (s.slice(0, m.index) + s.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim();
  }
  if (s === s.toUpperCase()) s = tipoTitulo(s);
  return { nombre: s, obs };
}

const vacio = (v) => v === undefined || v === null || v === '';

// hojas: [{nombre, filas: any[][]}] -> FilaPadron[]
export function parsearHojasHC(hojas) {
  const out = [];
  for (const hoja of hojas) {
    const cp = tipoTitulo(String(hoja.nombre).trim());
    let ff = '';
    // la fila 0 es el encabezado (HC | PACIENTE | DNI | ...)
    for (const fila of hoja.filas.slice(1)) {
      const [a, b, c, d, , f] = fila;
      const m = typeof a === 'string' ? a.match(RE_FICHA) : null;
      if (m && vacio(b)) { ff = `${m[1].toUpperCase()}-${parseInt(m[2], 10)}`; continue; }
      if (vacio(b)) continue;
      const { nombre, obs } = limpiarNombre(b);
      const hc = vacio(a) ? '' : (typeof a === 'number' ? String(Math.trunc(a)) : String(a).trim());
      const notas = obs ? [obs] : [];
      let dni = '';
      if (typeof c === 'number') {
        const s = String(Math.trunc(c));
        if (s.length === 8) dni = s; else notas.push(`DNI dudoso: ${s}`);
      } else if (typeof c === 'string' && /^\d+$/.test(c.trim())) {
        const s = c.trim();
        if (s.length === 8) dni = s; else notas.push(`DNI dudoso: ${s}`);
      } // 'Sin dato', vacío, fecha u otro texto: sin DNI
      const ub = vacio(f) ? '' : String(f).replace(/\s+/g, ' ').trim();
      if (ub) notas.push(ub);
      const fnac = aISO(d);
      if (!fnac && !vacio(d) && !/^\s*sin\s+dato\s*$/i.test(String(d))) {
        notas.push(`Fecha no reconocida: ${textoFecha(d)}`);
      }
      out.push({ hc, nombre, dni, fnac, ff, cp, obs: notas.join('; ') });
    }
  }
  return out;
}

export function nuevoPaciente(datos, ahoraISO) {
  const d = datos || {};
  const s = (k) => (vacio(d[k]) ? '' : String(d[k]));
  return {
    id: crypto.randomUUID(),
    nombre: s('nombre'), dni: s('dni'), hc: s('hc'), ff: s('ff'), cp: s('cp'), fnac: s('fnac'),
    sexo: s('sexo'), parentesco: s('parentesco'), telefono: s('telefono'),
    fin: s('fin'), etnia: s('etnia'), obs: s('obs'),
    editadoEnApp: false,
    origen: d.origen || 'padron',
    creado: ahoraISO,
    actualizado: ahoraISO,
  };
}

function esSubconjunto(a, b) {
  const pb = new Set(normalizarNombre(b).split(' '));
  return normalizarNombre(a).split(' ').every((w) => pb.has(w));
}

const CAMPOS = ['nombre', 'dni', 'hc', 'ff', 'cp', 'fnac'];

// Campos de la fila (no vacíos) que difieren del paciente.
function difiere(p, fila) {
  return CAMPOS.some((k) => {
    if (!fila[k]) return false;
    return k === 'nombre' ? normalizarNombre(p.nombre) !== normalizarNombre(fila.nombre) : p[k] !== fila[k];
  }) || (fila.obs && !String(p.obs).includes(fila.obs));
}

// Aplica la fila al paciente; devuelve true si algo cambió.
function aplicar(p, fila, ahoraISO) {
  let cambio = false;
  for (const k of CAMPOS) {
    if (fila[k] && p[k] !== fila[k]) {
      // el nombre del padrón no pisa uno más completo (sus palabras son un subconjunto)
      if (k === 'nombre' && esSubconjunto(fila.nombre, p.nombre)) continue;
      p[k] = fila[k]; cambio = true;
    }
  }
  if (fila.obs && !String(p.obs).includes(fila.obs)) {
    p.obs = p.obs ? `${p.obs}; ${fila.obs}` : fila.obs; cambio = true;
  }
  if (cambio) p.actualizado = ahoraISO;
  return cambio;
}

// Busca el paciente de la fila. Devuelve {tipo:'uno',p} | {tipo:'ambiguo',ids} | {tipo:'ninguno',conflictoDni}
function buscar(pacientes, fila) {
  const nf = normalizarNombre(fila.nombre);
  // Otra persona con otro DNI no puede ser la misma
  // (salvo los editados en la app: la doctora pudo corregir el DNI y el padrón trae el viejo)
  const posibles = pacientes.filter((p) => p.editadoEnApp || !(p.dni && fila.dni && p.dni !== fila.dni));
  const pasos = [];
  if (fila.dni) pasos.push(posibles.filter((p) => p.dni === fila.dni && compatibles(p.nombre, fila.nombre)));
  if (fila.hc) pasos.push(posibles.filter((p) => p.hc === fila.hc && compatibles(p.nombre, fila.nombre)));
  if (fila.fnac && nf) pasos.push(posibles.filter((p) => p.fnac === fila.fnac && normalizarNombre(p.nombre) === nf));
  for (const c of pasos) {
    if (c.length === 1) return { tipo: 'uno', p: c[0] };
    if (c.length > 1) return { tipo: 'ambiguo', ids: c.map((p) => p.id) };
  }
  // mismo DNI pero nombre distinto: no se fusiona, se avisa
  const conflicto = fila.dni ? pacientes.find((p) => p.dni === fila.dni) : null;
  return { tipo: 'ninguno', conflicto };
}

// Fusiona las filas del padrón con los pacientes existentes. Nunca borra pacientes.
export function fusionarPadron(pacientes, filas, ahoraISO) {
  const lista = pacientes.map((p) => ({ ...p }));
  const diferencias = [];
  let nuevos = 0;
  let actualizados = 0;
  for (const fila of filas) {
    const r = buscar(lista, fila);
    if (r.tipo === 'uno') {
      if (r.p.editadoEnApp) {
        if (difiere(r.p, fila)) diferencias.push({ fila, pacienteId: r.p.id, motivo: 'editado_en_app' });
      } else if (aplicar(r.p, fila, ahoraISO)) actualizados++;
      continue;
    }
    if (r.tipo === 'ambiguo') {
      // 2 o más candidatos: no se crea nada, queda en Diferencias para decidir
      diferencias.push({ fila, pacienteId: null, motivo: 'ambiguo' });
      continue;
    }
    lista.push(nuevoPaciente({ ...fila, origen: 'padron' }, ahoraISO));
    nuevos++;
    // mismo DNI con nombre incompatible: persona aparte, pero se avisa
    if (r.conflicto) diferencias.push({ fila, pacienteId: r.conflicto.id, motivo: 'ambiguo' });
  }
  return { pacientes: lista, nuevos, actualizados, diferencias };
}
