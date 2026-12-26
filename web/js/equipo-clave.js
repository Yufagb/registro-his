// Claves del equipo. Firebase nunca recibe la contraseña ni la clave que abre los datos. Sin DOM.
const te = new TextEncoder(), td = new TextDecoder();
const VUELTAS = 310000, IV = 12;

const b64url = (b) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (texto) => new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(texto)));
export const huellaTexto = async (texto) => hex(await sha(texto));
const aes = (bytes) => crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);

async function cerrar(llave, bytes, contexto) {
  const iv = crypto.getRandomValues(new Uint8Array(IV));
  const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(contexto) }, llave, bytes));
  const out = new Uint8Array(IV + c.length); out.set(iv); out.set(c, IV);
  return out;
}
async function abrir(llave, bytes, contexto) {
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, IV), additionalData: te.encode(contexto) }, llave, bytes.subarray(IV)));
  } catch { throw new Error('clave'); }
}

// "Obste Ríos" y "obsterios" son el mismo usuario
export const normalizarUsuario = (u) => String(u ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9._-]/g, '').replace(/^[._]+/, '').slice(0, 40);

// secreto: lo que se manda a Firebase como contraseña. llave: abre la clave del equipo y no sale de aquí.
export async function derivar(usuario, contrasena, proyecto) {
  const base = await crypto.subtle.importKey('raw', te.encode(String(contrasena).normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', iterations: VUELTAS, salt: te.encode(`registro-his:${proyecto}:${normalizarUsuario(usuario)}`),
  }, base, 512));
  return { secreto: b64url(bits.subarray(0, 32)), llave: await aes(bits.slice(32)) };
}

export const nuevaClave = () => crypto.getRandomValues(new Uint8Array(32));
export const envolver = (llave, k) => cerrar(llave, k, 'clave-del-equipo');
export const desenvolver = (llave, bytes) => abrir(llave, bytes, 'clave-del-equipo');

// Invitación: un secreto de 256 bits. De él salen el id del documento y la llave que abre la clave del equipo.
export async function leerInvitacion(texto) {
  const t = String(texto ?? '').trim().replace(/^.*#invitacion=/s, '');
  if (!/^[A-Za-z0-9_-]{43}$/.test(t)) throw new Error('invitacion');
  return { texto: t, id: await huellaTexto(`id:${t}`), llave: await aes(await sha(`llave:${t}`)) };
}
export const nuevaInvitacion = () => leerInvitacion(b64url(nuevaClave()));

export const claveDeRegistros = (k) => aes(k);
export const cifrarRegistro = (clave, tipo, id, obj) => cerrar(clave, te.encode(JSON.stringify(obj)), `${tipo}/${id}`);
export const descifrarRegistro = async (clave, tipo, id, bytes) => JSON.parse(td.decode(await abrir(clave, bytes, `${tipo}/${id}`)));
