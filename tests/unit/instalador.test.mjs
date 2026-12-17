import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { descifrarInstalador, leerInstalador } from '../../web/js/instalador.js';

// jszip.min.js es un script UMD sin tipo de módulo CommonJS aquí: se evalúa en un contexto aparte.
const ctx = { console, setTimeout, clearTimeout, setImmediate, TextEncoder, TextDecoder };
ctx.self = ctx; ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(readFileSync('web/lib/jszip.min.js', 'utf8'), ctx);
const JSZipCtx = ctx.JSZip;
const U8 = vm.runInContext('Uint8Array', ctx);
// Los ArrayBuffer de Node no son instanceof del ArrayBuffer del contexto vm: se pasa como Uint8Array del contexto.
const JSZip = { loadAsync: (ab) => JSZipCtx.loadAsync(new U8(ab)) };
const aAB = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
const fixture = () => aAB(readFileSync('tests/fixtures/instalador_falso.hisp'));

test('leerInstalador: fixture válido', async () => {
  const r = await leerInstalador(fixture(), 'prueba123', JSZip);
  assert.equal(r.version.version, '2026-12-09-prueba');
  assert.equal(r.version.config.estab, 'PS Prueba');
  assert.ok(r.manualPdf.byteLength > 0);
  assert.ok(r.hcXlsx.byteLength > 0);
  assert.equal(r.manualIndice.paginas.length, 3);
  assert.match(r.manualIndice.paginas[2].texto, /sarampion/);
  assert.deepEqual(r.manualIndice.paginas[1].cie, ['J00X']);
  assert.equal(r.medicamentos.length, 2);
  assert.equal(r.medicamentos[1].suspendido, true);
  assert.equal(r.modelos[0].filas.length, 4); // incluye una fila con alt y una opcional
  assert.ok(Array.isArray(r.dosis) && r.dosis.length > 0);
});

test('contraseña incorrecta -> contraseña', async () => {
  await assert.rejects(descifrarInstalador(fixture(), 'mala'), { message: 'contraseña' });
  await assert.rejects(leerInstalador(fixture(), 'mala', JSZip), { message: 'contraseña' });
});

test('buffer que no es HISP1 -> formato', async () => {
  const xlsx = aAB(readFileSync('tests/fixtures/hc_falso.xlsx'));
  await assert.rejects(descifrarInstalador(xlsx, 'prueba123'), { message: 'formato' });
  await assert.rejects(descifrarInstalador(new ArrayBuffer(10), 'x'), { message: 'formato' });
});

test('fixture truncado -> contraseña (falla GCM)', async () => {
  const f = fixture();
  await assert.rejects(descifrarInstalador(f.slice(0, f.byteLength - 10), 'prueba123'), { message: 'contraseña' });
});

test('zip sin alguno de los 7 archivos -> incompleto', async () => {
  const z = new JSZipCtx();
  z.file('version.json', '{}');
  const zip = await z.generateAsync({ type: 'uint8array' });
  const { webcrypto } = await import('node:crypto');
  const enc = new TextEncoder();
  const salt = new Uint8Array(16), iv = new Uint8Array(12);
  const base = await webcrypto.subtle.importKey('raw', enc.encode('p'), 'PBKDF2', false, ['deriveKey']);
  const key = await webcrypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 310000 }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const ct = new Uint8Array(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, zip));
  const out = new Uint8Array(5 + 16 + 12 + ct.length);
  out.set(enc.encode('HISP1')); out.set(salt, 5); out.set(iv, 21); out.set(ct, 33);
  await assert.rejects(leerInstalador(aAB(out), 'p', JSZip), { message: 'incompleto: hc.xlsx' });
});
