// Cuentas (Firebase Auth) y documentos (Firestore) por REST, con fetch y sin librerías. Sin DOM.
// Las reglas de firebase/firestore.rules deciden qué puede hacer cada cuenta; aquí no se decide nada.
const LIMITE_MS = 60000;
const REALES = {
  auth: 'https://identitytoolkit.googleapis.com/v1',
  token: 'https://securetoken.googleapis.com/v1',
  datos: 'https://firestore.googleapis.com/v1',
};

// motivo: 'red' | 'credenciales' | 'permiso' | 'choque' | 'cupo' | 'existe' | 'otro'
export class ErrorEquipo extends Error {
  constructor(motivo, detalle = '') { super(detalle ? `${motivo}: ${detalle}` : motivo); this.name = 'ErrorEquipo'; this.motivo = motivo; this.detalle = detalle; }
}

function aBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
const deBase64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));

function aValor(v) {
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (v instanceof Uint8Array) return { bytesValue: aBase64(v) };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  throw new TypeError('valor sin soporte');
}
// las horas quedan como texto: llegan con más precisión que Date y sirven de cursor
function deValor(v) {
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('bytesValue' in v) return deBase64(v.bytesValue);
  if ('timestampValue' in v) return v.timestampValue;
  return null;
}

const CREDENCIALES = /EMAIL_NOT_FOUND|INVALID_PASSWORD|INVALID_LOGIN_CREDENTIALS|USER_DISABLED|USER_NOT_FOUND|TOKEN_EXPIRED|INVALID_REFRESH_TOKEN|INVALID_ID_TOKEN|MISSING_REFRESH_TOKEN|CREDENTIAL_TOO_OLD/;
function errorDe(status, cuerpo) {
  const e = (Array.isArray(cuerpo) ? cuerpo[0] : cuerpo)?.error || {};
  const texto = `${e.status || ''} ${e.message || ''}`.trim().slice(0, 200);
  if (/EMAIL_EXISTS/.test(texto)) return new ErrorEquipo('existe', texto);
  if (CREDENCIALES.test(texto) || status === 401) return new ErrorEquipo('credenciales', texto);
  if (status === 429 || /RESOURCE_EXHAUSTED|TOO_MANY_ATTEMPTS|QUOTA_EXCEEDED/.test(texto)) return new ErrorEquipo('cupo', texto);
  if (status === 403) return new ErrorEquipo('permiso', texto);
  if (status === 409 || /FAILED_PRECONDITION|ALREADY_EXISTS|ABORTED/.test(texto)) return new ErrorEquipo('choque', texto);
  if (status >= 500) return new ErrorEquipo('red', texto);
  return new ErrorEquipo('otro', `${status} ${texto}`);
}

export function crearFirebase({ proyecto, apiKey, fetch = globalThis.fetch.bind(globalThis), urls = REALES, limiteMs = LIMITE_MS }) {
  const raiz = `projects/${proyecto}/databases/(default)/documents`;
  const nombre = (ruta) => `${raiz}/${ruta}`;

  async function pedir(url, { metodo = 'POST', cuerpo, idToken, formulario = false, nulo404 = false } = {}) {
    const headers = {};
    if (cuerpo !== undefined) headers['Content-Type'] = formulario ? 'application/x-www-form-urlencoded' : 'application/json';
    if (idToken) headers.Authorization = `Bearer ${idToken}`;
    let r, datos;
    try {
      r = await fetch(url, { method: metodo, headers, body: cuerpo === undefined ? undefined : formulario ? cuerpo : JSON.stringify(cuerpo), cache: 'no-store', signal: AbortSignal.timeout(limiteMs) });
      datos = await r.json().catch((e) => { if (e instanceof SyntaxError) return null; throw e; });
    } catch { throw new ErrorEquipo('red'); }
    if (r.status === 404 && nulo404) return null;
    if (!r.ok) throw errorDe(r.status, datos);
    if (datos === null) throw new ErrorEquipo('otro', 'respuesta ilegible');
    return datos;
  }
  const cuentaDe = (d) => ({ uid: d.localId, idToken: d.idToken, refresh: d.refreshToken, dura: Number(d.expiresIn) * 1000 });
  const auth = (que, cuerpo) => pedir(`${urls.auth}/accounts:${que}?key=${encodeURIComponent(apiKey)}`, { cuerpo: { ...cuerpo, returnSecureToken: true } });
  const documento = (d) => ({
    id: d.name.slice(d.name.lastIndexOf('/') + 1), version: d.updateTime,
    datos: Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, deValor(v)])),
  });

  return {
    registrar: async (correo, secreto) => cuentaDe(await auth('signUp', { email: correo, password: secreto })),
    entrar: async (correo, secreto) => cuentaDe(await auth('signInWithPassword', { email: correo, password: secreto })),
    cambiarSecreto: async (idToken, secreto) => cuentaDe(await auth('update', { idToken, password: secreto })),
    renovar: async (refresh) => {
      const d = await pedir(`${urls.token}/token?key=${encodeURIComponent(apiKey)}`, { formulario: true, cuerpo: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh }).toString() });
      return { uid: d.user_id, idToken: d.id_token, refresh: d.refresh_token, dura: Number(d.expires_in) * 1000 };
    },

    // null si no existe
    leer: async (ruta, idToken) => {
      const d = await pedir(`${urls.datos}/${nombre(ruta)}`, { metodo: 'GET', idToken, nulo404: true });
      return d && documento(d);
    },
    // Todas las escrituras o ninguna.
    confirmar: async (escrituras, idToken) => {
      const d = await pedir(`${urls.datos}/${raiz}:commit`, { cuerpo: { writes: escrituras }, idToken });
      return (d.writeResults || []).map((w) => ({ version: w.updateTime || d.commitTime }));
    },
    // Cambios posteriores al cursor {t, id}, del más viejo al más nuevo. El id desempata: un lote
    // entero comparte la misma hora. leido: hora del servidor hasta la que vale la respuesta.
    desde: async (coleccion, cursor, limite, idToken) => {
      const q = {
        from: [{ collectionId: coleccion }],
        orderBy: [{ field: { fieldPath: 't' }, direction: 'ASCENDING' }, { field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
        limit: limite,
      };
      if (cursor) {
        const values = [{ timestampValue: cursor.t }];
        if (cursor.id) values.push({ referenceValue: nombre(`${coleccion}/${cursor.id}`) });
        q.startAt = { values, before: !cursor.id };
      }
      const d = await pedir(`${urls.datos}/${raiz}:runQuery`, { cuerpo: { structuredQuery: q }, idToken });
      return { docs: d.filter((x) => x.document).map((x) => documento(x.document)), leido: d.at(-1)?.readTime || '' };
    },
    listar: async (coleccion, idToken) => {
      const d = await pedir(`${urls.datos}/${nombre(coleccion)}?pageSize=300`, { metodo: 'GET', idToken });
      return (d.documents || []).map(documento);
    },

    // existe: true|false; version: solo si nadie lo cambió desde esa versión; conHora: campo con la hora
    // del servidor; mascara: cambia solo los campos dados y conserva el resto.
    poner: (ruta, campos, { existe, version, conHora, mascara = false } = {}) => {
      const w = { update: { name: nombre(ruta), fields: Object.fromEntries(Object.entries(campos).map(([k, v]) => [k, aValor(v)])) } };
      if (mascara) w.updateMask = { fieldPaths: Object.keys(campos) };
      if (version) w.currentDocument = { updateTime: version };
      else if (existe !== undefined) w.currentDocument = { exists: existe };
      if (conHora) w.updateTransforms = [{ fieldPath: conHora, setToServerValue: 'REQUEST_TIME' }];
      return w;
    },
  };
}
