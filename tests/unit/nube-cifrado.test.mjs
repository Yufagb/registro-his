import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { armarCodigo, leerCodigo, huellaClave, derivarClave, cifrar, descifrar } from '../../web/js/nube-cifrado.js';

const K = Uint8Array.from(Array(32).keys());
const TOKEN = 'llave-de-prueba-0123456789';

test('código: ida y vuelta', async () => {
  const c = await armarCodigo({ repo: 'dueno/datos', token: TOKEN, k: K });
  assert.ok(c.startsWith('HISN1.') && c.split('.').length === 3);
  const r = await leerCodigo(c);
  assert.equal(r.repo, 'dueno/datos'); assert.equal(r.token, TOKEN);
  assert.deepEqual([...r.k], [...K]);
});

test('código: con espacios y saltos', async () => {
  const c = await armarCodigo({ repo: 'dueno/datos', token: TOKEN, k: K });
  const r = await leerCodigo('  ' + c.slice(0, 20) + '\n ' + c.slice(20) + '\r\n');
  assert.deepEqual([...r.k], [...K]);
});

for (const malo of ['', 'hola', 'HISN1.abc', 'HISN1.abc.00000000']) {
  test(`código malo: ${JSON.stringify(malo)}`, async () => {
    await assert.rejects(leerCodigo(malo), /codigo/);
  });
}

test('código cortado', async () => {
  const c = await armarCodigo({ repo: 'dueno/datos', token: TOKEN, k: K });
  await assert.rejects(leerCodigo(c.slice(0, -3)), /codigo/);
});

test('parte: ida y vuelta', async () => {
  const clave = await derivarClave(K);
  const obj = { pacientes: [{ id: 'p1', nombre: 'Prueba Uno, Ana' }] };
  const c = await cifrar(clave, obj);
  assert.equal(new TextDecoder().decode(c.slice(0, 5)), 'HISC1');
  assert.ok(!new TextDecoder('latin1').decode(c).includes('Prueba'));
  assert.deepEqual(await descifrar(clave, c), obj);
  assert.notDeepEqual([...await cifrar(clave, obj)], [...c]); // iv aleatorio
});

test('parte: clave mala y formato', async () => {
  const c = await cifrar(await derivarClave(K), { a: 1 });
  await assert.rejects(descifrar(await derivarClave(new Uint8Array(32)), c), /clave/);
  const malo = new Uint8Array(45); malo.set(new TextEncoder().encode('XXXXX'));
  await assert.rejects(descifrar(await derivarClave(K), malo), /formato/);
  await assert.rejects(descifrar(await derivarClave(K), c.slice(0, 20)), /formato/);
});

test('huella no es la clave', async () => {
  const h = await huellaClave(K);
  const hex = [...K].map((b) => b.toString(16).padStart(2, '0')).join('');
  assert.ok(h.length === 16 && h !== hex.slice(0, 16));
  assert.notEqual(await huellaClave(new Uint8Array(32)), h);
});

test('lee el código y la parte que generó Python', async () => {
  const c = await leerCodigo(readFileSync(new URL('../fixtures/nube_codigo.txt', import.meta.url), 'utf8'));
  assert.equal(c.repo, 'dueno/datos'); assert.equal(c.token, 'llave-de-prueba-0123456789');
  assert.deepEqual([...c.k], [...Array(32).keys()]);
  const obj = await descifrar(await derivarClave(c.k), new Uint8Array(readFileSync(new URL('../fixtures/nube_parte.bin', import.meta.url))));
  assert.deepEqual(obj, { pacientes: [{ id: 'p1', nombre: 'Prueba Uno, Ana' }], 'ñ': 'año' });
});

test('armarCodigo da lo mismo que Python', async () => {
  const txt = readFileSync(new URL('../fixtures/nube_codigo.txt', import.meta.url), 'utf8').trim();
  assert.equal(await armarCodigo({ repo: 'dueno/datos', token: 'llave-de-prueba-0123456789', k: Uint8Array.from(Array(32).keys()) }), txt);
});

// Códigos con la suma correcta pero contenido defectuoso.
async function conSuma(cuerpo) {
  const p = Buffer.from(cuerpo, 'utf8').toString('base64url');
  const s = createHash('sha256').update(p, 'ascii').digest('hex').slice(0, 8);
  return `HISN1.${p}.${s}`;
}
const kb = (n) => Buffer.alloc(n).toString('base64url');
const kOk = Buffer.from(K).toString('base64url');
const malos = {
  'no es JSON': 'esto no es json',
  'v distinto de 1': `{"v":2,"r":"dueno/datos","t":"x","k":"${kOk}"}`,
  'v booleano': `{"v":true,"r":"dueno/datos","t":"x","k":"${kOk}"}`,
  'r sin forma': `{"v":1,"r":"duenodatos","t":"x","k":"${kOk}"}`,
  'r con salto final': `{"v":1,"r":"dueno/datos\\n","t":"x","k":"${kOk}"}`,
  'k de 31 bytes': `{"v":1,"r":"dueno/datos","t":"x","k":"${kb(31)}"}`,
  'k de 33 bytes': `{"v":1,"r":"dueno/datos","t":"x","k":"${kb(33)}"}`,
  't vacío': `{"v":1,"r":"dueno/datos","t":"","k":"${kOk}"}`,
};
for (const [nombre, cuerpo] of Object.entries(malos)) {
  test(`código con suma correcta pero ${nombre}`, async () => {
    await assert.rejects(leerCodigo(await conSuma(cuerpo)), /codigo/);
  });
}
test('código válido armado a mano', async () => {
  const r = await leerCodigo(await conSuma(`{"v":1,"r":"dueno/datos","t":"${TOKEN}","k":"${kOk}"}`));
  assert.deepEqual([...r.k], [...K]);
});
