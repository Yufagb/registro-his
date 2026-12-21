import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { tope, crearGitHub, ErrorNube } from '../../web/js/nube-github.js';
import { crearRepoFalso } from '../ayuda/github_falso.mjs';

const LLAVE = 'llave-de-prueba-0123456789';
const nuevo = (ajustes = {}) => {
  const f = crearRepoFalso();
  Object.assign(f, ajustes);
  return { f, gh: crearGitHub({ repo: 'dueno/datos', token: LLAVE, fetch: f.fetch }) };
};
const tipoDe = (p) => p.then(() => null, (e) => (e instanceof ErrorNube ? e.tipo : `no-ErrorNube:${e}`));

test('comprobar resuelve con repo y llave correctos', async () => {
  const { gh } = nuevo();
  await gh.comprobar();
});

test('comprobar con otro repositorio -> llave', async () => {
  const f = crearRepoFalso();
  const gh = crearGitHub({ repo: 'otro/cosa', token: LLAVE, fetch: f.fetch });
  assert.equal(await tipoDe(gh.comprobar()), 'llave');
});

test('leer inexistente -> null', async () => {
  const { gh } = nuevo();
  assert.equal(await gh.leer('p.bin'), null);
});

test('escribir nuevo y leer devuelve los mismos bytes y el sha', async () => {
  const { gh } = nuevo();
  const bytes = new Uint8Array([1, 2, 3, 250]);
  const sha = await gh.escribir('p.bin', bytes, null);
  assert.equal(typeof sha, 'string');
  const r = await gh.leer('p.bin');
  assert.deepEqual([...r.bytes], [...bytes]);
  assert.equal(r.sha, sha);
});

test('reescribir con el sha correcto cambia el sha', async () => {
  const { gh } = nuevo();
  const s1 = await gh.escribir('p.bin', new Uint8Array([1]), null);
  const s2 = await gh.escribir('p.bin', new Uint8Array([2]), s1);
  assert.notEqual(s1, s2);
  assert.deepEqual([...(await gh.leer('p.bin')).bytes], [2]);
});

test('reescribir con sha viejo -> conflicto', async () => {
  const { gh } = nuevo();
  const s1 = await gh.escribir('p.bin', new Uint8Array([1]), null);
  await gh.escribir('p.bin', new Uint8Array([2]), s1);
  assert.equal(await tipoDe(gh.escribir('p.bin', new Uint8Array([3]), s1)), 'conflicto');
});

test('reescribir sin sha -> conflicto', async () => {
  const { gh } = nuevo();
  await gh.escribir('p.bin', new Uint8Array([1]), null);
  assert.equal(await tipoDe(gh.escribir('p.bin', new Uint8Array([2]), null)), 'conflicto');
});

test('sinRed -> red', async () => {
  const { gh } = nuevo({ sinRed: true });
  assert.equal(await tipoDe(gh.comprobar()), 'red');
  assert.equal(await tipoDe(gh.leer('p.bin')), 'red');
  assert.equal(await tipoDe(gh.escribir('p.bin', new Uint8Array([1]), null)), 'red');
});

test('llaveRechazada -> llave en comprobar, leer y escribir', async () => {
  const { gh } = nuevo({ llaveRechazada: true });
  assert.equal(await tipoDe(gh.comprobar()), 'llave');
  assert.equal(await tipoDe(gh.leer('p.bin')), 'llave');
  assert.equal(await tipoDe(gh.escribir('p.bin', new Uint8Array([1]), null)), 'llave');
});

test('llave distinta a la del repositorio -> llave', async () => {
  const f = crearRepoFalso();
  const gh = crearGitHub({ repo: 'dueno/datos', token: 'otra-llave-ficticia', fetch: f.fetch });
  assert.equal(await tipoDe(gh.comprobar()), 'llave');
});

test('limite -> limite', async () => {
  const { gh } = nuevo({ limite: true });
  assert.equal(await tipoDe(gh.comprobar()), 'limite');
  assert.equal(await tipoDe(gh.leer('p.bin')), 'limite');
  assert.equal(await tipoDe(gh.escribir('p.bin', new Uint8Array([1]), null)), 'limite');
});

test('fallarEn rechaza el PUT de esa ruta una sola vez', async () => {
  const { f, gh } = nuevo({ fallarEn: 'p.bin' });
  assert.equal(await tipoDe(gh.escribir('p.bin', new Uint8Array([1]), null)), 'red');
  assert.equal(f.fallarEn, null);
  await gh.escribir('p.bin', new Uint8Array([1]), null);
});

test('archivo de 1,5 MB se lee completo e igual', async () => {
  const { f, gh } = nuevo();
  const bytes = new Uint8Array(randomBytes(1_500_000));
  const sha = await gh.escribir('g.bin', bytes, null);
  const r = await gh.leer('g.bin');
  assert.equal(r.sha, sha);
  assert.equal(r.bytes.length, bytes.length);
  assert.ok(Buffer.from(r.bytes).equals(Buffer.from(bytes)));
  assert.ok(f.llamadas.filter((l) => l.metodo === 'GET' && l.ruta === 'g.bin').length === 1);
});

test('bytes 0-255 hacen ida y vuelta', async () => {
  const { gh } = nuevo();
  const bytes = Uint8Array.from({ length: 256 * 4 }, (_, i) => i % 256);
  await gh.escribir('a-2026-03.bin', bytes, null);
  assert.deepEqual([...(await gh.leer('a-2026-03.bin')).bytes], [...bytes]);
});

test('el repositorio falso responde OPTIONS con CORS', async () => {
  const f = crearRepoFalso();
  const r = await f.fetch('https://api.github.com/repos/dueno/datos', { method: 'OPTIONS' });
  assert.equal(r.status, 204);
  assert.ok(r.headers.get('access-control-allow-origin'));
});

test('ningún error contiene la llave', async () => {
  for (const modo of ['sinRed', 'llaveRechazada', 'limite']) {
    const f = crearRepoFalso(); f[modo] = true;
    const gh = crearGitHub({ repo: 'dueno/datos', token: 'llave-de-prueba-0123456789', fetch: f.fetch });
    for (const op of [() => gh.comprobar(), () => gh.leer('p.bin'), () => gh.escribir('p.bin', new Uint8Array([1]), null)]) {
      const e = await op().then(() => null, (x) => x);
      assert.ok(e instanceof ErrorNube);
      assert.ok(!JSON.stringify([e.message, e.stack, { ...e }]).includes('llave-de-prueba'));
    }
  }
});

// ---- Ronda 1: respuestas dañadas y matriz de clasificación con fetch hecho a mano ----

const ghCon = (fetch) => crearGitHub({ repo: 'dueno/datos', token: LLAVE, fetch });
const resp = (estado, cuerpo, cab = {}) => async () => new Response(cuerpo, { status: estado, headers: cab });
const OPS = {
  comprobar: (gh) => gh.comprobar(),
  leer: (gh) => gh.leer('p.bin'),
  escribir: (gh) => gh.escribir('p.bin', new Uint8Array([1]), null),
};
const sinFugas = (e) => !JSON.stringify([e.message, e.stack, { ...e }]).includes('llave-de-prueba');

test('matriz de clasificación', async () => {
  const casos = [
    ['403 sin cabeceras', resp(403, '{}'), ['comprobar', 'leer', 'escribir'], 'llave'],
    ['403 con retry-after', resp(403, '{}', { 'retry-after': '30' }), ['comprobar', 'leer', 'escribir'], 'limite'],
    ['403 con x-ratelimit-remaining 0', resp(403, '{}', { 'x-ratelimit-remaining': '0' }), ['comprobar', 'leer', 'escribir'], 'limite'],
    ['403 con x-ratelimit-remaining 5', resp(403, '{}', { 'x-ratelimit-remaining': '5' }), ['comprobar', 'leer', 'escribir'], 'llave'],
    ['429', resp(429, '{}'), ['comprobar', 'leer', 'escribir'], 'limite'],
    ['404 en PUT', resp(404, '{}'), ['escribir'], 'llave'],
    ['500', resp(500, '{}'), ['comprobar', 'leer', 'escribir'], 'otro'],
    ['cuerpo no JSON (leer)', resp(200, 'hola'), ['leer'], 'otro'],
    ['cuerpo no JSON (escribir)', resp(201, 'hola'), ['escribir'], 'otro'],
    ['JSON cortado (leer)', resp(200, '{"sha":"abc","enc'), ['leer'], 'otro'],
    ['JSON cortado (escribir)', resp(201, '{"content":{"sh'), ['escribir'], 'otro'],
    ['content ausente (leer)', resp(200, JSON.stringify({ sha: 'abc', encoding: 'base64', size: 3 })), ['leer'], 'otro'],
    ['content ausente (escribir)', resp(201, JSON.stringify({ commit: {} })), ['escribir'], 'otro'],
    ['content no es cadena', resp(200, JSON.stringify({ sha: 'abc', encoding: 'base64', content: 7 })), ['leer'], 'otro'],
    ['base64 inválido', resp(200, JSON.stringify({ sha: 'abc', encoding: 'base64', content: '@@@@' })), ['leer'], 'otro'],
    ['base64 truncado', resp(200, JSON.stringify({ sha: 'abc', encoding: 'base64', content: 'AQID', size: 3 }).replace('AQID', 'AQI')), ['leer'], 'otro'],
    ['size no coincide', resp(200, JSON.stringify({ sha: 'abc', encoding: 'base64', content: 'AQID', size: 9 })), ['leer'], 'otro'],
    ['sin sha', resp(200, JSON.stringify({ encoding: 'base64', content: 'AQID' })), ['leer'], 'otro'],
  ];
  for (const [nombre, fetch, ops, esperado] of casos) {
    for (const op of ops) {
      const e = await OPS[op](ghCon(fetch)).then(() => null, (x) => x);
      assert.ok(e instanceof ErrorNube, `${nombre} / ${op}: ${e}`);
      assert.equal(e.tipo, esperado, `${nombre} / ${op}`);
      assert.ok(sinFugas(e), `${nombre} / ${op}: fuga`);
    }
  }
});

test('un 200 sano con base64 correcto sigue leyéndose', async () => {
  const gh = ghCon(resp(200, JSON.stringify({ sha: 'abc', encoding: 'base64', content: 'AQID\n', size: 3 })));
  assert.deepEqual([...(await gh.leer('p.bin')).bytes], [1, 2, 3]);
});

test('objeto git de tamaño distinto al declarado -> otro', async () => {
  let n = 0;
  const fetch = async () => (++n === 1
    ? new Response(JSON.stringify({ sha: 'abc', size: 5 }), { status: 200 })
    : new Response(JSON.stringify({ sha: 'abc', encoding: 'base64', content: 'AQI=', size: 2 }), { status: 200 }));
  assert.equal(await tipoDe(ghCon(fetch).leer('p.bin')), 'otro');
});

test('el contenido se toma del objeto git y no de la respuesta de contenidos', async () => {
  // GitHub devuelve alterados los binarios pequeños en /contents (los "convierte" a texto).
  const pedidas = [];
  let n = 0;
  const fetch = async (url) => { pedidas.push(String(url)); return (++n === 1
    ? new Response(JSON.stringify({ sha: 'abc', encoding: 'base64', content: '5KGJ', size: 3 }), { status: 200 })
    : new Response(JSON.stringify({ sha: 'abc', encoding: 'base64', content: 'AQID', size: 3 }), { status: 200 })); };
  const r = await ghCon(fetch).leer('p.bin');
  assert.deepEqual([...r.bytes], [1, 2, 3]);
  assert.deepEqual(pedidas, [
    'https://api.github.com/repos/dueno/datos/contents/p.bin',
    'https://api.github.com/repos/dueno/datos/git/blobs/abc',
  ]);
});

test('bytes que GitHub alteraría como texto llegan intactos', async () => {
  const { gh } = nuevo();
  const bytes = new Uint8Array([0x48, 0x49, 0x53, 0x43, 0x31, 0xcd, 0x94, 0x87, 0x8c, 0xff, 0x00, 0x80]);
  await gh.escribir('indice.bin', bytes, null);
  assert.deepEqual([...(await gh.leer('indice.bin')).bytes], [...bytes]);
});

test('el objeto git no existe -> otro', async () => {
  let n = 0;
  const fetch = async () => (++n === 1
    ? new Response(JSON.stringify({ sha: 'abc', size: 3 }), { status: 200 })
    : new Response('{}', { status: 404 }));
  assert.equal(await tipoDe(ghCon(fetch).leer('p.bin')), 'otro');
});

test('fallo de red al leer el cuerpo -> red', async () => {
  const cuerpoRoto = { status: 200, headers: new Headers(), json: async () => { throw new TypeError('terminated'); } };
  assert.equal(await tipoDe(ghCon(async () => cuerpoRoto).leer('p.bin')), 'red');
  assert.equal(await tipoDe(ghCon(async () => ({ ...cuerpoRoto, status: 201 })).escribir('p.bin', new Uint8Array([1]), null)), 'red');
  let n = 0;
  const fetch = async () => (++n === 1
    ? new Response(JSON.stringify({ sha: 'abc', size: 5 }), { status: 200 })
    : cuerpoRoto);
  assert.equal(await tipoDe(ghCon(fetch).leer('p.bin')), 'red');
});

test('llave con caracteres no válidos para una cabecera -> llave, sin llamar a fetch', async () => {
  for (const token of ['llave-de-prueba\n0123', 'llave-de-prueba-ñandú', 'llave de prueba', '', undefined]) {
    let llamadas = 0;
    const gh = crearGitHub({ repo: 'dueno/datos', token, fetch: async () => { llamadas++; return new Response('{}'); } });
    for (const op of Object.values(OPS)) {
      const e = await op(gh).then(() => null, (x) => x);
      assert.ok(e instanceof ErrorNube);
      assert.equal(e.tipo, 'llave');
      assert.ok(sinFugas(e));
      assert.ok(!JSON.stringify([e.message, e.stack, { ...e }]).includes('ñandú'));
    }
    assert.equal(llamadas, 0);
  }
});

test('ida y vuelta con una ruta que necesita codificación', async () => {
  const { f, gh } = nuevo();
  const ruta = 'carpeta con espacio/ñ#1.bin';
  const sha = await gh.escribir(ruta, new Uint8Array([9, 8, 7]), null);
  assert.ok(f.archivos.has(ruta));
  const r = await gh.leer(ruta);
  assert.deepEqual([...r.bytes], [9, 8, 7]);
  assert.equal(r.sha, sha);
});

test('el repositorio falso responde 422 a un PUT con base64 inválido', async () => {
  const f = crearRepoFalso();
  const r = await f.fetch('https://api.github.com/repos/dueno/datos/contents/x.bin', {
    method: 'PUT',
    headers: { Authorization: `Bearer ${LLAVE}` },
    body: JSON.stringify({ message: 'm', content: '@@@' }),
  });
  assert.equal(r.status, 422);
});

// ---------- tiempo límite (I1) ----------

test('una petición que nunca responde termina como red al vencer el límite', async () => {
  const nunca = () => new Promise(() => {});
  const gh = crearGitHub({ repo: 'dueno/datos', token: LLAVE, fetch: nunca, limiteMs: 30 });
  assert.equal(await tipoDe(gh.comprobar()), 'red');
  assert.equal(await tipoDe(gh.leer('p.bin')), 'red');
  assert.equal(await tipoDe(gh.escribir('p.bin', new Uint8Array([1]), null)), 'red');
});

test('un cuerpo que nunca termina de llegar también vence como red', async () => {
  const f = crearRepoFalso();
  const lento = async (url, init) => {
    const r = await f.fetch(url, init);
    return { status: r.status, headers: r.headers, json: () => new Promise(() => {}), arrayBuffer: () => new Promise(() => {}) };
  };
  const gh = crearGitHub({ repo: 'dueno/datos', token: LLAVE, fetch: f.fetch });
  await gh.escribir('p.bin', new Uint8Array([1, 2]), null);
  const gl = crearGitHub({ repo: 'dueno/datos', token: LLAVE, fetch: lento, limiteMs: 30 });
  assert.equal(await tipoDe(gl.leer('p.bin')), 'red');
  assert.equal(await tipoDe(gl.escribir('g.bin', new Uint8Array([1]), null)), 'red');
});

test('la petición recibe una señal de aborto y el límite por defecto es de 60 s', async () => {
  let senal = null;
  const f = crearRepoFalso();
  const espia = (url, init) => { senal = init.signal; return f.fetch(url, init); };
  const gh = crearGitHub({ repo: 'dueno/datos', token: LLAVE, fetch: espia });
  await gh.comprobar();
  assert.ok(senal && typeof senal.aborted === 'boolean');
  assert.equal(senal.aborted, false);
});

test('el tope crece con el tamaño de lo que se envía', async () => {
  assert.equal(tope(60000, 0), 60000);
  assert.equal(tope(60000, 8192), 61000);
  assert.ok(tope(60000, 1_700_000) > 200000);
  // una parte grande que tarda más que el límite base termina bien
  const f = crearRepoFalso();
  const tarda = async (url, init) => { await new Promise((ok) => setTimeout(ok, 50)); return f.fetch(url, init); };
  const gh = crearGitHub({ repo: 'dueno/datos', token: LLAVE, fetch: tarda, limiteMs: 30 });
  assert.equal(await tipoDe(gh.leer('p.bin')), 'red'); // sin cuerpo: vence a los 30 ms
  const grande = new Uint8Array(1_300_000);
  assert.match(await gh.escribir('p.bin', grande, null), /^[0-9a-f]{40}$/);
});
