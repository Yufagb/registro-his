// PDF de la hoja HIS: dibuja las MISMAS hojas ya llenas que van al Excel (armarHojas en
// excel-his.js), leyendo de su XML y de los estilos de la plantilla anchos, altos, celdas
// combinadas, bordes, rellenos y texto. Así el PDF no puede decir algo distinto al Excel.
// Usa DOMParser (navegador). No toca la pantalla.
import { crearPdf, anchoTexto } from './pdf-escritor.js';

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const A4 = { ancho: 595.28, alto: 841.89 };
// Ancho de columna de Excel (en caracteres) → puntos. Al imprimir, Excel mide el carácter con el
// ancho real del dígito de Calibri 11 (0.5068 em = 5.575 pt), no con los 7 px de la pantalla.
const PT_POR_CARACTER = 5.575;
const ALTO_FILA = 15;
const GROSOR = { thin: 0.5, medium: 1.25, thick: 2, hair: 0.25 };
const RELLENO_INTERIOR = 1.5; // margen entre el borde de la celda y el texto, en puntos
const INTERLINEA = 1.3; // medido sobre la hoja impresa por Excel
const TAM_MINIMO = 1; // como Excel: el texto que se encoge sigue encogiéndose hasta caber, no se recorta

const hijos = (el, nombre) => (el ? [...el.children].filter((c) => c.localName === nombre) : []);
const hijo = (el, nombre) => hijos(el, nombre)[0];
const colIdx = (c) => [...c].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const partirRef = (ref) => { const m = ref.replace(/\$/g, '').match(/^([A-Z]+)(\d+)$/); return { c: colIdx(m[1]), r: +m[2] }; };
// Un XML dañado se lee a medias sin avisar: mejor ningún PDF que una hoja incompleta.
function leerXml(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('La hoja no se pudo leer.');
  return doc;
}
const partirRango = (rango) => { const [a, b] = rango.split(':'); const p = partirRef(a), q = partirRef(b || a); return { c1: p.c, r1: p.r, c2: q.c, r2: q.r }; };

// "00D9D9D9" / "FF000000" → gris 0 (negro) … 1 (blanco). Sin color conocido: negro.
function gris(colorEl) {
  const rgb = colorEl && colorEl.getAttribute('rgb');
  if (!rgb) return 0;
  const h = rgb.slice(-6);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function leerFuente(el) {
  const sz = hijo(el, 'sz'), b = hijo(el, 'b');
  return {
    tam: sz ? +sz.getAttribute('val') : 11,
    negrita: !!b && b.getAttribute('val') !== '0',
    gris: gris(hijo(el, 'color')),
  };
}

export function leerEstilos(stylesXml) {
  const doc = leerXml(stylesXml);
  const raiz = doc.documentElement;
  const fuentes = hijos(hijo(raiz, 'fonts'), 'font').map(leerFuente);
  const rellenos = hijos(hijo(raiz, 'fills'), 'fill').map((f) => {
    const p = hijo(f, 'patternFill');
    return p && p.getAttribute('patternType') === 'solid' ? gris(hijo(p, 'fgColor')) : null;
  });
  const bordes = hijos(hijo(raiz, 'borders'), 'border').map((b) => {
    const lado = (n) => { const e = hijo(b, n); return (e && GROSOR[e.getAttribute('style')]) || 0; };
    return { l: lado('left'), r: lado('right'), t: lado('top'), b: lado('bottom') };
  });
  return hijos(hijo(raiz, 'cellXfs'), 'xf').map((xf) => {
    const a = hijo(xf, 'alignment');
    const at = (n) => (a ? a.getAttribute(n) : null);
    return {
      fuente: fuentes[+xf.getAttribute('fontId')] || { tam: 11, negrita: false, gris: 0 },
      relleno: rellenos[+xf.getAttribute('fillId')] ?? null,
      borde: bordes[+xf.getAttribute('borderId')] || { l: 0, r: 0, t: 0, b: 0 },
      h: at('horizontal') || 'general',
      v: at('vertical') || 'bottom',
      wrap: at('wrapText') === '1',
      shrink: at('shrinkToFit') === '1',
      rot: +(at('textRotation') || 0) === 90 ? 90 : 0,
    };
  });
}

// Texto de una celda como tramos [{ t, tam?, negrita? }] y si es número.
function leerContenido(c) {
  const is = hijo(c, 'is');
  if (is) {
    const rs = hijos(is, 'r');
    if (rs.length) {
      return {
        numero: false,
        tramos: rs.map((r) => {
          const pr = hijo(r, 'rPr'), sz = pr && hijo(pr, 'sz'), b = pr && hijo(pr, 'b');
          return { t: (hijo(r, 't') || {}).textContent || '', tam: sz ? +sz.getAttribute('val') : undefined, negrita: pr ? (!!b && b.getAttribute('val') !== '0') : undefined };
        }),
      };
    }
    return { numero: false, tramos: [{ t: (hijo(is, 't') || {}).textContent || '' }] };
  }
  const v = hijo(c, 'v');
  if (v && v.textContent !== '') return { numero: c.getAttribute('t') !== 'str', tramos: [{ t: v.textContent }] };
  return null;
}

export function leerHoja(xml, area) {
  const doc = leerXml(xml);
  const raiz = doc.documentElement;
  const A = partirRango(area);
  const anchoCol = new Map();
  hijos(hijo(raiz, 'cols'), 'col').forEach((c) => {
    for (let i = +c.getAttribute('min'); i <= +c.getAttribute('max'); i++) anchoCol.set(i, +c.getAttribute('width'));
  });
  const altoFila = new Map(), celdas = new Map();
  hijos(hijo(raiz, 'sheetData'), 'row').forEach((row) => {
    const r = +row.getAttribute('r');
    if (row.getAttribute('ht')) altoFila.set(r, +row.getAttribute('ht'));
    hijos(row, 'c').forEach((c) => {
      const p = partirRef(c.getAttribute('r'));
      celdas.set(p.r + ':' + p.c, { r: p.r, c: p.c, s: +(c.getAttribute('s') || 0), contenido: leerContenido(c) });
    });
  });
  const combinadas = hijos(hijo(raiz, 'mergeCells'), 'mergeCell').map((m) => partirRango(m.getAttribute('ref')));
  const pm = hijo(raiz, 'pageMargins');
  const margen = (n, def) => (pm && pm.getAttribute(n) ? +pm.getAttribute(n) : def) * 72;
  return {
    A, celdas, combinadas,
    x: (() => { const xs = [0]; for (let c = A.c1; c <= A.c2; c++) xs.push(xs[xs.length - 1] + (anchoCol.get(c) ?? 8.43) * PT_POR_CARACTER); return xs; })(),
    y: (() => { const ys = [0]; for (let r = A.r1; r <= A.r2; r++) ys.push(ys[ys.length - 1] + (altoFila.get(r) ?? ALTO_FILA)); return ys; })(),
    margen: { l: margen('left', 0.7), r: margen('right', 0.7), t: margen('top', 0.75), b: margen('bottom', 0.75) },
  };
}

// Parte los tramos en líneas. Con ajuste, corta por palabras al ancho dado (y por letras si una
// palabra sola no cabe). Devuelve [{ segs: [{ t, tam, negrita }], ancho, tam }].
// holgura: cuánto puede pasarse una palabra sola antes de cortarla (el margen interior de la celda).
function enLineas(tramos, anchoMax, ajustar, holgura = 0) {
  const lineas = [];
  let segs = [], ancho = 0;
  const cerrar = () => {
    while (segs.length && /^ +$/.test(segs[segs.length - 1].t)) ancho -= segs.pop().w;
    const juntos = []; // tramos seguidos con la misma letra se escriben de una vez
    for (const s of segs) {
      const u = juntos[juntos.length - 1];
      if (u && u.tam === s.tam && u.negrita === s.negrita) { u.t += s.t; u.w += s.w; } else juntos.push({ ...s });
    }
    lineas.push({ segs: juntos, ancho, tam: Math.max(0, ...juntos.map((s) => s.tam)) });
    segs = []; ancho = 0;
  };
  const poner = (t, tr) => { const w = anchoTexto(t, tr.tam, tr.negrita); segs.push({ t, tam: tr.tam, negrita: tr.negrita, w }); ancho += w; };
  for (const tr of tramos) {
    for (const pieza of tr.t.split(/(\n| +)/)) {
      if (pieza === '') continue;
      if (pieza === '\n') { cerrar(); continue; }
      const espacio = pieza[0] === ' ';
      const w = anchoTexto(pieza, tr.tam, tr.negrita);
      if (!ajustar || ancho + w <= anchoMax) { if (!(espacio && ajustar && !segs.length && lineas.length)) poner(pieza, tr); continue; }
      if (espacio) { cerrar(); continue; }
      if (segs.length) cerrar();
      if (w <= anchoMax + holgura) { poner(pieza, tr); continue; }
      let resto = pieza; // palabra más ancha que la celda: se corta por letras
      while (resto) {
        let k = 1;
        while (k < resto.length && anchoTexto(resto.slice(0, k + 1), tr.tam, tr.negrita) <= anchoMax) k++;
        poner(resto.slice(0, k), tr);
        resto = resto.slice(k);
        if (resto) cerrar();
      }
    }
  }
  cerrar();
  lineas.forEach((l) => { if (!l.tam) l.tam = Math.max(...tramos.map((t) => t.tam)); });
  return lineas;
}

function dibujarHoja(pg, hoja, estilos) {
  const { A, celdas, combinadas, x: X, y: Y, margen } = hoja;
  const anchoUtil = A4.ancho - margen.l - margen.r, altoUtil = A4.alto - margen.t - margen.b;
  const W = X[X.length - 1], H = Y[Y.length - 1];
  const k = Math.min(1, anchoUtil / W, altoUtil / H);
  const x0 = margen.l + (anchoUtil - W * k) / 2, y0 = margen.t;
  const px = (c) => x0 + X[c - A.c1] * k, py = (r) => y0 + Y[r - A.r1] * k; // borde izquierdo / superior
  const dentro = (r, c) => r >= A.r1 && r <= A.r2 && c >= A.c1 && c <= A.c2;
  const estilo = (cel) => estilos[cel.s] || estilos[0];

  const deCombinada = new Map();
  combinadas.forEach((m) => { for (let r = m.r1; r <= m.r2; r++) for (let c = m.c1; c <= m.c2; c++) deCombinada.set(r + ':' + c, m); });

  // 1) rellenos
  // (una celda combinada se pinta entera con el relleno de su primera celda)
  for (const cel of celdas.values()) {
    if (!dentro(cel.r, cel.c)) continue;
    const m = deCombinada.get(cel.r + ':' + cel.c);
    if (m && (m.r1 !== cel.r || m.c1 !== cel.c)) continue;
    const f = estilo(cel).relleno;
    if (f === null || f >= 0.999) continue;
    const c2 = m ? Math.min(m.c2, A.c2) : cel.c, r2 = m ? Math.min(m.r2, A.r2) : cel.r;
    pg.rect(px(cel.c), py(cel.r), px(c2 + 1) - px(cel.c), py(r2 + 1) - py(cel.r), f);
  }

  // 2) bordes: primero los delgados, encima los gruesos. Dentro de una celda combinada no hay líneas.
  const lineas = [];
  for (const cel of celdas.values()) {
    if (!dentro(cel.r, cel.c)) continue;
    const b = estilo(cel).borde, m = deCombinada.get(cel.r + ':' + cel.c);
    const xa = px(cel.c), xb = px(cel.c + 1), ya = py(cel.r), yb = py(cel.r + 1);
    if (b.t && (!m || cel.r === m.r1)) lineas.push([xa, ya, xb, ya, b.t]);
    if (b.b && (!m || cel.r === m.r2)) lineas.push([xa, yb, xb, yb, b.b]);
    if (b.l && (!m || cel.c === m.c1)) lineas.push([xa, ya, xa, yb, b.l]);
    if (b.r && (!m || cel.c === m.c2)) lineas.push([xb, ya, xb, yb, b.r]);
  }
  lineas.sort((a, b) => a[4] - b[4]).forEach(([a, b, c, d, g]) => pg.linea(a, b, c, d, g * k));

  // 3) texto
  const vacia = (r, c) => { const o = celdas.get(r + ':' + c); return dentro(r, c) && !(o && o.contenido) && !deCombinada.has(r + ':' + c); };
  for (const cel of celdas.values()) {
    if (!cel.contenido || !dentro(cel.r, cel.c)) continue;
    const m = deCombinada.get(cel.r + ':' + cel.c);
    if (m && (m.r1 !== cel.r || m.c1 !== cel.c)) continue; // solo cuenta la primera celda
    const e = estilo(cel);
    const caja = m ? { c1: m.c1, c2: Math.min(m.c2, A.c2), r1: m.r1, r2: Math.min(m.r2, A.r2) } : { c1: cel.c, c2: cel.c, r1: cel.r, r2: cel.r };
    const x = px(caja.c1), y = py(caja.r1), w = px(caja.c2 + 1) - x, h = py(caja.r2 + 1) - y;
    const pad = RELLENO_INTERIOR * k;
    let tramos = cel.contenido.tramos
      .map((t) => ({ t: t.t, tam: (t.tam ?? e.fuente.tam) * k, negrita: t.negrita ?? e.fuente.negrita }))
      .filter((t) => t.t !== '');
    if (!tramos.length) continue;
    const largo = (e.rot ? h : w) - 2 * pad; // espacio a lo largo del texto
    let lineas2 = enLineas(tramos, largo, e.wrap, 2 * pad);
    if (e.shrink && !e.wrap) {
      const ancho = Math.max(...lineas2.map((l) => l.ancho));
      if (ancho > largo && ancho > 0) {
        const f = Math.max(largo / ancho, (TAM_MINIMO * k) / Math.max(...tramos.map((t) => t.tam)));
        tramos = tramos.map((t) => ({ ...t, tam: t.tam * f }));
        lineas2 = enLineas(tramos, largo, false);
      }
    }
    const altoLinea = (l) => l.tam * INTERLINEA;
    const total = lineas2.reduce((s, l) => s + altoLinea(l), 0);
    const h0 = e.h === 'general' ? (cel.contenido.numero ? 'right' : 'left') : e.h;

    // recorte: la celda; el texto sin ajuste sigue sobre las celdas vacías vecinas, como en Excel
    let cx = x, cw = w;
    if (!e.wrap && !e.shrink && !e.rot && !m) {
      let c = caja.c2 + 1;
      if (h0 !== 'right') { while (vacia(cel.r, c)) c++; cw = px(c) - cx; }
      if (h0 !== 'left') { let ci = caja.c1 - 1; while (vacia(cel.r, ci)) ci--; cw += cx - px(ci + 1); cx = px(ci + 1); }
    }
    pg.recortar(cx, y, cw, h, () => {
      if (!e.rot) {
        let top = e.v === 'top' ? y + pad : e.v === 'center' ? y + (h - total) / 2 : y + h - pad - total;
        for (const l of lineas2) {
          const base = top + altoLinea(l) / 2 + l.tam * 0.36;
          let tx = h0 === 'center' ? x + (w - l.ancho) / 2 : h0 === 'right' ? x + w - pad - l.ancho : x + pad;
          for (const s of l.segs) { pg.texto(s.t, tx, base, { tam: s.tam, negrita: s.negrita, gris: e.fuente.gris }); tx += s.w; }
          top += altoLinea(l);
        }
      } else {
        // girado 90°: se lee de abajo hacia arriba; las líneas se apilan de izquierda a derecha
        let izq = x + (w - total) / 2;
        for (const l of lineas2) {
          const base = izq + altoLinea(l) / 2 + l.tam * 0.36;
          let ty = e.v === 'top' ? y + pad + l.ancho : e.v === 'bottom' ? y + h - pad : y + (h + l.ancho) / 2;
          for (const s of l.segs) { pg.texto(s.t, base, ty, { tam: s.tam, negrita: s.negrita, gris: e.fuente.gris, rot: 90 }); ty -= s.w; }
          izq += altoLinea(l);
        }
      }
    });
  }
}

// hojas: [{ name, area, xml }] como las devuelve armarHojas. Una página A4 por hoja.
export async function construirPdf(hojas, stylesXml, { comprimir = true } = {}) {
  const estilos = leerEstilos(stylesXml);
  const pdf = crearPdf();
  for (const h of hojas) dibujarHoja(pdf.pagina(A4.ancho, A4.alto), leerHoja(h.xml, h.area), estilos);
  return pdf.bytes({ comprimir });
}
