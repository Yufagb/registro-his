// Edad HIS a la fecha de la atención: años si >= 1 año, meses si >= 1 mes, días si es menor.
// Reproduce recalcEdad del Registro HIS original, pero en UTC para no depender de la zona horaria.
// Una fecha imposible (2026-02-31) devuelve null, nunca una edad.
import { fechaDeISO as parseISO } from './fecha.js';

export function edadHIS(fnacISO, fechaISO) {
  const b = parseISO(fnacISO), a = parseISO(fechaISO);
  if (!b || !a || a < b) return null;
  let y = a.getUTCFullYear() - b.getUTCFullYear();
  let m = a.getUTCMonth() - b.getUTCMonth();
  if (a.getUTCDate() < b.getUTCDate()) m--;
  if (m < 0) { y--; m += 12; }
  if (y >= 1) return { edad: y, unidad: 'A' };
  if (m >= 1) return { edad: m, unidad: 'M' };
  return { edad: Math.round((a - b) / 864e5), unidad: 'D' };
}
