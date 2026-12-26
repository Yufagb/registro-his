// Las reglas de Firestore de verdad, en el emulador. Cada permiso y cada negación.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fb, sha, cargarReglas, limpiar, CODIGO } from './ayuda.mjs';

const b = (s = 'x') => new TextEncoder().encode(s);
const DIA = 86400000;
const niega = (p, motivo = 'permiso') => assert.rejects(p, (e) => e.motivo === motivo || assert.fail(`${e.name}: ${e.message}`));
let n = 0;
const cuenta = () => fb.registrar(`c${++n}-${randomUUID()}@prueba.example`, 'secreto-largo-de-prueba').then((c) => ({ ...c, correo: `c${n}` }));

const persona = (mas = {}) => ({ nombre: 'Persona', area: 'Area', activa: true, admin: false, uid: '', usuario: '', invitacion: '', ...mas });
const inaugurar = (c, codigo = CODIGO, mas = {}) => fb.confirmar([
  fb.poner('equipo/actual', { codigo }, { existe: false, conHora: 'creado' }),
  fb.poner('personas/adm', persona({ admin: true, uid: c.uid, usuario: 'jefa', ...mas }), { existe: false }),
  fb.poner(`cuentas/${c.uid}`, { persona: 'adm', clave: b() }, { existe: false }),
  fb.poner('nombres/jefa', { correo: 'j@prueba.example', persona: 'adm' }, { existe: false }),
], c.idToken);
const invitar = (adm, pid, id, { vence = Date.now() + 7 * DIA, nueva = true, admin = false } = {}) => fb.confirmar([
  nueva ? fb.poner(`personas/${pid}`, persona({ invitacion: sha(id), admin }), { existe: false })
    : fb.poner(`personas/${pid}`, { invitacion: sha(id) }, { mascara: true, existe: true }),
  fb.poner(`invitaciones/${id}`, { persona: pid, nombre: 'Persona', clave: b(), vence: new Date(vence) }, { existe: false }),
], adm.idToken);
const aceptar = (c, pid, id, usuario, { uid = c.uid } = {}) => fb.confirmar([
  fb.poner(`personas/${pid}`, { uid, usuario, invitacion: '', aceptada: id }, { mascara: true, existe: true }),
  fb.poner(`cuentas/${c.uid}`, { persona: pid, clave: b() }, { existe: false }),
  fb.poner(`nombres/${usuario}`, { correo: 'x@prueba.example', persona: pid }),
], c.idToken);
const his = (c, autor, id = 'h1', mas = {}) => fb.confirmar([fb.poner(`his/${id}`, { c: b(), autor, borrada: false, ...mas }, { conHora: 't' })], c.idToken);
const paciente = (c, por, id = 'p1') => fb.confirmar([fb.poner(`pacientes/${id}`, { c: b(), por }, { conHora: 't' })], c.idToken);

async function equipo() {
  const adm = await cuenta(), obs = await cuenta(), enf = await cuenta();
  await inaugurar(adm);
  await invitar(adm, 'obs', 'inv-obs'); await aceptar(obs, 'obs', 'inv-obs', 'obste');
  await invitar(adm, 'enf', 'inv-enf'); await aceptar(enf, 'enf', 'inv-enf', 'enfer');
  return { adm, obs, enf };
}

before(cargarReglas);
beforeEach(limpiar);

test('el equipo se crea una sola vez y solo con el código de preparación', async () => {
  const c = await cuenta(), otra = await cuenta();
  await niega(inaugurar(c, 'codigo equivocado'));
  await niega(fb.confirmar([fb.poner('personas/adm', persona({ admin: true, uid: c.uid }), { existe: false })], c.idToken));
  await inaugurar(c);
  assert.equal((await fb.leer('personas/adm', c.idToken)).datos.admin, true);
  await assert.rejects(inaugurar(otra));
  await niega(fb.confirmar([
    fb.poner('personas/otra', persona({ admin: true, uid: otra.uid, usuario: 'otra' }), { existe: false }),
    fb.poner(`cuentas/${otra.uid}`, { persona: 'otra', clave: b() }, { existe: false }),
  ], otra.idToken));
});

test('sin sesión, o con una cuenta que no es del equipo, no se ve ni se escribe nada', async () => {
  const { adm } = await equipo();
  await paciente(adm, 'adm'); await his(adm, 'adm');
  const ajena = await cuenta();
  for (const t of [undefined, ajena.idToken]) {
    for (const r of ['pacientes/p1', 'his/h1', 'personas/adm', `cuentas/${adm.uid}`, 'equipo/actual', 'recursos/modelos']) await niega(fb.leer(r, t));
    for (const col of ['pacientes', 'his']) await niega(fb.desde(col, null, 10, t));
    for (const col of ['personas', 'nombres', 'invitaciones', 'cuentas']) await niega(fb.listar(col, t));
    await niega(paciente({ idToken: t }, 'adm', 'p2'));
  }
  assert.equal((await fb.leer('nombres/jefa')).datos.persona, 'adm'); // de a uno sí: hace falta para entrar
  await niega(fb.confirmar([fb.poner(`cuentas/${ajena.uid}`, { persona: 'adm', clave: b() }, { existe: false })], ajena.idToken));
});

test('las integrantes ven todo lo del equipo y editan los pacientes de todas', async () => {
  const { adm, obs, enf } = await equipo();
  await paciente(adm, 'adm'); await his(adm, 'adm', 'h1'); await his(obs, 'obs', 'h2');
  for (const c of [adm, obs, enf]) {
    assert.equal((await fb.desde('pacientes', null, 10, c.idToken)).docs.length, 1);
    assert.deepEqual((await fb.desde('his', null, 10, c.idToken)).docs.map((d) => d.datos.autor).sort(), ['adm', 'obs']);
    assert.equal((await fb.listar('personas', c.idToken)).length, 3);
  }
  await paciente(enf, 'enf'); // corrige el paciente que creó otra
  await niega(paciente(enf, 'adm')); // pero no firmando como otra
});

test('cada una escribe solo sus HIS, con la hora del servidor', async () => {
  const { adm, obs } = await equipo();
  await his(obs, 'obs');
  await niega(his(adm, 'adm')); // ni la administradora
  await niega(his(adm, 'obs'));
  await niega(his(obs, 'adm', 'h9'));
  await his(obs, 'obs', 'h1', { borrada: true });
  await niega(fb.confirmar([fb.poner('his/h3', { c: b(), autor: 'obs', borrada: false, t: new Date(0) })], obs.idToken));
  await niega(his(obs, 'obs', 'h4', { extra: 'x' }));
  await niega(fb.confirmar([{ delete: fb.poner('his/h1', {}).update.name }], obs.idToken));
});

test('solo la administradora gestiona personas, invitaciones y recursos', async () => {
  const { adm, obs } = await equipo();
  await niega(invitar(obs, 'nueva', 'inv-x'));
  const cambia = (c, pid, campos) => fb.confirmar([fb.poner(`personas/${pid}`, campos, { mascara: true, existe: true })], c.idToken);
  await niega(cambia(obs, 'obs', { admin: true }));
  await niega(cambia(obs, 'enf', { activa: false }));
  await niega(cambia(adm, 'obs', { uid: adm.uid })); // no se apropia de la cuenta de nadie
  await niega(cambia(adm, 'adm', { activa: false })); // no puede quedar el equipo sin administradora
  await niega(cambia(adm, 'adm', { admin: false }));
  await cambia(adm, 'obs', { nombre: 'Otro nombre' });
  const recurso = (c, id) => fb.confirmar([fb.poner(`recursos/${id}`, { c: b() }, { conHora: 't' })], c.idToken);
  await recurso(adm, 'modelos'); await recurso(adm, 'puesto');
  await niega(recurso(adm, 'otra-cosa'));
  await niega(recurso(obs, 'modelos'));
  assert.ok(await fb.leer('recursos/modelos', obs.idToken));
});

test('quitar a alguien le corta todo al instante; volver a activarla se lo devuelve', async () => {
  const { adm, obs } = await equipo();
  await his(obs, 'obs');
  const activa = (v) => fb.confirmar([fb.poner('personas/obs', { activa: v }, { mascara: true, existe: true })], adm.idToken);
  await activa(false);
  await niega(fb.desde('pacientes', null, 10, obs.idToken));
  await niega(fb.leer('his/h1', obs.idToken));
  await niega(his(obs, 'obs', 'h2'));
  await niega(paciente(obs, 'obs'));
  assert.equal((await fb.desde('his', null, 10, adm.idToken)).docs.length, 1); // lo suyo se conserva
  await activa(true);
  await his(obs, 'obs', 'h2');
});

test('una invitación sirve una vez, para su persona, sin vencer y con la persona activa', async () => {
  const { adm, obs } = await equipo();
  const c = await cuenta(), d = await cuenta();
  await niega(aceptar(c, 'obs', 'inv-obs', 'otro')); // ya usada
  await invitar(adm, 'nueva', 'inv-1');
  await niega(aceptar(c, 'nueva', 'inv-2', 'otro')); // no existe
  await niega(aceptar(c, 'enf', 'inv-1', 'otro')); // de otra persona
  await niega(aceptar(c, 'nueva', 'inv-1', 'otro', { uid: d.uid })); // para otra cuenta
  await niega(aceptar(c, 'nueva', 'inv-1', 'jefa')); // el usuario de otra persona
  // una integrante ve la huella guardada en la persona, y con eso no le alcanza
  const huella = (await fb.leer('personas/nueva', obs.idToken)).datos.invitacion;
  assert.equal(huella, sha('inv-1'));
  await niega(aceptar(c, 'nueva', huella, 'otro'));
  await aceptar(c, 'nueva', 'inv-1', 'nueva');
  await niega(aceptar(d, 'nueva', 'inv-1', 'otro2'));
  await invitar(adm, 'vieja', 'inv-3', { vence: Date.now() + 1500 });
  await new Promise((r) => { setTimeout(r, 2000); });
  await niega(aceptar(d, 'vieja', 'inv-3', 'vieja'));
  await niega(invitar(adm, 'eterna', 'inv-4', { vence: Date.now() + 30 * DIA }));
});

test('aceptar una invitación nueva deja fuera a la cuenta anterior, con el mismo usuario', async () => {
  const { adm, obs } = await equipo();
  const otra = await cuenta();
  await invitar(adm, 'obs', 'inv-5', { nueva: false });
  await his(obs, 'obs'); // mientras no se acepte, la cuenta vigente sigue
  await aceptar(otra, 'obs', 'inv-5', 'obste');
  await niega(his(obs, 'obs', 'h2'));
  await his(otra, 'obs', 'h1'); // sigue siendo la autora de sus HIS
});

test('versiones: dos que cambian el mismo paciente a la vez no se pisan', async () => {
  const { adm, obs } = await equipo();
  await paciente(adm, 'adm');
  const { version } = await fb.leer('pacientes/p1', obs.idToken);
  const con = (c, por) => fb.confirmar([fb.poner('pacientes/p1', { c: b(por), por }, { conHora: 't', version })], c.idToken);
  const [r] = await con(adm, 'adm');
  await niega(con(obs, 'obs'), 'choque');
  assert.equal((await fb.leer('pacientes/p1', obs.idToken)).version, r.version);
  await niega(fb.confirmar([fb.poner('pacientes/p1', { c: b(), por: 'obs' }, { conHora: 't', existe: false })], obs.idToken), 'choque');
});

test('un lote de 200 con la misma hora se baja completo por páginas', async () => {
  const { adm, obs } = await equipo();
  const ids = Array.from({ length: 200 }, (_, i) => `p${String(i).padStart(3, '0')}`);
  await fb.confirmar(ids.map((id) => fb.poner(`pacientes/${id}`, { c: b(id), por: 'adm' }, { conHora: 't' })), adm.idToken);
  const vistos = []; let cursor = null;
  for (;;) {
    const { docs: p, leido } = await fb.desde('pacientes', cursor, 60, obs.idToken); assert.ok(Date.parse(leido));
    vistos.push(...p.map((d) => new TextDecoder().decode(d.datos.c)));
    if (p.length < 60) break;
    cursor = { t: p.at(-1).datos.t, id: p.at(-1).id };
  }
  assert.deepEqual(vistos.sort(), ids);
  assert.equal((await fb.desde('pacientes', { t: new Date(Date.now() - 60000).toISOString() }, 300, obs.idToken)).docs.length, 200);
});

test('cuentas: contraseña equivocada, renovar la sesión y cambiar el secreto', async () => {
  const correo = `${randomUUID()}@prueba.example`;
  const c = await fb.registrar(correo, 'secreto-uno');
  await niega(fb.registrar(correo, 'otro-secreto'), 'existe');
  await niega(fb.entrar(correo, 'mala-mala'), 'credenciales');
  assert.equal((await fb.renovar(c.refresh)).uid, c.uid);
  await niega(fb.renovar('no-sirve'), 'credenciales');
  await fb.cambiarSecreto(c.idToken, 'secreto-dos');
  await niega(fb.entrar(correo, 'secreto-uno'), 'credenciales');
  assert.equal((await fb.entrar(correo, 'secreto-dos')).uid, c.uid);
});

test('la invitación entrega la clave solo mientras sirve; y no se puede figurar con el usuario de otra', async () => {
  const { adm } = await equipo();
  await invitar(adm, 'nueva', 'inv-1');
  assert.equal((await fb.leer('invitaciones/inv-1')).datos.persona, 'nueva'); // sin sesión: así se abre el link
  const c = await cuenta();
  await niega(fb.confirmar([
    fb.poner('personas/nueva', { uid: c.uid, usuario: 'jefa', invitacion: '', aceptada: 'inv-1' }, { mascara: true, existe: true }),
    fb.poner(`cuentas/${c.uid}`, { persona: 'nueva', clave: b() }, { existe: false }),
  ], c.idToken));
  await aceptar(c, 'nueva', 'inv-1', 'nueva1');
  await niega(fb.leer('invitaciones/inv-1')); // usada
  await invitar(adm, 'otra', 'inv-2');
  await fb.confirmar([fb.poner('personas/otra', { activa: false, invitacion: '' }, { mascara: true, existe: true })], adm.idToken);
  await niega(fb.leer('invitaciones/inv-2')); // anulada
  await niega(fb.leer('invitaciones/no-existe'));
});
