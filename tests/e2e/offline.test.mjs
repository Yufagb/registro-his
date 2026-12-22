import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrirApp, esperarApp, esperarSW, guardarAtencion, atenciones, exportar } from './ayuda.mjs';
import { VERSION, CAMBIOS } from '../../web/js/version.js';

const ANA = { nombre: 'Prueba Uno, Ana', dni: '11111111', cod: 'J00X' };

// Simula la respuesta del navegador a storage.persist().
const conPersistencia = (concedida) => ({
  antes: (context) => context.addInitScript((ok) => {
    Object.defineProperty(navigator.storage, 'persist', { value: () => Promise.resolve(ok), configurable: true });
  }, concedida),
});

test('si el navegador niega el almacenamiento persistente queda un aviso visible', async () => {
  const app = await abrirApp(conPersistencia(false));
  try {
    const { page } = app;
    const aviso = page.locator('#avisoPersistencia');
    await aviso.waitFor({ state: 'visible', timeout: 5000 });
    assert.match(await aviso.textContent(), /no garantiza guardar los datos/);
    assert.ok(await page.locator('#btnRespaldoAviso').isVisible());
    // "Guardar respaldo" descarga el respaldo y el aviso no se cierra
    const [descarga] = await Promise.all([page.waitForEvent('download'), page.click('#btnRespaldoAviso')]);
    assert.match(descarga.suggestedFilename(), /^respaldo HIS .*\.json$/);
    await page.waitForTimeout(4000);
    assert.ok(await aviso.isVisible());
  } finally {
    await app.cerrar();
  }
});

test('si el navegador concede el almacenamiento persistente no hay aviso', async () => {
  const app = await abrirApp(conPersistencia(true));
  try {
    const { page } = app;
    await page.waitForTimeout(500);
    assert.equal(await page.locator('#avisoPersistencia').isVisible(), false);
  } finally {
    await app.cerrar();
  }
});

test('sin conexión: después de la primera carga la app abre y la atención sigue ahí', async () => {
  const app = await abrirApp();
  try {
    const { page, context } = app;
    await esperarSW(page);
    await guardarAtencion(page, ANA);
    await context.setOffline(true);
    await page.reload();
    await esperarApp(page);
    assert.match(await page.textContent('header.top h1'), /Registro/);
    await page.waitForFunction((n) => document.querySelector('#tbody').textContent.includes(n), ANA.nombre);
    assert.equal((await atenciones(page)).length, 1);
    // el Excel y el PDF también se arman sin conexión
    page.on('dialog', (d) => d.accept());
    const descargas = await exportar(page, { pdf: true, excel: true });
    assert.deepEqual(descargas.map((d) => d.suggestedFilename().split('.').pop()), ['xlsx', 'pdf']);
  } finally {
    await app.cerrar();
  }
});

// Foco 1: actualización con una atención a medio escribir.
test('versión nueva: aviso, confirmación con formulario sucio y recarga sin perder datos', async () => {
  const app = await abrirApp();
  try {
    const { page, srv } = app;
    await esperarSW(page);
    await guardarAtencion(page, ANA);
    // el ⚙ muestra la versión y la publicación del worker que sirve la app
    await page.click('#btnCfg');
    await page.waitForFunction((v) => document.querySelector('#cfgVersion').textContent.includes(`${v} (dev)`), VERSION);
    await page.click('#cfgDlg .df [data-close]');

    // una publicación nueva sin cambiar VERSION: el servidor sella BUILD como lo hace Pages
    srv.setBuild(2);
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    const aviso = page.locator('#avisoVersion');
    await aviso.getByText('Hay una versión nueva').waitFor({ timeout: 15000 });
    // el aviso dice qué versión llega y qué cambia
    await page.waitForFunction((v) => document.querySelector('#avisoVersionTxt').textContent.includes(v), VERSION);
    assert.ok((await page.textContent('#avisoVersionTxt')).includes(CAMBIOS));

    // formulario sucio: "Actualizar" pide confirmación; si se cancela, no recarga
    await page.fill('#p_nombre', 'Prueba Cuatro, Dina');
    let mensaje = null;
    page.once('dialog', (d) => { mensaje = d.message(); d.dismiss(); });
    await page.click('#btnActualizar');
    assert.ok(mensaje, 'debe pedir confirmación');
    assert.match(mensaje, /sin guardar/);
    assert.equal(await page.inputValue('#p_nombre'), 'Prueba Cuatro, Dina');
    assert.ok(await aviso.isVisible());

    // formulario limpio: recarga sola y la atención sigue ahí
    await page.click('#btnClear');
    let pidio = false;
    page.on('dialog', (d) => { pidio = true; d.dismiss(); });
    await Promise.all([page.waitForEvent('load', { timeout: 15000 }), page.click('#btnActualizar')]);
    await esperarApp(page);
    assert.equal(pidio, false, 'con el formulario limpio no pide confirmación');
    await page.waitForFunction((n) => document.querySelector('#tbody').textContent.includes(n), ANA.nombre);
    assert.equal((await atenciones(page)).length, 1);
    assert.equal(await page.locator('#avisoVersion').isVisible(), false);
    await page.click('#btnCfg');
    await page.waitForFunction((v) => document.querySelector('#cfgVersion').textContent.includes(`${v} (e2e-2)`), VERSION);
    const cachés = await page.evaluate(() => caches.keys());
    assert.deepEqual(cachés, [`his-${VERSION}-e2e-2`], 'la caché de la publicación anterior se borra');
  } finally {
    await app.cerrar();
  }
});
