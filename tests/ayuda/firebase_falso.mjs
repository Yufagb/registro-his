// Servidor falso con la misma interfaz que equipo-firebase.js: versiones, precondiciones, cursores y permisos
// básicos. Las reglas de verdad se prueban en tests/reglas contra el emulador.
import { ErrorEquipo, crearFirebase } from '../../web/js/equipo-firebase.js';

export function crearServidor() {
  const docs = new Map(); let hora = Date.parse('2026-12-26T12:00:00Z'), sinRed = false; const enviado = [];
  const activas = new Set();
  const tic = () => new Date(hora += 7).toISOString().replace('Z', '001Z');
  const { poner } = crearFirebase({ proyecto: 'x', apiKey: 'x', fetch: () => {} });
  const ruta = (n) => n.split('/documents/')[1];
  const deValor = (v) => ('bytesValue' in v ? Uint8Array.from(Buffer.from(v.bytesValue, 'base64')) : 'booleanValue' in v ? v.booleanValue : v.stringValue ?? v.timestampValue);
  const entra = (uid) => { if (sinRed) throw new ErrorEquipo('red'); if (!activas.has(uid)) throw new ErrorEquipo('permiso'); };
  const ver = (r) => ({ id: r.split('/')[1], version: docs.get(r).version, datos: { ...docs.get(r).datos } });
  let antesDeConfirmar = null;
  const fb = {
    poner,
    renovar: async (uid) => ({ uid, idToken: uid, refresh: uid, dura: 3600000 }),
    leer: async (r, uid) => { if (sinRed) throw new ErrorEquipo('red'); if (r === `cuentas/${uid}`) return { id: uid, datos: {} }; entra(uid); return docs.has(r) ? ver(r) : null; },
    listar: async (c, uid) => { entra(uid); return [...docs.keys()].filter((r) => r.startsWith(`${c}/`)).map(ver); },
    desde: async (c, cur, lim, uid) => {
      entra(uid); const leido = tic();
      const todos = [...docs.keys()].filter((r) => r.startsWith(`${c}/`)).map(ver).sort((a, b) => (a.datos.t < b.datos.t ? -1 : a.datos.t > b.datos.t ? 1 : a.id < b.id ? -1 : 1));
      return { docs: todos.filter((d) => !cur || d.datos.t > cur.t || (d.datos.t === cur.t && (!cur.id || d.id > cur.id))).slice(0, lim), leido };
    },
    confirmar: async (ws, uid) => {
      if (antesDeConfirmar) { const f = antesDeConfirmar; antesDeConfirmar = null; await f(); }
      entra(uid); enviado.push(JSON.stringify(ws));
      for (const w of ws) {
        const d = docs.get(ruta(w.update.name)), p = w.currentDocument || {};
        if (('exists' in p && p.exists !== !!d) || (p.updateTime && p.updateTime !== d?.version)) throw new ErrorEquipo('choque');
        if (w.update.fields.autor && (w.update.fields.autor.stringValue !== uid || (d && d.datos.autor !== uid))) throw new ErrorEquipo('permiso');
        if ((w.update.fields.c?.bytesValue || '').length > 80000) throw new ErrorEquipo('permiso');
      }
      const t = tic();
      for (const w of ws) docs.set(ruta(w.update.name), { version: t, datos: { ...Object.fromEntries(Object.entries(w.update.fields).map(([k, v]) => [k, deValor(v)])), t } });
      return ws.map(() => ({ version: t }));
    },
  };
  return {
    fb, docs, enviado,
    red: (hay) => { sinRed = !hay; },
    persona: (pid, nombre) => { activas.add(pid); docs.set(`personas/${pid}`, { version: tic(), datos: { nombre, area: 'Area', activa: true, admin: false, usuario: pid, invitacion: '' } }); },
    quitar: (pid) => activas.delete(pid),
    pasa: (ms) => { hora += ms; },
    enMedio: (f) => { antesDeConfirmar = f; },
  };
}
