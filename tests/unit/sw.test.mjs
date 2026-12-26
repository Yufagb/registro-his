import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { VERSION, CAMBIOS } from '../../web/js/version.js';

const WEB = fileURLToPath(new URL('../../web/', import.meta.url));
const fuente = readFileSync(join(WEB, 'sw.js'), 'utf8');

// Ejecuta sw.js en un sandbox con self/caches simulados.
function cargarSW(clavesIniciales = []) {
  const oyentes = {};
  const borradas = [];
  const claves = new Set(clavesIniciales);
  let saltos = 0;
  const self = {
    addEventListener: (t, f) => { oyentes[t] = f; },
    skipWaiting: () => { saltos++; return Promise.resolve(); },
    clients: { claim: () => Promise.resolve() },
    location: { href: 'http://localhost/sw.js' },
  };
  const caches = {
    keys: async () => [...claves],
    delete: async (k) => { borradas.push(k); return claves.delete(k); },
    open: async (k) => { claves.add(k); return { addAll: async () => {} }; },
  };
  const ctx = { self, caches, Request: class { constructor(u) { this.url = u; } }, URL, console };
  // las const de nivel superior no quedan en ctx: se exponen al final del mismo script
  vm.runInNewContext(fuente + '\n;globalThis.__sw = { VERSION, CAMBIOS, BUILD, CACHE, PRECACHE };', ctx);
  return { ctx: ctx.__sw, oyentes, borradas, claves, saltos: () => saltos };
}
const evento = (extra = {}) => {
  const esperas = [];
  return { waitUntil: (p) => esperas.push(p), esperas, ...extra };
};

function archivos(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? archivos(p) : [relative(WEB, p).split('\\').join('/')];
  });
}

test('VERSION y CAMBIOS de sw.js coinciden con js/version.js', () => {
  const { ctx } = cargarSW();
  assert.equal(VERSION, '2026.12.10');
  assert.equal(typeof CAMBIOS, 'string');
  assert.equal(ctx.VERSION, VERSION);
  assert.equal(ctx.CAMBIOS, CAMBIOS);
  // BUILD es el marcador que la publicación reemplaza por el commit (tools/sellar_build.mjs)
  assert.equal(ctx.BUILD, 'dev');
  assert.equal(ctx.CACHE, `his-${VERSION}-dev`);
});

test('el precache incluye todos los archivos de web/ (salvo sw.js)', () => {
  const { ctx } = cargarSW();
  const enDisco = archivos(WEB).filter((f) => f !== 'sw.js').sort();
  const lista = [...ctx.PRECACHE].filter((f) => f !== './').map((f) => f.replace(/^\.\//, '')).sort();
  assert.deepEqual(lista, enDisco);
  assert.ok(ctx.PRECACHE.includes('./'));
});

test('al activarse borra solo las cachés his-* que no son la suya (otra versión u otra publicación)', async () => {
  const propia = `his-${VERSION}-dev`;
  const s = cargarSW(['his-2025.1.1', `his-${VERSION}`, `his-${VERSION}-abc1234`, propia, 'otra-app', 'his-2026.11.9-def5678']);
  const e = evento();
  s.oyentes.activate(e);
  await Promise.all(e.esperas);
  assert.deepEqual(s.borradas.sort(), ['his-2025.1.1', `his-${VERSION}`, `his-${VERSION}-abc1234`, 'his-2026.11.9-def5678'].sort());
  assert.ok(s.claves.has('otra-app'));
  assert.ok(s.claves.has(propia));
});

test('el worker responde VERSION, CAMBIOS y BUILD', () => {
  const s = cargarSW();
  let r = null;
  s.oyentes.message({ data: 'version', ports: [{ postMessage: (d) => { r = d; } }] });
  assert.deepEqual({ ...r }, { VERSION, CAMBIOS, BUILD: 'dev' });
});

test('skipWaiting solo con el mensaje "activar"', async () => {
  const s = cargarSW();
  const e = evento();
  s.oyentes.install(e);
  await Promise.all(e.esperas);
  assert.equal(s.saltos(), 0, 'install no hace skipWaiting');
  s.oyentes.message(evento({ data: 'otra cosa' }));
  assert.equal(s.saltos(), 0);
  s.oyentes.message(evento({ data: 'activar' }));
  assert.equal(s.saltos(), 1);
});
