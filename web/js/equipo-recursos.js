// Lo que la administradora comparte además de pacientes y HIS: los paquetes HIS y los datos del puesto que
// se repiten en cada hoja. Nunca su nombre, DNI ni sello, ni otra cosa que haya traído el instalador.
import { cifrarRegistro, descifrarRegistro } from './equipo-clave.js';
import { DEF_CFG } from './store.js';

const PUESTO = ['estab', 'defFin', 'defEtnia', 'defDist', 'defCP'];
const CADA_MS = 6 * 3600000;

export function crearRecursos({ store, db, ahora = () => Date.now() }) {
  let revisado = 0;
  const aplicar = {
    modelos: async (v) => { if (Array.isArray(v)) await store.archivos.set('modelos', v); },
    // solo llena lo que sigue vacío o como venía: lo que ella escribió no se toca
    puesto: async (v) => {
      const c = await store.config.get(), nuevo = {};
      for (const k of PUESTO) if (typeof v?.[k] === 'string' && v[k] !== c[k] && c[k] === DEF_CFG[k]) nuevo[k] = v[k];
      if (Object.keys(nuevo).length) await store.config.set(nuevo);
    },
  };
  const propio = {
    modelos: async () => { const m = await store.archivos.get('modelos'); return Array.isArray(m) && m.length ? m : null; },
    puesto: async () => { const c = await store.config.get(); return c.estab ? Object.fromEntries(PUESTO.map((k) => [k, String(c[k] ?? '')])) : null; },
  };
  return async function recursos({ fb, token, clave, sesion }) {
    const leer = ahora() - revisado > CADA_MS;
    for (const id of ['modelos', 'puesto']) {
      const k = `r:${id}`, f = await db.get('equipo', k), mio = await propio[id]();
      if (sesion.admin && mio) {
        const j = JSON.stringify(mio);
        if (f?.j === j) continue;
        await fb.confirmar([fb.poner(`recursos/${id}`, { c: await cifrarRegistro(clave, 'recursos', id, mio) }, { conHora: 't' })], await token());
        await db.put('equipo', { k, j });
      } else if (leer) {
        const d = await fb.leer(`recursos/${id}`, await token());
        if (!d || d.version === f?.v) continue;
        await aplicar[id](await descifrarRegistro(clave, 'recursos', id, d.datos.c));
        await db.put('equipo', { k, v: d.version });
      }
    }
    if (leer) revisado = ahora();
  };
}
