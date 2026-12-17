import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { sellar } from '../../tools/sellar_build.mjs';
import { VERSION } from '../../web/js/version.js';

const SW = fileURLToPath(new URL('../../web/sw.js', import.meta.url));
const SCRIPT = fileURLToPath(new URL('../../tools/sellar_build.mjs', import.meta.url));
const fuente = readFileSync(SW, 'utf8');

function cacheDe(src) {
  const ctx = { self: { addEventListener() {}, location: { href: 'http://x/sw.js' } }, URL };
  vm.runInNewContext(src + '\n;globalThis.__c = { BUILD, CACHE };', ctx);
  return ctx.__c;
}

test('sellar reemplaza el marcador de sw.js por la publicación y cambia la caché', () => {
  const sellado = sellar(fuente, 'a1b2c3d');
  assert.notEqual(sellado, fuente);
  assert.deepEqual({ ...cacheDe(sellado) }, { BUILD: 'a1b2c3d', CACHE: `his-${VERSION}-a1b2c3d` });
  // solo cambia esa línea
  assert.equal(sellado.split('\n').length, fuente.split('\n').length);
});

test('sellar falla si el marcador no está exactamente una vez', () => {
  assert.throws(() => sellar(fuente.replace("const BUILD = 'dev';", "const BUILD = 'x';"), 'a1b2c3d'), /marcador/);
  assert.throws(() => sellar(fuente + "\nconst BUILD = 'dev';\n", 'a1b2c3d'), /marcador/);
  assert.throws(() => sellar(sellar(fuente, 'a1b2c3d'), 'otro'), /marcador/, 'no se sella dos veces');
});

test('sellar rechaza una publicación vacía o con caracteres raros', () => {
  for (const malo of ['', 'dev', "a'b", 'a b', 'x'.repeat(41)]) assert.throws(() => sellar(fuente, malo), /publicación/);
});

test('la línea de comandos sella el archivo y sale con error si no puede', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sellar-'));
  try {
    const f = join(dir, 'sw.js');
    writeFileSync(f, fuente);
    const ok = spawnSync(process.execPath, [SCRIPT, f, 'beef123'], { encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(cacheDe(readFileSync(f, 'utf8')).CACHE, `his-${VERSION}-beef123`);
    const otra = spawnSync(process.execPath, [SCRIPT, f, 'beef456'], { encoding: 'utf8' });
    assert.notEqual(otra.status, 0, 'el archivo ya sellado no tiene el marcador');
    assert.match(otra.stderr, /marcador/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
