// Pestaña "Historial": anota lo que se registra, edita y borra, y permite restaurar una atención borrada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrirApp, guardarAtencion, atenciones } from './ayuda.mjs';

const ANA = { nombre: 'Prueba Uno, Ana', dni: '11111111', cod: 'J00X' };
const lineas = (page) => page.locator('#histLista .hist-t').allTextContents();
const abrirHistorial = async (page) => { await page.click('#tabs [data-tab="historial"]'); await page.waitForSelector('#panel-historial:not([hidden])'); };

test('historial vacío: lo dice en palabras', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await abrirHistorial(page);
    assert.match(await page.textContent('#histVacio'), /Todavía no hay cambios anotados/);
    assert.equal(await page.textContent('#histTitulo'), 'Historial (0)');
  } finally { await app.cerrar(); }
});

test('registrar, borrar y restaurar una atención queda anotado y la atención vuelve', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await guardarAtencion(page, ANA);
    await abrirHistorial(page);
    await page.waitForFunction(() => document.querySelectorAll('#histLista .hist-it').length === 2);
    let t = await lineas(page);
    assert.equal(t.length, 2);
    assert.match(t[0], /^Se registró la atención de Prueba Uno, Ana · atención del \d\d\/\d\d\/\d{4}\.$/);
    assert.equal(t[1], 'Se registró el paciente Prueba Uno, Ana.');
    assert.match(await page.locator('#histLista .hist-f').first().textContent(), /^\d\d\/\d\d\/\d{4} \d{1,2}:\d\d [ap]\. m\.$/);

    // borrar desde la lista de atenciones
    await page.click('#tabs [data-tab="atenciones"]');
    page.once('dialog', (d) => d.accept());
    await page.click('#tbody [data-del]');
    await page.waitForFunction(() => !document.querySelector('#tbody').textContent.includes('Prueba Uno'));
    assert.equal((await atenciones(page)).length, 0);

    await abrirHistorial(page);
    await page.waitForFunction(() => document.querySelectorAll('#histLista .hist-it').length === 3);
    t = await lineas(page);
    assert.match(t[0], /^Se borró la atención de Prueba Uno, Ana/);
    assert.equal(await page.locator('#histLista [data-restaurar]').count(), 1);

    // restaurar
    page.once('dialog', (d) => { assert.match(d.message(), /Se restaurará Prueba Uno, Ana/); d.accept(); });
    await page.click('#histLista [data-restaurar]');
    await page.waitForFunction(() => document.querySelectorAll('#histLista .hist-it').length === 4);
    t = await lineas(page);
    assert.match(t[0], /^Se restauró la atención de Prueba Uno, Ana/);
    assert.equal(await page.locator('#histLista [data-restaurar]').count(), 0, 'ya no se ofrece restaurar');
    assert.match(await page.locator('#histLista .hist-borro').textContent(), /restaurada/);
    const ats = await atenciones(page);
    assert.equal(ats.length, 1);
    assert.equal(ats[0].dni, '11111111');
    await page.click('#tabs [data-tab="atenciones"]');
    await page.waitForFunction(() => document.querySelector('#tbody').textContent.includes('Prueba Uno'));
  } finally { await app.cerrar(); }
});

test('editar una atención muestra qué cambió, y el buscador filtra', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await guardarAtencion(page, ANA);
    await guardarAtencion(page, { nombre: 'Prueba Dos, Luis', dni: '22222222', cod: 'A09X', sexo: 'M' });
    // editar la atención de Ana: cambia la edad
    await page.evaluate(async () => {
      const s = window.HIS.store;
      const a = (await s.atenciones.todas()).find((x) => x.dni === '11111111');
      await s.atenciones.guardar({ ...a, edad: '31', actualizado: new Date().toISOString() });
    });
    await abrirHistorial(page);
    await page.waitForFunction(() => document.querySelectorAll('#histLista .hist-it').length === 5);
    assert.match((await lineas(page))[0], /^Se editó la atención de Prueba Uno, Ana/);
    assert.deepEqual(await page.locator('#histLista .hist-it').first().locator('.hist-cambios li').allTextContents(), ['Edad: 30 → 31']);
    await page.fill('#histBuscar', 'luis');
    assert.equal((await lineas(page)).length, 2);
    await page.fill('#histBuscar', 'edito');
    assert.equal((await lineas(page)).length, 1);
    await page.fill('#histBuscar', 'zzzz');
    assert.match(await page.textContent('#histVacio'), /Nada coincide/);
  } finally { await app.cerrar(); }
});

test('el historial viaja en el respaldo descargado', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await guardarAtencion(page, ANA);
    const r = await page.evaluate(() => window.HIS.store.exportarRespaldo());
    assert.equal(r.historial.length, 2);
    assert.ok(r.historial.every((e) => e.id && e.ts && e.tipo && e.accion));
  } finally { await app.cerrar(); }
});
