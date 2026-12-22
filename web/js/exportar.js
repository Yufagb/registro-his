// Qué archivos salen para una selección de fechas. Módulo puro (sin DOM): lo usa ui/exportar.js.
// La hoja HIS lleva año y mes en la cabecera, así que cada archivo es de un solo mes.
import { MESES } from './excel-his.js';

const pad = (n) => String(n).padStart(2, '0');
const diasDe = (anio, mes) => new Date(anio, mes, 0).getDate();
const RE_FECHA = /^(\d{4})-(\d{2})-(\d{2})$/, RE_MES = /^(\d{4})-(\d{2})$/;

function leerFecha(s) {
  const m = RE_FECHA.exec(String(s ?? ''));
  if (!m) return null;
  const f = { anio: +m[1], mes: +m[2], dia: +m[3] };
  return f.mes >= 1 && f.mes <= 12 && f.dia >= 1 && f.dia <= diasDe(f.anio, f.mes) ? f : null;
}
const orden = (f) => f.anio * 10000 + f.mes * 100 + f.dia;
const fechaCorta = (anio, mes, dia) => `${pad(dia)}-${pad(mes)}-${anio}`;

function etiqueta(anio, mes, d1, d2) {
  if (d1 === d2) return fechaCorta(anio, mes, d1);
  if (d1 === 1 && d2 === diasDe(anio, mes)) return `${MESES[mes - 1]} ${anio}`;
  return `${fechaCorta(anio, mes, d1)} a ${fechaCorta(anio, mes, d2)}`;
}

// Turnos de la hoja HIS, en el orden en que salen los archivos.
export const TURNOS = { M: 'Mañana', T: 'Tarde', N: 'Noche' };
const turnoValido = (t) => (Object.hasOwn(TURNOS, t) ? t : null);

// sel: { modo: 'dia', fecha } | { modo: 'mes', mes: 'AAAA-MM' } | { modo: 'rango', desde, hasta }
// turnoPorDefecto: el de los datos generales; vale para las atenciones que no tienen turno propio.
// Devuelve { error } o { partes: [{ anio, mes, turno, etiqueta, recs }], total }: una parte por mes y turno.
// El turno va en la etiqueta solo cuando sale más de un turno.
export function planExportacion(sel, recs, turnoPorDefecto = 'M') {
  const porDefecto = turnoValido(turnoPorDefecto) || 'M';
  let desde, hasta;
  if (sel.modo === 'dia') {
    desde = hasta = leerFecha(sel.fecha);
    if (!desde) return { error: 'Elige una fecha.' };
  } else if (sel.modo === 'mes') {
    const m = RE_MES.exec(String(sel.mes ?? ''));
    if (!m || +m[2] < 1 || +m[2] > 12) return { error: 'Elige un mes.' };
    desde = { anio: +m[1], mes: +m[2], dia: 1 };
    hasta = { anio: +m[1], mes: +m[2], dia: diasDe(+m[1], +m[2]) };
  } else {
    desde = leerFecha(sel.desde); hasta = leerFecha(sel.hasta);
    if (!desde || !hasta) return { error: 'Elige las dos fechas.' };
    if (orden(desde) > orden(hasta)) return { error: 'La fecha "desde" es posterior a "hasta".' };
  }
  // Solo se recorren los meses que tienen atenciones (no todos los del rango: un año mal escrito
  // como 0202 abarcaría miles de meses).
  const tramo = (anio, mes) => {
    const d1 = anio === desde.anio && mes === desde.mes ? desde.dia : 1;
    const d2 = anio === hasta.anio && mes === hasta.mes ? hasta.dia : diasDe(anio, mes);
    return { anio, mes, etiqueta: etiqueta(anio, mes, d1, d2), recs: [] };
  };
  const porMes = new Map();
  for (const r of recs) {
    const f = { anio: +r.anio, mes: +r.mes, dia: +r.dia };
    if (!(orden(f) >= orden(desde) && orden(f) <= orden(hasta))) continue;
    const k = f.anio * 12 + f.mes;
    if (!porMes.has(k)) porMes.set(k, tramo(f.anio, f.mes));
    porMes.get(k).recs.push(r);
  }
  if (!porMes.size) return { partes: [{ ...tramo(desde.anio, desde.mes), turno: porDefecto }], total: 0 };
  const partes = [];
  for (const k of [...porMes.keys()].sort((x, y) => x - y)) {
    const mes = porMes.get(k);
    for (const t of Object.keys(TURNOS)) {
      const suyos = mes.recs.filter((r) => (turnoValido(r.turno) || porDefecto) === t);
      if (suyos.length) partes.push({ ...mes, turno: t, recs: suyos.sort((x, y) => x.dia - y.dia || x.ts - y.ts) });
    }
  }
  if (new Set(partes.map((x) => x.turno)).size > 1) for (const x of partes) x.etiqueta += ` - ${TURNOS[x.turno]}`;
  return { partes, total: partes.reduce((n, p) => n + p.recs.length, 0) };
}

export function nombreArchivo(etiq, estab, ext) {
  return `HIS ${etiq}${estab ? ' - ' + estab : ''}.${ext}`;
}
