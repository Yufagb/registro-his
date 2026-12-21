// Cliente mínimo de la API de contenidos de GitHub (repositorio privado). Sin DOM.
// La llave solo viaja en la cabecera Authorization: nunca entra en mensajes ni propiedades de error.

const API = 'https://api.github.com';

const MENSAJES = {
  red: 'No hay conexión con GitHub.',
  llave: 'GitHub rechazó la llave o el repositorio.',
  conflicto: 'El respaldo en la nube cambió desde la última lectura.',
  limite: 'GitHub pide esperar antes de reintentar.',
  clave: 'La clave del respaldo no es válida.',
  otro: 'Respuesta inesperada de GitHub.',
};

export class ErrorNube extends Error {
  constructor(tipo, estado) {
    super(MENSAJES[tipo] + (estado ? ` (HTTP ${estado})` : ''));
    this.name = 'ErrorNube';
    this.tipo = tipo;
  }
}

function aBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// Estricto: lanza si el base64 es inválido o está truncado.
function deBase64(b64) {
  const limpio = String(b64).replace(/\s+/g, '');
  if (limpio.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(limpio)) throw new Error('base64');
  const s = atob(limpio);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const esLimite = (r) => r.status === 429 || r.headers.get('retry-after') !== null
  || r.headers.get('x-ratelimit-remaining') === '0';

// Clasificación común. `escritura` activa 404/409/422 propios del PUT.
function errorDe(r, escritura) {
  const s = r.status;
  if (s === 401) return new ErrorNube('llave', s);
  if (s === 403 || s === 429) return new ErrorNube(esLimite(r) ? 'limite' : (s === 403 ? 'llave' : 'otro'), s);
  if (escritura && s === 404) return new ErrorNube('llave', s);
  if (escritura && (s === 409 || s === 422)) return new ErrorNube('conflicto', s);
  return new ErrorNube('otro', s);
}

export const LIMITE_MS = 60000;
// El tope crece con el tamaño de lo que se envía (con 60 s de base, 1 s más por cada 8 KB):
// con internet lento una parte grande necesita más tiempo y, si no, nunca terminaría de subir.
export const tope = (limiteMs, bytesCuerpo = 0) => limiteMs + Math.ceil(bytesCuerpo / 8192) * (limiteMs / 60);

export function crearGitHub({ repo, token, fetch = globalThis.fetch, limiteMs = LIMITE_MS }) {
  // Una llave que no cabe en una cabecera haría fallar a fetch y parecería un problema de red.
  const llaveValida = typeof token === 'string' && /^[\x21-\x7e]+$/.test(token);
  const cabeceras = (accept = 'application/vnd.github+json') => ({
    Accept: accept,
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  });
  const urlRepo = `${API}/repos/${repo}`;
  const urlArchivo = (ruta) => `${urlRepo}/contents/${String(ruta).split('/').map(encodeURIComponent).join('/')}`;

  // Hace la petición y lee la respuesta con `leerla(r, conTope)` dentro del mismo tiempo límite.
  // Al vencer se aborta y termina como 'red' aunque el fetch o la lectura del cuerpo no respondan.
  async function pedir(url, init, leerla) {
    if (!llaveValida) throw new ErrorNube('llave');
    const ctl = new AbortController();
    let vencer;
    const corte = new Promise((_, no) => { vencer = () => { ctl.abort(); no(new ErrorNube('red')); }; });
    corte.catch(() => {});
    const t = setTimeout(vencer, tope(limiteMs, typeof init?.body === 'string' ? init.body.length : 0));
    const conTope = (p) => Promise.race([p, corte]);
    try {
      let r;
      try {
        r = await conTope(fetch(url, { cache: 'no-store', ...init, signal: ctl.signal }));
      } catch {
        throw new ErrorNube('red');
      }
      return await leerla(r, conTope);
    } finally {
      clearTimeout(t);
    }
  }

  async function json(r, conTope) {
    try {
      return await conTope(r.json());
    } catch (e) {
      if (e instanceof ErrorNube) throw e;
      // Cuerpo mal formado: 'otro'. Fallo al leerlo (corte de red): 'red'.
      throw new ErrorNube(e instanceof SyntaxError ? 'otro' : 'red', e instanceof SyntaxError ? r.status : undefined);
    }
  }

  return {
    async comprobar() {
      await pedir(urlRepo, { method: 'GET', headers: cabeceras() }, (r) => {
        if (r.status === 200) return;
        if (r.status === 404) throw new ErrorNube('llave', 404);
        throw errorDe(r, false);
      });
    },

    async leer(ruta) {
      const d = await pedir(urlArchivo(ruta), { method: 'GET', headers: cabeceras() }, async (r, conTope) => {
        // 404 también cuando el repositorio está vacío ("This repository is empty.").
        if (r.status === 404) return null;
        if (r.status !== 200) throw errorDe(r, false);
        return json(r, conTope);
      });
      if (d === null) return null;
      if (!d || typeof d !== 'object' || typeof d.sha !== 'string') throw new ErrorNube('otro', 200);
      const tamano = typeof d.size === 'number' ? d.size : null;
      let bytes;
      if (d.encoding === 'base64' && typeof d.content === 'string' && !(d.content === '' && d.size > 0)) {
        try { bytes = deBase64(d.content); } catch { throw new ErrorNube('otro', 200); }
      } else if (d.encoding === 'none' || (d.encoding === 'base64' && d.content === '' && d.size > 0)) {
        // Más de 1 MB (o contenido vacío con tamaño): se pide el cuerpo en bruto.
        bytes = await pedir(urlArchivo(ruta), { method: 'GET', headers: cabeceras('application/vnd.github.raw+json') }, async (r2, conTope) => {
          if (r2.status === 404) return null;
          if (r2.status !== 200) throw errorDe(r2, false);
          let buf;
          try { buf = await conTope(r2.arrayBuffer()); } catch { throw new ErrorNube('red'); }
          return new Uint8Array(buf);
        });
        if (bytes === null) return null;
      } else {
        throw new ErrorNube('otro', 200);
      }
      if (tamano !== null && tamano !== bytes.length) throw new ErrorNube('otro', 200);
      return { bytes, sha: d.sha };
    },

    async escribir(ruta, bytes, sha) {
      const cuerpo = { message: 'respaldo', content: aBase64(bytes) };
      if (sha) cuerpo.sha = sha;
      const d = await pedir(urlArchivo(ruta), {
        method: 'PUT',
        headers: { ...cabeceras(), 'Content-Type': 'application/json' },
        body: JSON.stringify(cuerpo),
      }, async (r, conTope) => {
        if (r.status !== 200 && r.status !== 201) throw errorDe(r, true);
        const x = await json(r, conTope);
        if (!x || !x.content || typeof x.content.sha !== 'string') throw new ErrorNube('otro', r.status);
        return x.content.sha;
      });
      return d;
    },
  };
}
