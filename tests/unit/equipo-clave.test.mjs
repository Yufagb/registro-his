import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../../web/js/equipo-clave.js';

const P = 'demo';
test('el usuario se escribe como sea: mayúsculas, espacios y tildes dan lo mismo', async () => {
  for (const u of ['Obste Ríos', ' obsterios ', 'OBSTERÍOS']) assert.equal(C.normalizarUsuario(u), 'obsterios');
  assert.equal(C.normalizarUsuario('../x/y'), 'xy'); // no puede armar otra ruta
  assert.equal((await C.derivar('Obste Ríos', 'clave-larga', P)).secreto, (await C.derivar('obsterios', 'clave-larga', P)).secreto);
  assert.notEqual((await C.derivar('obsterios', 'clave-larga', 'otro')).secreto, (await C.derivar('obsterios', 'clave-larga', P)).secreto);
});
test('la clave del equipo se abre con la contraseña y con nada de lo que ve Firebase', async () => {
  const k = C.nuevaClave(), d = await C.derivar('ana', 'clave-larga', P);
  const w = await C.envolver(d.llave, k);
  assert.deepEqual(await C.desenvolver((await C.derivar('ana', 'clave-larga', P)).llave, w), k);
  await assert.rejects(C.desenvolver((await C.derivar('ana', 'clave-larg', P)).llave, w), /^Error: clave$/);
  const conSecreto = await C.claveDeRegistros(new Uint8Array(Buffer.from(d.secreto, 'base64url')));
  await assert.rejects(C.desenvolver(conSecreto, w), /clave/);
  assert.equal(d.llave.extractable, false);
});
test('invitación: se lee desde el link o suelta, y no sirve si está cortada', async () => {
  const i = await C.nuevaInvitacion();
  for (const t of [i.texto, ` ${i.texto}\n`, `Hola, entra aquí: https://x.example/his/#invitacion=${i.texto}`]) assert.equal((await C.leerInvitacion(t)).id, i.id);
  assert.ok(!i.id.includes(i.texto) && /^[0-9a-f]{64}$/.test(i.id));
  for (const t of ['', null, i.texto.slice(1), 'https://x.example/']) await assert.rejects(C.leerInvitacion(t), /invitacion/);
});
test('un registro cifrado no se abre alterado, con otro id, de otro tipo ni con otra clave', async () => {
  const k = await C.claveDeRegistros(C.nuevaClave()), o = { nombre: 'Prueba Uno, Ñusta', dx: [1] };
  const c = await C.cifrarRegistro(k, 'his', 'h1', o);
  assert.deepEqual(await C.descifrarRegistro(k, 'his', 'h1', c), o);
  assert.ok(!Buffer.from(c).toString('latin1').includes('Prueba'));
  await assert.rejects(C.descifrarRegistro(k, 'his', 'h2', c), /clave/);
  await assert.rejects(C.descifrarRegistro(k, 'pacientes', 'h1', c), /clave/);
  await assert.rejects(C.descifrarRegistro(await C.claveDeRegistros(C.nuevaClave()), 'his', 'h1', c), /clave/);
  c[20] ^= 1; await assert.rejects(C.descifrarRegistro(k, 'his', 'h1', c), /clave/);
});
