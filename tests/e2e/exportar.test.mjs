// Ventana "Exportar": un día, un mes o un rango, en PDF, Excel o ambos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { abrirApp, esperarApp, guardarAtencion, exportar } from './ayuda.mjs';
import { MESES } from '../../web/js/excel-his.js';
import { xrefCorrecta } from '../ayuda/pdf.mjs';

const XLSX = createRequire(import.meta.url)('xlsx');
const ANA = { nombre: 'Prueba Uno, Ana', dni: '11111111', cod: 'J00X' };
const pad = (n) => String(n).padStart(2, '0');
const hoy = new Date();
const HOY = `${pad(hoy.getDate())}-${pad(hoy.getMonth() + 1)}-${hoy.getFullYear()}`;
const nombres = (ds) => ds.map((d) => d.suggestedFilename());
const textosXlsx = async (descarga) => {
  const wb = XLSX.read(await readFile(await descarga.path()));
  return wb.SheetNames.flatMap((n) => Object.entries(wb.Sheets[n]).filter(([k]) => !k.startsWith('!')).map(([, c]) => String(c.v ?? '')));
};

// Copia la atención de hoy a otras fechas (datos inventados) y recarga la app.
async function copiarA(page, fechas) {
  await page.evaluate(async (fechas) => {
    const [x] = await window.HIS.store.atenciones.todas();
    let i = 0;
    for (const [anio, mes, dia, nombre] of fechas) await window.HIS.store.atenciones.guardar({ ...x, id: 'copia-' + (++i), anio, mes, dia, nombre, ts: x.ts + i });
  }, fechas);
  await page.reload();
  await esperarApp(page);
}

test('los botones viejos de Excel ya no existen y hay un solo botón Exportar', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    assert.equal(await page.locator('#btnExcelDia, #btnExcelMes').count(), 0);
    assert.equal((await page.textContent('#btnExportar')).trim(), 'Exportar');
  } finally { await app.cerrar(); }
});

test('un día en Excel: nombre con la fecha y el paciente dentro', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await guardarAtencion(page, ANA);
    const ds = await exportar(page, { excel: true, pdf: false });
    assert.deepEqual(nombres(ds), [`HIS ${HOY}.xlsx`]);
    const t = await textosXlsx(ds[0]);
    assert.ok(t.some((v) => v.includes('Prueba Uno, Ana')) && t.includes('J00X'));
    assert.equal(await page.locator('#expDlg[open]').count(), 0, 'la ventana se cierra');
    assert.match(await page.textContent('#toast'), /Listo: 1 archivo en Descargas/);
  } finally { await app.cerrar(); }
});

test('un día en PDF: un PDF válido de dos páginas con el paciente', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await guardarAtencion(page, ANA);
    const ds = await exportar(page, { excel: false, pdf: true });
    assert.deepEqual(nombres(ds), [`HIS ${HOY}.pdf`]);
    const t = new TextDecoder('latin1').decode(await readFile(await ds[0].path()));
    assert.ok(t.startsWith('%PDF-1.4'));
    assert.match(t, /\/Count 2/);
    assert.ok(t.includes('/FlateDecode'), 'el PDF que baja va comprimido');
    xrefCorrecta(t);
  } finally { await app.cerrar(); }
});

test('ambos: baja el Excel y el PDF con el mismo nombre', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await guardarAtencion(page, ANA);
    const ds = await exportar(page, { excel: true, pdf: true });
    assert.deepEqual(nombres(ds), [`HIS ${HOY}.xlsx`, `HIS ${HOY}.pdf`]);
    assert.match(await page.textContent('#toast'), /Listo: 2 archivos/);
  } finally { await app.cerrar(); }
});

test('un mes: el archivo lleva el nombre del mes y todas sus atenciones', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await guardarAtencion(page, ANA);
    await copiarA(page, [[2026, 3, 2, 'Prueba Dos, Luis'], [2026, 3, 28, 'Prueba Tres, Eva'], [2026, 4, 1, 'Prueba Cuatro, Ada']]);
    const ds = await exportar(page, { modo: 'mes', mes: '2026-03' });
    assert.deepEqual(nombres(ds), ['HIS MARZO 2026.xlsx']);
    const t = (await textosXlsx(ds[0])).join('\n');
    assert.ok(t.includes('Prueba Dos, Luis') && t.includes('Prueba Tres, Eva'));
    assert.ok(!t.includes('Prueba Cuatro, Ada') && !t.includes('Prueba Uno, Ana'));
    assert.ok(t.includes('Marzo'), 'la cabecera lleva el mes exportado, no el que se está viendo');
  } finally { await app.cerrar(); }
});

test('un rango entre dos meses: un archivo por mes y por formato', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await guardarAtencion(page, ANA);
    await copiarA(page, [[2026, 3, 25, 'Prueba Dos, Luis'], [2026, 4, 5, 'Prueba Tres, Eva'], [2026, 4, 20, 'Prueba Cuatro, Ada']]);
    await page.click('#btnExportar');
    await page.fill('#expDesde', '2026-03-20');
    await page.fill('#expHasta', '2026-04-10');
    assert.match(await page.textContent('#expCuenta'), /Se exportarán 2 atenciones\. Sale un archivo por cada mes \(2 meses\)\./);
    await page.click('#expDlg [data-close]');
    const ds = await exportar(page, { modo: 'rango', desde: '2026-03-20', hasta: '2026-04-10', excel: true, pdf: true, esperadas: 4 });
    assert.deepEqual(nombres(ds), [
      'HIS 20-03-2026 a 31-03-2026.xlsx', 'HIS 20-03-2026 a 31-03-2026.pdf',
      'HIS 01-04-2026 a 10-04-2026.xlsx', 'HIS 01-04-2026 a 10-04-2026.pdf',
    ]);
    const abril = (await textosXlsx(ds[2])).join('\n');
    assert.ok(abril.includes('Prueba Tres, Eva') && !abril.includes('Prueba Cuatro, Ada') && !abril.includes('Prueba Dos, Luis'));
  } finally { await app.cerrar(); }
});

test('rango al revés o ningún formato: avisa y no baja nada', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await guardarAtencion(page, ANA);
    let ds = await exportar(page, { modo: 'rango', desde: '2026-04-10', hasta: '2026-03-20', esperadas: 0 });
    assert.equal(ds.length, 0);
    assert.equal(await page.textContent('#expError'), 'La fecha "desde" es posterior a "hasta".');
    assert.equal(await page.locator('#expDlg[open]').count(), 1, 'la ventana sigue abierta');
    await page.click('#expDlg [data-close]');
    ds = await exportar(page, { pdf: false, excel: false, esperadas: 0 });
    assert.equal(ds.length, 0);
    assert.equal(await page.textContent('#expError'), 'Marca PDF, Excel o los dos.');
  } finally { await app.cerrar(); }
});

test('sin atenciones pregunta por el formato en blanco; si se cancela no baja nada', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    const mensajes = [];
    let aceptar = false;
    page.on('dialog', (d) => { mensajes.push(d.message()); return aceptar ? d.accept() : d.dismiss(); });
    let ds = await exportar(page, { esperadas: 0 });
    assert.equal(ds.length, 0);
    assert.deepEqual(mensajes, ['No hay atenciones en esas fechas. ¿Generar el formato en blanco?']);
    await page.click('#expDlg [data-close]');
    aceptar = true;
    ds = await exportar(page, { pdf: true, excel: false });
    assert.deepEqual(nombres(ds), [`HIS ${HOY}.pdf`]);
  } finally { await app.cerrar(); }
});

test('la ventana abre con el día y el mes que se ven y recuerda el formato elegido', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await guardarAtencion(page, ANA);
    await page.click('#btnExportar');
    const iso = `${hoy.getFullYear()}-${pad(hoy.getMonth() + 1)}`;
    assert.equal(await page.inputValue('#expDia'), `${iso}-${pad(hoy.getDate())}`);
    assert.equal(await page.inputValue('#expMes'), iso);
    assert.equal(await page.isChecked('input[name="expModo"][value="dia"]'), true);
    assert.deepEqual([await page.isChecked('#expPdf'), await page.isChecked('#expExcel')], [true, true], 'la primera vez, los dos');
    assert.equal(await page.textContent('#expCuenta'), 'Se exportará 1 atención.');
    await page.click('#expDlg [data-close]');
    await exportar(page, { pdf: true, excel: false });
    await page.click('#btnExportar');
    assert.deepEqual([await page.isChecked('#expPdf'), await page.isChecked('#expExcel')], [true, false]);
    assert.equal(MESES.length, 12);
  } finally { await app.cerrar(); }
});

test('si van a bajar varios archivos avisa del permiso de Chrome; con uno solo no', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await guardarAtencion(page, ANA);
    await page.click('#btnExportar');
    assert.match(await page.textContent('#expVarios'), /Bajarán 2 archivos.*Descargar varios archivos.*Permitir/);
    await page.uncheck('#expExcel');
    assert.equal(await page.textContent('#expVarios'), '');
    await page.check('#expExcel');
    await page.click('#expOk');
    await page.waitForFunction(() => /Listo: 2 archivo/.test(document.querySelector('#toast')?.textContent || ''));
    assert.match(await page.textContent('#toast'), /Si falta alguno, pulsa «Permitir» en el aviso de Chrome/);
  } finally { await app.cerrar(); }
});

test('un código de telemedicina se busca por nombre, no queda por revisar y llega al Excel', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    const codigo = page.locator('#dxBox .cod').first();
    await codigo.fill('teleorientacion');
    await page.waitForFunction(() => /99499\.08/.test(document.querySelector('#dxBox .ac-list').textContent));
    assert.match(await page.locator('#dxBox .ac-list').first().textContent(), /99499\.09/);
    await guardarAtencion(page, { nombre: 'Prueba Tele, Ana', dni: '11111111', cod: '99499.08' });
    const [rec] = await page.evaluate(() => window.HIS.store.atenciones.todas());
    assert.equal(JSON.stringify(rec).includes('99499.08'), true);
    const porRevisar = await page.evaluate(() => [...document.querySelectorAll('.kpi')].find((k) => k.textContent.includes('por revisar')).querySelector('b').textContent);
    assert.equal(porRevisar, '0');
    const [d] = await exportar(page, { pdf: false, excel: true });
    const textos = await textosXlsx(d);
    assert.ok(textos.includes('99499.08'), 'el código va en la hoja');
    assert.ok(textos.some((t) => /Teleorientaci[oó]n s[ií]ncrona/i.test(t)), 'con su descripción');
  } finally { await app.cerrar(); }
});

test('turnos: se elige en el formulario, se recuerda para la siguiente y al exportar sale un archivo por turno', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    // por defecto, el turno de los datos generales (M)
    assert.equal(await page.locator('[data-p="turno"] button.on').textContent(), 'M');
    await guardarAtencion(page, ANA);
    await page.click('[data-p="turno"] button[data-v="T"]');
    await guardarAtencion(page, { nombre: 'Prueba Dos, Luis', dni: '22222222', cod: 'A09X', sexo: 'M' });
    assert.equal(await page.locator('[data-p="turno"] button.on').textContent(), 'T', 'la siguiente atención sigue en la tarde');
    const ats = await page.evaluate(() => window.HIS.store.atenciones.todas());
    assert.deepEqual(ats.map((a) => [a.dni, a.turno]).sort(), [['11111111', 'M'], ['22222222', 'T']]);

    await page.click('#btnExportar');
    assert.match(await page.textContent('#expCuenta'), /Se exportarán 2 atenciones\. Sale un archivo por cada turno \(mañana y tarde\)\./);
    assert.match(await page.textContent('#expVarios'), /Bajarán 4 archivos/);
    await page.click('#expDlg [data-close]');
    const ds = await exportar(page, { pdf: false, excel: true, esperadas: 2 });
    assert.deepEqual(nombres(ds).sort(), [`HIS ${HOY} - Mañana.xlsx`, `HIS ${HOY} - Tarde.xlsx`]);
    const [man, tar] = [ds.find((d) => /Mañana/.test(d.suggestedFilename())), ds.find((d) => /Tarde/.test(d.suggestedFilename()))];
    const tm = await textosXlsx(man), tt = await textosXlsx(tar);
    assert.ok(tm.some((t) => /Prueba Uno/i.test(t)) && !tm.some((t) => /Prueba Dos/i.test(t)), 'en la mañana solo Ana');
    assert.ok(tt.some((t) => /Prueba Dos/i.test(t)) && !tt.some((t) => /Prueba Uno/i.test(t)), 'en la tarde solo Luis');
    // la casilla de turno marcada en la cabecera cambia con el turno de cada archivo
    const distintas = await page.evaluate(async () => {
      const m = await import('./js/excel-his.js');
      const cfg = await window.HIS.store.config.get();
      const hoja = (turno) => m.armarHojas([], { ...cfg, anio: 2026, mes: 12, turno }).hojas[0].xml;
      return hoja('M') !== hoja('T') && hoja('T') !== hoja('N');
    });
    assert.equal(distintas, true);
  } finally { await app.cerrar(); }
});

test('turnos: solo se ofrecen mañana y tarde, en el formulario y en los datos generales', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    assert.deepEqual(await page.locator('[data-p="turno"] button').allTextContents(), ['M', 'T']);
    assert.deepEqual(await page.locator('[data-cfg="turno"] button').allTextContents(), ['M', 'T']);
  } finally { await app.cerrar(); }
});
