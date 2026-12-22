import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { rm } from 'node:fs/promises';
import { abrirApp, pacientes, carpetaTemporal } from './ayuda.mjs';

const FIXTURE = 'tests/fixtures/hc_falso.xlsx';
// Contenido de hc_falso.xlsx tras importarlo (datos inventados): 9 pacientes, 4 sin DNI, 6 en el sector Alfa.

async function irAPacientes(page) {
  await page.click('#tabs [data-tab="pacientes"]');
  await page.waitForSelector('#panel-pacientes', { state: 'visible' });
}
async function importar(page) {
  await irAPacientes(page);
  const antes = await page.textContent('#pacResumen');
  await page.setInputFiles('#pacArchivo', FIXTURE);
  await page.waitForFunction((t) => {
    const r = document.querySelector('#pacResumen').textContent;
    return r.includes('Padrón importado') && r !== t;
  }, antes);
}
const filas = (page) => page.locator('#pacTbody [data-ficha]');
const fichaDe = (page, texto) => page.locator('#pacTbody tr', { hasText: texto }).locator('[data-ficha]');
async function abrirFichaDe(page, texto) {
  await fichaDe(page, texto).click();
  await page.waitForSelector('#pacDlg[open]');
}
const dePaciente = async (page, nombre) => (await pacientes(page)).find((p) => p.nombre === nombre);

test('importar el Excel de HC, filtrar sin DNI y por sector', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await importar(page);
    assert.equal(await filas(page).count(), 9);
    assert.match(await page.textContent('#pacResumen'), /9 nuevos/);
    assert.equal((await pacientes(page)).length, 9);
    // antes de importar se guarda una copia interna
    const copias = await page.evaluate(() => window.HIS.store.copias());
    assert.ok(copias.some((c) => c.motivo === 'antes de importar padrón'));

    await page.click('#pacFiltro [data-v="sindni"]');
    assert.equal(await filas(page).count(), 4);
    assert.equal(await page.locator('#pacTbody tr', { hasText: 'Rosa Mamani Cruz' }).count(), 1);
    assert.equal(await page.locator('#pacTbody tr', { hasText: 'Juan Torres' }).count(), 0);
    await page.click('#pacFiltro [data-v="sindni"]'); // quita el filtro
    assert.equal(await filas(page).count(), 9);

    await page.selectOption('#pacSector', 'Alfa');
    assert.equal(await filas(page).count(), 6);
    assert.equal(await page.locator('#pacTbody tr', { hasText: 'Carla Rios' }).count(), 0);

    await page.fill('#pacBuscar', 'torres');
    assert.equal(await filas(page).count(), 1);
  } finally {
    await app.cerrar();
  }
});

test('ficha: cambiar el sexo marca editadoEnApp; lista las atenciones; ver familia', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await importar(page);
    const rosa = await dePaciente(page, 'Rosa Mamani Cruz');
    assert.equal(rosa.editadoEnApp, false);

    await page.evaluate((pid) => Promise.all([
      { id: 'at1', anio: 2026, mes: 3, dia: 5, ts: 1, cod: 'J00X' },
      { id: 'at2', anio: 2026, mes: 4, dia: 12, ts: 2, cod: 'A09X' },
    ].map((a) => window.HIS.store.atenciones.guardar({
      id: a.id, pacienteId: pid, nombre: 'Rosa Mamani Cruz', anio: a.anio, mes: a.mes, dia: a.dia, ts: a.ts,
      dx: [{ cod: a.cod, desc: '', tipo: 'D', lab: ['', '', ''] }],
    }))), rosa.id);

    await abrirFichaDe(page, 'Rosa Mamani Cruz');
    await page.selectOption('#fp_sexo', 'F');
    await page.click('#fpGuardar');
    await page.waitForFunction(async (id) => (await window.HIS.store.pacientes.porId(id)).sexo === 'F', rosa.id);
    const guardada = await dePaciente(page, 'Rosa Mamani Cruz');
    assert.equal(guardada.sexo, 'F');
    assert.equal(guardada.editadoEnApp, true);

    // atenciones al pie, con fecha y códigos
    const ats = page.locator('#fpAtenciones [data-atencion]');
    assert.equal(await ats.count(), 2);
    assert.match(await ats.nth(0).textContent(), /12\/04\/2026.*A09X/);
    assert.match(await ats.nth(1).textContent(), /05\/03\/2026.*J00X/);

    // familia: misma ficha familiar (A-1) y mismo sector (Alfa): Juan, Rosa y Luis
    await page.click('#fpFamiliaBtn');
    const fam = page.locator('#fpFamilia [data-familiar]');
    assert.equal(await fam.count(), 3);
    const txt = await page.textContent('#fpFamilia');
    for (const n of ['Juan Torres', 'Rosa Mamani Cruz', 'Luis Condori Ramos']) assert.ok(txt.includes(n), n);
    assert.ok(!txt.includes('Zulema Inventada'), 'otra ficha y otro sector no entran');
  } finally {
    await app.cerrar();
  }
});

test('nuevo paciente con un DNI que ya existe muestra el aviso', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await importar(page);
    await page.click('#pacNuevo');
    await page.waitForSelector('#pacDlg[open]');
    await page.fill('#fp_nombre', 'Prueba Nueva, Zoe');
    await page.fill('#fp_dni', '90000002');
    assert.match(await page.textContent('#fpAviso'), /Ese DNI ya figura para Juan Torres/);
    // el aviso no bloquea: son personas distintas hasta que ella confirme
    await page.click('#fpGuardar');
    await page.waitForFunction(() => window.HIS.store.pacientes.todos().then((x) => x.length === 10));
    const zoe = await dePaciente(page, 'Prueba Nueva, Zoe');
    assert.equal(zoe.origen, 'app');
    assert.equal(zoe.editadoEnApp, true);
  } finally {
    await app.cerrar();
  }
});

test('reimportar: nuevos 0, el paciente editado va a Diferencias y se resuelve por fila', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await importar(page);
    // la fila de Carla Rios trae el DNI de Zulema Inventada: se crea aparte y queda avisada, solo con "Mantener mío"
    const conflicto = page.locator('#pacDif [data-motivo="ambiguo"]');
    assert.equal(await conflicto.count(), 1);
    assert.match(await conflicto.textContent(), /Carla Rios Paz/);
    assert.equal(await conflicto.locator('[data-acc="usar"]').count(), 0);
    await conflicto.locator('[data-acc="mantener"]').click();
    await page.waitForFunction(() => document.querySelector('#pacDifCard').hidden);
    // editar a Juan en la app: otro apellido y sexo
    await abrirFichaDe(page, 'Juan Torres');
    await page.fill('#fp_nombre', 'Juan Torres Vega');
    await page.selectOption('#fp_sexo', 'M');
    await page.click('#fpGuardar');
    await page.waitForFunction(async () => (await window.HIS.store.pacientes.todos()).some((p) => p.nombre === 'Juan Torres Vega'));
    await page.click('#pacDlg [data-close]');

    await importar(page);
    assert.match(await page.textContent('#pacResumen'), /0 nuevos/);
    assert.equal((await pacientes(page)).length, 9, 'no se duplica nada');
    assert.equal(await page.locator('#pacDifCard').isVisible(), true);
    const juan = await dePaciente(page, 'Juan Torres Vega');
    assert.equal(juan.sexo, 'M', 'lo editado en la app no se pisa');
    const dif = page.locator('#pacDif [data-motivo="editado_en_app"]');
    assert.equal(await dif.count(), 1);
    assert.match(await dif.textContent(), /Juan Torres Vega/);
    assert.equal(await page.locator('#pacDif [data-motivo="ambiguo"]').count(), 0, 'la fila repetida de Carla ya no avisa');

    // "Usar padrón": vuelve el nombre del padrón
    await dif.locator('[data-acc="usar"]').click();
    await page.waitForFunction(async () => (await window.HIS.store.pacientes.todos()).some((p) => p.nombre === 'Juan Torres'));
    await page.waitForFunction(() => document.querySelector('#pacDifCard').hidden);
    assert.equal((await pacientes(page)).length, 9);
  } finally {
    await app.cerrar();
  }
});

test('Foco 3: completar el DNI de un paciente sin DNI no lo duplica', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await importar(page);
    const rosa = await dePaciente(page, 'Rosa Mamani Cruz');
    assert.equal(rosa.dni, '');
    // en Atenciones: elige a Rosa, escribe el DNI y guarda la atención
    await page.click('#tabs [data-tab="atenciones"]');
    await page.fill('#p_nombre', 'rosa mamani');
    await page.waitForSelector('#patList div[data-j]');
    await page.keyboard.press('Enter');
    await page.fill('#p_dni', '33333333');
    await page.locator('#p_dni').dispatchEvent('change');
    const codigo = page.locator('#dxBox .cod').first();
    await codigo.fill('J00X');
    await codigo.press('Enter');
    await page.click('#btnSave');
    await page.waitForFunction(() => document.querySelector('#tbody').textContent.includes('Rosa'));

    // volver a buscarla: un solo resultado, con el DNI
    await page.fill('#p_nombre', 'rosa mamani');
    await page.waitForSelector('#patList div[data-j]');
    assert.equal(await page.locator('#patList div[data-j]').count(), 1);
    assert.match(await page.textContent('#patList'), /33333333/);
    const ps = (await pacientes(page)).filter((p) => p.nombre === 'Rosa Mamani Cruz');
    assert.equal(ps.length, 1);
    assert.equal(ps[0].id, rosa.id);
    assert.equal(ps[0].dni, '33333333');

    // y al reimportar el padrón tampoco se duplica
    await importar(page);
    assert.equal((await pacientes(page)).filter((p) => p.nombre === 'Rosa Mamani Cruz').length, 1);
    assert.equal((await pacientes(page)).length, 9);
  } finally {
    await app.cerrar();
  }
});

test('"Nueva atención de este paciente" abre Atenciones con el paciente elegido', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await importar(page);
    await abrirFichaDe(page, 'Juan Torres');
    await page.click('#fpNuevaAtencion');
    await page.waitForSelector('#panel-atenciones', { state: 'visible' });
    assert.equal(await page.inputValue('#p_nombre'), 'Juan Torres');
    assert.equal(await page.inputValue('#p_dni'), '90000002');
    assert.equal(await page.isVisible('#pacDlg'), false);
  } finally {
    await app.cerrar();
  }
});

test('"Exportar padrón a Excel": una hoja por sector con las columnas en orden', async () => {
  const app = await abrirApp();
  const dir = await carpetaTemporal('his-padron-');
  try {
    const { page } = app;
    await importar(page);
    const [descarga] = await Promise.all([page.waitForEvent('download'), page.click('#pacExportar')]);
    assert.match(descarga.suggestedFilename(), /\.xlsx$/);
    const ruta = join(dir, 'padron.xlsx');
    await descarga.saveAs(ruta);
    const py = [
      'import sys, openpyxl',
      'wb = openpyxl.load_workbook(sys.argv[1])',
      'assert sorted(wb.sheetnames) == ["ALFA", "BETA"], wb.sheetnames',
      'enc = ["HC", "PACIENTE", "DNI", "FECHA DE NACIMIENTO", "FICHA FAMILIAR", "SEXO", "PARENTESCO", "TELÉFONO", "OBSERVACIONES"]',
      'for ws in wb.worksheets:',
      '    assert [c.value for c in ws[1]] == enc, [c.value for c in ws[1]]',
      'assert wb["ALFA"].max_row == 7 and wb["BETA"].max_row == 4, (wb["ALFA"].max_row, wb["BETA"].max_row)',
      'nombres = [r[1] for r in wb["ALFA"].iter_rows(min_row=2, values_only=True)]',
      'assert "Juan Torres" in nombres and "Rosa Mamani Cruz" in nombres, nombres',
      'print("ok")',
    ].join('\n');
    assert.equal(execFileSync('python', ['-I', '-c', py, ruta], { encoding: 'utf8' }).trim(), 'ok');
  } finally {
    await app.cerrar();
    await rm(dir, { recursive: true, force: true });
  }
});

test('"Usar padrón" no copia un DNI que ya figura para otro paciente', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await importar(page);
    // Juan queda editado en la app con otro DNI, y otra persona toma el DNI que trae el padrón
    await page.evaluate(async () => {
      const s = window.HIS.store;
      const juan = (await s.pacientes.todos()).find((p) => p.nombre === 'Juan Torres');
      await s.pacientes.guardar({ ...juan, dni: '99999999' });
      await s.pacientes.guardar({ id: 'otro1', nombre: 'Zoe Prueba Nueva', dni: '90000002', hc: '', ff: '', cp: '', fnac: '', sexo: '', parentesco: '', telefono: '', fin: '', etnia: '', obs: '', origen: 'app' });
    });
    await importar(page);
    const dif = page.locator('#pacDif [data-motivo="editado_en_app"]');
    await dif.first().waitFor(); // la lista de diferencias se pinta un momento después de importar
    assert.equal(await dif.count(), 1);
    await dif.locator('[data-acc="usar"]').click();
    await page.waitForSelector('#pacDif .aviso-dif');
    assert.match(await page.textContent('#pacDif'), /Ese DNI ya figura para Zoe Prueba Nueva/);
    assert.equal(await page.locator('#pacDif [data-motivo="editado_en_app"]').count(), 1, 'la fila sigue en la lista');
    assert.equal((await dePaciente(page, 'Juan Torres')).dni, '99999999', 'no se tocó el DNI');
  } finally {
    await app.cerrar();
  }
});
