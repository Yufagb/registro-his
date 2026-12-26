// Ayudas para las pruebas e2e: Chrome headless con un perfil temporal nuevo por prueba.
import { chromium } from 'playwright-core';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { iniciarServidor } from './servidor.mjs';

export const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

export async function carpetaTemporal(prefijo = 'his-e2e-') {
  return mkdtemp(join(tmpdir(), prefijo));
}

// Sin equipo: ninguna de estas pruebas habla con Firebase. Las del equipo usan el emulador (tests/reglas).
export const SIN_EQUIPO = { '/js/equipo-config.js': 'export const EQUIPO = null;' };
// Abre la app en un Chrome limpio. Devuelve {page, context, srv, cerrar}.
// antes(context): opcional, corre antes de la primera carga (p. ej. addInitScript).
// contexto: opciones extra del navegador (p. ej. tamaño y modo de teléfono).
export async function abrirApp({ antes, conInstalador = false, contexto = {}, reemplazos = SIN_EQUIPO, ancla = '' } = {}) {
  const srv = await iniciarServidor({ puerto: 0, reemplazos });
  const perfil = await carpetaTemporal('his-perfil-');
  const context = await chromium.launchPersistentContext(perfil, {
    executablePath: CHROME, headless: true, acceptDownloads: true, ...contexto,
  });
  const cerrar = async () => {
    await context.close().catch(() => {});
    await srv.cerrar();
    await rm(perfil, { recursive: true, force: true }).catch(() => {});
  };
  try {
    if (antes) await antes(context);
    const page = context.pages()[0] || await context.newPage();
    page.on('pageerror', (e) => console.error('[pageerror]', e.message));
    await page.goto(srv.url + ancla);
    await esperarApp(page, { conInstalador });
    return { page, context, srv, cerrar };
  } catch (e) {
    await cerrar();
    throw e;
  }
}

// Sin instalador cargado la app abre la pantalla "Cargar instalador": salvo que la prueba
// la quiera ver (conInstalador), se pulsa "Continuar sin instalador".
export async function esperarApp(page, { conInstalador = false } = {}) {
  await page.waitForFunction(() => window.HIS && window.HIS.listo === true, null, { timeout: 15000 });
  if (!conInstalador && (await page.locator('#instDlg[open]').count())) await page.click('#instContinuar');
}

// Espera a que el service worker esté activo y controle la página.
export async function esperarSW(page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) {
    await page.reload();
    await esperarApp(page);
  }
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
}

// Llena el formulario con un paciente y un código, y guarda.
export async function guardarAtencion(page, { nombre, dni = '', cod = 'J00X', sexo = 'F', edad = '30' }) {
  await page.fill('#p_nombre', nombre);
  await page.keyboard.press('Escape');
  if (dni) {
    await page.fill('#p_dni', dni);
    await page.locator('#p_dni').dispatchEvent('change');
  }
  await page.fill('#p_edad', edad);
  await page.click(`[data-p="sexo"] button[data-v="${sexo}"]`);
  const codigo = page.locator('#dxBox .cod').first();
  await codigo.fill(cod);
  await codigo.press('Enter');
  await page.click('#btnSave');
  await page.waitForFunction((n) => document.querySelector('#tbody').textContent.includes(n), nombre);
}

export const atenciones = (page) => page.evaluate(() => window.HIS.store.atenciones.todas());
export const pacientes = (page) => page.evaluate(() => window.HIS.store.pacientes.todos());

// Opción `antes` para abrirApp: enruta https://api.github.com/** al repositorio falso (en memoria).
// Con la misma `falso` se pueden abrir dos perfiles que comparten el mismo "repositorio".
export function conGitHubFalso(falso) {
  return {
    antes: (context) => context.route('https://api.github.com/**', async (route) => {
      const req = route.request();
      let r;
      try {
        r = await falso.fetch(req.url(), { method: req.method(), headers: req.headers(), body: req.postData() ?? undefined });
      } catch { await route.abort('failed'); return; } // sin red: la petición falla como en un corte real
      const cabeceras = {};
      r.headers.forEach((v, k) => { cabeceras[k] = v; });
      await route.fulfill({ status: r.status, headers: cabeceras, body: Buffer.from(await r.arrayBuffer()) });
    }),
  };
}

// Abre la ventana "Exportar", elige fechas y formato, pulsa Exportar y devuelve las descargas en orden.
// modo: 'dia' | 'mes' | 'rango'. Las fechas que no se pasan quedan como las propone la ventana.
// esperadas: cuántas descargas esperar (por defecto, una por formato marcado).
export async function exportar(page, { modo = 'dia', pdf = false, excel = true, dia, mes, desde, hasta, esperadas } = {}) {
  await page.click('#btnExportar');
  await page.waitForSelector('#expDlg[open]');
  if (dia) await page.fill('#expDia', dia);
  if (mes) await page.fill('#expMes', mes);
  if (desde) await page.fill('#expDesde', desde);
  if (hasta) await page.fill('#expHasta', hasta);
  await page.check(`input[name="expModo"][value="${modo}"]`);
  await page.setChecked('#expPdf', pdf);
  await page.setChecked('#expExcel', excel);
  const n = esperadas ?? (pdf ? 1 : 0) + (excel ? 1 : 0);
  const descargas = [];
  const alBajar = (d) => descargas.push(d);
  page.on('download', alBajar);
  try {
    await page.click('#expOk');
    const fin = Date.now() + 20000;
    while (descargas.length < n) {
      if (Date.now() > fin) throw new Error(`se esperaban ${n} descargas y llegaron ${descargas.length}`);
      await page.waitForTimeout(50);
    }
    if (n === 0) await page.waitForTimeout(700); // margen para comprobar que no baja nada
  } finally { page.off('download', alBajar); }
  return descargas;
}

// Espera a que se cumpla una condición asíncrona (leer la base). waitForFunction no sirve para eso: con una
// promesa no repite, y devuelve enseguida aunque el resultado sea falso.
export async function esperarQue(page, fn, arg) {
  for (const fin = Date.now() + 15000; ;) {
    if (await page.evaluate(fn, arg)) return;
    if (Date.now() > fin) throw new Error(`no se cumplió en 15 s: ${fn}`);
    await page.waitForTimeout(50);
  }
}
