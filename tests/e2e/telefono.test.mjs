// La app en tamaño y modo de teléfono (390 × 844, táctil). No es un teléfono físico: comprueba que
// nada se desborda hacia los lados y que se puede registrar, exportar y ver el historial.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrirApp, guardarAtencion, exportar } from './ayuda.mjs';

const TELEFONO = {
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
};
const CAPTURAS = process.env.HIS_CAPTURAS; // carpeta donde dejar capturas para revisarlas a ojo
const captura = async (page, nombre, fullPage = true) => { if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/${nombre}.png`, fullPage }); };
// píxeles que el contenido se sale hacia la derecha, y los elementos culpables
const desborde = (page) => page.evaluate(() => {
  const ancho = document.documentElement.clientWidth;
  const culpables = [...document.querySelectorAll('body *')].filter((e) => {
    if (e.closest('[hidden]') || e.closest('dialog:not([open])')) return false;
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.right > ancho + 1 && getComputedStyle(e).position !== 'fixed';
  }).slice(0, 6).map((e) => `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}.${String(e.className).split(' ')[0]} (${Math.round(e.getBoundingClientRect().right)})`);
  return { sobra: document.documentElement.scrollWidth - ancho, culpables };
});

test('teléfono: ninguna pestaña se desborda hacia los lados', async () => {
  const app = await abrirApp({ contexto: TELEFONO });
  try {
    const { page } = app;
    // las cinco pestañas a la vez: Manual y Dosis solo se ven con contenido
    await page.evaluate(() => window.HIS.store.archivos.guardarVarios({ dosis: [{ nombre: 'Prueba' }], 'manual-indice': { paginas: [{ pagina: 1, tema: 'Prueba', cie: [], texto: 'x', erratas: [] }] } }));
    await guardarAtencion(page, { nombre: 'Prueba Uno, Ana', dni: '11111111', cod: 'J00X' });
    for (const tab of ['atenciones', 'pacientes', 'manual', 'dosis', 'historial']) {
      await page.click(`#tabs [data-tab="${tab}"]`);
      await page.waitForSelector(`#panel-${tab}:not([hidden])`);
      await captura(page, `tel-${tab}`);
      const d = await desborde(page);
      assert.ok(d.sobra <= 1, `${tab}: se sale ${d.sobra}px — ${d.culpables.join(', ')}`);
    }
    // las cinco pestañas se alcanzan con el dedo
    const tabs = await page.locator('#tabs [data-tab]').evaluateAll((bs) => bs.map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), Math.round(r.height)]; }));
    assert.ok(tabs.every(([l, r]) => l >= 0 && r <= 391), `pestañas fuera de pantalla: ${JSON.stringify(tabs)}`);
  } finally { await app.cerrar(); }
});

test('teléfono: el buscador de códigos, la ventana Exportar y la de datos generales caben en la pantalla', async () => {
  const app = await abrirApp({ contexto: TELEFONO });
  try {
    const { page } = app;
    const codigo = page.locator('#dxBox .cod').first();
    await codigo.fill('teleorientacion');
    await page.waitForFunction(() => /99499\.08/.test(document.querySelector('#dxBox .ac-list').textContent));
    await captura(page, 'tel-buscador', false);
    const lista = await page.locator('#dxBox .ac-list').first().evaluate((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; });
    assert.ok(lista[0] >= 0 && lista[1] <= 391, `la lista del buscador se sale: ${lista}`);
    await codigo.fill('');
    await guardarAtencion(page, { nombre: 'Prueba Uno, Ana', dni: '11111111', cod: 'J00X' });

    for (const [boton, dlg] of [['#btnExportar', '#expDlg'], ['#btnCfg', '#cfgDlg']]) {
      await page.click(boton);
      await page.waitForSelector(`${dlg}[open]`);
      await captura(page, `tel-${dlg.slice(1)}`, false);
      const r = await page.locator(dlg).evaluate((e) => { const b = e.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), sobra: e.scrollWidth - e.clientWidth }; });
      assert.ok(r.l >= 0 && r.r <= 391 && r.sobra <= 1, `${dlg} no cabe: ${JSON.stringify(r)}`);
      const dentro = await page.locator(`${dlg} input, ${dlg} button, ${dlg} select`).evaluateAll((es) => es.filter((e) => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().right > 391).map((e) => e.id || e.name || e.textContent.trim().slice(0, 20)));
      assert.deepEqual(dentro, [], `controles fuera de la ventana ${dlg}`);
      await page.click(`${dlg} [data-close]`);
    }
    const [d] = await exportar(page, { pdf: true, excel: false });
    assert.match(d.suggestedFilename(), /\.pdf$/);
  } finally { await app.cerrar(); }
});
