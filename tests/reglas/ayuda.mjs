// Emulador de Firebase para las pruebas: carga las reglas reales y limpia entre pruebas.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { crearFirebase } from '../../web/js/equipo-firebase.js';

export const PROYECTO = 'demo-his';
export const CODIGO = 'codigo-de-prueba-0123456789';
const A = 'http://127.0.0.1:9099', F = 'http://127.0.0.1:8080';
export const URLS = { auth: `${A}/identitytoolkit.googleapis.com/v1`, token: `${A}/securetoken.googleapis.com/v1`, datos: `${F}/v1` };
export const fb = crearFirebase({ proyecto: PROYECTO, apiKey: 'llave-falsa', urls: URLS });
export const sha = (s) => createHash('sha256').update(s).digest('hex');

const exigir = async (r) => { if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); };
export async function cargarReglas() {
  const content = (await readFile(process.env.HIS_REGLAS || new URL('../../firebase/firestore.rules', import.meta.url), 'utf8')).replace("== 'HUELLA_DEL_CODIGO'", `== '${sha(CODIGO)}'`);
  await exigir(await fetch(`${F}/emulator/v1/projects/${PROYECTO}:securityRules`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }) }));
}
export async function limpiar() {
  await exigir(await fetch(`${F}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' }));
  await exigir(await fetch(`${A}/emulator/v1/projects/${PROYECTO}/accounts`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } }));
}
