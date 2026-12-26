// Cuentas de punta a punta contra el emulador, con las reglas reales.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fb, cargarReglas, limpiar, PROYECTO, CODIGO } from './ayuda.mjs';
import { crearCuentas } from '../../web/js/equipo-cuentas.js';

const C = crearCuentas({ fb, proyecto: PROYECTO });
const CL = 'clave-larga-1';
const falla = (p, motivo) => assert.rejects(p, (e) => e.motivo === motivo || assert.fail(`${e.name}: ${e.message}`));
const JEFA = { codigo: CODIGO, nombre: 'Jefa Prueba', area: 'Medicina', usuario: 'Jefa', contrasena: CL };
async function preparar() {
  const jefa = await C.prepararEquipo(JEFA), tj = C.crearToken(jefa);
  const inv = await C.invitar(jefa, tj, { nombre: 'Obste Prueba', area: 'Obstetricia' });
  const obs = await C.aceptar({ invitacion: `https://x.example/#invitacion=${inv.texto}`, usuario: 'Obste', contrasena: CL });
  return { jefa, tj, obs, inv };
}
before(cargarReglas);
beforeEach(limpiar);

test('recorrido completo: preparar, invitar, aceptar y entrar en otra computadora', async () => {
  await falla(C.prepararEquipo({ ...JEFA, codigo: 'otro' }), 'codigo');
  const { jefa, tj, obs, inv } = await preparar();
  assert.equal(jefa.admin, true); assert.equal(obs.admin, false);
  assert.equal(obs.pid, inv.pid);
  assert.deepEqual(obs.k, jefa.k);
  const otra = await C.entrar({ usuario: ' OBSTE ', contrasena: CL });
  assert.deepEqual([otra.pid, otra.nombre, otra.area, otra.usuario], [obs.pid, 'Obste Prueba', 'Obstetricia', 'obste']);
  assert.deepEqual(otra.k, jefa.k);
  assert.deepEqual((await C.personas(tj)).map((p) => p.usuario).sort(), ['jefa', 'obste']);
  await falla(C.prepararEquipo({ ...JEFA, usuario: 'intrusa' }), 'codigo'); // solo una vez, aunque sepa el código
});
test('mensajes claros: contraseña mala, usuario que no existe, ocupado, corto o invitación gastada', async () => {
  const { jefa, tj, inv } = await preparar();
  await falla(C.entrar({ usuario: 'obste', contrasena: 'equivocada' }), 'credenciales');
  await falla(C.entrar({ usuario: 'nadie', contrasena: CL }), 'credenciales');
  await falla(C.entrar({ usuario: '', contrasena: CL }), 'credenciales');
  await falla(C.aceptar({ invitacion: inv.texto, usuario: 'obste', contrasena: CL }), 'invitacion');
  await falla(C.verInvitacion('basura'), 'invitacion');
  const i2 = await C.invitar(jefa, tj, { nombre: 'Enfe Prueba', area: 'Enfermería' });
  assert.equal((await C.verInvitacion(i2.texto)).nombre, 'Enfe Prueba');
  await falla(C.aceptar({ invitacion: i2.texto, usuario: 'obste', contrasena: CL }), 'ocupado');
  await falla(C.aceptar({ invitacion: i2.texto, usuario: 'ab', contrasena: CL }), 'usuario');
  await falla(C.aceptar({ invitacion: i2.texto, usuario: 'enfe', contrasena: 'corta' }), 'contrasena-corta');
  await C.aceptar({ invitacion: i2.texto, usuario: 'enfe', contrasena: CL }); // los intentos fallidos no la gastan
});
test('quitar corta el acceso y anula la invitación pendiente; volver a activar lo devuelve', async () => {
  const { jefa, tj, obs } = await preparar();
  const vieja = await C.reinvitar(jefa, tj, obs.pid);
  await C.quitar(tj, obs.pid);
  await falla(C.entrar({ usuario: 'obste', contrasena: CL }), 'quitada');
  await falla(C.personas(C.crearToken(obs)), 'permiso');
  await C.volver(tj, obs.pid);
  await falla(C.aceptar({ invitacion: vieja.texto, usuario: 'obste', contrasena: CL }), 'invitacion');
  await C.entrar({ usuario: 'obste', contrasena: CL });
  await falla(C.quitar(tj, jefa.pid), 'permiso'); // no puede dejar al equipo sin administradora
});
test('olvidó su contraseña: otra invitación, el mismo usuario, y la cuenta anterior queda fuera', async () => {
  const { jefa, tj, obs } = await preparar();
  const inv = await C.reinvitar(jefa, tj, obs.pid);
  const nueva = await C.aceptar({ invitacion: inv.texto, usuario: 'obste', contrasena: 'otra-clave-2' });
  assert.equal(nueva.pid, obs.pid);
  await falla(C.personas(C.crearToken(obs)), 'permiso');
  await falla(C.entrar({ usuario: 'obste', contrasena: CL }), 'credenciales');
  assert.deepEqual((await C.entrar({ usuario: 'obste', contrasena: 'otra-clave-2' })).k, jefa.k);
});
test('cambiar la contraseña; un corte en cualquier paso deja entrar con la vieja o con la nueva', async () => {
  const { obs } = await preparar();
  await falla(C.cambiarContrasena(obs, 'no-es-esta', 'nueva-clave-3'), 'credenciales');
  const s2 = await C.cambiarContrasena(obs, CL, 'nueva-clave-3');
  assert.ok(await C.personas(C.crearToken(s2)));
  await falla(C.entrar({ usuario: 'obste', contrasena: CL }), 'credenciales');
  let actual = 'nueva-clave-3', s = await C.entrar({ usuario: 'obste', contrasena: actual });
  for (const corte of ['cambiarSecreto', 'final']) {
    let veces = 0;
    const roto = crearCuentas({ proyecto: PROYECTO, fb: { ...fb,
      cambiarSecreto: (...a) => { if (corte === 'cambiarSecreto') throw new Error('corte'); return fb.cambiarSecreto(...a); },
      confirmar: (...a) => { if (corte === 'final' && ++veces === 2) throw new Error('corte'); return fb.confirmar(...a); } } });
    const nueva = `clave-tras-${corte}`;
    await assert.rejects(roto.cambiarContrasena(s, actual, nueva), /corte/);
    if (corte === 'final') actual = nueva;
    s = await C.entrar({ usuario: 'obste', contrasena: actual });
    assert.deepEqual(s.k, obs.k);
  }
});
