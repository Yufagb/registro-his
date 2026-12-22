// EXCEL: llena la hoja HIS con el diseño de la hoja impresa.
// Movido sin cambios de lógica desde Registro HIS.html; solo cambia la entrada:
// state.cfg pasa a ser el parámetro cfg (debe traer anio y mes además de los datos generales).
// Usa los globales window.PLANTILLA y JSZip (lib/plantilla.js, lib/jszip.min.js) y DOMParser.
export const MESES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SETIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
const cap = (s) => s.charAt(0) + s.slice(1).toLowerCase();

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', RNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
const colIdx = (c) => [...c].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

// La plantilla se lee al usarla (los scripts clásicos de lib/ ya están cargados).
function plantilla() {
  const T = window.PLANTILLA, MAP = T.map;
  // LADO1: 12 pacientes · LADO2: 13 pacientes; cada paciente ocupa 4 filas (nombre + 3)
  const SIDES = MAP.sides.map((s, i) => ({ ...s, xml: T.parts['sheet' + (i + 1)] }));
  return { T, MS: T.markStyle, MAP, SIDES };
}

class Sheet {
  constructor(xml, MS) {
    this.MS = MS;
    this.doc = new DOMParser().parseFromString(xml, 'application/xml');
    this.sd = this.doc.getElementsByTagNameNS(NS, 'sheetData')[0]; this.rows = new Map();
    for (const r of this.sd.children) this.rows.set(+r.getAttribute('r'), r);
  }
  el(n) { return this.doc.createElementNS(NS, n); }
  row(n) {
    let r = this.rows.get(n); if (r) return r;
    r = this.el('row'); r.setAttribute('r', n);
    const nx = [...this.rows.keys()].filter((k) => k > n).sort((a, b) => a - b)[0];
    this.sd.insertBefore(r, nx ? this.rows.get(nx) : null); this.rows.set(n, r); return r;
  }
  cell(ref) {
    const [, col, n] = ref.match(/^([A-Z]+)(\d+)$/), row = this.row(+n);
    for (const c of row.children) if (c.getAttribute('r') === ref) return c;
    const c = this.el('c'); c.setAttribute('r', ref); const ci = colIdx(col);
    const before = [...row.children].find((x) => colIdx(x.getAttribute('r').replace(/\d+/, '')) > ci) || null;
    row.insertBefore(c, before); return c;
  }
  reset(ref) { const c = this.cell(ref); while (c.firstChild) c.removeChild(c.firstChild); c.removeAttribute('t'); return c; }
  // Los caracteres de control (p. ej. el salto de línea que pega Word) no son válidos en XML: dañarían la hoja entera.
  tEl(text) { const t = this.el('t'); t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve'); t.textContent = String(text).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, ' '); return t; }
  str(ref, v) {
    if (v === undefined || v === null || v === '') return;
    const s = String(v);
    /* enteros cortos (día, edad, financiador) van como número; decimales como texto para no redondear */
    if (/^\d{1,3}$/.test(s) && !/^0\d/.test(s)) { const c = this.reset(ref), x = this.el('v'); x.textContent = s; c.appendChild(x); return; }
    const c = this.reset(ref); c.setAttribute('t', 'inlineStr'); const is = this.el('is'); is.appendChild(this.tEl(s)); c.appendChild(is);
  }
  rich(ref, runs) {
    const c = this.reset(ref); c.setAttribute('t', 'inlineStr'); const is = this.el('is');
    runs.forEach((r) => {
      const re = this.el('r'), pr = this.el('rPr');
      const f = this.el('rFont'); f.setAttribute('val', 'Arial'); pr.appendChild(f);
      if (r.b) pr.appendChild(this.el('b'));
      const sz = this.el('sz'); sz.setAttribute('val', r.sz || 9); pr.appendChild(sz);
      re.appendChild(pr); re.appendChild(this.tEl(r.t)); is.appendChild(re);
    });
    c.appendChild(is);
  }
  mark(ref) { const c = this.cell(ref), s = c.getAttribute('s') || '0'; if (this.MS[s] !== undefined) c.setAttribute('s', this.MS[s]); }
  style(ref, s) { this.cell(ref).setAttribute('s', s); }
  xml() { const s = new XMLSerializer().serializeToString(this.doc); return s.startsWith('<?xml') ? s : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + s; }
}
// Un valor de laboratorio con un marcador {…} sin completar nunca va al formato oficial: celda vacía.
export const labParaExcel = (v) => (/\{[^}]*\}/.test(String(v ?? '')) ? '' : v);
const fd = (s) => { if (!s) return '___/___/___'; const [y, m, d] = s.split('-'); return `${d}/${m}/${y.slice(2)}`; };

function fillHeader(sh, side, cfg, MAP) {
  const c = cfg, h = side.hdr;
  sh.str('B' + h, String(c.anio).slice(-2)); sh.str('C' + h, cap(MESES[c.mes - 1])); sh.str('D' + h, c.estab);
  sh.str('I' + h, c.ups); sh.str('O' + h, c.dniResp); sh.str('P' + h, c.nombreResp);
  if (side.name === 'LADO1') {
    if (c.imprimirSello) sh.rich(MAP.sello, [c.sello1, c.sello2, c.sello3].filter(Boolean).map((t, i, arr) => ({ t: t + (i < arr.length - 1 ? '\n' : ''), sz: i ? 8 : 9, b: true })));
    if (MAP.turno[c.turno]) sh.mark(MAP.turno[c.turno]);
  }
}
function fillBlock(sh, N, b, cfg) {
  const a = N + 1, bb = N + 2, c = N + 3;
  if (!b) { sh.str('E' + a, cfg.defDist); return; } // como en la hoja impresa: el distrito ya viene puesto
  sh.rich('B' + N, [{ t: 'NOMBRES Y APELLIDOS PACIENTE:  ', sz: 6, b: true }, { t: (b.nombre || '') + (b.cont ? '   (continuación)' : ''), sz: 10, b: true }]);
  sh.str('B' + a, b.dia); sh.str('C' + a, b.dni);
  if (!b.cont) {
    sh.str('M' + N, `FECHA NACIMIENTO: ${fd(b.fnac)}      FECHA ÚLTIMO RESULTADO DE Hb: ${fd(b.fhb)}`);
    sh.str('P' + N, 'FECHA DE ÚLTIMA REGLA: ' + fd(b.fur));
    sh.str('C' + bb, b.hc); sh.str('C' + c, b.ff);
    sh.str('D' + a, b.fin); sh.str('D' + c, b.etnia); sh.str('E' + a, b.dist); sh.str('E' + c, b.cp);
    sh.str('F' + a, b.edad);
    const row = { A: a, M: bb, D: c, N: a, C: bb, R: c };
    if (b.edad !== '' && b.edad != null && b.edadU) sh.mark('G' + row[b.edadU]);
    if (b.sexo) sh.mark('H' + (b.sexo === 'M' ? a : c));
    sh.str('J' + a, b.pc); sh.str('J' + c, b.pab);
    sh.str('L' + a, b.peso); sh.str('L' + bb, b.talla); sh.str('L' + c, b.hb);
    if (b.estab) sh.mark('M' + row[b.estab]); if (b.serv) sh.mark('N' + row[b.serv]);
  } else sh.str('E' + a, b.dist || cfg.defDist);
  [a, bb, c].forEach((r, i) => {
    const x = b.dx[i]; if (!x) return;
    sh.str('O' + r, x.desc);
    if (x.tipo) sh.mark(({ P: 'P', D: 'Q', R: 'R' })[x.tipo] + r);
    (x.lab || []).forEach((v, j) => sh.str('STU'[j] + r, labParaExcel(v)));
    sh.str('V' + r, x.cod);
  });
}
export function toBlocks(recs) {
  const out = [];
  recs.forEach((r) => {
    const dx = r.dx.filter((d) => d.cod || d.desc);
    for (let i = 0; i < Math.max(1, dx.length); i += 3) out.push(i === 0 ? { ...r, dx: dx.slice(0, 3) } : { cont: true, nombre: r.nombre, dia: r.dia, dni: r.dni, dx: dx.slice(i, i + 3) });
  });
  return out;
}
// Las hojas ya llenas, en el orden en que van al libro: de aquí salen tanto el Excel como el PDF.
// atenciones: registros ya ordenados. cfg: datos generales + {anio, mes}.
// Devuelve { hojas: [{ name, area, xml }], forms }.
export function armarHojas(recs, cfg) {
  const { MS, MAP, SIDES } = plantilla();
  const blocks = toBlocks(recs), forms = [], hojas = [];
  for (let i = 0; i < Math.max(1, blocks.length); i += 25) forms.push(blocks.slice(i, i + 25));
  forms.forEach((fb, fi) => {
    SIDES.forEach((side, k) => {
      const src = hojas.length ? side.xml.replace(/ tabSelected="1"/g, '') : side.xml;
      const sh = new Sheet(src, MS); fillHeader(sh, side, cfg, MAP);
      const mine = fb.slice(k ? 12 : 0, k ? 25 : 12);
      for (let i = 0; i < side.n; i++) fillBlock(sh, side.first + 4 * i, mine[i], cfg);
      hojas.push({ name: forms.length > 1 ? `${side.name} (${fi + 1})` : side.name, area: side.area, xml: sh.xml() });
    });
  });
  return { hojas, forms: forms.length };
}
// Estilos y tema de la plantilla (texto XML): el PDF los necesita para dibujar igual que el Excel.
export function partesPlantilla() {
  const { T } = plantilla();
  return { styles: T.parts.styles, theme: T.parts.theme };
}
export async function buildXlsx(recs, cfg) {
  const { hojas, forms } = armarHojas(recs, cfg);
  return { blob: await empaquetarXlsx(hojas), forms };
}
export async function empaquetarXlsx(names) {
  const { T } = plantilla();
  const zip = new JSZip();
  const z = { file: (n, d, o) => zip.file(n, d, { createFolders: false, ...o }) };
  names.forEach((h, i) => z.file(`xl/worksheets/sheet${i + 1}.xml`, h.xml));
  const N = names.length, X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  z.file('xl/workbook.xml', `${X}<workbook xmlns="${NS}" xmlns:r="${RNS}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${names.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><definedNames>${names.map((s, i) => `<definedName name="_xlnm.Print_Area" localSheetId="${i}">'${s.name}'!${s.area}</definedName>`).join('')}</definedNames><calcPr calcId="191029"/></workbook>`);
  z.file('xl/_rels/workbook.xml.rels', `${X}<Relationships xmlns="${PKG}">${names.map((s, i) => `<Relationship Id="rId${i + 1}" Type="${RNS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${N + 1}" Type="${RNS}/styles" Target="styles.xml"/><Relationship Id="rId${N + 2}" Type="${RNS}/theme" Target="theme/theme1.xml"/></Relationships>`);
  const OV = (p, t) => `<Override PartName="${p}" ContentType="application/vnd.openxmlformats-officedocument.${t}"/>`;
  z.file('[Content_Types].xml', `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${OV('/xl/workbook.xml', 'spreadsheetml.sheet.main+xml')}${names.map((s, i) => OV(`/xl/worksheets/sheet${i + 1}.xml`, 'spreadsheetml.worksheet+xml')).join('')}${OV('/xl/styles.xml', 'spreadsheetml.styles+xml')}${OV('/xl/theme/theme1.xml', 'theme+xml')}</Types>`);
  z.file('_rels/.rels', `${X}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${RNS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  z.file('xl/styles.xml', T.parts.styles); z.file('xl/theme/theme1.xml', T.parts.theme);
  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', compression: 'DEFLATE' });
}
