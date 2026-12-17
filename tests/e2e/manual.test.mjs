import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrirApp } from './ayuda.mjs';

const HISP = 'tests/fixtures/instalador_falso.hisp';
const CLAVE = 'prueba123';

async function instalar(page) {
  await page.setInputFiles('#instArchivo', HISP);
  await page.fill('#instClave', CLAVE);
  await page.click('#instInstalar');
  await page.waitForFunction(() => document.querySelector('#instMsg').textContent.includes('Instalado:'), null, { timeout: 30000 });
  await page.click('#instContinuar');
}
const ponerCodigo = async (page, cod) => {
  const c = page.locator('#dxBox .cod').first();
  await c.fill(cod);
  await c.press('Escape');
};

test('el botón Manual aparece al poner un código con página, y abre primero la fe de erratas', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page, context } = app;
    await instalar(page);
    await ponerCodigo(page, 'J00X');
    const boton = page.locator('#dxBox button', { hasText: 'Manual p. 2' });
    await boton.waitFor({ timeout: 5000 });
    assert.match(await boton.textContent(), /📖 Manual p\. 2/);
    await boton.click();
    const panel = page.locator('#manDlg[open]');
    await panel.waitFor();
    const alta = panel.locator('.errata.alta');
    assert.equal(await alta.count(), 1);
    const texto = await alta.textContent();
    assert.match(texto, /ALTA/);
    assert.match(texto, /corrección de prueba/);
    assert.match(texto, /https:\/\/ejemplo\.org/);
    assert.equal(await alta.evaluate((e) => getComputedStyle(e).color), 'rgb(180, 35, 24)');
    const [popup] = await Promise.all([
      context.waitForEvent('page'),
      panel.locator('button', { hasText: 'Abrir página' }).click(),
    ]);
    assert.match(popup.url(), /^blob:.*#page=2$/);
    // la URL del blob se crea una sola vez por sesión
    const url1 = popup.url().split('#')[0];
    await popup.close();
    await page.locator('#manDlg [data-cerrar]').click();
    await page.locator('#dxBox button', { hasText: 'Manual p. 2' }).click();
    const [popup2] = await Promise.all([
      context.waitForEvent('page'),
      page.locator('#manDlg button', { hasText: 'Abrir página' }).click(),
    ]);
    assert.equal(popup2.url().split('#')[0], url1);
  } finally { await app.cerrar(); }
});

test('pestaña Manual: busca por palabra y marca con "⚠ Revisar" las páginas con errata ALTA', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    await instalar(page);
    await page.click('#tabs [data-tab="manual"]');
    await page.fill('#manBuscar', 'sarampión');
    const filas = page.locator('#manResultados .res');
    await filas.first().waitFor();
    assert.equal(await filas.count(), 1);
    assert.match(await filas.first().textContent(), /p\. 3/);
    assert.doesNotMatch(await filas.first().textContent(), /Revisar/);
    await page.fill('#manBuscar', 'dosis');
    await page.waitForFunction(() => document.querySelectorAll('#manResultados .res').length === 1);
    const t = await page.locator('#manResultados .res').first().textContent();
    assert.match(t, /p\. 2/);
    assert.match(t, /⚠ Revisar/);
  } finally { await app.cerrar(); }
});

test('un instalador nuevo actualiza el manual sin recargar la app y cambia la URL del blob', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page, context } = app;
    await page.click('#instContinuar');
    await ponerCodigo(page, 'J00X');
    assert.equal(await page.locator('#dxBox button', { hasText: 'Manual p.' }).count(), 0);
    await page.click('#btnCfg');
    await page.locator('#cfgDlg[open]').waitFor();
    await page.click('#btnInstalador');
    await page.locator('#instDlg[open]').waitFor();
    await instalar(page);
    await ponerCodigo(page, 'J00X');
    const urlDePagina = async () => {
      await page.locator('#dxBox button', { hasText: 'Manual p. 2' }).click();
      const [popup] = await Promise.all([context.waitForEvent('page'), page.locator('#manDlg [data-abrir]').click()]);
      const url = popup.url().split('#')[0];
      await popup.close();
      await page.locator('#manDlg [data-cerrar]').click();
      return url;
    };
    const url1 = await urlDePagina();
    // segunda instalación del mismo instalador: el manual se vuelve a guardar y el blob viejo se suelta
    await page.click('#btnCfg');
    await page.locator('#cfgDlg[open]').waitFor();
    await page.click('#btnInstalador');
    await page.locator('#instDlg[open]').waitFor();
    await instalar(page);
    await ponerCodigo(page, 'J00X');
    const url2 = await urlDePagina();
    assert.match(url1, /^blob:/);
    assert.notEqual(url2, url1);
  } finally { await app.cerrar(); }
});

test('sin instalador no hay botón de manual y no hay errores en la consola', async () => {
  const errores = [];
  const app = await abrirApp({ antes: async (ctx) => { ctx.on('page', (p) => p.on('console', (m) => m.type() === 'error' && errores.push(m.text()))); } });
  try {
    const { page } = app;
    page.on('console', (m) => m.type() === 'error' && errores.push(m.text()));
    await ponerCodigo(page, 'J00X');
    await page.waitForTimeout(500);
    assert.equal(await page.locator('#dxBox button', { hasText: 'Manual p.' }).count(), 0);
    await page.click('#tabs [data-tab="manual"]');
    assert.match(await page.textContent('#panel-manual'), /instalador/i);
    assert.deepEqual(errores, []);
  } finally { await app.cerrar(); }
});

test('varias páginas por código: el panel conserva la lista al navegar y los resultados se activan con el teclado', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    await instalar(page);
    // el índice instalado se amplía en memoria: el código J00X también está en la página 3
    await page.evaluate(async () => {
      const a = window.HIS.store.archivos;
      const idx = await a.get('manual-indice');
      idx.paginas[2].cie = ['J00X'];
      idx.paginas[2].erratas = [{ gravedad: 'MEDIA', estado: 'REVISAR', dice: 'x', correccion: 'y', fuente: '' }];
      await a.set('manual-indice', idx);
    });
    await ponerCodigo(page, 'J00X');
    await page.locator('#dxBox button', { hasText: 'Manual p. 2' }).click();
    await page.locator('#manDlg [data-pag="3"]').click();
    await page.waitForFunction(() => document.querySelector('#manDlg .dh').textContent.includes('página 3'));
    assert.equal(await page.locator('#manDlg [data-pag="2"]').count(), 1, 'la lista de páginas del código se conserva');
    await page.locator('#manDlg [data-cerrar]').click();
    await page.click('#tabs [data-tab="manual"]');
    await page.fill('#manBuscar', 'dosis');
    const fila = page.locator('#manResultados .res').first();
    await fila.waitFor();
    await fila.focus();
    await page.keyboard.press('Enter');
    await page.locator('#manDlg[open]').waitFor();
  } finally { await app.cerrar(); }
});
