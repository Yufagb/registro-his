// Escritor mínimo de PDF, sin DOM ni librerías: rectángulos, líneas y texto con las dos fuentes
// estándar Helvetica y Helvetica-Bold (mismas medidas que Arial). Origen arriba a la izquierda,
// unidades en puntos. Lo usa pdf-his.js para dibujar la hoja HIS.

// Anchos AFM (milésimas del tamaño) de los caracteres 32..126.
const W_N = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const W_B = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
// Caracteres 160..255 (Latin-1).
const L_N = [278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333,
  400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611,
  667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
  722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
  556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500];
const L_B = [278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333,
  400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611,
  722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
  722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
  556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278,
  611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556];
// Caracteres de WinAnsi entre 128 y 159: [unicode, byte, ancho normal, ancho negrita].
const EXTRA = [
  ['€', 0x80, 556, 556], ['‚', 0x82, 222, 278], ['ƒ', 0x83, 556, 556], ['„', 0x84, 333, 500],
  ['…', 0x85, 1000, 1000], ['†', 0x86, 556, 556], ['‡', 0x87, 556, 556], ['ˆ', 0x88, 333, 333],
  ['‰', 0x89, 1000, 1000], ['Š', 0x8A, 667, 667], ['‹', 0x8B, 333, 333], ['Œ', 0x8C, 1000, 1000],
  ['Ž', 0x8E, 611, 611], ['‘', 0x91, 222, 278], ['’', 0x92, 222, 278], ['“', 0x93, 333, 500],
  ['”', 0x94, 333, 500], ['•', 0x95, 350, 350], ['–', 0x96, 556, 556], ['—', 0x97, 1000, 1000],
  ['˜', 0x98, 333, 333], ['™', 0x99, 1000, 1000], ['š', 0x9A, 500, 556], ['›', 0x9B, 333, 333],
  ['œ', 0x9C, 944, 944], ['ž', 0x9E, 500, 500], ['Ÿ', 0x9F, 667, 667],
];
const A_BYTE = new Map(EXTRA.map(([c, b]) => [c, b]));
const ANCHO_EXTRA = new Map(EXTRA.map(([, b, n, g]) => [b, [n, g]]));

// Texto → un carácter por byte WinAnsi. Lo que la fuente no tiene sale como "?".
export function aWinAnsi(texto) {
  let out = '';
  for (const ch of String(texto ?? '').normalize('NFC')) { // letra + acento sueltos → una sola letra
    const c = ch.codePointAt(0);
    if (c === 9 || c === 10 || c === 13) out += ' ';
    else if ((c >= 32 && c <= 126) || (c >= 160 && c <= 255)) out += ch;
    else if (A_BYTE.has(ch)) out += String.fromCharCode(A_BYTE.get(ch));
    else out += '?';
  }
  return out;
}

function anchoByte(b, negrita) {
  if (b >= 32 && b <= 126) return (negrita ? W_B : W_N)[b - 32];
  if (b >= 160) return (negrita ? L_B : L_N)[b - 160];
  const e = ANCHO_EXTRA.get(b);
  return e ? e[negrita ? 1 : 0] : 556;
}

// Ancho en puntos de un texto a un tamaño dado.
export function anchoTexto(texto, tam, negrita) {
  const s = aWinAnsi(texto);
  let w = 0;
  for (let i = 0; i < s.length; i++) w += anchoByte(s.charCodeAt(i), negrita);
  return (w * tam) / 1000;
}

const n = (x) => { const r = Math.round(x * 100) / 100; return Object.is(r, -0) ? '0' : String(r); };
const escapar = (s) => aWinAnsi(s).replace(/[\\()]/g, (c) => '\\' + c);

async function deflate(bytes) {
  const cs = new CompressionStream('deflate');
  const w = cs.writable.getWriter();
  w.write(bytes); w.close();
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}
const aBytes = (s) => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255; return b; };

export function crearPdf() {
  const paginas = [];

  function pagina(ancho, alto) {
    const ops = ['2 J']; // extremos de línea cuadrados: las esquinas de los bordes cierran
    const Y = (y) => alto - y;
    const pg = {
      rect(x, y, w, h, gris) { ops.push(`${n(gris)} g`, `${n(x)} ${n(Y(y + h))} ${n(w)} ${n(h)} re f`); },
      linea(x1, y1, x2, y2, grosor) { ops.push(`0 G ${n(grosor)} w`, `${n(x1)} ${n(Y(y1))} m ${n(x2)} ${n(Y(y2))} l S`); },
      texto(str, x, y, { tam, negrita = false, gris = 0, rot = 0 } = {}) {
        if (str === '' || str == null) return;
        const m = rot === 90 ? '0 1 -1 0' : '1 0 0 1';
        ops.push(`BT /F${negrita ? 2 : 1} ${n(tam)} Tf ${n(gris)} g`, `${m} ${n(x)} ${n(Y(y))} Tm`, `(${escapar(str)}) Tj ET`);
      },
      recortar(x, y, w, h, fn) {
        ops.push('q', `${n(x)} ${n(Y(y + h))} ${n(w)} ${n(h)} re W n`);
        try { fn(); } finally { ops.push('Q'); }
      },
    };
    paginas.push({ ancho, alto, ops });
    return pg;
  }

  async function bytes({ comprimir = true } = {}) {
    const objs = []; // cada uno: Uint8Array con el cuerpo del objeto
    const N = paginas.length;
    const idPag = (i) => 5 + 2 * i, idCont = (i) => 6 + 2 * i;
    objs.push(aBytes('<< /Type /Catalog /Pages 2 0 R >>'));
    objs.push(aBytes(`<< /Type /Pages /Count ${N} /Kids [${paginas.map((_, i) => `${idPag(i)} 0 R`).join(' ')}] >>`));
    objs.push(aBytes('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'));
    objs.push(aBytes('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'));
    for (let i = 0; i < N; i++) {
      const p = paginas[i];
      objs.push(aBytes(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(p.ancho)} ${n(p.alto)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${idCont(i)} 0 R >>`));
      let datos = aBytes(p.ops.join('\n') + '\n');
      let filtro = '';
      if (comprimir) { datos = await deflate(datos); filtro = ' /Filter /FlateDecode'; }
      const cab = aBytes(`<< /Length ${datos.length}${filtro} >>\nstream\n`), pie = aBytes('\nendstream');
      const o = new Uint8Array(cab.length + datos.length + pie.length);
      o.set(cab); o.set(datos, cab.length); o.set(pie, cab.length + datos.length);
      objs.push(o);
    }
    const trozos = [aBytes('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')];
    let pos = trozos[0].length;
    const offs = [];
    objs.forEach((o, i) => {
      const cab = aBytes(`${i + 1} 0 obj\n`), pie = aBytes('\nendobj\n');
      offs.push(pos);
      trozos.push(cab, o, pie);
      pos += cab.length + o.length + pie.length;
    });
    const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`
      + offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')
      + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
    trozos.push(aBytes(xref));
    const out = new Uint8Array(trozos.reduce((s, t) => s + t.length, 0));
    let k = 0;
    for (const t of trozos) { out.set(t, k); k += t.length; }
    return out;
  }

  return { pagina, bytes };
}
