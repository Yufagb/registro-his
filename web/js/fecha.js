// Fechas estrictas, compartidas por edad.js, gestacion.js y padron.js.
// Una fecha vale solo si existe (nada de 31/02 que se corre a marzo) y su año está entre 1900
// y el año actual + 1.
const pad2 = (n) => String(n).padStart(2, '0');

// Año, mes (1-12) y día -> 'aaaa-mm-dd', o '' si la fecha no existe o está fuera de rango.
export function isoDe(y, m, d, hoy = new Date()) {
  if (![y, m, d].every(Number.isInteger)) return '';
  if (y < 1900 || y > hoy.getFullYear() + 1) return '';
  const f = new Date(Date.UTC(y, m - 1, d));
  // ida y vuelta: si el Date corrigió el mes o el día, la fecha no existía
  if (f.getUTCFullYear() !== y || f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d) return '';
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

// Texto 'aaaa-mm-dd' -> Date (medianoche UTC), o null si no es una fecha válida.
export function fechaDeISO(s, hoy = new Date()) {
  if (typeof s !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m || !isoDe(+m[1], +m[2], +m[3], hoy)) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
}
