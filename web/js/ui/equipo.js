// Pantallas del equipo: cómo empezar, entrar, crear el usuario desde una invitación y la pestaña Equipo
// (la administradora gestiona aquí a las usuarias).
import { EQUIPO } from '../equipo-config.js';
import { crearFirebase, ErrorEquipo } from '../equipo-firebase.js';
import { crearCuentas, ErrorCuenta, MIN_CONTRASENA } from '../equipo-cuentas.js';
import { crearEquipo } from '../equipo.js';
import { crearRecursos } from '../equipo-recursos.js';
import { DEF_CFG } from '../store.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const MENSAJES = {
  usuario: 'El usuario debe tener al menos 3 letras o números, sin espacios.',
  'contrasena-corta': `La contraseña debe tener al menos ${MIN_CONTRASENA} caracteres.`,
  distintas: 'Las dos contraseñas no son iguales.',
  ocupado: 'Ese usuario ya lo tiene otra persona. Elige otro.',
  credenciales: 'Usuario o contraseña incorrectos.',
  quitada: 'Tu usuario ya no tiene acceso. Habla con la administradora.',
  invitacion: 'Esta invitación ya se usó, venció o está incompleta. Pide una nueva a la administradora.',
  codigo: 'Ese código no es correcto o el equipo ya fue creado.',
  nombre: 'Escribe el nombre y el área.',
  red: 'No hay conexión a internet. Inténtalo de nuevo en un momento.',
  cupo: 'Hay demasiados intentos por ahora. Espera unos minutos.',
  permiso: 'No tienes permiso para hacer eso.',
};
const mensaje = (e) => ((e instanceof ErrorCuenta || e instanceof ErrorEquipo) && MENSAJES[e.motivo]) || 'No se pudo completar. Inténtalo de nuevo.';
const FASES = {
  'al-dia': 'Al día', pendiente: 'Con cambios por subir', sincronizando: 'Actualizando…', 'sin-red': 'Sin internet: se actualizará solo al volver',
  cupo: 'Se llegó al límite del día: seguirá solo más tarde', error: 'No se pudo actualizar: se volverá a intentar', credenciales: 'Tu sesión venció: sal y vuelve a entrar',
};
const CAMPOS = {
  nombre: ['Nombre (así la verán las demás)', 'text', 'off'], area: ['Área (por ejemplo, Obstetricia)', 'text', 'off'],
  usuario: ['Usuario', 'text', 'username'], contrasena: ['Contraseña', 'password', 'current-password'],
  nueva: [`Contraseña (${MIN_CONTRASENA} caracteres o más)`, 'password', 'new-password'], repetida: ['Repite la contraseña', 'password', 'new-password'],
  actual: ['Contraseña actual', 'password', 'current-password'],
  codigo: ['Código de preparación', 'text', 'off'],
};

export async function iniciarEquipo({ store, db, toast, config = EQUIPO }) {
  if (!config) return { pregunto: false };
  const fb = crearFirebase(config), cuentas = crearCuentas({ fb, proyecto: config.proyecto });
  const dlg = $('eqDlg');
  let sesion = (await store.kv.get('equipoSesion')) || null, motor = null, token = null, ocupado = false, alCerrar = null;

  // ================= ventana (una sola, con distintos contenidos) =================
  // campos: claves de CAMPOS · hacer(valores): si falla, muestra el motivo y no cierra
  function ventana({ titulo, ayuda = '', campos = [], cuerpo = '', ok, hacer, otros = [], cerrar = 'Cerrar', cerrando = null }) {
    $('eqTitulo').textContent = titulo; $('eqAyuda').textContent = ayuda; $('eqError').textContent = '';
    $('eqCerrar').textContent = cerrar; alCerrar = cerrando;
    $('eqCampos').innerHTML = campos.map((k) => { const [et, tipo, auto] = CAMPOS[k]; return `<label class="f span2">${et}<input name="${k}" type="${tipo}" autocomplete="${auto}" autocapitalize="off" spellcheck="false"></label>`; }).join('') + cuerpo;
    $('eqBotones').replaceChildren(...otros.map(([texto, f]) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = texto; b.onclick = f; return b; }));
    if (ok) {
      const b = document.createElement('button'); b.type = 'submit'; b.className = 'btn pri'; b.id = 'eqOk'; b.textContent = ok; $('eqBotones').append(b);
    }
    $('eqForm').onsubmit = async (e) => {
      e.preventDefault(); if (ocupado || !hacer) return;
      const v = Object.fromEntries(new FormData($('eqForm'))), b = $('eqOk');
      ocupado = true; b.disabled = true; b.textContent = 'Un momento…'; $('eqError').textContent = '';
      try { await hacer(v); } catch (err) {
        if (!(err instanceof ErrorCuenta || err instanceof ErrorEquipo)) console.error('equipo:', err && err.message);
        $('eqError').textContent = err instanceof ErrorCuenta && err.message.length > 25 ? err.message : mensaje(err);
      } finally { ocupado = false; if (b.isConnected) { b.disabled = false; b.textContent = ok; } }
    };
    if (!dlg.open) dlg.showModal();
    $('eqCampos').querySelector('input')?.focus();
  }
  function cerrarVentana() { if (ocupado) return; const f = alCerrar; alCerrar = null; dlg.close(); if (f) f(); }
  $('eqCerrar').onclick = cerrarVentana;
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); cerrarVentana(); });
  const iguales = (v) => { if (v.nueva !== v.repetida) throw new ErrorCuenta('distintas'); };

  // Las HIS de esta computadora son de una sola persona: otra que entre las subiría como suyas.
  // Se comprueba antes de gastar una invitación.
  async function comprobarDuena(pid) {
    const d = await store.kv.get('equipoDuena'), n = (await store.atenciones.todas()).length;
    if (!d && n && !confirm(`En esta computadora ya hay ${n} ${n === 1 ? 'HIS registrada' : 'HIS registradas'}. Al entrar, las demás las verán como hechas por ti.\n¿Son tuyas?`)) throw new ErrorCuenta('Entra desde otra computadora o desde otro perfil del navegador: aquí hay HIS que no son tuyas.');
    if (d && d.pid !== pid && n) throw new ErrorCuenta(`En esta computadora están las HIS de ${d.nombre}. Entra con su usuario, o usa otra computadora u otro perfil del navegador.`);
  }
  async function abrirSesion(s) {
    sesion = s;
    await store.kv.set('equipoSesion', s);
    await store.kv.set('equipoDuena', { pid: s.pid, nombre: s.nombre });
    await store.kv.set('equipoInicio', true);
    if (s.area && (await store.config.get()).ups === DEF_CFG.ups) await store.config.set({ ups: s.area });
    ocupado = false; alCerrar = null; dlg.close();
    toast(`Hola, ${s.nombre}. Trayendo lo del equipo…`);
    conectar();
  }

  function verEntrar(cerrando = null) {
    ventana({
      titulo: 'Entrar con mi usuario', campos: ['usuario', 'contrasena'], ok: 'Entrar', cerrando,
      ayuda: 'Escribe tu usuario y tu contraseña. Si todavía no tienes, abre el link de invitación que te envió la administradora.',
      hacer: async (v) => { const s = await cuentas.entrar(v); await comprobarDuena(s.pid); await abrirSesion(s); },
      otros: [['Tengo un código de preparación', () => verPreparar(cerrando)]],
    });
  }
  function verPreparar(cerrando = null) {
    ventana({
      titulo: 'Crear el equipo', campos: ['codigo', 'nombre', 'area', 'usuario', 'nueva', 'repetida'], ok: 'Crear', cerrando,
      ayuda: 'Solo se hace una vez. Quien lo crea queda como administradora y podrá agregar a las demás.',
      hacer: async (v) => {
        iguales(v); if (!v.nombre.trim() || !v.area.trim()) throw new ErrorCuenta('nombre');
        await comprobarDuena(null);
        await abrirSesion(await cuentas.prepararEquipo({ ...v, contrasena: v.nueva }));
      },
    });
  }
  async function verInvitacion(texto) {
    if (sesion) { toast(`Ya entraste como ${sesion.nombre}. Para usar la invitación, primero sal desde la pestaña Equipo.`, 7000); return; }
    let inv;
    try { inv = await cuentas.verInvitacion(texto); } catch (e) {
      ventana({ titulo: 'Invitación', ayuda: mensaje(e), otros: [['Ya tengo usuario', () => verEntrar()]] }); return;
    }
    ventana({
      titulo: `Hola, ${inv.nombre}`, campos: ['usuario', 'nueva', 'repetida'], ok: 'Crear mi usuario',
      ayuda: 'Elige el usuario y la contraseña con los que vas a entrar. Anótalos: la contraseña no se puede recuperar, solo cambiar con otra invitación.',
      hacer: async (v) => { iguales(v); await comprobarDuena(inv.pid); await abrirSesion(await cuentas.aceptar({ invitacion: texto, usuario: v.usuario, contrasena: v.nueva })); },
    });
  }
  function verInicio() {
    const listo = () => { store.kv.set('equipoInicio', true).catch(() => {}); };
    ventana({
      titulo: 'Bienvenida a Registro HIS', cerrar: 'Continuar sin conectar', cerrando: listo,
      ayuda: '¿Cómo quieres empezar? Si te enviaron un link de invitación, ábrelo para crear tu usuario.',
      otros: [
        ['Cargar instalador', () => { listo(); alCerrar = null; dlg.close(); $('btnInstalador').click(); }],
        ['Entrar con mi usuario', () => verEntrar(listo)],
      ],
    });
  }

  // ================= conexión =================
  function conectar() {
    const guardar = (s) => (sesion && sesion.pid === s.pid ? store.kv.set('equipoSesion', s) : undefined);
    token = cuentas.crearToken(sesion, async (s) => { await guardar(s); });
    const locks = navigator.locks, mia = sesion;
    // otra pestaña pudo salir o cambiar la contraseña: se mira antes de cada vuelta
    const conSesion = (f) => async () => {
      const s = await store.kv.get('equipoSesion');
      if (!s || s.pid !== mia.pid) { este.parar(); if (motor === este) desconectar(); throw new ErrorEquipo('credenciales'); }
      mia.refresh = s.refresh;
      return f();
    };
    const este = motor = crearEquipo({
      store, db, fb, token, sesion, recursos: crearRecursos({ store, db }),
      candado: (f) => (locks ? locks.request('his-equipo', conSesion(f)) : conSesion(f)()),
    });
    motor.onEstado((e) => {
      if (motor !== este) return;
      if (e.fase === 'quitada') { desconectar(); toast('Tu usuario ya no tiene acceso al equipo. Tus HIS siguen en esta computadora.', 9000); return; }
      const yo = e.personas.find((p) => p.pid === sesion?.pid);
      if (yo && (yo.nombre !== sesion.nombre || yo.admin !== sesion.admin)) { Object.assign(sesion, { nombre: yo.nombre, admin: yo.admin }); guardar(sesion); }
      pintar();
    });
    pintar();
    motor.iniciar().catch((e) => console.error('equipo:', e && e.message));
  }
  function desconectar() { sesion = null; motor = null; token = null; pintar(); if (!$('panel-equipo').hidden) document.querySelector('#tabs [data-tab="atenciones"]').click(); }

  // ================= pestaña =================
  function pintar() {
    document.querySelector('#tabs [data-tab="equipo"]').hidden = !sesion;
    $('eqEntrada').hidden = !!sesion;
    if (!sesion || !motor) return;
    const e = motor.estado(), hora = e.ultima ? new Date(e.ultima).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' }) : '';
    $('eqYo').textContent = `${sesion.nombre} (${sesion.usuario})`;
    $('eqEstado').textContent = `· ${FASES[e.fase] || ''}${e.fase === 'al-dia' && hora ? ` · ${hora}` : ''}${e.danados ? ` · ${e.danados} registro(s) no se pudieron leer` : ''}${e.rechazados ? ` · ${e.rechazados} registro(s) de aquí no se pudieron subir` : ''}${e.deOtras ? ` · ${e.deOtras} HIS de aquí figuran a nombre de otra integrante: tus cambios en ellas no se comparten` : ''}`;
    $('eqAgregar').hidden = !sesion.admin;
    const orden = [...e.personas].sort((a, b) => (b.activa - a.activa) || (b.admin - a.admin) || a.nombre.localeCompare(b.nombre, 'es'));
    $('eqLista').innerHTML = orden.length ? orden.map((p) => {
      const est = !p.activa ? ['bad', 'Sin acceso'] : p.usuario ? ['cap', p.admin ? 'Administradora' : 'Activa'] : ['nocap', 'Falta que cree su usuario'];
      const yo = p.pid === sesion.pid;
      const acc = !sesion.admin ? '' : [
        ['editar', 'Editar'], ...(yo ? [] : p.activa ? [['invitar', p.usuario ? 'Cambiar clave' : 'Nueva invitación'], ['quitar', 'Quitar']] : [['volver', 'Volver a activar']]),
      ].map(([k, t]) => `<button class="btn sm${k === 'quitar' ? ' danger' : ''}" type="button" data-acc="${k}" data-pid="${esc(p.pid)}">${t}</button>`).join(' ');
      return `<div class="eq-per${p.activa ? '' : ' fuera'}"><div class="eq-datos"><b>${esc(p.nombre)}</b>${yo ? ' <span class="hint">(tú)</span>' : ''}<div class="hint">${esc([p.area, p.usuario && `usuario ${p.usuario}`].filter(Boolean).join(' · '))}</div></div><span class="tag ${est[0]}">${est[1]}</span>${acc ? `<span>${acc}</span>` : ''}</div>`;
    }).join('') : '<p class="hint">Cargando…</p>';
  }

  function verLink(nombre, texto) {
    const url = `${location.origin}${location.pathname}#invitacion=${texto}`;
    const msg = `Hola, ${nombre}. Para usar Registro HIS abre este link en Chrome, en tu computadora, y crea tu usuario:\n${url}\nVale 7 días y sirve una sola vez. No lo reenvíes.`;
    ventana({
      titulo: `Invitación para ${nombre}`, cuerpo: `<label class="f span4">Envíale este mensaje solo a ella<textarea class="eq-inv" id="eqTexto" rows="7" readonly>${esc(msg)}</textarea></label>`,
      ayuda: 'Quien abra el link primero se queda con el usuario y verá los datos del equipo.',
      ok: 'Copiar mensaje',
      hacer: async () => { try { await navigator.clipboard.writeText(msg); toast('Copiado. Pégalo en WhatsApp.'); } catch { $('eqTexto').select(); toast('Presiona Ctrl+C para copiarlo.'); } },
    });
  }
  const refrescar = () => motor.sincronizar();
  const conDatos = (v) => { if (!v.nombre.trim() || !v.area.trim()) throw new ErrorCuenta('nombre'); };
  $('eqAgregar').onclick = () => ventana({
    titulo: 'Agregar una usuaria', campos: ['nombre', 'area'], ok: 'Crear invitación',
    ayuda: 'Podrá ver y corregir los pacientes, y ver las HIS de todas con sus diagnósticos.',
    hacer: async (v) => { conDatos(v); const r = await cuentas.invitar(sesion, token, v); refrescar(); verLink(v.nombre.trim(), r.texto); },
  });
  $('eqLista').onclick = async (ev) => {
    const b = ev.target.closest('[data-acc]'); if (!b) return;
    const p = motor.estado().personas.find((x) => x.pid === b.dataset.pid); if (!p) return;
    const hacer = async (f) => { b.disabled = true; try { await f(); await refrescar(); } catch (e) { toast(mensaje(e), 6000); } finally { b.disabled = false; } };
    switch (b.dataset.acc) {
      case 'editar':
        ventana({ titulo: 'Editar', campos: ['nombre', 'area'], ok: 'Guardar', hacer: async (v) => { conDatos(v); await cuentas.editar(token, p.pid, v); dlg.close(); refrescar(); } });
        $('eqForm').elements.nombre.value = p.nombre; $('eqForm').elements.area.value = p.area; break;
      case 'invitar':
        if (p.usuario && !confirm(`Se creará una invitación para que ${p.nombre} elija una contraseña nueva.\nCuando la use, su acceso anterior dejará de funcionar en todas sus computadoras. ¿Continuar?`)) return;
        await hacer(async () => { verLink(p.nombre, (await cuentas.reinvitar(sesion, token, p.pid)).texto); }); break;
      case 'quitar':
        if (!confirm(`${p.nombre} dejará de ver los datos del equipo.\nLo que registró se conserva. ¿Quitarle el acceso?`)) return;
        await hacer(() => cuentas.quitar(token, p.pid)); break;
      case 'volver': await hacer(() => cuentas.volver(token, p.pid)); break;
      default:
    }
  };
  $('eqSync').onclick = () => { refrescar(); };
  $('eqClave').onclick = () => ventana({
    titulo: 'Cambiar mi contraseña', campos: ['actual', 'nueva', 'repetida'], ok: 'Cambiar',
    hacer: async (v) => {
      iguales(v);
      const s = await cuentas.cambiarContrasena(sesion, v.actual, v.nueva);
      motor.parar(); sesion = s; await store.kv.set('equipoSesion', s); conectar();
      dlg.close(); toast('Contraseña cambiada. En tus otras computadoras tendrás que volver a entrar.', 6000);
    },
  });
  $('eqSalir').onclick = async () => {
    await motor.sincronizar();
    const alDia = motor.estado().fase === 'al-dia';
    if (!confirm(`${alDia ? '' : '⚠ Hay cambios que todavía no se subieron: las demás no los verán.\n\n'}Se borrarán de esta computadora los datos que vinieron de las demás. Tus HIS se quedan aquí.\n¿Salir?`)) return;
    const m = motor; await m.salir(); desconectar();
  };
  $('btnEqEntrar').onclick = () => verEntrar();

  // ================= inicio =================
  const alVolver = () => {
    if (!motor || document.visibilityState !== 'visible') return;
    store.avisar('ajenas'); // lo que otra pestaña haya traído
    if (Date.now() - Date.parse(motor.estado().ultima || 0) > 60000) motor.sincronizar();
  };
  document.addEventListener('visibilitychange', alVolver);
  window.addEventListener('online', () => { if (motor) motor.sincronizar(); });

  // la invitación viene después de #: no se envía a ningún servidor, y se borra de la barra y del historial
  const deLaBarra = () => { const m = /^#invitacion=(.+)$/.exec(location.hash); if (m) history.replaceState(null, '', location.pathname + location.search); return m && m[1]; };
  window.addEventListener('hashchange', () => { const t = deLaBarra(); if (t) verInvitacion(t); });
  const invitacion = deLaBarra();
  if (sesion) conectar(); else pintar();
  if (invitacion) { await verInvitacion(invitacion); return { pregunto: true }; }
  if (sesion || (await store.kv.get('equipoInicio'))) return { pregunto: true };
  if (await store.archivos.get('instalador-version') || (await store.atenciones.todas()).length) return { pregunto: true };
  verInicio();
  return { pregunto: true };
}
