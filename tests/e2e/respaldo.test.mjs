import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { abrirApp, guardarAtencion, atenciones } from './ayuda.mjs';

const FIXTURE_V1 = 'tests/fixtures/respaldo_v1.json';
const ANA = { nombre: 'Prueba Uno, Ana', dni: '11111111', cod: 'J00X' };

// showSaveFilePicker simulado: devuelve un handle falso que registra escrituras y llamadas.
const conArchivoFalso = {
  antes: (context) => context.addInitScript(() => {
    window.__escrituras = [];
    window.__llamadas = [];
    window.__permiso = 'granted';
    window.showSaveFilePicker = async () => ({
      kind: 'file', name: 'respaldo.json',
      queryPermission: async () => { window.__llamadas.push('query'); return window.__permiso; },
      requestPermission: async () => { window.__llamadas.push('request'); window.__permiso = 'granted'; return 'granted'; },
      createWritable: async () => {
        if (window.__fallar) throw new Error('disco lleno');
        let txt = '';
        return {
          write: async (d) => { txt += d; window.__enCurso = true; if (window.__puerta) await window.__puerta; },
          close: async () => { window.__enCurso = false; window.__escrituras.push(txt); },
        };
      },
    });
  }),
};
const sinSelectorDeArchivos = {
  antes: (context) => context.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true });
  }),
};

async function irAMes(page, texto) {
  for (let i = 0; i < 24 && !(await page.textContent('#mLabel')).includes(texto); i++) await page.click('#mPrev');
  assert.match(await page.textContent('#mLabel'), new RegExp(texto));
}

test('Cargar respaldo v1: 4 atenciones en octubre de 2026 y copia interna previa', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    page.on('dialog', (d) => d.accept());
    await page.setInputFiles('#fileRestore', FIXTURE_V1);
    await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('Respaldo cargado'));
    assert.equal((await atenciones(page)).length, 4);
    await irAMes(page, '2026');
    await irAMes(page, 'Octubre 2026');
    await page.click('#viewSeg [data-v="mes"]');
    assert.equal(await page.locator('#tbody tr').count(), 4);
    const copias = await page.evaluate(() => window.HIS.store.copias());
    assert.ok(copias.some((c) => c.motivo === 'antes de cargar respaldo'));
  } finally {
    await app.cerrar();
  }
});

test('Guardar respaldo descarga un JSON con version 2 y anota la fecha', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await guardarAtencion(page, ANA);
    const [descarga] = await Promise.all([page.waitForEvent('download'), page.click('#btnBackup')]);
    assert.match(descarga.suggestedFilename(), /^respaldo HIS .*\.json$/);
    const json = JSON.parse(await readFile(await descarga.path(), 'utf8'));
    assert.equal(json.version, 2);
    assert.equal(json.atenciones.length, 1);
    assert.equal(json.kv.respaldoHandle, undefined);
    assert.ok(await page.evaluate(() => window.HIS.store.kv.get('ultimoRespaldo')));
  } finally {
    await app.cerrar();
  }
});

test('respaldo automático: al guardar una atención se escribe el archivo en 3 s', async () => {
  const app = await abrirApp(conArchivoFalso);
  try {
    const { page } = app;
    await page.click('#btnRespaldoAuto');
    await page.waitForFunction(() => document.querySelector('#respaldoEstado').textContent.includes('activo'));
    await guardarAtencion(page, ANA);
    // al elegir el archivo ya se escribió un respaldo (vacío); lo que se espera es el de la atención
    await page.waitForFunction((n) => window.__escrituras.some((t) => t.includes(n)), ANA.nombre, { timeout: 3000 });
    const json = JSON.parse(await page.evaluate(() => window.__escrituras.at(-1)));
    assert.equal(json.version, 2);
    assert.ok(json.atenciones.some((a) => a.nombre === ANA.nombre));
    assert.equal(await page.locator('#avisoRespaldoPermiso').isVisible(), false);
    // la fecha del último respaldo se anota sin provocar un bucle de escrituras
    assert.ok(await page.evaluate(() => window.HIS.store.kv.get('ultimoRespaldo')));
    const n = await page.evaluate(() => window.__escrituras.length);
    await page.waitForTimeout(3500);
    assert.equal(await page.evaluate(() => window.__escrituras.length), n);
  } finally {
    await app.cerrar();
  }
});

test('Foco 5: si caduca el permiso del archivo queda un aviso persistente que lo reactiva', async () => {
  const app = await abrirApp(conArchivoFalso);
  try {
    const { page } = app;
    await page.click('#btnRespaldoAuto');
    await page.waitForFunction(() => document.querySelector('#respaldoEstado').textContent.includes('activo'));
    const antes = await page.evaluate(() => window.__escrituras.length);
    await page.evaluate(() => { window.__permiso = 'prompt'; });
    await guardarAtencion(page, ANA);
    const aviso = page.locator('#avisoRespaldoPermiso');
    await aviso.waitFor({ state: 'visible', timeout: 5000 });
    assert.match(await aviso.textContent(), /Reactivar respaldo automático/);
    assert.equal(await page.evaluate(() => window.__escrituras.length), antes);
    await page.waitForTimeout(4000);
    assert.ok(await aviso.isVisible(), 'el aviso no se cierra solo');

    await page.click('#btnReactivarRespaldo');
    await page.waitForFunction(() => window.__llamadas.includes('request'));
    await aviso.waitFor({ state: 'hidden', timeout: 5000 });
    // al reactivar se escribe un respaldo con lo pendiente
    await page.waitForFunction((n) => window.__escrituras.length > n, antes, { timeout: 5000 });
    assert.ok((await page.evaluate(() => window.__escrituras.at(-1))).includes(ANA.nombre));
  } finally {
    await app.cerrar();
  }
});

test('Foco 5: sin showSaveFilePicker y con el último respaldo de hace más de 7 días hay recordatorio', async () => {
  const app = await abrirApp(sinSelectorDeArchivos);
  try {
    const { page } = app;
    assert.equal(await page.locator('#btnRespaldoAuto').isVisible(), false);
    assert.equal(await page.locator('#avisoRespaldoSemana').isVisible(), false);
    await guardarAtencion(page, ANA);
    const hace8 = new Date(Date.now() - 8 * 86400000).toISOString();
    await page.evaluate((f) => window.HIS.store.kv.set('ultimoRespaldo', f), hace8);
    await page.reload();
    await page.waitForFunction(() => window.HIS && window.HIS.listo === true);
    const aviso = page.locator('#avisoRespaldoSemana');
    await aviso.waitFor({ state: 'visible', timeout: 5000 });
    assert.match(await aviso.textContent(), /Guardar respaldo/);
    // guardar el respaldo quita el recordatorio
    await Promise.all([page.waitForEvent('download'), page.click('#btnRespaldoSemana')]);
    await aviso.waitFor({ state: 'hidden', timeout: 5000 });
  } finally {
    await app.cerrar();
  }
});

async function activarAuto(page) {
  await page.click('#btnRespaldoAuto');
  await page.waitForFunction(() => document.querySelector('#respaldoEstado').textContent.includes('activo'));
}

test('si falla la escritura queda un aviso persistente y el estado deja de decir activo', async () => {
  const app = await abrirApp(conArchivoFalso);
  try {
    const { page } = app;
    await activarAuto(page);
    await page.evaluate(() => { window.__fallar = true; });
    const antes = await page.evaluate(() => window.__escrituras.length);
    await guardarAtencion(page, ANA);
    const aviso = page.locator('#avisoRespaldoFallo');
    await aviso.waitFor({ state: 'visible', timeout: 5000 });
    assert.doesNotMatch(await page.textContent('#respaldoEstado'), /activo/);
    await page.waitForTimeout(4000);
    assert.ok(await aviso.isVisible(), 'el aviso no se cierra solo');
    // reintentar mientras sigue fallando: el aviso se queda y ofrece otras salidas
    await page.click('#btnReintentarRespaldo');
    await page.waitForTimeout(500);
    assert.ok(await aviso.isVisible());
    assert.ok(await page.locator('#btnOtroArchivo').isVisible());
    assert.ok(await page.locator('#btnDescargarFallo').isVisible());
    assert.equal(await page.evaluate(() => window.__escrituras.length), antes);
    // se arregla el problema y se reintenta
    await page.evaluate(() => { window.__fallar = false; });
    await page.click('#btnReintentarRespaldo');
    await aviso.waitFor({ state: 'hidden', timeout: 5000 });
    assert.match(await page.textContent('#respaldoEstado'), /activo/);
    assert.ok((await page.evaluate(() => window.__escrituras.at(-1))).includes(ANA.nombre));
  } finally {
    await app.cerrar();
  }
});

test('un cambio que llega durante una escritura termina en una escritura posterior', async () => {
  const app = await abrirApp(conArchivoFalso);
  try {
    const { page } = app;
    await activarAuto(page);
    await page.evaluate(() => { window.__puerta = new Promise((ok) => { window.__abrir = ok; }); });
    await guardarAtencion(page, ANA);
    await page.waitForFunction(() => window.__enCurso === true, null, { timeout: 5000 });
    // la escritura sigue abierta: llega otra atención
    await guardarAtencion(page, { nombre: 'Prueba Dos, Beto', dni: '22222222' });
    await page.evaluate(() => { window.__puerta = null; window.__abrir(); });
    await page.waitForFunction(() => window.__escrituras.some((t) => t.includes('Prueba Dos, Beto')), null, { timeout: 8000 });
  } finally {
    await app.cerrar();
  }
});

test('al esconder o cerrar la ventana se escribe sin esperar los 2 s', async () => {
  const app = await abrirApp(conArchivoFalso);
  try {
    const { page } = app;
    await activarAuto(page);
    await guardarAtencion(page, ANA);
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await page.waitForFunction((n) => window.__escrituras.some((t) => t.includes(n)), ANA.nombre, { timeout: 1000 });
  } finally {
    await app.cerrar();
  }
});

test('guardar el estado de la nube (claves del equipo) no reescribe el respaldo automático', async () => {
  const app = await abrirApp(conArchivoFalso);
  try {
    const { page } = app;
    await page.click('#btnRespaldoAuto');
    await page.waitForFunction(() => document.querySelector('#respaldoEstado').textContent.includes('activo'));
    await page.waitForFunction(() => window.__escrituras.length > 0);
    await page.waitForTimeout(2500);
    const n = await page.evaluate(() => window.__escrituras.length);
    await page.evaluate(async () => {
      await window.HIS.store.kv.set('nubeEstado', { huella: 'x', partes: {} });
      await window.HIS.store.kv.set('configInstalador', { estab: 'Prueba' });
    });
    await page.waitForTimeout(3500);
    assert.equal(await page.evaluate(() => window.__escrituras.length), n);
  } finally {
    await app.cerrar();
  }
});
