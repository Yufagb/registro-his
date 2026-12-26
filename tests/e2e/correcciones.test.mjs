// Correcciones de la revisión final: seguridad de los datos (C1–C10) y pendientes del padrón (D1).
// Datos inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { abrirApp, esperarApp, guardarAtencion, atenciones, pacientes, carpetaTemporal, exportar, esperarQue } from './ayuda.mjs';

const XLSX = createRequire(import.meta.url)('xlsx');
const HISP = 'tests/fixtures/instalador_falso.hisp';
const HISP_VIEJO = 'tests/fixtures/instalador_viejo.hisp';
const XLSX_FALSO = 'tests/fixtures/hc_falso.xlsx';
const CLAVE = 'prueba123';
const ANA = { nombre: 'Prueba Uno, Ana', dni: '11111111', cod: 'J00X' };

async function instalar(page, archivo) {
  await page.setInputFiles('#instArchivo', archivo);
  await page.fill('#instClave', CLAVE);
  await page.click('#instInstalar');
}
const mensaje = (page, texto) => page.waitForFunction((t) => document.querySelector('#instMsg').textContent.includes(t), texto, { timeout: 30000 });
const esperar = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 8000 });
const sucioListo = (page) => page.waitForTimeout(100); // revisarSucio corre en un setTimeout(0)
const porId = (l) => [...l].sort((a, b) => a.id.localeCompare(b.id));

async function importarPadron(page) {
  await page.click('#tabs [data-tab="pacientes"]');
  await page.setInputFiles('#pacArchivo', XLSX_FALSO);
  await esperar(page, () => /nuevos/.test(document.querySelector('#pacResumen').textContent));
}

// Escribe un respaldo en un archivo temporal y lo carga con "Cargar respaldo".
async function cargarRespaldo(page, obj) {
  const dir = await carpetaTemporal('his-resp-');
  const f = join(dir, 'respaldo.json');
  await writeFile(f, JSON.stringify(obj));
  page.once('dialog', (d) => d.accept());
  await page.setInputFiles('#fileRestore', f);
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}

test('C1: editar una atención vieja no deshace la corrección del nombre hecha en la ficha', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await guardarAtencion(page, { nombre: 'Prueba Cinco, Elza', dni: '55555551' });
    const [p] = await pacientes(page);
    await page.evaluate((id) => window.HIS.abrirFicha(id), p.id);
    await page.waitForSelector('#pacDlg[open]');
    await page.fill('#fp_nombre', 'Prueba Cinco, Elsa');
    await page.click('#fpGuardar');
    await esperarQue(page, async () => (await window.HIS.store.pacientes.todos())[0].nombre === 'Prueba Cinco, Elsa');
    await page.click('#pacDlg [data-close]');
    // edita la atención vieja (que guardó "Elza") y solo cambia el código
    await page.click('#tbody [data-ed]');
    const cod = page.locator('#dxBox .cod').first();
    await cod.fill('A09X');
    await cod.press('Enter');
    await page.click('#btnSave');
    await esperarQue(page, async () => (await window.HIS.store.atenciones.todas())[0].dx[0].cod === 'A09X');
    const ps = await pacientes(page);
    assert.equal(ps.length, 1);
    assert.equal(ps[0].nombre, 'Prueba Cinco, Elsa', 'el nombre corregido se mantiene');
  } finally { await app.cerrar(); }
});

test('C8: una atención editada conserva su mes aunque se mire otro mes al guardar', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await guardarAtencion(page, ANA);
    const [a0] = await atenciones(page);
    await page.click('#tbody [data-ed]');
    await page.click('#mPrev');
    const cod = page.locator('#dxBox .cod').first();
    await cod.fill('A09X');
    await cod.press('Enter');
    await page.click('#btnSave');
    await esperarQue(page, async () => (await window.HIS.store.atenciones.todas())[0].dx[0].cod === 'A09X');
    const [a1] = await atenciones(page);
    assert.deepEqual([a1.anio, a1.mes, a1.dia], [a0.anio, a0.mes, a0.dia]);
  } finally { await app.cerrar(); }
});

test('C5: Editar y Repetir preguntan antes de reemplazar una atención a medio escribir', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await guardarAtencion(page, ANA);
    await page.fill('#p_nombre', 'Prueba Seis, Fe');
    await page.keyboard.press('Escape');
    await sucioListo(page);
    for (const sel of ['#tbody [data-ed]', '#tbody [data-rep]']) {
      let msg = null;
      page.once('dialog', (d) => { msg = d.message(); d.dismiss(); });
      await page.click(sel);
      assert.match(msg || '', /sin guardar/, sel);
      assert.equal(await page.inputValue('#p_nombre'), 'Prueba Seis, Fe', 'lo escrito sigue ahí');
    }
    page.once('dialog', (d) => d.accept());
    await page.click('#tbody [data-ed]');
    assert.equal(await page.inputValue('#p_nombre'), ANA.nombre);
  } finally { await app.cerrar(); }
});

test('C5: la ficha pregunta antes de cerrarse con cambios sin guardar (fondo, Escape y Cerrar)', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await page.click('#tabs [data-tab="pacientes"]');
    // sin cambios se cierra sin preguntar
    await page.click('#pacNuevo');
    await page.waitForSelector('#pacDlg[open]');
    let pregunto = false;
    const espia = (d) => { pregunto = true; d.dismiss(); };
    page.on('dialog', espia);
    await page.click('#pacDlg [data-close]');
    assert.equal(await page.locator('#pacDlg[open]').count(), 0);
    assert.equal(pregunto, false);
    page.off('dialog', espia);

    await page.click('#pacNuevo');
    await page.waitForSelector('#pacDlg[open]');
    await page.fill('#fp_nombre', 'Prueba Siete, Gil');
    const cierres = [
      ['fondo', () => page.mouse.click(3, 3)],
      ['Escape', () => page.keyboard.press('Escape')],
      ['Cerrar', () => page.click('#pacDlg [data-close]')],
    ];
    for (const [nombre, cerrar] of cierres) {
      let msg = null;
      page.once('dialog', (d) => { msg = d.message(); d.dismiss(); });
      await cerrar();
      await page.waitForTimeout(100);
      assert.match(msg || '', /cambios sin guardar/, nombre);
      assert.equal(await page.locator('#pacDlg[open]').count(), 1, `${nombre}: la ficha sigue abierta`);
      assert.equal(await page.inputValue('#fp_nombre'), 'Prueba Siete, Gil');
    }
    page.once('dialog', (d) => d.accept());
    await page.click('#pacDlg [data-close]');
    assert.equal(await page.locator('#pacDlg[open]').count(), 0);
    assert.equal((await pacientes(page)).length, 0, 'no se guardó nada');
  } finally { await app.cerrar(); }
});

test('C3: restaurar la copia interna de antes de importar el padrón vuelve a ese estado', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await page.evaluate(() => window.HIS.store.archivos.set('dosis', [{ nombre: 'Prueba' }])); // con tabla de dosis
    await guardarAtencion(page, ANA);
    const antes = { p: porId(await pacientes(page)), a: porId(await atenciones(page)) };
    await importarPadron(page);
    assert.ok((await pacientes(page)).length > antes.p.length);

    await page.click('#btnCfg');
    const fila = page.locator('#cfgCopias [data-copia]', { hasText: 'antes de importar padrón' });
    await fila.waitFor();
    assert.match(await fila.textContent(), /1 pacientes · 1 atenciones/);
    // Descargar: JSON con el mismo formato de un respaldo
    const [descarga] = await Promise.all([page.waitForEvent('download'), fila.locator('[data-acc="descargar"]').click()]);
    const json = JSON.parse(await readFile(await descarga.path(), 'utf8'));
    assert.equal(json.formato, 'registroHIS');
    assert.equal(json.atenciones.length, 1);

    let msg = null;
    const dialogo = page.waitForEvent('dialog').then((d) => { msg = d.message(); return d.accept(); });
    await fila.locator('[data-acc="restaurar"]').click();
    await dialogo;
    assert.match(msg || '', /Se reemplazarán TODOS los pacientes/);
    assert.match(msg || '', /antes de restaurar copia/);
    assert.match(msg || '', /respaldo automático activo, ese archivo se volverá a escribir/);
    assert.match(msg || '', /volver a aprobar la tabla de dosis/);
    assert.doesNotMatch(msg || '', /las dosis y el archivo de respaldo automático no cambian/);
    await esperarQue(page, (n) => window.HIS.store.pacientes.todos().then((x) => x.length === n), antes.p.length);
    assert.deepEqual(porId(await pacientes(page)), antes.p);
    assert.deepEqual(porId(await atenciones(page)), antes.a);
    const motivos = (await page.evaluate(() => window.HIS.store.copias())).map((c) => c.motivo);
    assert.ok(motivos.includes('antes de restaurar copia'));
    // la lista de pacientes se refresca sin recargar
    await esperar(page, () => /Pacientes \(1\)/.test(document.querySelector('#pacTitulo').textContent));
  } finally { await app.cerrar(); }
});

test('C6: instalar y después cargar un respaldo: ganan los datos generales del respaldo', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    await instalar(page, HISP);
    await mensaje(page, 'Instalado:');
    await page.click('#instContinuar');
    await esperar(page, () => document.querySelector('#subTitle').textContent.includes('PS Prueba'));
    // ella escribe a mano la línea 1 del sello en este equipo
    await page.click('#btnCfg');
    await page.fill('#c_sello1', 'Sello escrito aquí');
    await page.click('#cfgDlg .df [data-close]');
    await cargarRespaldo(page, {
      formato: 'registroHIS', version: 2, pacientes: [], atenciones: [], kv: {},
      config: { estab: 'PS Respaldo', nombreResp: 'Medica, Respaldo', sello1: 'Sello del respaldo' },
    });
    await esperar(page, () => document.querySelector('#subTitle').textContent.includes('PS Respaldo'));
    assert.match(await page.textContent('#subTitle'), /Medica, Respaldo/);
    await esperar(page, () => /No se cambiaron estos datos generales.*Sello línea 1/.test(document.querySelector('#toast').textContent));
    const cfg = await page.evaluate(() => window.HIS.store.config.get());
    assert.equal(cfg.sello1, 'Sello escrito aquí');
  } finally { await app.cerrar(); }
});

test('C7: un respaldo con la tabla de dosis aprobada desbloquea la calculadora sin recargar', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    await instalar(page, HISP);
    await mensaje(page, 'Instalado:');
    await page.click('#instContinuar');
    await page.click('#tabs [data-tab="dosis"]');
    await page.click('#dosisAprobar');
    await page.locator('#dosisKg').waitFor();
    const respaldo = await page.evaluate(() => window.HIS.store.exportarRespaldo());
    assert.ok(respaldo.kv.dosisAprobada);
    // se borra la aprobación de la base y se recarga: vuelve a pedir la revisión
    await page.evaluate(() => new Promise((ok, mal) => {
      const t = window.HIS.db.raw.transaction('kv', 'readwrite');
      t.objectStore('kv').delete('dosisAprobada');
      t.oncomplete = ok; t.onerror = () => mal(t.error);
    }));
    await page.reload();
    await esperarApp(page);
    await page.click('#tabs [data-tab="dosis"]');
    await page.locator('#dosisAprobar').waitFor();
    await page.evaluate((r) => window.HIS.store.importarRespaldo(r), respaldo);
    await page.locator('#dosisKg').waitFor({ timeout: 5000 });
  } finally { await app.cerrar(); }
});

test('C9: un laboratorio {RN|RP} del paquete queda vacío, con pista, por revisar y nunca llega al Excel', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await page.evaluate(() => window.HIS.store.archivos.set('modelos', [{ modelo: 'PRUEBA - Marcadores', cuando: 'prueba', filas: [
      { desc: 'Tamizaje de prueba', cod: '85018', tipo: 'D', lab: ['{RN|RP}', '', ''] },
      { desc: 'Control de prueba', cod: 'Z3491', tipo: 'D', lab: ['{EG}', '', ''] },
    ] }]));
    await page.locator('#cliPaq summary').waitFor();
    await page.fill('#p_nombre', 'Prueba Ocho, Ines');
    await page.keyboard.press('Escape');
    await page.fill('#p_edad', '25');
    await page.click('[data-p="sexo"] button[data-v="F"]');
    await page.click('#cliPaq summary');
    await page.click('#cliPaq [data-paq="0"]');
    const lab0 = page.locator('#dxBox .dx').nth(0).locator('.l0');
    const lab1 = page.locator('#dxBox .dx').nth(1).locator('.l0');
    assert.equal(await lab0.inputValue(), '');
    assert.equal(await lab0.getAttribute('placeholder'), 'RN o RP');
    assert.equal(await lab1.inputValue(), '', 'sin FUR no hay semanas: {EG} no se escribe');
    assert.match(await lab1.getAttribute('placeholder'), /semanas/);
    page.on('dialog', (d) => d.accept());
    await page.click('#btnSave');
    await esperarQue(page, () => window.HIS.store.atenciones.todas().then((x) => x.length === 1));
    const [a] = await atenciones(page);
    assert.deepEqual(a.dx[0].lab, ['', '', '']);
    assert.ok(!JSON.stringify(a.dx.map((d) => d.lab)).includes('{'));
    await page.click('#viewSeg [data-v="rev"]');
    assert.match(await page.textContent('#tbody'), /Prueba Ocho, Ines[\s\S]*Falta el laboratorio/);

    // una atención vieja guardada con el marcador literal tampoco lo lleva al Excel
    await page.evaluate(async () => {
      const [x] = await window.HIS.store.atenciones.todas();
      await window.HIS.store.atenciones.guardar({ ...x, id: 'vieja', dx: [{ cod: '85018', desc: 'Vieja', tipo: 'D', lab: ['{RN|RP}', '{X}', 'ok'] }] });
    });
    await page.click('#viewSeg [data-v="dia"]');
    const [descarga] = await exportar(page);
    const wb = XLSX.read(await readFile(await descarga.path()));
    const textos = wb.SheetNames.flatMap((n) => Object.entries(wb.Sheets[n]).filter(([k]) => !k.startsWith('!')).map(([, c]) => String(c.v ?? '')));
    assert.ok(textos.includes('ok'), 'el Excel trae los laboratorios escritos');
    assert.deepEqual(textos.filter((t) => /\{[^}]*\}/.test(t)), [], 'ningún {…} literal en el formato');
  } finally { await app.cerrar(); }
});

test('C10: cargar un instalador más viejo pide confirmación con las dos fechas', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    await instalar(page, HISP);
    await mensaje(page, 'Instalado:');
    const version = () => page.evaluate(async () => (await window.HIS.store.archivos.get('instalador-version')).version);
    assert.equal(await version(), '2026-12-09-prueba');
    let msg = null;
    page.once('dialog', (d) => { msg = d.message(); d.dismiss(); });
    await instalar(page, HISP_VIEJO);
    await mensaje(page, 'No se instaló');
    assert.match(msg || '', /15\/01\/2026/);
    assert.match(msg || '', /09\/12\/2026/);
    assert.equal(await version(), '2026-12-09-prueba', 'si cancela no cambia nada');
    page.once('dialog', (d) => d.accept());
    await instalar(page, HISP_VIEJO);
    await mensaje(page, 'Instalado:');
    assert.equal(await version(), '2026-01-15-prueba');
  } finally { await app.cerrar(); }
});

test('D1: filtros sin fecha de nacimiento y sin sexo; aviso de HC repetida', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await importarPadron(page);
    const ps = await pacientes(page);
    const filas = () => page.locator('#pacTbody tr [data-ficha]').count();
    await page.click('#pacFiltro [data-v="sinfnac"]');
    assert.equal(await filas(), ps.filter((p) => !p.fnac).length);
    assert.ok(ps.some((p) => p.fnac) && ps.some((p) => !p.fnac), 'el fixture tiene de los dos');
    await page.click('#pacFiltro [data-v="sinsexo"]');
    assert.equal(await filas(), ps.filter((p) => !p.sexo).length);
    await page.click('#pacFiltro [data-v="sinsexo"]');
    assert.equal(await filas(), ps.length);
    assert.match(await page.textContent('#pacResumen'), /sin fecha de nacimiento/);

    const conHc = ps.find((p) => p.hc);
    await page.click('#pacNuevo');
    await page.waitForSelector('#pacDlg[open]');
    await page.fill('#fp_nombre', 'Prueba Nueve, Olga');
    await page.fill('#fp_hc', conHc.hc);
    assert.match(await page.textContent('#fpAviso'), new RegExp(`Esa HC ya figura para ${conHc.nombre}`));
    await page.fill('#fp_hc', '987654');
    assert.equal(await page.textContent('#fpAviso'), '');
  } finally { await app.cerrar(); }
});
