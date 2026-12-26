// La app en Chrome contra el emulador de Firebase, con las reglas reales: tres personas, tres perfiles.
import { test, before, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { cargarReglas, limpiar, PROYECTO, CODIGO, URLS } from './ayuda.mjs';
import { abrirApp, esperarApp, guardarAtencion, esperarQue } from '../e2e/ayuda.mjs';

const CAP = process.env.HIS_CAPTURAS;
const foto = async (p, n) => { if (CAP) await p.screenshot({ path: `${CAP}/${n}.png` }); };
const reemplazos = { '/js/equipo-config.js': `export const EQUIPO = ${JSON.stringify({ proyecto: PROYECTO, apiKey: 'llave-falsa', urls: URLS })};` };
const CL = 'clave-larga-1';
const errores = [];
const abrir = async (mas = {}) => {
  const app = await abrirApp({ conInstalador: true, reemplazos, ...mas });
  app.page.on('pageerror', (e) => errores.push(e.message));
  app.page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errores.push(m.text()); });
  return app;
};
const llenar = async (page, v) => { for (const [k, x] of Object.entries(v)) await page.fill(`#eqForm [name="${k}"]`, x); await page.click('#eqOk'); };
const alDia = (page) => page.waitForFunction(() => /Al día/.test(document.querySelector('#eqEstado').textContent), null, { timeout: 20000 });
const sincronizar = async (page) => { await page.evaluate(() => document.querySelector('#eqSync').click()); await page.waitForTimeout(150); await alDia(page); };
const tab = (page, t) => page.click(`#tabs [data-tab="${t}"]`);
const texto = (page, sel) => page.locator(sel).innerText();
const conTexto = (page, sel, t) => page.waitForFunction(([s, x]) => document.querySelector(s).textContent.includes(x), [sel, t], { timeout: 10000 });

async function crearJefa(app) {
  const { page } = app;
  await page.click('#eqBotones >> text=Entrar con mi usuario');
  await page.click('#eqBotones >> text=Tengo un código de preparación');
  await llenar(page, { codigo: CODIGO, nombre: 'Jefa Prueba', area: 'Medicina', usuario: 'jefa', nueva: CL, repetida: CL });
  await page.waitForSelector('#tabs [data-tab="equipo"]:visible', { timeout: 15000 }); await alDia(page);
}
async function invitar(page, nombre, area) {
  await tab(page, 'equipo'); await page.click('#eqAgregar'); await llenar(page, { nombre, area });
  const m = await page.waitForSelector('#eqTexto'); const t = await m.inputValue();
  await foto(page, 'invitacion'); await page.click('#eqCerrar');
  return /#invitacion=\S+/.exec(t)[0];
}
async function aceptar(ancla, usuario, mas = {}) {
  const app = await abrir({ ancla, ...mas });
  await app.page.waitForSelector('#eqForm [name="nueva"]');
  await foto(app.page, 'crear-usuario');
  assert.equal(new URL(app.page.url()).hash, ''); // la invitación no queda en la barra
  await llenar(app.page, { usuario, nueva: CL, repetida: CL });
  await app.page.waitForSelector('#tabs [data-tab="equipo"]:visible', { timeout: 15000 }); await alDia(app.page);
  return app;
}
before(cargarReglas);
beforeEach(limpiar);
afterEach(() => { assert.deepEqual(errores.splice(0), []); });

test('tres personas: invitar, compartir pacientes y HIS, exportar solo lo propio y quitar', async () => {
  const apps = [];
  try {
    const a = await abrir(); apps.push(a); await foto(a.page, 'inicio');
    await crearJefa(a);
    await a.page.evaluate(() => window.HIS.store.archivos.guardarVarios({
      modelos: [{ modelo: 'PRUEBA - Paquete', cuando: 'x', filas: [{ desc: 'Hb', cod: '85018', tipo: 'D', lab: ['', '', ''] }] }],
      dosis: [{ nombre: 'JARABEX' }], medicamentos: [{ nombre: 'JARABEX', enfermedades: 'resfrio' }] }));
    await a.page.evaluate(() => window.HIS.store.config.set({ estab: 'PS Prueba', nombreResp: 'Jefa, Prueba', dniResp: '12345678' }));
    await guardarAtencion(a.page, { nombre: 'Prueba Uno, Ana', dni: '11111111', cod: 'J00X' }); await sincronizar(a.page);

    const b = await aceptar(await invitar(a.page, 'Obste Prueba', 'Obstetricia'), 'obste'); apps.push(b);
    await tab(b.page, 'atenciones');
    await conTexto(b.page, '#tbody', 'Prueba Uno, Ana');
    const fila = b.page.locator('#tbody tr', { hasText: 'Prueba Uno, Ana' });
    assert.match(await fila.innerText(), /Jefa Prueba/);
    assert.equal(await fila.locator('[data-ed],[data-del]').count(), 0);
    assert.equal(await fila.locator('[data-rep]').count(), 1);
    const c = await b.page.evaluate(() => window.HIS.store.config.get());
    assert.deepEqual([c.estab, c.ups, c.nombreResp, c.dniResp], ['PS Prueba', 'Obstetricia', '', '']);
    // tiene los paquetes HIS, y nada de lo que no se comparte
    assert.equal(await b.page.locator('#cliPaq details').count(), 1);
    for (const p of ['atenciones', 'pacientes', 'historial', 'equipo']) { await tab(b.page, p); assert.doesNotMatch(await b.page.innerText('body'), /medicament|dosis|jarabex|manual/i); }
    assert.equal(await b.page.evaluate(async () => (await Promise.all(['dosis', 'medicamentos', 'manual-indice'].map((k) => window.HIS.store.archivos.get(k)))).filter(Boolean).length), 0);
    // una integrante no tiene los botones de la administradora
    assert.equal(await b.page.locator('#eqAgregar').isVisible(), false); assert.equal(await b.page.locator('#eqLista [data-acc]').count(), 0);

    // repetir: continuador en el establecimiento (la vio la jefa), nuevo en su servicio
    await tab(b.page, 'atenciones'); await fila.locator('[data-rep]').click();
    const on = (g) => b.page.locator(`[data-p="${g}"] button.on`).getAttribute('data-v');
    assert.deepEqual([await on('estab'), await on('serv')], ['C', 'N']);
    const cod = b.page.locator('#dxBox .cod').first(); await cod.fill('Z3491'); await cod.press('Enter'); await b.page.click('#btnSave');
    await conTexto(b.page, '#listTitle', '2, 1 tuya'); await foto(b.page, 'atenciones-obste');
    assert.match(await texto(b.page, '#kpis'), /^1\s+atenciones/); // los conteos, solo lo propio
    await b.page.click('#quienSeg [data-v="mias"]'); assert.equal(await b.page.locator('#tbody tr').count(), 1);
    await b.page.click('#quienSeg [data-v="todas"]');
    // la hoja lleva solo lo suyo
    await b.page.click('#btnExportar'); await conTexto(b.page, '#expCuenta', '1 atenci'); await b.page.click('#expDlg [data-close]');
    await sincronizar(b.page); await sincronizar(a.page);

    await tab(a.page, 'pacientes'); await a.page.locator('#pacTbody [data-ficha]').first().click();
    await conTexto(a.page, '#fpAtenciones', 'Obste Prueba'); assert.match(await texto(a.page, '#fpAtenciones'), /Tú/); await foto(a.page, 'ficha');
    await a.page.click('#pacDlg [data-close]');
    // cargar un respaldo con HIS que aquí no están avisa a nombre de quién se comparten; cancelar no carga nada
    const aviso = a.page.waitForEvent('dialog').then(async (d) => { const m = d.message(); await d.dismiss(); return m; });
    await a.page.setInputFiles('#fileRestore', { name: 'r.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ formato: 'registroHIS', version: 2, pacientes: [], atenciones: [{ id: 'de-otra', dx: [] }] })) });
    assert.match(await aviso, /1 de esas HIS se compartirán con el equipo como hechas por Jefa Prueba/);
    assert.equal(await a.page.evaluate(async () => (await window.HIS.store.atenciones.todas()).length), 1);
    // aunque una HIS ajena llegara con código en la fecha, la ficha la muestra como texto
    await a.page.evaluate(async () => { const { abrirDB } = await import('/js/db.js'); const db = await abrirDB(indexedDB); const [h] = await window.HIS.store.ajenas.todas(); await db.put('ajenas', { ...h, id: 'xss', anio: '<img src=x onerror="window.malo=1">' }); });
    await a.page.locator('#pacTbody [data-ficha]').first().click(); await conTexto(a.page, '#fpAtenciones', '<img'); assert.equal(await a.page.evaluate(() => window.malo), undefined);
    await a.page.click('#pacDlg [data-close]'); await a.page.evaluate(async () => { const { abrirDB } = await import('/js/db.js'); await (await abrirDB(indexedDB)).delete('ajenas', 'xss'); });

    const e = await aceptar(await invitar(a.page, 'Enfe Prueba', 'Enfermería'), 'enfe'); apps.push(e);
    await tab(e.page, 'atenciones'); await conTexto(e.page, '#listTitle', '(2, 0 tuyas)');
    await sincronizar(a.page); await conTexto(a.page, '#eqLista', 'usuario enfe'); await foto(a.page, 'panel-jefa');

    a.page.on('dialog', (d) => d.accept());
    await a.page.locator('.eq-per', { hasText: 'Enfe Prueba' }).locator('[data-acc="quitar"]').click();
    await conTexto(a.page, '#eqLista', 'Sin acceso');
    await e.page.evaluate(() => document.querySelector('#eqSync').click());
    await e.page.waitForSelector('#tabs [data-tab="equipo"]', { state: 'hidden' });
    assert.equal(await e.page.evaluate(async () => (await window.HIS.store.ajenas.todas()).length + (await window.HIS.store.pacientes.todos()).length), 0);
  } finally { for (const x of apps) await x.cerrar(); }
});

test('salir y volver a entrar; otra persona no puede subir las HIS de la dueña; la sesión sigue al recargar', async () => {
  const a = await abrir(); let b;
  try {
    const { page } = a; await crearJefa(a);
    await guardarAtencion(page, { nombre: 'Prueba Uno, Ana', dni: '11111111' }); await sincronizar(page);
    b = await aceptar(await invitar(page, 'Obste Prueba', 'Obstetricia'), 'obste');
    await page.reload(); await esperarApp(page, { conInstalador: true }); await alDia(page);
    assert.equal(await page.locator('dialog[open]').count(), 0); // no vuelve a preguntar nada
    page.on('dialog', (d) => d.accept());
    await tab(page, 'equipo'); await page.click('#eqSalir'); await page.waitForSelector('#eqEntrada:visible');
    assert.equal(await page.evaluate(async () => (await window.HIS.store.atenciones.todas()).length), 1);
    await page.click('#btnEqEntrar'); await llenar(page, { usuario: 'obste', contrasena: CL });
    await conTexto(page, '#eqError', 'están las HIS de Jefa Prueba');
    await llenar(page, { usuario: 'jefa', contrasena: 'equivocada' }); await conTexto(page, '#eqError', 'incorrectos');
    await llenar(page, { usuario: ' JEFA ', contrasena: CL }); await page.waitForSelector('#tabs [data-tab="equipo"]:visible'); await alDia(page);
    await esperarQue(page, async () => (await window.HIS.store.pacientes.todos()).length === 1);
    await tab(page, 'equipo'); await page.click('#eqClave'); await llenar(page, { actual: 'equivocada', nueva: 'clave-nueva-2', repetida: 'clave-nueva-2' }); await conTexto(page, '#eqError', 'incorrectos');
    await llenar(page, { actual: CL }); await page.waitForFunction(() => !document.querySelector('#eqDlg').open); await alDia(page);
  } finally { await a.cerrar(); if (b) await b.cerrar(); }
});

test('sin conectar se pregunta una sola vez; una invitación gastada lo dice; en teléfono y oscuro nada se desborda', async () => {
  const a = await abrir({ contexto: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark' } });
  try {
    const { page } = a;
    await page.click('#eqCerrar'); await esperarQue(page, () => window.HIS.store.kv.get('equipoInicio')); await page.reload(); await esperarApp(page, { conInstalador: true });
    assert.equal(await page.locator('dialog[open]').count(), 0);
    await page.evaluate(() => { location.hash = `#invitacion=${'A'.repeat(43)}`; }); await conTexto(page, '#eqAyuda', 'ya se usó, venció'); await page.click('#eqCerrar');
    await page.click('#btnEqEntrar'); await page.click('#eqBotones >> text=Tengo un código');
    await llenar(page, { codigo: CODIGO, nombre: 'Jefa Prueba', area: 'Medicina', usuario: 'jefa', nueva: CL, repetida: `${CL}x` }); await conTexto(page, '#eqError', 'no son iguales');
    await llenar(page, { repetida: CL }); await page.waitForSelector('#tabs [data-tab="equipo"]:visible'); await alDia(page);
    await guardarAtencion(page, { nombre: 'Prueba Uno, Ana', dni: '11111111' });
    for (const t of ['atenciones', 'equipo']) { await tab(page, t); await foto(page, `tel-${t}`); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 1, t); }
  } finally { await a.cerrar(); }
});
