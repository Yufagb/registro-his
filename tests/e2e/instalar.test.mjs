import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrirApp, pacientes } from './ayuda.mjs';

const HISP = 'tests/fixtures/instalador_falso.hisp';
const XLSX_FALSO = 'tests/fixtures/hc_falso.xlsx';
const CLAVE = 'prueba123';

const conteos = (page) => page.evaluate(async () => {
  const s = window.HIS.store;
  const [p, c] = [(await s.pacientes.todos()).length, (await s.copias()).length];
  const claves = await new Promise((ok, mal) => {
    const r = window.HIS.db.raw.transaction('archivos').objectStore('archivos').getAllKeys();
    r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error);
  });
  return { pacientes: p, copias: c, archivos: claves.length };
});

async function instalar(page, archivo, clave) {
  await page.setInputFiles('#instArchivo', archivo);
  await page.fill('#instClave', clave);
  await page.click('#instInstalar');
}
const mensaje = (page, texto) => page.waitForFunction((t) => document.querySelector('#instMsg').textContent.includes(t), texto, { timeout: 30000 });

test('primer arranque: sin instalador aparece la pantalla Cargar instalador', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    assert.ok(await page.locator('#instDlg[open]').count());
    assert.ok(await page.locator('#instArchivo').isVisible());
    assert.ok(await page.locator('#instClave').isVisible());
    // se puede seguir sin instalador
    await page.click('#instContinuar');
    assert.equal(await page.locator('#instDlg[open]').count(), 0);
    await page.click('#tabs [data-tab="pacientes"]');
    assert.ok(await page.locator('#pacNuevo').isVisible());
  } finally { await app.cerrar(); }
});

test('instalación correcta: pacientes, manual, dosis y datos del establecimiento', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    await instalar(page, HISP, CLAVE);
    await mensaje(page, 'Instalado:');
    const msg = await page.textContent('#instMsg');
    assert.match(msg, /Instalado: \d+ pacientes, manual de 3 páginas/);
    const n = (await pacientes(page)).length;
    assert.ok(n > 0);
    assert.ok(msg.includes(`${n} pacientes`));
    await page.click('#instContinuar');
    await page.click('#tabs [data-tab="pacientes"]');
    assert.ok((await page.locator('#pacTbody tr').count()) >= 1);
    assert.match(await page.textContent('#pacTitulo'), new RegExp(`Pacientes \\(${n}\\)`));
    const r = await page.evaluate(async () => {
      const a = window.HIS.store.archivos;
      const pdf = await a.get('manual.pdf');
      return {
        pdf: pdf instanceof ArrayBuffer && pdf.byteLength > 0,
        indice: (await a.get('manual-indice')).paginas.length,
        dosis: Object.keys((await a.get('dosis')) || {}).length,
        meds: (await a.get('medicamentos')).length,
        modelos: (await a.get('modelos')).length,
        ver: (await a.get('instalador-version')).version,
      };
    });
    assert.equal(r.pdf, true);
    assert.equal(r.indice, 3);
    assert.ok(r.dosis > 0);
    assert.equal(r.meds, 2);
    assert.equal(r.modelos, 1);
    assert.equal(r.ver, '2026-12-09-prueba');
    assert.match(await page.textContent('#subTitle'), /PS Prueba/);
  } finally { await app.cerrar(); }
});

test('el instalador no pisa los datos generales que ya cambió la usuaria', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    await page.evaluate(() => window.HIS.store.config.set({ estab: 'MI PUESTO' }));
    await instalar(page, HISP, CLAVE);
    await mensaje(page, 'Instalado:');
    const c = await page.evaluate(() => window.HIS.store.config.get());
    assert.equal(c.estab, 'MI PUESTO');
    assert.equal(c.nombreResp, 'Medica, Prueba');
  } finally { await app.cerrar(); }
});

test('Foco 2: contraseña equivocada o archivo que no es instalador no cambian nada', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    const antes = await conteos(page);
    await instalar(page, HISP, 'mala');
    await mensaje(page, 'Contraseña incorrecta');
    assert.deepEqual(await conteos(page), antes);
    await instalar(page, XLSX_FALSO, CLAVE);
    await mensaje(page, 'Ese archivo no es un instalador');
    assert.deepEqual(await conteos(page), antes);
    assert.equal(antes.copias, 0);
    assert.equal(await page.evaluate(() => window.HIS.store.archivos.get('instalador-version')), undefined);
  } finally { await app.cerrar(); }
});

test('reinstalar desde el menú ⚙ no duplica pacientes y guarda una copia antes', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    await instalar(page, HISP, CLAVE);
    await mensaje(page, 'Instalado:');
    await page.click('#instContinuar');
    const antes = await conteos(page);
    await page.click('#btnCfg');
    await page.click('text=Actualizar instalador');
    await page.waitForSelector('#instDlg[open]');
    await page.evaluate(() => { document.querySelector('#instMsg').textContent = ''; });
    await instalar(page, HISP, CLAVE);
    await mensaje(page, 'Instalado:');
    const despues = await conteos(page);
    assert.equal(despues.pacientes, antes.pacientes);
    assert.equal(despues.archivos, antes.archivos);
    assert.equal(despues.copias, antes.copias + 1);
    const copias = await page.evaluate(() => window.HIS.store.copias());
    assert.equal(copias.at(-1).motivo, 'antes de instalar');
  } finally { await app.cerrar(); }
});

test('contraseña correcta pero instalador incompleto (sin dosis.json): mensaje claro y nada cambia', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    const antes = await conteos(page);
    await instalar(page, 'tests/fixtures/instalador_incompleto.hisp', CLAVE);
    await mensaje(page, 'Ese instalador está incompleto o dañado');
    assert.deepEqual(await conteos(page), antes);
    assert.equal(antes.copias, 0);
  } finally { await app.cerrar(); }
});

test('instalador con el índice del manual en forma incorrecta (lista suelta) se rechaza y nada cambia', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    const antes = await conteos(page);
    await instalar(page, 'tests/fixtures/instalador_forma_vieja.hisp', CLAVE);
    await mensaje(page, 'Ese instalador está incompleto o dañado');
    assert.deepEqual(await conteos(page), antes);
  } finally { await app.cerrar(); }
});
