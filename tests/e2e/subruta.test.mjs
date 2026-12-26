// La app se publica en https://<usuario>.github.io/registro-his/ (un subdirectorio): comprueba
// que carga, que el service worker queda con alcance /registro-his/ y que funciona sin conexión.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { rm } from 'node:fs/promises';
import { CHROME, carpetaTemporal, esperarApp, esperarSW, guardarAtencion, atenciones, esperarQue } from './ayuda.mjs';
import { iniciarServidor } from './servidor.mjs';

test('bajo /registro-his/: carga, el SW tiene ese alcance, guarda y abre sin conexión (también la guía)', async () => {
  const srv = await iniciarServidor({ puerto: 0, base: '/registro-his/' });
  const perfil = await carpetaTemporal('his-perfil-');
  const context = await chromium.launchPersistentContext(perfil, { executablePath: CHROME, headless: true });
  try {
    const raiz = new URL(srv.url).origin;
    // fuera del prefijo no hay nada: la prueba sí está sirviendo bajo el subdirectorio
    assert.equal((await fetch(`${raiz}/index.html`)).status, 404);
    assert.equal((await fetch(srv.url)).status, 200);

    const page = context.pages()[0] || await context.newPage();
    page.on('pageerror', (e) => console.error('[pageerror]', e.message));
    // con la configuración publicada: sin entrar al equipo la app no debe pedir nada a Google
    const aGoogle = [];
    await context.route(/googleapis\.com/, (r) => { aGoogle.push(r.request().url()); return r.abort(); });
    await page.goto(srv.url);
    await esperarApp(page, { conInstalador: true });
    await page.click('#eqCerrar'); // se pregunta una sola vez
    await esperarQue(page, () => window.HIS.store.kv.get('equipoInicio'));
    await esperarSW(page);
    assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).scope), srv.url);
    assert.equal(new URL(await page.evaluate(() => document.querySelector('link[rel=manifest]').href)).pathname, '/registro-his/manifest.webmanifest');

    await guardarAtencion(page, { nombre: 'Prueba Uno, Ana', dni: '11111111' });
    assert.equal((await atenciones(page)).length, 1);

    await context.setOffline(true);
    await page.reload();
    await esperarApp(page);
    await page.waitForFunction((n) => document.querySelector('#tbody').textContent.includes(n), 'Prueba Uno, Ana');

    // la guía abre sin conexión desde el enlace del diálogo ⚙
    await page.click('#btnCfg');
    assert.equal(await page.getAttribute('#lnkGuia', 'href'), 'LEEME.html?basica');
    const guia = await context.newPage();
    await guia.goto(`${srv.url}LEEME.html`);
    assert.match(await guia.textContent('h1'), /Guía de uso/);
    assert.match(await guia.textContent('body'), /Revisé y apruebo/);
    assert.deepEqual(aGoogle, []);
  } finally {
    await context.close().catch(() => {});
    await srv.cerrar();
    await rm(perfil, { recursive: true, force: true }).catch(() => {});
  }
});
