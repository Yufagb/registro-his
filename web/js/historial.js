// Historial de cambios legible: qué se creó, editó o borró, y cuándo. Sin DOM ni base de datos.
// Entrada: { id, ts, tipo: 'atencion'|'paciente'|'operacion', accion, refId, titulo, cambios?, antes?, datos? }

const NO_CUENTAN = new Set(['actualizado', 'ts', 'editadoEnApp', 'creado', 'id']);
const ETIQUETAS = {
  nombre: 'Nombre', dni: 'DNI', hc: 'Historia clínica', ff: 'Ficha familiar', fin: 'Financiador', etnia: 'Etnia',
  dist: 'Distrito', cp: 'Centro poblado', fnac: 'Fecha de nacimiento', edad: 'Edad', edadU: 'Unidad de edad',
  sexo: 'Sexo', peso: 'Peso', talla: 'Talla', hb: 'Hb', pc: 'Perímetro cefálico', pab: 'Perímetro abdominal',
  fhb: 'Fecha últ. Hb', fur: 'Fecha últ. regla', estab: 'Establecimiento', serv: 'Servicio',
  dia: 'Día', mes: 'Mes', anio: 'Año', dx: 'Diagnósticos', pacienteId: 'Paciente',
  turno: 'Turno', parentesco: 'Parentesco', telefono: 'Teléfono', obs: 'Observaciones', origen: 'Origen', labPend: 'Laboratorio por elegir',
};
const dos = (n) => String(n).padStart(2, '0');
const esObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const vacio = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length) || (esObj(v) && !Object.keys(v).length);

export const etiqueta = (campo) => ETIQUETAS[campo] || campo;

// Un valor en palabras, para mostrarlo: los diagnósticos como "J00X (D), 99401 (D) lab 1".
export function valorTexto(campo, v) {
  if (vacio(v)) return '(vacío)';
  if (campo === 'dx' && Array.isArray(v)) {
    return v.map((d) => {
      if (!esObj(d)) return String(d);
      const lab = [d.lab1, d.lab2, d.lab3].filter((x) => !vacio(x)).join('/');
      return `${d.cod || d.desc || '?'}${d.tipo ? ` (${d.tipo})` : ''}${lab ? ` lab ${lab}` : ''}`;
    }).join(', ');
  }
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

// Campos que cambiaron entre dos versiones de un registro: [{ campo, antes, despues }].
export function diferencias(antes, despues) {
  const a = esObj(antes) ? antes : {}, d = esObj(despues) ? despues : {};
  const out = [];
  for (const k of [...new Set([...Object.keys(a), ...Object.keys(d)])].sort()) {
    if (NO_CUENTAN.has(k)) continue;
    const x = a[k], y = d[k];
    if (vacio(x) && vacio(y)) continue;
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    // "30" y 30 son lo mismo para quien lee
    if (!esObj(x) && !esObj(y) && !Array.isArray(x) && !Array.isArray(y) && String(x ?? '') === String(y ?? '')) continue;
    out.push({ campo: k, antes: x ?? '', despues: y ?? '' });
  }
  return out;
}

const fechaAtencion = (r) => (r && r.dia && r.mes && r.anio ? `${dos(r.dia)}/${dos(r.mes)}/${r.anio}` : '');
export const tituloAtencion = (r) => {
  const quien = (r && (r.nombre || r.dni)) || 'sin nombre';
  const f = fechaAtencion(r);
  return f ? `${quien} · atención del ${f}` : quien;
};
export const tituloPaciente = (p) => (p && (p.nombre || p.dni || p.hc)) || 'sin nombre';

// La entrada de un cambio en un registro, o null si no cambió nada.
// antes o despues pueden faltar: sin antes es creación, sin despues es borrado.
export function entradaRegistro(tipo, antes, despues, { ts, id }) {
  const titulo = tipo === 'atencion' ? tituloAtencion : tituloPaciente;
  if (!antes && !despues) return null;
  if (!antes) return { id, ts, tipo, accion: 'creo', refId: despues.id, titulo: titulo(despues) };
  if (!despues) return { id, ts, tipo, accion: 'borro', refId: antes.id, titulo: titulo(antes), antes };
  const cambios = diferencias(antes, despues);
  if (!cambios.length) return null;
  return { id, ts, tipo, accion: 'edito', refId: despues.id, titulo: titulo(despues), cambios };
}

const COSA = { atencion: 'la atención de', paciente: 'el paciente' };
const VERBO = { creo: 'Se registró', edito: 'Se editó', borro: 'Se borró', restauro: 'Se restauró' };

// Una línea en palabras para la entrada.
export function textoDe(e) {
  if (!esObj(e)) return '';
  if (e.tipo === 'operacion') {
    const d = esObj(e.datos) ? e.datos : {};
    const n = (x, uno, varios) => `${x || 0} ${x === 1 ? uno : varios}`;
    switch (e.accion) {
      case 'padron': return `${d.pacientes === 1 ? 'Se cargó' : 'Se cargaron'} ${n(d.pacientes, 'paciente', 'pacientes')} del padrón.`;
      case 'respaldo': return `Se cargó un respaldo con ${n(d.pacientes, 'paciente', 'pacientes')} y ${n(d.atenciones, 'atención', 'atenciones')}.`;
      case 'nube': return `Se recuperó de la nube una copia con ${n(d.pacientes, 'paciente', 'pacientes')} y ${n(d.atenciones, 'atención', 'atenciones')}.`;
      case 'copia': return `Se restauró la copia interna "${d.motivo || ''}": ${n(d.pacientes, 'paciente', 'pacientes')} y ${n(d.atenciones, 'atención', 'atenciones')}.`;
      default: return String(e.titulo || e.accion || '');
    }
  }
  return `${VERBO[e.accion] || e.accion} ${COSA[e.tipo] || ''} ${e.titulo || ''}`.replace(/\s+/g, ' ').trim() + '.';
}

// Los cambios de una edición, en líneas: "DNI: 123 → 456".
export const cambiosTexto = (e) =>
  (Array.isArray(e && e.cambios) ? e.cambios : []).filter(esObj).map((c) => `${etiqueta(c.campo)}: ${valorTexto(c.campo, c.antes)} → ${valorTexto(c.campo, c.despues)}`);

// "21/12/2026 9:51 p. m." en la hora de la laptop.
export function fechaHora(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const h = d.getHours(), h12 = h % 12 || 12;
  return `${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${d.getFullYear()} ${h12}:${dos(d.getMinutes())} ${h < 12 ? 'a. m.' : 'p. m.'}`;
}

// Mes de la entrada (AAAA-MM, en hora universal: igual en cualquier laptop), o '0000-00' si no hay fecha.
export function mesDe(e) {
  const m = /^(\d{4})-(\d{2})-\d{2}T/.exec(String(e && e.ts));
  return m ? `${m[1]}-${m[2]}` : '0000-00';
}

const plano = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// Más reciente primero; q filtra por todas sus palabras (sin tildes ni mayúsculas).
export function ordenarYFiltrar(entradas, q = '') {
  const pal = plano(q).split(/\s+/).filter(Boolean);
  return (Array.isArray(entradas) ? entradas : [])
    .filter((e) => esObj(e))
    .filter((e) => {
      if (!pal.length) return true;
      const t = plano([fechaHora(e.ts), textoDe(e), ...cambiosTexto(e)].join(' '));
      return pal.every((p) => t.includes(p));
    })
    .sort((a, b) => (String(b.ts) < String(a.ts) ? -1 : String(b.ts) > String(a.ts) ? 1 : String(a.id) < String(b.id) ? -1 : 1));
}

// Une dos listas por id (las entradas no cambian nunca: la primera que llega se queda).
export function unirHistorial(a, b) {
  const m = new Map();
  for (const e of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) {
    if (esObj(e) && typeof e.id === 'string' && e.id && !m.has(e.id)) m.set(e.id, e);
  }
  return [...m.values()];
}
