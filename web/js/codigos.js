// Catálogo CIE-10 / CPMS como módulo puro (sin DOM). Portado de "catálogos" y del buscador de
// renderDx en Registro HIS.html. Los códigos son siempre texto.

// Códigos de extensión HIS que no están en cie10.js (lista SIS). [codigo, descripcion, capitado].
export const EXTRAS = [
  ['Z3491', 'SUPERVISION DE EMBARAZO NORMAL, PRIMER TRIMESTRE', 1],
  ['Z3492', 'SUPERVISION DE EMBARAZO NORMAL, SEGUNDO TRIMESTRE', 1],
  ['Z3493', 'SUPERVISION DE EMBARAZO NORMAL, TERCER TRIMESTRE', 1],
  ['Z3591', 'SUPERVISION DE EMBARAZO DE ALTO RIESGO, PRIMER TRIMESTRE', 1],
  ['Z3592', 'SUPERVISION DE EMBARAZO DE ALTO RIESGO, SEGUNDO TRIMESTRE', 1],
  ['Z3593', 'SUPERVISION DE EMBARAZO DE ALTO RIESGO, TERCER TRIMESTRE', 1],
  ['E6690', 'SOBREPESO', 1],
  ['E6691', 'OBESIDAD GRADO I', 1],
  ['E6692', 'OBESIDAD GRADO II', 1],
  ['E6693', 'OBESIDAD GRADO III', 1],
  ['U262', 'EVALUACION Y ENTREGA DE RESULTADOS DE DIAGNOSTICO', 1],
  // Manual HIS de daños no transmisibles (2025): no están en la lista SIS; van como no capitados,
  // igual que sus vecinos (N180, N189, I110...).
  ['N181', 'ENFERMEDAD RENAL CRONICA, ETAPA 1', 0],
  ['N182', 'ENFERMEDAD RENAL CRONICA, ETAPA 2', 0],
  ['N183', 'ENFERMEDAD RENAL CRONICA, ETAPA 3', 0],
  ['N184', 'ENFERMEDAD RENAL CRONICA, ETAPA 4', 0],
  ['N185', 'ENFERMEDAD RENAL CRONICA, ETAPA 5', 0],
  ['I16X', 'CRISIS HIPERTENSIVA', 0],
];

// Procedimientos que no vienen en la Regla 89 (cpms.js) y valen con cualquier diagnóstico.
// Telemedicina: lista "Códigos CPMS / procedimientos" de los apuntes de la doctora. [codigo, descripcion].
export const EXTRAS_PROC = [
  ['99499.01', 'Teleconsulta en línea (síncrona)'],
  ['99499.02', 'Teleecografía en línea'],
  ['99499.03', 'Teleconsulta fuera de línea (asíncrona)'],
  ['99499.04', 'Teleecografía + teleconsulta en línea'],
  ['99499.05', 'Teleradiografía fuera de línea'],
  ['99499.06', 'Teletomografía fuera de línea'],
  ['99499.07', 'Telemamografía fuera de línea'],
  ['99499.08', 'Teleorientación síncrona'],
  ['99499.09', 'Teleorientación asíncrona'],
  ['99499.10', 'Telemonitoreo'],
  ['99499.11', 'Teleinterconsulta síncrona'],
  ['99499.12', 'Teleinterconsulta asíncrona'],
  // Emergencias y urgencias: manual HIS del PP 0104 (2022), tabla 1.2, con el texto que sus ejemplos
  // escriben en la hoja.
  ['99285.01', 'Prioridad I'],
  ['99284.01', 'Prioridad II'],
  ['99283', 'Prioridad III (moderada severidad)'],
  ['99282', 'Prioridad III (baja severidad)'],
  ['99281', 'Prioridad IV'],
  // Heridas: códigos y nombres tal como los pasó la doctora.
  ['97597', 'Curación de herida'],
  ['15849', 'Retiro de puntos'],
  // Manual HIS de daños no transmisibles (2025): procedimientos que no trae la Regla 89.
  ['82043', 'Dosaje de albúmina en orina, microalbúmina, cuantitativa'],
  ['83036', 'Dosaje de hemoglobina glucosilada (HbA1c)'],
  ['92133', 'Tomografía de coherencia óptica (OCT)'],
  ['92225', 'Oftalmoscopia directa'],
  ['92226', 'Oftalmoscopia indirecta'],
  ['92235', 'Angiografía con fluoresceína'],
  ['92250', 'Fotografía de la retina (retinografía)'],
  ['93000', 'Electrocardiograma: toma e interpretación'],
  ['93005', 'Toma de electrocardiograma, sin interpretación ni informe'],
  ['93010', 'Solo interpretación e informe de electrocardiograma'],
  ['99214.07', 'Evaluación del pie diabético'],
  ['C0009', 'Sesión educativa'],
  ['C0010', 'Sesión demostrativa'],
  ['C0012', 'Sesión de ayuda mutua'],
];

export const norm = (s) =>
  String(s || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function crearCatalogo(cie10, regla89, extras = EXTRAS, extrasProc = EXTRAS_PROC) {
  const CODES = new Map();
  cie10.forEach(([c, d, k]) => CODES.set(c, { c, d, cap: !!k, kind: 'CIE' }));
  extras.forEach(([c, d, k]) => { if (!CODES.has(c)) CODES.set(c, { c, d, cap: !!k, kind: 'CIE' }); });
  regla89.forEach((g) => g.procs.forEach(([c, d]) => { if (!CODES.has(c)) CODES.set(c, { c, d, kind: 'CPMS' }); }));
  const LIBRES = new Set(); // procedimientos propios: no dependen del diagnóstico
  extrasProc.forEach(([c, d]) => { if (!CODES.has(c)) { CODES.set(c, { c, d, kind: 'CPMS' }); LIBRES.add(c); } });
  const SEARCH = [...CODES.values()].map((it) => ({ it, s: norm(it.c + ' ' + it.d) }));

  const forma = (it) => (it.kind === 'CPMS' ? { c: it.c, d: it.d, kind: 'CPMS' } : { c: it.c, d: it.d, kind: 'CIE', cap: it.cap });

  function grpMatch(g, code) {
    if (g.m === 'ALL') return true;
    return g.m.some(([lo, hi]) => { const k = code.slice(0, lo.length); return k >= lo && k <= hi; });
  }
  function suggestFor(cies) {
    const out = new Map();
    regla89.forEach((g) => {
      if (g.m !== 'ALL' && cies.some((c) => grpMatch(g, c))) {
        g.procs.forEach((p) => { if (!out.has(p[0])) out.set(p[0], { c: p[0], d: p[1], g: g.label }); });
      }
    });
    return [...out.values()];
  }
  const procOk = (cpms, cies) => LIBRES.has(cpms) ||
    regla89.some((g) => g.procs.some((p) => p[0] === cpms) && (g.m === 'ALL' || cies.some((c) => grpMatch(g, c))));
  // estado de un código: ok | nocap | proc | procWarn | bad
  function codeStatus(code, cies) {
    const f = CODES.get(code);
    if (!f) return 'bad';
    if (f.kind === 'CPMS') return procOk(code, cies) ? 'proc' : 'procWarn';
    return f.cap ? 'ok' : 'nocap';
  }
  function get(c) {
    const it = CODES.get(c);
    return it ? forma(it) : undefined;
  }
  // Primero los que empiezan con el texto; luego los que contienen todas las palabras.
  function buscar(q, limite = 50) {
    q = norm(q).trim();
    if (!q) return [];
    const terms = q.split(/\s+/), starts = [], other = [];
    for (const e of SEARCH) {
      if (e.it.c.startsWith(q)) starts.push(e.it);
      else if (terms.every((t) => e.s.includes(t))) other.push(e.it);
      if (starts.length + other.length > 300) break;
    }
    return starts.concat(other)
      .sort((a, b) =>
        (b.c === q) - (a.c === q) ||
        b.c.startsWith(q) - a.c.startsWith(q) ||
        a.c.length - b.c.length ||
        (b.cap ? 1 : 0) - (a.cap ? 1 : 0))
      .slice(0, limite).map(forma);
  }
  return { get, codeStatus, suggestFor, buscar };
}
