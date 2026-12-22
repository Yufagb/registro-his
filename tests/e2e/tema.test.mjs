// Modo oscuro: sigue al sistema la primera vez, se cambia con el botón y se recuerda.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrirApp, esperarApp, guardarAtencion } from './ayuda.mjs';

const CAPTURAS = process.env.HIS_CAPTURAS;
const tema = (page) => page.evaluate(() => document.documentElement.dataset.tema);
const fondo = (page, sel) => page.evaluate((s) => getComputedStyle(document.querySelector(s)).backgroundColor, sel);
// luminosidad aproximada 0..255 de un "rgb(r, g, b)"
const luz = (rgb) => { const [r, g, b] = rgb.match(/\d+/g).map(Number); return 0.299 * r + 0.587 * g + 0.114 * b; };

test('con el sistema en claro abre en claro; el botón pasa a oscuro y se recuerda al recargar', async () => {
  const app = await abrirApp({ contexto: { colorScheme: 'light' } });
  try {
    const { page } = app;
    assert.equal(await tema(page), 'claro');
    assert.ok(luz(await fondo(page, 'body')) > 200);
    assert.match(await page.textContent('#btnTema'), /Oscuro/);
    await page.click('#btnTema');
    assert.equal(await tema(page), 'oscuro');
    assert.match(await page.textContent('#btnTema'), /Claro/);
    for (const sel of ['body', '.card', '#p_nombre', '#btnSave', 'nav.tabs button:not(.on)']) {
      if (sel === '#btnSave') continue; // el botón principal es verde en los dos temas
      assert.ok(luz(await fondo(page, sel)) < 80, `${sel} sigue claro: ${await fondo(page, sel)}`);
    }
    const texto = await page.evaluate(() => getComputedStyle(document.querySelector('#p_nombre')).color);
    assert.ok(luz(texto) > 180, `el texto de las casillas no se lee: ${texto}`);
    await page.reload();
    await esperarApp(page);
    assert.equal(await tema(page), 'oscuro', 'se recuerda');
    await page.click('#btnTema');
    assert.equal(await tema(page), 'claro');
  } finally { await app.cerrar(); }
});

test('con el sistema en oscuro abre en oscuro, también las ventanas', async () => {
  const app = await abrirApp({ contexto: { colorScheme: 'dark' } });
  try {
    const { page } = app;
    assert.equal(await tema(page), 'oscuro');
    await guardarAtencion(page, { nombre: 'Prueba Uno, Ana', dni: '11111111', cod: 'J00X' });
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/oscuro-atenciones.png`, fullPage: true });
    await page.click('#btnExportar');
    await page.waitForSelector('#expDlg[open]');
    assert.ok(luz(await fondo(page, '#expDlg')) < 80, 'la ventana Exportar sigue clara');
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/oscuro-exportar.png` });
    await page.click('#expDlg [data-close]');
    await page.click('#tabs [data-tab="historial"]');
    await page.waitForFunction(() => document.querySelectorAll('#histLista .hist-it').length === 2);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/oscuro-historial.png` });
  } finally { await app.cerrar(); }
});
