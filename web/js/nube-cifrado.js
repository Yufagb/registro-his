// Respaldo en la nube: código de conexión y cifrado de partes (compatible con tools/nube.py). Sin DOM.
// Código: HISN1.<P>.<S>; P = base64url(JSON {"v":1,"r","t","k"}), S = 8 primeros hex de SHA-256(P).
// Clave AES = PBKDF2-HMAC-SHA256(k, 'registro-his-nube-v1', 310000, 32).
// Parte: 'HISC1' + iv(12) + AES-256-GCM(gzip(JSON)) con la etiqueta (16) al final. Sin datos asociados.
const MAGIC = new TextEncoder().encode('HISC1');
const IV = 12;
const ITER = 310000;
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

function b64(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('codigo');
  const t = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function sha256(bytes) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

async function suma(p) {
  return hex(await sha256(enc.encode(p))).slice(0, 8);
}

export async function armarCodigo({ repo, token, k }) {
  const cuerpo = JSON.stringify({ v: 1, r: repo, t: token, k: b64(k) });
  const p = b64(enc.encode(cuerpo));
  return `HISN1.${p}.${await suma(p)}`;
}

export async function leerCodigo(texto) {
  try {
    const partes = String(texto).replace(/[ \t\n\r\f\v]+/g, '').split('.');
    if (partes.length !== 3 || partes[0] !== 'HISN1' || partes[2] !== await suma(partes[1])) throw new Error('codigo');
    const d = JSON.parse(dec.decode(unb64(partes[1])));
    if (!d || typeof d !== 'object' || d.v !== 1) throw new Error('codigo');
    if (typeof d.r !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(d.r)) throw new Error('codigo');
    if (typeof d.t !== 'string' || !d.t) throw new Error('codigo');
    const k = unb64(d.k);
    if (k.length !== 32) throw new Error('codigo');
    return { repo: d.r, token: d.t, k };
  } catch {
    throw new Error('codigo');
  }
}

export async function huellaClave(k) {
  const pre = enc.encode('huella-nube-v1:');
  const m = new Uint8Array(pre.length + k.length);
  m.set(pre); m.set(k, pre.length);
  return hex(await sha256(m)).slice(0, 16);
}

export async function derivarClave(k) {
  const base = await crypto.subtle.importKey('raw', k, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('registro-his-nube-v1'), iterations: ITER },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function flujo(bytes, transformacion) {
  const r = new Response(new Blob([bytes]).stream().pipeThrough(transformacion));
  return new Uint8Array(await r.arrayBuffer());
}

export async function cifrar(clave, obj) {
  const datos = await flujo(enc.encode(JSON.stringify(obj)), new CompressionStream('gzip'));
  const iv = crypto.getRandomValues(new Uint8Array(IV));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, clave, datos));
  const out = new Uint8Array(MAGIC.length + IV + ct.length);
  out.set(MAGIC); out.set(iv, MAGIC.length); out.set(ct, MAGIC.length + IV);
  return out;
}

export async function descifrar(clave, bytes) {
  if (bytes.length < MAGIC.length + IV + 16 || MAGIC.some((b, i) => bytes[i] !== b)) throw new Error('formato');
  const iv = bytes.slice(MAGIC.length, MAGIC.length + IV);
  let plano;
  try {
    plano = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, clave, bytes.slice(MAGIC.length + IV)));
  } catch {
    throw new Error('clave');
  }
  return JSON.parse(dec.decode(await flujo(plano, new DecompressionStream('gzip'))));
}
