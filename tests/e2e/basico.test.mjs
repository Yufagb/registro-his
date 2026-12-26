// Instalador básico (--basico): sin manual, medicamentos ni dosis. La app no muestra ni nombra lo que falta.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrirApp, esperarApp, guardarAtencion } from './ayuda.mjs';

const CLAVE = 'prueba123';
const BASICO = 'tests/fixtures/instalador_basico.hisp';
const COMPLETO = 'tests/fixtures/instalador_falso.hisp';
const PROHIBIDO = /dosis|medicament|manual/i;

async function instalar(page, archivo) {
  if (!(await page.locator('#instDlg[open]').count())) { await page.click('#btnCfg'); await page.click('#btnInstalador'); }
  await page.evaluate(() => { document.querySelector('#instMsg').textContent = ''; });
  await page.setInputFiles('#instArchivo', archivo);
  await page.fill('#instClave', CLAVE);
  await page.click('#instInstalar');
  await page.waitForFunction(() => document.querySelector('#instMsg').textContent.startsWith('Instalado:'), null, { timeout: 30000 });
  return page.textContent('#instMsg');
}
const pestanas = (page) => page.locator('#tabs [data-tab]:visible').evaluateAll((bs) => bs.map((b) => b.dataset.tab));
const BASICAS = ['atenciones', 'pacientes', 'historial'];
const TODAS = ['atenciones', 'pacientes', 'manual', 'dosis', 'historial'];

test('instalador básico: ni pestañas, ni bloques, ni textos de lo que no trae', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    assert.deepEqual(await pestanas(page), BASICAS); // tampoco antes de cargar el instalador
    assert.doesNotMatch(await page.innerText('body'), PROHIBIDO);
    const msg = await instalar(page, BASICO);
    assert.match(msg, /^Instalado: \d+ pacientes y 1 modelo de HIS\.$/);
    await page.click('#instContinuar');
    assert.deepEqual(await pestanas(page), BASICAS);
    // un niño con peso y un diagnóstico que con el instalador completo sugiere medicamentos
    await page.fill('#p_nombre', 'Prueba Dos, Luis');
    await page.fill('#p_edad', '3');
    await page.fill('#p_peso', '14');
    const cod = page.locator('#dxBox .cod').first();
    await cod.fill('J00X'); await cod.press('Enter');
    assert.ok(await page.locator('#cliPaq details').count()); // los paquetes HIS sí están
    assert.equal(await page.locator('#cliMed').innerHTML(), '');
    assert.equal(await page.locator('#cliDosis').innerHTML(), '');
    assert.equal(await page.locator('.man-btn').count(), 0);
    assert.doesNotMatch(await page.innerText('body'), PROHIBIDO);
    // sigue igual al volver a abrir
    await page.reload(); await esperarApp(page);
    assert.deepEqual(await pestanas(page), BASICAS);
    const c = await page.evaluate(() => window.HIS.store.config.get());
    assert.deepEqual([c.ups, c.nombreResp, c.dniResp, c.sello1], ['Otra UPS', '', '', '']);
  } finally { await app.cerrar(); }
});

test('instalador básico: la guía de uso no nombra lo que no trae', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page, context } = app;
    await instalar(page, BASICO);
    const guia = await context.newPage();
    await guia.goto(await page.evaluate(() => document.querySelector('#lnkGuia').href));
    assert.doesNotMatch(await guia.innerText('body'), PROHIBIDO);
    await instalar(page, COMPLETO);
    await guia.goto(await page.evaluate(() => document.querySelector('#lnkGuia').href));
    assert.match(await guia.innerText('body'), /Dosis pediátricas/);
  } finally { await app.cerrar(); }
});

test('cambiar de instalador muestra u oculta las pestañas en el momento, sin dejar abierta una oculta', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    await instalar(page, COMPLETO);
    await page.click('#instContinuar');
    assert.deepEqual(await pestanas(page), TODAS);
    await page.click('#tabs [data-tab="dosis"]');
    await instalar(page, BASICO);
    await page.click('#instContinuar');
    assert.deepEqual(await pestanas(page), BASICAS);
    assert.ok(await page.locator('#panel-atenciones').isVisible());
    assert.equal(await page.locator('#panel-dosis').isVisible(), false);
    await guardarAtencion(page, { nombre: 'Prueba Uno, Ana', dni: '11111111', cod: 'J00X' });
  } finally { await app.cerrar(); }
});
