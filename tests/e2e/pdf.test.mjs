// PDF de la hoja HIS: se genera dentro de la página (donde existe DOMParser) a partir de las
// mismas hojas llenas que van al Excel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrirApp } from './ayuda.mjs';
import { xrefCorrecta } from '../ayuda/pdf.mjs';

const CFG = { anio: 2026, mes: 12, estab: 'P.S. DE PRUEBA', ups: 'MEDICINA', dniResp: '40000009', nombreResp: 'RESPONSABLE DE PRUEBA', turno: 'M', defDist: 'DISTRITO' };
const rec = (i, extra = {}) => ({
  anio: 2026, mes: 12, dia: 5, ts: i, nombre: `PRUEBA ${i}, ANA`, dni: String(40000000 + i), edad: 30, edadU: 'A', sexo: 'F',
  estab: 'C', serv: 'C', dx: [{ cod: 'J00X', desc: 'RINOFARINGITIS AGUDA', tipo: 'D', lab: [] }], ...extra,
});

// Devuelve el PDF sin comprimir como texto latin1.
async function pdfDe(page, recs) {
  return page.evaluate(async ({ recs, cfg }) => {
    const { armarHojas, partesPlantilla } = await import('./js/excel-his.js');
    const { construirPdf } = await import('./js/pdf-his.js');
    const { hojas } = armarHojas(recs, cfg);
    const bytes = await construirPdf(hojas, partesPlantilla().styles, { comprimir: false });
    return new TextDecoder('latin1').decode(bytes);
  }, { recs, cfg: CFG });
}

test('una atención da un PDF de 2 páginas A4 con el nombre, el DNI y el código', async () => {
  const { page, cerrar } = await abrirApp();
  try {
    const t = await pdfDe(page, [rec(1, { nombre: 'PRUEBA UNO, ANA' })]);
    assert.ok(t.startsWith('%PDF-1.4'));
    assert.match(t, /\/Count 2/);
    assert.equal([...t.matchAll(/\/MediaBox \[0 0 595\.28 841\.89\]/g)].length, 2);
    for (const s of ['(PRUEBA UNO, ANA) Tj', '(40000001) Tj', '(J00X) Tj', '(RINOFARINGITIS AGUDA) Tj', '(P.S. DE PRUEBA) Tj', '(MINISTERIO DE SALUD) Tj']) assert.ok(t.includes(s), s);
    xrefCorrecta(t);
  } finally { await cerrar(); }
});

test('26 bloques dan 4 páginas', async () => {
  const { page, cerrar } = await abrirApp();
  try {
    const t = await pdfDe(page, Array.from({ length: 26 }, (_, i) => rec(i + 1)));
    assert.match(t, /\/Count 4/);
    assert.ok(t.includes('(PRUEBA 26, ANA) Tj'));
    xrefCorrecta(t);
  } finally { await cerrar(); }
});

test('paréntesis, barra y caracteres raros no rompen el PDF', async () => {
  const { page, cerrar } = await abrirApp();
  try {
    const t = await pdfDe(page, [rec(1, { nombre: 'PRUEBA (DOS) \\ 😀 ÑU' })]);
    assert.ok(t.includes('(PRUEBA \\(DOS\\) \\\\ ? \xD1U) Tj'));
    xrefCorrecta(t);
  } finally { await cerrar(); }
});

test('ningún texto se sale de la página y los textos largos no se enciman', async () => {
  const { page, cerrar } = await abrirApp();
  try {
    const largo = 'APELLIDOPATERNOMUYLARGO APELLIDOMATERNOMUYLARGO, NOMBRE UNO NOMBRE DOS NOMBRE TRES NOMBRE CUATRO';
    const t = await pdfDe(page, [rec(1, { nombre: largo, dx: [{ cod: 'J00X', desc: 'DIAGNOSTICO DE PRUEBA CON UNA DESCRIPCION MUY LARGA QUE NO CABE EN UNA SOLA LINEA DE LA CASILLA DEL FORMATO', tipo: 'D', lab: ['12.5', '', ''] }] })]);
    const pos = [...t.matchAll(/ ([-\d.]+) ([-\d.]+) Tm/g)].map((m) => [+m[1], +m[2]]);
    assert.ok(pos.length > 300);
    for (const [x, y] of pos) assert.ok(x >= 0 && x <= 595.28 && y >= 0 && y <= 841.89, `texto fuera de la página: ${x}, ${y}`);
    // todo texto va dentro de un recorte (q … Q), así no puede invadir la casilla vecina
    assert.equal([...t.matchAll(/^q$/gm)].length, [...t.matchAll(/^Q$/gm)].length);
    assert.equal([...t.matchAll(/ Tj ET/g)].length >= pos.length, true);
  } finally { await cerrar(); }
});

test('un carácter de control pegado en el nombre no daña la hoja', async () => {
  const { page, cerrar } = await abrirApp();
  try {
    const t = await pdfDe(page, [rec(1, { nombre: 'PRUEBA\u000bUNO, ANA\uFFFE' })]);
    for (const s of ['(MINISTERIO DE SALUD) Tj', '(PRUEBA UNO, ANA) Tj', '(J00X) Tj']) assert.ok(t.includes(s), s);
    assert.ok([...t.matchAll(/ Tj ET/g)].length > 800, 'la hoja se dibuja entera');
  } finally { await cerrar(); }
});

test('una descripción muy larga se encoge hasta caber, no se recorta', async () => {
  const { page, cerrar } = await abrirApp();
  try {
    const desc = 'DIAGNOSTICO DE PRUEBA ' + 'MUY LARGO '.repeat(11).trim();
    assert.ok(desc.length > 125);
    const t = await pdfDe(page, [rec(1, { dx: [{ cod: 'J00X', desc, tipo: 'D', lab: [] }] })]);
    const i = t.indexOf(`(${desc}) Tj`);
    assert.ok(i > 0, 'la descripción va completa en una sola línea');
    // el texto, a su tamaño, cabe en el recorte de su celda
    const antes = t.slice(0, i);
    const tam = +antes.slice(antes.lastIndexOf('BT /F')).match(/\/F\d ([\d.]+) Tf/)[1];
    const [, cw] = antes.slice(antes.lastIndexOf('\nq\n')).match(/[-\d.]+ [-\d.]+ ([-\d.]+) [-\d.]+ re W n/);
    const ancho = await page.evaluate(async ({ desc, tam }) => (await import('./js/pdf-escritor.js')).anchoTexto(desc, tam, false), { desc, tam });
    assert.ok(ancho <= +cw + 0.01, `ancho ${ancho} en un recorte de ${cw}`);
  } finally { await cerrar(); }
});

test('una hoja que no se puede leer da error en vez de un PDF a medias', async () => {
  const { page, cerrar } = await abrirApp();
  try {
    const msg = await page.evaluate(async () => {
      const { construirPdf } = await import('./js/pdf-his.js');
      const { partesPlantilla } = await import('./js/excel-his.js');
      try { await construirPdf([{ name: 'X', area: '$A$1:$B$2', xml: '<worksheet><sheetData><row r="1"><c r="A1"><is><t>a\u000bb</t></is></c></row>' }], partesPlantilla().styles); return 'sin error'; } catch (e) { return e.message; }
    });
    assert.match(msg, /no se pudo leer/);
  } finally { await cerrar(); }
});
