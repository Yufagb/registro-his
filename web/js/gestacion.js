// Edad gestacional por FUR. Trimestre 1: < 14+0; 2: 14+0 a < 28+0; 3: >= 28+0.
// Códigos: normal Z349{t}, con riesgo Z359{t}. Más de 42+0 semanas es fuera de rango.
// Una fecha imposible (2026-02-31) devuelve null, nunca semanas.
import { fechaDeISO as parseISO } from './fecha.js';

const DIA = 864e5;

export function edadGestacional(furISO, fechaISO) {
  const fur = parseISO(furISO), fecha = parseISO(fechaISO);
  if (!fur || !fecha) return null;
  const dias = Math.round((fecha - fur) / DIA);
  if (dias < 0) return { error: 'fur_futura' };
  if (dias > 42 * 7) return { error: 'fuera_de_rango' };
  const semanas = Math.floor(dias / 7);
  const trimestre = semanas < 14 ? 1 : semanas < 28 ? 2 : 3;
  return {
    semanas,
    dias: dias % 7,
    trimestre,
    codigos: { normal: `Z349${trimestre}`, riesgo: `Z359${trimestre}` },
    fpp: new Date(fur.getTime() + 280 * DIA).toISOString().slice(0, 10),
  };
}
