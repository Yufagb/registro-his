// Calculadora de dosis pediátrica pura. Reproduce docs/referencia/dosis_calc_referencia.py.
// Devuelve números sin redondear; el redondeo es cosa de la interfaz.
export function calcularDosis(med, { kg, meses, indicacion } = {}) {
  const avisos = [];
  const vacio = { mg: [0, 0], ml: null, tomasDia: 0, volumenTotal: null, envases: null, ampollasPorDosis: null, avisos };
  const fin = (estado, motivo) => ({ ...vacio, estado, motivo });

  if (!Number.isFinite(kg) || kg < 0.5 || kg > 100) return fin('peso_invalido', 'Peso fuera de rango (0.5 a 100 kg)');
  if (!Number.isFinite(meses) || meses < 0) return fin('edad_invalida', 'Falta la edad del paciente');
  if (med.edad_min_meses && meses < med.edad_min_meses) return fin('no_usar', `NO USAR: menor de ${med.edad_min_meses} meses`);
  if (med.peso_min_kg && kg < med.peso_min_kg) return fin('no_usar', `NO USAR: menos de ${med.peso_min_kg} kg`);

  let dmin = med.dosis_min, dmax = med.dosis_max;
  if (med.indicaciones && indicacion) {
    if (med.indicaciones[indicacion] != null) dmin = dmax = med.indicaciones[indicacion];
    else avisos.push(`indicación desconocida: ${indicacion}`);
  }
  if (dmin == null) return fin('fija', 'DOSIS FIJA por edad (ver nota)');

  const tomas = 24 / med.intervalo_h;
  const mgDe = (dk) => (med.unidad === 'kg_dosis' ? dk * kg : (dk * kg) / tomas);
  let lo = mgDe(dmin), hi = mgDe(dmax);

  const topes = [med.max_toma_mg, med.max_dia_mg && med.max_dia_mg / tomas].filter(Boolean);
  for (const [a, b, c] of med.topes_edad || []) if (a <= meses && meses <= b) topes.push(c);
  const tope = topes.length ? Math.min(...topes) : null;
  if (tope && hi > tope) {
    avisos.push(`tope ${Number(tope.toPrecision(6))} mg/toma`);
    lo = Math.min(lo, tope);
    hi = Math.min(hi, tope);
  }
  if (med.min_toma_mg && lo < med.min_toma_mg) {
    avisos.push(`mínimo ${med.min_toma_mg} mg`);
    lo = Math.max(lo, med.min_toma_mg);
    hi = Math.max(hi, lo);
  }
  const mid = (lo + hi) / 2;
  if (!med.ml_pres) return { ...vacio, estado: 'sin_ml', mg: [lo, hi], tomasDia: tomas };

  const ml = (m) => (m * med.ml_pres) / med.mg_pres;
  const res = { estado: 'ok', mg: [lo, hi], ml: [ml(lo), ml(hi)], tomasDia: tomas, volumenTotal: null, envases: null, ampollasPorDosis: null, avisos };
  if (med.dias) {
    if (med.inyectable) {
      const amp = Math.ceil(ml(mid) / med.frasco_ml);
      res.ampollasPorDosis = amp;
      res.envases = amp * tomas * med.dias;
      if (amp > 2) avisos.push('usar presentación más concentrada');
      if (ml(lo) < 0.1) avisos.push('volumen <0.1 mL: diluir');
    } else if (med.frasco_ml) {
      const vol = ml(mid) * tomas * med.dias;
      res.volumenTotal = vol;
      res.envases = Math.ceil(vol / med.frasco_ml);
    }
  }
  return res;
}

// SHA-256 hex de la tabla, para detectar cambios de versión.
export async function hashTabla(meds) {
  const buf = new TextEncoder().encode(JSON.stringify(meds));
  const h = await globalThis.crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
