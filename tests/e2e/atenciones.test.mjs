import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { rm } from 'node:fs/promises';
import { abrirApp, esperarApp, guardarAtencion, atenciones, pacientes, carpetaTemporal } from './ayuda.mjs';

// Datos de prueba inventados.
const ANA = { nombre: 'Prueba Uno, Ana', dni: '11111111', cod: 'J00X' };

test('guardar una atención de un paciente nuevo: lista del día, store y paciente creado', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await guardarAtencion(page, ANA);
    const fila = page.locator('#tbody tr', { hasText: ANA.nombre });
    assert.equal(await fila.count(), 1);
    assert.match(await fila.textContent(), /J00X/);

    const ats = await atenciones(page);
    assert.equal(ats.length, 1);
    const a = ats[0];
    assert.equal(a.nombre, ANA.nombre);
    assert.equal(a.dni, ANA.dni);
    assert.equal(a.dx[0].cod, 'J00X');
    assert.ok(a.pacienteId, 'la atención guarda pacienteId');
    assert.ok(a.actualizado, 'la atención guarda actualizado');

    const ps = await pacientes(page);
    assert.equal(ps.length, 1);
    assert.equal(ps[0].id, a.pacienteId);
    assert.equal(ps[0].origen, 'app');
    assert.equal(ps[0].dni, ANA.dni);

    // segunda atención del mismo paciente elegido en el buscador: no se duplica y es continuador
    await page.fill('#p_nombre', 'prueba uno');
    await page.waitForSelector('#patList div[data-j]');
    await page.keyboard.press('Enter');
    assert.equal(await page.inputValue('#p_dni'), ANA.dni);
    const codigo = page.locator('#dxBox .cod').first();
    await codigo.fill('A09X');
    await codigo.press('Enter');
    await page.click('#btnSave');
    await page.waitForFunction(() => document.querySelectorAll('#tbody tr').length === 2);
    const ats2 = await atenciones(page);
    assert.equal(ats2.length, 2);
    assert.ok(ats2.every((x) => x.pacienteId === a.pacienteId));
    assert.equal(ats2.find((x) => x.id !== a.id).estab, 'C');
    assert.equal((await pacientes(page)).length, 1);
  } finally {
    await app.cerrar();
  }
});

test('completar el DNI de un paciente existente sin DNI actualiza ese paciente', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await page.evaluate(() => window.HIS.store.pacientes.guardar({
      id: 'pp1', nombre: 'Prueba Dos, Beto', dni: '', hc: '9001', ff: '', cp: '', fnac: '2000-01-15',
      sexo: 'M', parentesco: '', telefono: '', fin: '', etnia: '', obs: '', origen: 'padron',
    }));
    await page.reload();
    await esperarApp(page);
    await page.fill('#p_nombre', 'prueba dos');
    await page.waitForSelector('#patList div[data-j]');
    await page.keyboard.press('Enter');
    await page.fill('#p_dni', '22222222');
    await page.locator('#p_dni').dispatchEvent('change');
    const codigo = page.locator('#dxBox .cod').first();
    await codigo.fill('J00X');
    await codigo.press('Enter');
    await page.click('#btnSave');
    await page.waitForFunction(() => document.querySelector('#tbody').textContent.includes('Prueba Dos'));
    const ps = await pacientes(page);
    assert.equal(ps.length, 1, 'no se duplica el paciente');
    assert.equal(ps[0].id, 'pp1');
    assert.equal(ps[0].dni, '22222222');
    const ats = await atenciones(page);
    assert.equal(ats[0].pacienteId, 'pp1');
  } finally {
    await app.cerrar();
  }
});

test('si después de elegir un paciente se escribe otro nombre, la atención no queda en el paciente elegido', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await guardarAtencion(page, ANA);
    const ana = (await pacientes(page))[0];
    await page.fill('#p_nombre', 'prueba uno');
    await page.waitForSelector('#patList div[data-j]');
    await page.keyboard.press('Enter');
    assert.equal(await page.inputValue('#p_dni'), ANA.dni);
    // se equivocó de paciente: escribe otro nombre y otro DNI
    await page.fill('#p_nombre', 'Prueba Cinco, Eva');
    await page.keyboard.press('Escape');
    assert.match(await page.textContent('#patHit'), /otro paciente/);
    await page.fill('#p_dni', '55555555');
    await page.locator('#p_dni').dispatchEvent('change');
    const codigo = page.locator('#dxBox .cod').first();
    await codigo.fill('J00X');
    await codigo.press('Enter');
    await page.click('#btnSave');
    await page.waitForFunction(() => document.querySelector('#tbody').textContent.includes('Prueba Cinco'));
    const ps = await pacientes(page);
    assert.equal(ps.length, 2, 'Eva es un paciente nuevo');
    const eva = ps.find((p) => p.id !== ana.id);
    assert.equal(eva.nombre, 'Prueba Cinco, Eva');
    assert.equal(eva.dni, '55555555');
    assert.equal(eva.origen, 'app');
    const deEva = (await atenciones(page)).find((a) => a.nombre === 'Prueba Cinco, Eva');
    assert.equal(deEva.pacienteId, eva.id);
    // Ana no cambió
    assert.deepEqual((await pacientes(page)).find((p) => p.id === ana.id), ana);
  } finally {
    await app.cerrar();
  }
});

test('un DNI de otro paciente muestra el aviso y no fusiona', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await guardarAtencion(page, ANA);
    await page.fill('#p_nombre', 'Prueba Tres, Carla');
    await page.keyboard.press('Escape');
    await page.fill('#p_dni', ANA.dni);
    await page.locator('#p_dni').dispatchEvent('change');
    assert.match(await page.textContent('#patHit'), /⚠ Ese DNI ya figura para Prueba Uno, Ana/);
    assert.equal(await page.inputValue('#p_nombre'), 'Prueba Tres, Carla');
    const codigo = page.locator('#dxBox .cod').first();
    await codigo.fill('J00X');
    await codigo.press('Enter');
    await page.click('#btnSave');
    await page.waitForFunction(() => document.querySelector('#tbody').textContent.includes('Prueba Tres'));
    assert.equal((await pacientes(page)).length, 2, 'son dos personas distintas');
  } finally {
    await app.cerrar();
  }
});

test('"Excel del día" descarga un .xlsx con el paciente y el código en LADO1', async () => {
  const app = await abrirApp();
  const dir = await carpetaTemporal('his-xlsx-');
  try {
    const { page } = app;
    page.on('dialog', (d) => d.accept());
    await guardarAtencion(page, ANA);
    const [descarga] = await Promise.all([page.waitForEvent('download'), page.click('#btnExcelDia')]);
    assert.match(descarga.suggestedFilename(), /\.xlsx$/);
    const ruta = join(dir, 'dia.xlsx');
    await descarga.saveAs(ruta);
    const py = [
      'import sys, openpyxl',
      'wb = openpyxl.load_workbook(sys.argv[1])',
      'ws = wb["LADO1"]',
      'vals = [str(c.value) for r in ws.iter_rows() for c in r if c.value is not None]',
      'txt = "\\n".join(vals)',
      'assert "Prueba Uno, Ana" in txt, "falta el nombre"',
      'assert any(v == "J00X" for v in vals), "falta el codigo"',
      'print("ok")',
    ].join('\n');
    const out = execFileSync('python', ['-I', '-c', py, ruta], { encoding: 'utf8' });
    assert.equal(out.trim(), 'ok');
  } finally {
    await app.cerrar();
    await rm(dir, { recursive: true, force: true });
  }
});

test('corregir una letra del nombre de un paciente elegido actualiza al mismo paciente', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await guardarAtencion(page, ANA);
    const ana = (await pacientes(page))[0];
    await page.fill('#p_nombre', 'prueba uno');
    await page.waitForSelector('#patList div[data-j]');
    await page.keyboard.press('Enter');
    assert.equal(await page.inputValue('#p_dni'), ANA.dni);
    await page.fill('#p_nombre', 'Prueba Uno, Anna');
    await page.keyboard.press('Escape');
    assert.doesNotMatch(await page.textContent('#patHit'), /otro paciente/);
    assert.match(await page.textContent('#patHit'), /Se actualizará el nombre de Prueba Uno, Ana/);
    const codigo = page.locator('#dxBox .cod').first();
    await codigo.fill('A09X');
    await codigo.press('Enter');
    await page.click('#btnSave');
    await page.waitForFunction(() => document.querySelectorAll('#tbody tr').length === 2);
    const ps = await pacientes(page);
    assert.equal(ps.filter((p) => p.dni === ANA.dni).length, 1, 'un solo paciente con ese DNI');
    assert.equal(ps.length, 1);
    assert.equal(ps[0].id, ana.id);
    assert.equal(ps[0].nombre, 'Prueba Uno, Anna');
    assert.equal(ps[0].editadoEnApp, true);
    assert.ok((await atenciones(page)).every((a) => a.pacienteId === ana.id));
  } finally {
    await app.cerrar();
  }
});

test('al editar una atención, corregir el nombre no crea otro paciente', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await guardarAtencion(page, ANA);
    const ana = (await pacientes(page))[0];
    await page.click('#tbody [data-ed]');
    await page.fill('#p_nombre', 'Prueba Uno, Anita');
    await page.keyboard.press('Escape');
    await page.click('#btnSave');
    await page.waitForFunction(() => document.querySelector('#tbody').textContent.includes('Anita'));
    const ps = await pacientes(page);
    assert.equal(ps.length, 1);
    assert.equal(ps[0].id, ana.id);
    assert.equal(ps[0].nombre, 'Prueba Uno, Anita');
    assert.equal((await atenciones(page))[0].pacienteId, ana.id);
  } finally {
    await app.cerrar();
  }
});

test('escribir el nombre de un hermano (otro nombre de pila) no renombra al paciente elegido', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    const JUAN = { nombre: 'Quispe Mamani, Juan', dni: '66666666', cod: 'J00X' };
    await guardarAtencion(page, JUAN);
    const juan = (await pacientes(page))[0];
    await page.fill('#p_nombre', 'quispe mamani');
    await page.waitForSelector('#patList div[data-j]');
    await page.keyboard.press('Enter');
    assert.equal(await page.inputValue('#p_dni'), JUAN.dni);
    await page.fill('#p_nombre', 'Quispe Mamani, Rosa');
    await page.keyboard.press('Escape');
    assert.match(await page.textContent('#patHit'), /otro paciente/);
    await page.fill('#p_dni', '77777777');
    await page.locator('#p_dni').dispatchEvent('change');
    const codigo = page.locator('#dxBox .cod').first();
    await codigo.fill('A09X');
    await codigo.press('Enter');
    await page.click('#btnSave');
    await page.waitForFunction(() => document.querySelector('#tbody').textContent.includes('Rosa'));
    const ps = await pacientes(page);
    assert.equal(ps.length, 2);
    assert.deepEqual(ps.find((p) => p.id === juan.id), juan, 'Juan no cambió');
    const rosa = (await atenciones(page)).find((x) => x.nombre === 'Quispe Mamani, Rosa');
    assert.notEqual(rosa.pacienteId, juan.id);
  } finally {
    await app.cerrar();
  }
});
