import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrirApp, guardarAtencion, atenciones, conGitHubFalso } from './ayuda.mjs';
import { crearRepoFalso } from '../ayuda/github_falso.mjs';
import { armarCodigo } from '../../web/js/nube-cifrado.js';

const ANA = { nombre: 'Prueba Uno, Ana', dni: '11111111', cod: 'J00X' };
const TOKEN = 'llave-de-prueba-0123456789';
const K = new Uint8Array(32).map((_, i) => i + 1);
const codigo = () => armarCodigo({ repo: 'dueno/datos', token: TOKEN, k: K });
const AVISOS = ['#avisoNubeLlave', '#avisoNubePendiente', '#avisoNubeDistinta'];

const estadoTexto = (page) => page.textContent('#nubeEstado');
const esperarEstado = (page, trozo) => page.waitForFunction((t) => document.querySelector('#nubeEstado').textContent.includes(t), trozo, { timeout: 15000 });
const esperarToast = (page, trozo) => page.waitForFunction((t) => document.querySelector('#toast').textContent.includes(t), trozo, { timeout: 15000 });

async function conectar(page, texto) {
  await page.click('#btnNubeConectar');
  await page.fill('#nubeCodigo', texto);
  await page.click('#nubeDlgOk');
}

test('Sin conectar: estado, avisos ocultos y ninguna llamada a GitHub', async () => {
  const falso = crearRepoFalso();
  const app = await abrirApp(conGitHubFalso(falso));
  try {
    const { page } = app;
    assert.equal(await estadoTexto(page), 'Nube: sin conectar.');
    assert.equal(await page.textContent('#btnNubeConectar'), 'Conectar con la nube');
    for (const a of AVISOS) assert.equal(await page.locator(a).isHidden(), true, a);
    assert.equal(await page.locator('#btnNubeSubir').isHidden(), true);
    assert.equal(await page.locator('#btnNubeRecuperar').isHidden(), true);
    await guardarAtencion(page, ANA);
    await page.waitForTimeout(300);
    assert.equal(falso.llamadas.length, 0);
  } finally {
    await app.cerrar();
  }
});

test('Conectar con un código válido', async () => {
  const falso = crearRepoFalso();
  const app = await abrirApp(conGitHubFalso(falso));
  try {
    const { page } = app;
    await conectar(page, await codigo());
    await esperarToast(page, 'Conectada con la nube.');
    assert.equal(await page.textContent('#btnNubeConectar'), 'Cambiar código');
    await esperarEstado(page, 'Nube: al día');
    assert.equal(await page.inputValue('#nubeCodigo'), '');
    assert.equal(await page.evaluate(() => document.querySelector('#nubeDlg').open), false);
    assert.ok(falso.archivos.has('indice.bin'));
  } finally {
    await app.cerrar();
  }
});

test('Código con espacios en medio, al principio y al final conecta; incompleto muestra el error y no guarda nada', async () => {
  const falso = crearRepoFalso();
  const app = await abrirApp(conGitHubFalso(falso));
  try {
    const { page } = app;
    const c = await codigo();
    await conectar(page, c.slice(0, -5));
    await page.waitForFunction(() => document.querySelector('#nubeDlgError').textContent.length > 0);
    assert.equal(await page.textContent('#nubeDlgError'), 'El código no es válido o está incompleto. Cópialo de nuevo, completo.');
    assert.equal(await page.evaluate(() => window.HIS.store.kv.get('nubeConexion')), undefined);
    assert.equal(await page.evaluate(() => document.querySelector('#nubeDlg').open), true);
    await page.fill('#nubeCodigo', `  ${c.slice(0, 20)}  ${c.slice(20)} `); // los espacios sí llegan al motor
    await page.click('#nubeDlgOk');
    await esperarToast(page, 'Conectada con la nube.');
    assert.equal(await page.textContent('#nubeDlgError'), '');
  } finally {
    await app.cerrar();
  }
});

test('Guardar y pulsar Subir ahora: sube el mes cifrado', async () => {
  const falso = crearRepoFalso();
  const app = await abrirApp(conGitHubFalso(falso));
  try {
    const { page } = app;
    await conectar(page, await codigo());
    await esperarEstado(page, 'Nube: al día');
    await guardarAtencion(page, ANA);
    await page.click('#btnNubeSubir');
    await page.waitForFunction(() => window.HIS.nube.estado().fase === 'al-dia');
    await page.evaluate(() => window.HIS.nube.enReposo());
    const nombres = [...falso.archivos.keys()];
    assert.ok(nombres.some((n) => /^a-\d{4}-\d{2}\.bin$/.test(n)), nombres.join(','));
    for (const [, a] of falso.archivos) {
      assert.ok(!Buffer.from(a.bytes).includes('Prueba Uno'));
      assert.ok(!Buffer.from(a.bytes).includes('11111111'));
    }
  } finally {
    await app.cerrar();
  }
});

test('Sin internet queda pendiente y vuelve al día al volver la red', async () => {
  const falso = crearRepoFalso();
  const app = await abrirApp(conGitHubFalso(falso));
  try {
    const { page } = app;
    await conectar(page, await codigo());
    await esperarEstado(page, 'Nube: al día');
    falso.sinRed = true;
    await guardarAtencion(page, ANA);
    await page.click('#btnNubeSubir');
    await esperarEstado(page, 'Nube: pendiente de subir (sin internet)');
    falso.sinRed = false;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await esperarEstado(page, 'Nube: al día');
  } finally {
    await app.cerrar();
  }
});

test('Llave rechazada: aviso y estado', async () => {
  const falso = crearRepoFalso();
  const app = await abrirApp(conGitHubFalso(falso));
  try {
    const { page } = app;
    await conectar(page, await codigo());
    await esperarEstado(page, 'Nube: al día');
    falso.llaveRechazada = true;
    await guardarAtencion(page, ANA);
    await page.click('#btnNubeSubir');
    await esperarEstado(page, 'la llave fue rechazada');
    assert.equal(await page.locator('#avisoNubeLlave').isVisible(), true);
    assert.match(await page.textContent('#avisoNubeLlave'), /La copia en la nube está detenida/);
  } finally {
    await app.cerrar();
  }
});

async function conAtencionEnNube(falso) {
  const a = await abrirApp(conGitHubFalso(falso));
  await conectar(a.page, await codigo());
  await esperarEstado(a.page, 'Nube: al día');
  await guardarAtencion(a.page, ANA);
  await a.page.click('#btnNubeSubir');
  await a.page.waitForFunction(() => window.HIS.nube.estado().fase === 'al-dia' && !window.HIS.nube.estado().pendienteDesde);
  return a;
}

test('Segundo perfil: copia distinta y recuperar', async () => {
  const falso = crearRepoFalso();
  const uno = await conAtencionEnNube(falso);
  let dos;
  try {
    dos = await abrirApp(conGitHubFalso(falso));
    const { page } = dos;
    await conectar(page, await codigo());
    await page.waitForFunction(() => !document.querySelector('#avisoNubeDistinta').hidden, null, { timeout: 15000 });
    let mensaje = '';
    page.on('dialog', (d) => { mensaje = d.message(); d.accept(); });
    await page.click('#btnNubeRecuperarAviso');
    await esperarToast(page, 'Recuperado de la nube');
    assert.match(mensaje, /1 atenciones/);
    assert.match(mensaje, /En esta laptop hay 0 pacientes y 0 atenciones/);
    assert.equal((await atenciones(page)).length, 1);
    await page.waitForFunction((n) => document.querySelector('#tbody').textContent.includes(n), ANA.nombre);
    await page.waitForFunction(() => document.querySelector('#avisoNubeDistinta').hidden);
  } finally {
    if (dos) await dos.cerrar();
    await uno.cerrar();
  }
});

test('Segundo perfil: reemplazar la nube con lo de la laptop', async () => {
  const falso = crearRepoFalso();
  const uno = await conAtencionEnNube(falso);
  let dos;
  try {
    dos = await abrirApp(conGitHubFalso(falso));
    const { page } = dos;
    await conectar(page, await codigo());
    await page.waitForFunction(() => !document.querySelector('#avisoNubeDistinta').hidden, null, { timeout: 15000 });
    let mensaje = '';
    page.on('dialog', (d) => { mensaje = d.message(); d.accept(); });
    // una laptop sin datos no reemplaza una copia que existe: no pregunta y no toca la nube
    const antes = falso.llamadas.filter((l) => l.metodo === 'PUT').length;
    await page.click('#btnNubeReemplazar');
    await esperarToast(page, 'Esta laptop no tiene datos: no hay nada con qué reemplazar la copia de la nube. Usa "Recuperar de la nube".');
    assert.equal(mensaje, '');
    assert.equal(falso.llamadas.filter((l) => l.metodo === 'PUT').length, antes);
    assert.equal(await page.evaluate(async () => (await window.HIS.nube.vistaNube()).atenciones), 1);
    // con datos propios sí reemplaza, mostrando las dos cuentas
    await guardarAtencion(page, { nombre: 'Prueba Dos, Beto', dni: '22222222', cod: 'J00X' });
    await page.click('#btnNubeReemplazar');
    await esperarEstado(page, 'Nube: al día');
    assert.match(mensaje, /En la nube hay 1 pacientes y 1 atenciones\. En esta laptop hay 1 pacientes y 1 atenciones\./);
    assert.equal(await page.evaluate(async () => (await window.HIS.nube.vistaNube()).atenciones), 1);
    const subido = await page.evaluate(async () => { const r = await window.HIS.nube.recuperar(); return r.atenciones; });
    assert.equal(subido, 1);
    assert.equal((await atenciones(page)).length, 1, 'la nube ahora tiene solo lo de esta laptop');
    assert.equal(await page.locator('#avisoNubeDistinta').isHidden(), true);
  } finally {
    if (dos) await dos.cerrar();
    await uno.cerrar();
  }
});

test('Cambios sin subir de más de 24 horas: aviso al abrir', async () => {
  const falso = crearRepoFalso();
  const app = await abrirApp(conGitHubFalso(falso));
  try {
    const { page } = app;
    await conectar(page, await codigo());
    await esperarEstado(page, 'Nube: al día');
    await page.evaluate(() => window.HIS.nube.enReposo());
    falso.sinRed = true;
    await page.evaluate(async () => {
      const e = await window.HIS.store.kv.get('nubeEstado');
      e.pendienteDesde = new Date(Date.now() - 25 * 3600000).toISOString();
      await window.HIS.store.kv.set('nubeEstado', e);
    });
    await page.reload();
    await page.waitForFunction(() => window.HIS && window.HIS.listo === true);
    await page.waitForFunction(() => !document.querySelector('#avisoNubePendiente').hidden, null, { timeout: 15000 });
    assert.match(await page.textContent('#avisoNubePendiente'), /desde hace más de un día/);
  } finally {
    await app.cerrar();
  }
});

test('La llave no aparece en localStorage, en la página ni en la consola', async () => {
  const falso = crearRepoFalso();
  const app = await abrirApp(conGitHubFalso(falso));
  try {
    const { page } = app;
    const consola = [];
    page.on('console', (m) => consola.push(m.text()));
    await conectar(page, await codigo());
    await esperarEstado(page, 'Nube: al día');
    await guardarAtencion(page, ANA);
    await page.click('#btnNubeSubir');
    await page.evaluate(() => window.HIS.nube.enReposo());
    assert.equal(await page.evaluate(() => JSON.stringify({ ...localStorage })), '{}');
    const html = await page.evaluate(() => document.documentElement.innerText + document.querySelector('#nubeCodigo').value);
    const kb64 = Buffer.from(K).toString('base64url');
    const toasts = await page.textContent('#toast');
    for (const [donde, txt] of [['pagina', html], ['consola', consola.join('\n')], ['toast', toasts], ['storage', await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))]]) {
      assert.ok(!txt.includes('llave-de-prueba'), donde);
      assert.ok(!txt.includes(kb64), donde);
    }
  } finally {
    await app.cerrar();
  }
});

test('El campo del código queda vacío al cerrar con Escape y con el botón de cerrar', async () => {
  const falso = crearRepoFalso();
  const app = await abrirApp(conGitHubFalso(falso));
  try {
    const { page } = app;
    await page.click('#btnNubeConectar');
    await page.fill('#nubeCodigo', 'algo escrito');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.querySelector('#nubeDlg').open), false);
    await page.waitForFunction(() => document.querySelector('#nubeCodigo').value === '');
    await page.click('#btnNubeConectar');
    await page.fill('#nubeCodigo', 'otra cosa');
    await page.click('#nubeDlg [data-close]');
    assert.equal(await page.evaluate(() => document.querySelector('#nubeDlg').open), false);
    await page.waitForFunction(() => document.querySelector('#nubeCodigo').value === '');
  } finally {
    await app.cerrar();
  }
});

test('Clave nueva: pide confirmar con su texto y, si se cancela, no cambia la conexión', async () => {
  const falso = crearRepoFalso();
  const app = await abrirApp(conGitHubFalso(falso));
  try {
    const { page } = app;
    await conectar(page, await codigo());
    await esperarEstado(page, 'Nube: al día');
    const antes = await page.evaluate(async () => JSON.stringify(await window.HIS.store.kv.get('nubeConexion')));
    let mensaje = '';
    page.on('dialog', (d) => { mensaje = d.message(); d.dismiss(); });
    const otra = await armarCodigo({ repo: 'dueno/datos', token: TOKEN, k: new Uint8Array(32).map((_, i) => 200 - i) });
    await conectar(page, otra);
    await page.waitForFunction(() => true);
    await page.waitForTimeout(500);
    assert.equal(mensaje, 'Este código usa una clave distinta. La copia que ya está en la nube dejará de usarse y se subirá todo de nuevo. ¿Continuar?');
    const despues = await page.evaluate(async () => JSON.stringify(await window.HIS.store.kv.get('nubeConexion')));
    assert.equal(despues, antes);
  } finally {
    await app.cerrar();
  }
});

test('Con la nube ocupada, los botones avisan en vez de quedarse mudos', async () => {
  const falso = crearRepoFalso();
  const app = await abrirApp(conGitHubFalso(falso));
  try {
    const { page } = app;
    await conectar(page, await codigo());
    await esperarEstado(page, 'Nube: al día');
    await page.evaluate(() => window.HIS.nube.enReposo());
    const original = falso.fetch;
    falso.fetch = async (...a) => { await new Promise((r) => setTimeout(r, 1500)); return original(...a); };
    page.on('dialog', (d) => d.dismiss());
    await page.click('#btnNubeRecuperar'); // queda esperando a GitHub
    for (const id of ['#btnNubeConectar', '#btnNubeSubir', '#btnNubeReemplazar']) {
      await page.evaluate(() => { document.querySelector('#toast').textContent = ''; });
      await page.evaluate((i) => document.querySelector(i).click(), id);
      await esperarToast(page, 'Espera un momento, la nube está trabajando.');
    }
    await page.evaluate(() => document.querySelector('#btnNubeRecuperar').click());
    await esperarToast(page, 'Espera un momento, la nube está trabajando.');
    falso.fetch = original;
  } finally {
    await app.cerrar();
  }
});

test('El aviso de más de un día aparece sin recargar al repintar', async () => {
  const falso = crearRepoFalso();
  const app = await abrirApp(conGitHubFalso(falso));
  try {
    const { page } = app;
    await conectar(page, await codigo());
    await esperarEstado(page, 'Nube: al día');
    await page.evaluate(() => window.HIS.nube.enReposo());
    falso.sinRed = true;
    await guardarAtencion(page, ANA);
    await page.click('#btnNubeSubir');
    await esperarEstado(page, 'sin internet');
    assert.equal(await page.locator('#avisoNubePendiente').isHidden(), true);
    await page.clock.setFixedTime(Date.now() + 25 * 3600000);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForFunction(() => !document.querySelector('#avisoNubePendiente').hidden, null, { timeout: 10000 });
  } finally {
    await app.cerrar();
  }
});

test('Copia de la nube ilegible con este código: una laptop vacía no la reemplaza; con datos, avisa y reemplaza', async () => {
  const falso = crearRepoFalso();
  const uno = await conAtencionEnNube(falso);
  let dos;
  try {
    dos = await abrirApp(conGitHubFalso(falso));
    const { page } = dos;
    const otra = await armarCodigo({ repo: 'dueno/datos', token: TOKEN, k: new Uint8Array(32).map((_, i) => 200 - i) });
    await conectar(page, otra);
    await page.waitForFunction(() => !document.querySelector('#avisoNubeDistinta').hidden, null, { timeout: 15000 });
    let mensaje = '';
    page.on('dialog', (d) => { mensaje = d.message(); d.accept(); });
    const antes = falso.llamadas.filter((l) => l.metodo === 'PUT').length;
    await page.click('#btnNubeReemplazar');
    await esperarToast(page, 'Esta laptop no tiene datos y la copia de la nube no se puede leer con este código. Si esa copia se hizo con otro código, pégalo en "Cambiar código".');
    assert.equal(mensaje, '');
    assert.equal(falso.llamadas.filter((l) => l.metodo === 'PUT').length, antes, 'la copia buena sigue intacta');
    await guardarAtencion(page, { nombre: 'Prueba Dos, Beto', dni: '22222222', cod: 'J00X' });
    await page.click('#btnNubeReemplazar');
    await esperarEstado(page, 'Nube: al día');
    assert.equal(mensaje, 'La copia de la nube no se puede leer con este código. Si esa copia se hizo con otro código, cancela y pégalo en "Cambiar código".\n\n'
      + 'Si continúas, esa copia se reemplazará por lo de esta laptop (1 pacientes y 1 atenciones) y ya no se podrá recuperar desde la app. ¿Reemplazar?');
    assert.equal(await page.evaluate(async () => (await window.HIS.nube.vistaNube()).atenciones), 1);
    assert.equal(await page.locator('#avisoNubeDistinta').isHidden(), true);
  } finally {
    if (dos) await dos.cerrar();
    await uno.cerrar();
  }
});

test('El campo del código es de texto enmascarado: el navegador no ofrece guardarlo como contraseña', async () => {
  const falso = crearRepoFalso();
  const app = await abrirApp(conGitHubFalso(falso));
  try {
    const { page } = app;
    const campo = await page.evaluate(() => {
      const c = document.querySelector('#nubeCodigo');
      return { type: c.type, ac: c.getAttribute('autocomplete'), sc: c.getAttribute('spellcheck'), mask: getComputedStyle(c).webkitTextSecurity };
    });
    assert.deepEqual(campo, { type: 'text', ac: 'off', sc: 'false', mask: 'disc' });
  } finally {
    await app.cerrar();
  }
});

test('Recuperar informa los datos generales que no se cambiaron, como Cargar respaldo', async () => {
  const falso = crearRepoFalso();
  const uno = await abrirApp(conGitHubFalso(falso));
  let dos;
  try {
    await uno.page.evaluate(() => window.HIS.store.config.set({ estab: 'Puesto de Prueba A' }));
    await conectar(uno.page, await codigo());
    await uno.page.waitForFunction(() => window.HIS.nube.estado().fase === 'al-dia' && !window.HIS.nube.estado().pendienteDesde, null, { timeout: 15000 });
    dos = await abrirApp(conGitHubFalso(falso));
    const { page } = dos;
    await page.evaluate(() => window.HIS.store.config.set({ estab: 'Puesto de Prueba B' }));
    await conectar(page, await codigo());
    await page.waitForFunction(() => !document.querySelector('#avisoNubeDistinta').hidden, null, { timeout: 15000 });
    page.on('dialog', (d) => d.accept());
    await page.click('#btnNubeRecuperarAviso');
    await esperarToast(page, 'Recuperado de la nube');
    assert.match(await page.textContent('#toast'), /No se cambiaron estos datos generales porque ya los escribiste en este equipo: Establecimiento\./);
  } finally {
    if (dos) await dos.cerrar();
    await uno.cerrar();
  }
});

test('La línea nunca dice "al día" si hay cambios sin subir', async () => {
  const falso = crearRepoFalso();
  const app = await abrirApp(conGitHubFalso(falso));
  try {
    const { page } = app;
    await conectar(page, await codigo());
    await esperarEstado(page, 'Nube: al día');
    await page.evaluate(() => {
      const n = window.HIS.nube;
      n.estado = () => ({ conectada: true, fase: 'al-dia', ultimaSubida: new Date().toISOString(), pendienteDesde: new Date().toISOString() });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal(await estadoTexto(page), 'Nube: pendiente de subir');
  } finally {
    await app.cerrar();
  }
});

test('Dos pestañas abiertas: la segunda adopta la conexión y ninguna queda detenida', async () => {
  const falso = crearRepoFalso();
  const app = await abrirApp(conGitHubFalso(falso));
  try {
    const { page, context, srv } = app;
    const p2 = await context.newPage();
    await p2.goto(srv.url);
    await p2.waitForFunction(() => window.HIS && window.HIS.listo === true, null, { timeout: 15000 });
    if (await p2.locator('#instDlg[open]').count()) await p2.click('#instContinuar');
    await conectar(page, await codigo());
    await esperarEstado(page, 'Nube: al día');
    await p2.waitForFunction(() => document.querySelector('#btnNubeConectar').textContent === 'Cambiar código', null, { timeout: 15000 });
    await guardarAtencion(p2, ANA);
    await p2.click('#btnNubeSubir');
    await page.click('#btnNubeSubir');
    await p2.waitForFunction(() => window.HIS.nube.estado().fase === 'al-dia' && !window.HIS.nube.estado().pendienteDesde, null, { timeout: 15000 });
    await guardarAtencion(page, { ...ANA, nombre: 'Prueba Dos, Beto', dni: '22222222' });
    await page.click('#btnNubeSubir');
    await p2.click('#btnNubeSubir');
    for (const p of [page, p2]) {
      await p.waitForFunction(() => ['al-dia', 'pendiente'].includes(window.HIS.nube.estado().fase), null, { timeout: 15000 });
      await p.evaluate(() => window.HIS.nube.subirAhora());
      await p.evaluate(() => window.HIS.nube.enReposo());
    }
    for (const p of [page, p2]) {
      assert.equal(await p.evaluate(() => window.HIS.nube.estado().fase), 'al-dia');
      assert.equal(await p.locator('#avisoNubeDistinta').isHidden(), true);
    }
    assert.equal(await page.evaluate(async () => (await window.HIS.nube.vistaNube()).atenciones), 2);
  } finally {
    await app.cerrar();
  }
});
