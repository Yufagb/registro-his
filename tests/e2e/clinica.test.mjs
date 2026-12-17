import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { abrirApp } from './ayuda.mjs';
import { hashTabla } from '../../web/js/dosis.js';

const HISP = 'tests/fixtures/instalador_falso.hisp';
const CLAVE = 'prueba123';
const TABLA = JSON.parse(readFileSync('tests/fixtures/dosis_v2.json', 'utf8'));

async function instalar(page) {
  await page.setInputFiles('#instArchivo', HISP);
  await page.fill('#instClave', CLAVE);
  await page.click('#instInstalar');
  await page.waitForFunction(() => document.querySelector('#instMsg').textContent.includes('Instalado:'), null, { timeout: 30000 });
  await page.click('#instContinuar');
}
async function aprobar(page) {
  await page.click('#tabs [data-tab="dosis"]');
  await page.click('#dosisAprobar');
  await page.locator('#dosisKg').waitFor();
  await page.click('#tabs [data-tab="atenciones"]');
}
async function pesoEdad(page, peso, edad, unidad = 'A') {
  await page.fill('#p_peso', peso);
  await page.fill('#p_edad', edad);
  const boton = page.locator(`[data-p="edadU"] button[data-v="${unidad}"]`);
  if (!(await boton.evaluate((b) => b.classList.contains('on')))) await boton.click(); // el botón activo se apaga al pulsarlo
}
// lleva el calendario al mes indicado (el formulario toma el mes visible)
async function irAMes(page, etiqueta) {
  for (let i = 0; i < 40 && (await page.textContent('#mLabel')) !== etiqueta; i++) await page.click('#mPrev');
  assert.equal(await page.textContent('#mLabel'), etiqueta);
}
const filasDx = (page) => page.evaluate(() => [...document.querySelectorAll('#dxBox .dx')].map((w) => ({
  cod: w.querySelector('.cod').value, desc: w.querySelector('.desc').value,
  tipo: w.querySelector('.tipo .on')?.dataset.v, l0: w.querySelector('.l0').value, msg: w.querySelector('.msg').textContent,
})).filter((f) => f.cod));
const consola = (app, errores) => {
  app.page.on('console', (m) => m.type() === 'error' && errores.push(m.text()));
};

test('la calculadora queda bloqueada hasta "Revisé y apruebo" y guarda {hash, fecha}', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    await instalar(page);
    await page.click('#tabs [data-tab="dosis"]');
    await page.locator('#dosisAprobar').waitFor();
    assert.equal(await page.locator('#dosisKg').count(), 0, 'sin aprobar no hay calculadora');
    const tabla = await page.textContent('#panel-dosis table');
    // la revisión muestra lo que alimenta el cálculo
    for (const t of ['Paracetamol jarabe', '120 mg / 5 mL', 'cada 6 h', 'máx. 1000 mg/toma', '10–15 mg/kg por toma']) assert.ok(tabla.includes(t), t);
    // fila con datos no verificados: advertencia visible
    assert.match(await page.locator('#panel-dosis tr', { hasText: 'Paracetamol jarabe' }).textContent(), /No verificado/);
    // en la atención tampoco calcula
    await page.click('#tabs [data-tab="atenciones"]');
    await pesoEdad(page, '14', '3');
    await page.locator('#cliDosis', { hasText: 'bloqueada' }).waitFor();
    assert.doesNotMatch(await page.textContent('#cliDosis'), /mL/);
    assert.equal(await page.evaluate(() => window.HIS.store.kv.get('dosisAprobada')), undefined);

    await page.click('#tabs [data-tab="dosis"]');
    await page.click('#dosisAprobar');
    await page.locator('#dosisKg').waitFor();
    const ap = await page.evaluate(() => window.HIS.store.kv.get('dosisAprobada'));
    assert.equal(ap.hash, await hashTabla(TABLA));
    assert.ok(!Number.isNaN(Date.parse(ap.fecha)));
    // la calculadora de la pestaña ya funciona
    await page.fill('#dosisKg', '14'); await page.fill('#dosisEdad', '3');
    await page.locator('#dosisRes', { hasText: '5.8–8.8 mL' }).waitFor();
  } finally { await app.cerrar(); }
});

test('panel de dosis en la atención: 14 kg y 3 años, fuente y aviso; peso absurdo no muestra mL', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    await instalar(page);
    await aprobar(page);
    assert.equal(await page.locator('#cliDosis').innerText(), '', 'sin peso ni edad no hay panel');
    await pesoEdad(page, '14', '3');
    const fila = page.locator('#cliDosis .dosis-fila', { hasText: 'Paracetamol jarabe' });
    await fila.waitFor();
    const t = await fila.textContent();
    assert.match(t, /5\.8–8\.8 mL/);
    assert.match(t, /4 veces al día/);
    assert.match(t, /Punto medio: 7\.3 mL/);
    assert.match(t, /who\.int/);
    assert.match(t, /verificar antes de indicar/);
    assert.match(t, /no verificados/, 'el dato no verificado se advierte en el resultado');
    assert.equal(await fila.locator('a[href^="https://www.who.int"]').count(), 1);
    // indicación obligatoria: sin elegir no hay número
    const hierro = page.locator('#cliDosis .dosis-fila', { hasText: 'Hierro gotas' });
    assert.doesNotMatch(await hierro.textContent(), /\d mL/);
    await hierro.locator('select').selectOption('prevencion');
    await page.locator('#cliDosis .dosis-fila', { hasText: 'Hierro gotas' }).locator('.dosis-ml').waitFor();
    // un caso "no usar" muestra el motivo y ningún mL
    await pesoEdad(page, '4', '1', 'M');
    await page.locator('#cliDosis .dosis-fila', { hasText: 'Ibuprofeno' }).locator('.dosis-no').waitFor();
    assert.doesNotMatch(await page.locator('#cliDosis .dosis-fila', { hasText: 'Ibuprofeno' }).textContent(), /\d mL/);
    // pesos inválidos: el motivo, ningún número
    for (const peso of ['9500', '0', 'abc', '-3']) {
      await pesoEdad(page, peso, '3');
      await page.locator('#cliDosis .dosis-no').first().waitFor();
      const txt = await page.textContent('#cliDosis');
      assert.match(txt, /Peso fuera de rango/, peso);
      assert.doesNotMatch(txt, /\d\s*mL|mg/, peso);
    }
    // 12 años o más: no hay panel
    await pesoEdad(page, '50', '12');
    await page.waitForFunction(() => document.querySelector('#cliDosis').innerText === '');
    // sin peso: no hay panel
    await pesoEdad(page, '', '3');
    await page.waitForFunction(() => document.querySelector('#cliDosis').innerText === '');
  } finally { await app.cerrar(); }
});

test('si cambia la tabla de dosis (otro hash) la calculadora vuelve a quedar bloqueada', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    await instalar(page);
    await aprobar(page);
    await pesoEdad(page, '14', '3');
    await page.locator('#cliDosis .dosis-fila').first().waitFor();
    await page.evaluate(async () => {
      const a = window.HIS.store.archivos, t = await a.get('dosis');
      t[0].dosis_max = 20;
      await a.set('dosis', t);
    });
    await page.locator('#cliDosis', { hasText: 'bloqueada' }).waitFor();
    assert.doesNotMatch(await page.textContent('#cliDosis'), /mL/);
    await page.click('#tabs [data-tab="dosis"]');
    await page.locator('#dosisAprobar').waitFor();
    assert.equal(await page.locator('#dosisKg').count(), 0);
    assert.match(await page.textContent('#panel-dosis'), /cambió/);
  } finally { await app.cerrar(); }
});

test('edad gestacional: texto, chips Z3492 / Z3592 y un clic agrega la fila; fuera de rango avisa sin chips', async () => {
  const app = await abrirApp();
  try {
    const { page } = app;
    await irAMes(page, 'Abril 2026');
    await page.fill('#p_dia', '9');
    await page.fill('#p_fur', '01012026');
    const bloque = page.locator('#cliEG .eg-bloque');
    await bloque.waitFor();
    assert.match(await bloque.textContent(), /14 semanas 0 días · 2\.º trimestre/);
    assert.deepEqual(await page.locator('#cliEG [data-eg]').evaluateAll((l) => l.map((e) => e.dataset.eg)), ['Z3492', 'Z3592']);
    await page.click('#cliEG [data-eg="Z3592"]');
    assert.deepEqual((await filasDx(page)).map((f) => f.cod), ['Z3592']);
    await page.fill('#p_fur', '01012025');
    await page.locator('#cliEG', { hasText: 'Más de 42 semanas' }).waitFor();
    assert.equal(await page.locator('#cliEG [data-eg]').count(), 0);
    await page.fill('#p_fur', '');
    await page.waitForFunction(() => document.querySelector('#cliEG').innerText === '');
  } finally { await app.cerrar(); }
});

test('paquete HIS: agrega las filas no opcionales; opcionales y alternativas se eligen aparte', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    await instalar(page);
    await page.locator('#cliPaq summary').click();
    await page.click('#cliPaq [data-paq]');
    await page.waitForFunction(() => document.querySelectorAll('#dxBox .cod').length && document.querySelector('#dxBox .cod').value);
    let filas = await filasDx(page);
    assert.deepEqual(filas.map((f) => f.cod), ['85018', 'D509', '85018.01']);
    assert.deepEqual(filas.map((f) => f.tipo), ['D', 'R', 'D']);
    assert.equal(filas[2].l0, '1');
    assert.ok(filas[1].desc.includes('Anemia'));
    // la fila opcional no se agregó, pero se ofrece
    const opc = page.locator('#cliPaq [data-opc="88141"]');
    await opc.waitFor();
    // la alternativa de la fila 85018.01 reemplaza su código
    await page.click('#cliPaq [data-alt="85018"]');
    filas = await filasDx(page);
    assert.deepEqual(filas.map((f) => f.cod), ['85018', 'D509', '85018']);
    await opc.click();
    filas = await filasDx(page);
    assert.equal(filas.length, 4);
    assert.equal(filas[3].cod, '88141');
    assert.equal(await page.locator('#cliPaq [data-opc="88141"]').count(), 0);
    // el mismo paquete otra vez no duplica ninguna fila, tampoco la que se cambió por una alternativa
    await page.click('#cliPaq [data-paq]');
    assert.deepEqual((await filasDx(page)).map((f) => f.cod), ['85018', 'D509', '85018', '88141']);
    assert.match(await page.textContent('#cliPaq'), /3 fila\(s\) ya estaban/);
    // las alternativas de las filas agregadas antes siguen disponibles
    assert.equal(await page.locator('#cliPaq [data-alt="85018.01"]').count(), 1);
  } finally { await app.cerrar(); }
});

test('paquete con un código desconocido: la fila queda marcada, no se descarta; el texto del instalador se escapa', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    await instalar(page);
    await page.evaluate(async () => {
      await window.HIS.store.archivos.set('modelos', [{ modelo: '<img src=x onerror=window.__xss=1>', cuando: 'x', filas: [
        { desc: 'Fila inventada', cod: 'ZZ999', tipo: 'D', lab: ['', '', ''] }] }]);
    });
    await page.locator('#cliPaq summary').click();
    await page.locator('#cliPaq [data-paq]').click();
    await page.waitForFunction(() => document.querySelector('#dxBox .cod').value === 'ZZ999');
    const filas = await filasDx(page);
    assert.equal(filas.length, 1);
    assert.match(filas[0].msg, /No está en las listas/);
    assert.equal(await page.evaluate(() => window.__xss), undefined);
    assert.equal(await page.locator('#cliPaq img').count(), 0);
  } finally { await app.cerrar(); }
});

test('medicamentos: se sugiere por el diagnóstico; el suspendido no, y su búsqueda lo muestra tachado con la corrección', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    await instalar(page);
    const c = page.locator('#dxBox .cod').first();
    await c.fill('J00X'); await c.press('Escape');
    await page.fill('#dxBox .desc', 'Resfrío común');
    const sug = page.locator('#medSug');
    await sug.locator('.med-item', { hasText: 'Paracetamol' }).waitFor();
    assert.match(await sug.textContent(), /500 mg/);
    assert.doesNotMatch(await sug.textContent(), /Ranitidina/);
    await page.fill('#medBuscar', 'ranitidina');
    const res = page.locator('#medRes .med-item', { hasText: 'Ranitidina' });
    await res.waitFor();
    assert.equal(await res.locator('s', { hasText: 'Ranitidina' }).count(), 1);
    assert.match(await res.textContent(), /Suspendida por DIGEMID/);
    assert.match(await res.textContent(), /ALTA/);
    assert.doesNotMatch(await page.textContent('#medSug'), /Ranitidina/);
  } finally { await app.cerrar(); }
});

test('sin instalador: no hay panel de dosis, paquetes ni sugerencias, y no hay errores en la consola', async () => {
  const errores = [];
  const app = await abrirApp({ antes: async (ctx) => { ctx.on('page', (p) => p.on('console', (m) => m.type() === 'error' && errores.push(m.text()))); } });
  try {
    const { page } = app;
    consola(app, errores);
    await pesoEdad(page, '14', '3');
    const c = page.locator('#dxBox .cod').first();
    await c.fill('J00X'); await c.press('Escape');
    await page.fill('#dxBox .desc', 'Resfrío común');
    await page.waitForTimeout(500);
    for (const id of ['cliDosis', 'cliPaq', 'cliMed']) assert.equal((await page.locator('#' + id).innerText()).trim(), '', id);
    await page.click('#tabs [data-tab="dosis"]');
    assert.match(await page.textContent('#panel-dosis'), /instalador/i);
    assert.equal(await page.locator('#dosisAprobar').count(), 0);
    assert.deepEqual(errores, []);
  } finally { await app.cerrar(); }
});

test('edad sin unidad, de 12 años o más (en meses) o inválida: nunca hay mL; en días calcula con menos de 1 mes', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    await instalar(page);
    await aprobar(page);
    // se apaga el botón activo "Años": la unidad queda vacía
    await page.fill('#p_peso', '70'); await page.fill('#p_edad', '30');
    await page.click('[data-p="edadU"] button[data-v="A"]');
    await page.waitForTimeout(300);
    assert.doesNotMatch(await page.innerText('#cliDosis'), /\d\s*mL/, 'sin unidad no hay números');
    // 150 meses = 12.5 años: no hay panel
    await pesoEdad(page, '40', '150', 'M');
    await page.waitForFunction(() => document.querySelector('#cliDosis').innerText === '');
    // edad negativa: ningún número
    await pesoEdad(page, '14', '-3', 'A');
    await page.waitForTimeout(300);
    assert.doesNotMatch(await page.innerText('#cliDosis'), /\d\s*mL/);
    // 20 días: se calcula con menos de 1 mes y rige la edad mínima del ibuprofeno
    await pesoEdad(page, '4', '20', 'D');
    const ibu = page.locator('#cliDosis .dosis-fila', { hasText: 'Ibuprofeno' });
    await ibu.locator('.dosis-no').waitFor();
    assert.match(await ibu.textContent(), /6 meses/);
    assert.match(await page.locator('#cliDosis .dosis-fila', { hasText: 'Paracetamol jarabe' }).textContent(), /\d mL/);
  } finally { await app.cerrar(); }
});

test('indicación vieja o desconocida: no se calcula con el rango completo ni se muestran mL', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    await instalar(page);
    await aprobar(page);
    await pesoEdad(page, '14', '3');
    const hierro = () => page.locator('#cliDosis .dosis-fila', { hasText: 'Hierro gotas' });
    await hierro().locator('select').selectOption('prevencion');
    await hierro().locator('.dosis-ml').waitFor();
    // una tabla nueva cambia el nombre de la indicación; se vuelve a aprobar
    await page.evaluate(async () => {
      const a = window.HIS.store.archivos, t = await a.get('dosis');
      const h = t.find((x) => x.nombre.startsWith('Hierro gotas'));
      h.indicaciones = { prevencion_nueva: 2, tratamiento: 3 };
      await a.set('dosis', t);
    });
    await page.click('#tabs [data-tab="dosis"]');
    await page.click('#dosisAprobar');
    await page.locator('#dosisKg').waitFor();
    await page.click('#tabs [data-tab="atenciones"]');
    await hierro().waitFor();
    assert.doesNotMatch(await hierro().textContent(), /\d\s*mL/);
    assert.equal(await hierro().locator('select').inputValue(), '');
    // indicación presente pero sin valor: el motivo, ningún número
    await page.evaluate(async () => {
      const a = window.HIS.store.archivos, t = await a.get('dosis');
      t.find((x) => x.nombre.startsWith('Hierro gotas')).indicaciones = { prevencion_nueva: null, tratamiento: 3 };
      await a.set('dosis', t);
    });
    await page.click('#tabs [data-tab="dosis"]');
    await page.click('#dosisAprobar');
    await page.locator('#dosisKg').waitFor();
    await page.click('#tabs [data-tab="atenciones"]');
    await hierro().locator('select').selectOption('prevencion_nueva');
    await hierro().locator('.dosis-no').waitFor();
    assert.doesNotMatch(await hierro().textContent(), /\d\s*mL/);
  } finally { await app.cerrar(); }
});

test('sin lugar (9 filas): el chip de edad gestacional y el paquete avisan cuántas filas quedaron fuera', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    await instalar(page);
    await irAMes(page, 'Abril 2026');
    await page.fill('#p_dia', '9');
    await page.fill('#p_fur', '01012026');
    await page.locator('#cliEG [data-eg]').first().waitFor();
    for (let i = 0; i < 6; i++) await page.click('#btnAddDx');
    await page.evaluate(() => document.querySelectorAll('#dxBox .cod').forEach((c, i) => { c.value = 'A09X' + i; c.dispatchEvent(new Event('input', { bubbles: true })); }));
    await page.click('#cliEG [data-eg="Z3492"]');
    await page.locator('#toast', { hasText: 'máximo es 9' }).waitFor();
    assert.equal((await filasDx(page)).length, 9);
    await page.locator('#cliPaq summary').click();
    await page.click('#cliPaq [data-paq]');
    await page.locator('#toast', { hasText: '3 quedaron fuera' }).waitFor();
  } finally { await app.cerrar(); }
});

test('notas visibles en toda fila; sugerencia por palabra completa; sin intervalo no hay "NaN"', async () => {
  const app = await abrirApp({ conInstalador: true });
  try {
    const { page } = app;
    await instalar(page);
    await aprobar(page);
    await pesoEdad(page, '14', '3');
    const sf = page.locator('#cliDosis .dosis-fila', { hasText: 'Sulfato ferroso jarabe' });
    await sf.waitFor();
    const nota = await page.evaluate(async () => (await window.HIS.store.archivos.get('dosis')).find((x) => x.nombre.startsWith('Sulfato ferroso jarabe')).nota);
    assert.ok(nota.length > 5);
    assert.ok((await sf.textContent()).includes(nota), 'la nota aparece aunque no diga "no verificado"');
    await page.click('#tabs [data-tab="dosis"]');
    await page.fill('#dosisKg', '14'); await page.fill('#dosisEdad', '3');
    await page.locator('#dosisRes .dosis-fila').first().waitFor();
    // "comun" no coincide con "comunidad"
    await page.evaluate(async () => {
      const a = window.HIS.store.archivos, m = await a.get('medicamentos');
      m[0].enfermedades = 'Salud de la comunidad';
      await a.set('medicamentos', m);
    });
    await page.click('#tabs [data-tab="atenciones"]');
    const c = page.locator('#dxBox .cod').first();
    await c.fill('J00X'); await c.press('Escape');
    await page.fill('#dxBox .desc', 'Resfrío común');
    await page.waitForTimeout(400);
    assert.doesNotMatch(await page.textContent('#medSug'), /Paracetamol/);
    // fila sin intervalo: ni NaN ni números sueltos
    await page.evaluate(async () => {
      const a = window.HIS.store.archivos, t = await a.get('dosis');
      delete t[0].intervalo_h;
      await a.set('dosis', t);
    });
    await page.click('#tabs [data-tab="dosis"]');
    assert.doesNotMatch(await page.textContent('#panel-dosis'), /NaN/);
    await page.click('#dosisAprobar');
    await page.locator('#dosisKg').waitFor();
    await page.click('#tabs [data-tab="atenciones"]');
    const fila = page.locator('#cliDosis .dosis-fila').first();
    await fila.waitFor();
    assert.doesNotMatch(await page.textContent('#cliDosis'), /NaN/);
    assert.doesNotMatch(await fila.textContent(), /\d\s*mL/);
  } finally { await app.cerrar(); }
});
