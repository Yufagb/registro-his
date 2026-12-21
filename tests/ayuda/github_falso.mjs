// Repositorio falso de GitHub (API de contenidos) en memoria. Lo usan las pruebas unitarias
// y, a través de un enrutador de Playwright, las de Chrome. Sin llaves reales.
import { createHash } from 'node:crypto';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, accept, content-type, x-github-api-version',
  'access-control-allow-methods': 'GET, PUT, OPTIONS',
  'access-control-expose-headers': 'retry-after, x-ratelimit-remaining',
};

const BASE64_VALIDO = /^[A-Za-z0-9+/]*={0,2}$/;

// sha de git de un archivo, como el que devuelve GitHub: SHA-1 de "blob <longitud>\0" + bytes.
const shaGit = (bytes) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

export function crearRepoFalso({ repo = 'dueno/datos', token = 'llave-de-prueba-0123456789' } = {}) {
  let contador = 0;
  const nuevoSha = () => (++contador).toString(16).padStart(8, '0').repeat(5);

  const json = (estado, cuerpo, extra = {}) => new Response(JSON.stringify(cuerpo), {
    status: estado, headers: { ...CORS, 'content-type': 'application/json; charset=utf-8', ...extra },
  });

  const falso = {
    archivos: new Map(),
    llamadas: [],
    sinRed: false,
    llaveRechazada: false,
    limite: false,
    fallarEn: null,

    async fetch(url, init = {}) {
      const metodo = String(init.method || 'GET').toUpperCase();
      if (falso.sinRed) throw new TypeError('Failed to fetch');
      if (metodo === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

      const u = new URL(String(url));
      const cab = new Headers(init.headers || {});
      const prefijo = `/repos/${repo}`;
      const camino = u.pathname;
      let ruta = null;
      if (camino === prefijo) ruta = '';
      else if (camino.startsWith(`${prefijo}/contents/`)) {
        ruta = camino.slice(`${prefijo}/contents/`.length).split('/').map(decodeURIComponent).join('/');
      }
      falso.llamadas.push({ metodo, ruta: ruta ?? camino });

      if (falso.fallarEn !== null && metodo === 'PUT' && ruta === falso.fallarEn) {
        falso.fallarEn = null;
        throw new TypeError('Failed to fetch');
      }
      if (falso.llaveRechazada || cab.get('authorization') !== `Bearer ${token}`) {
        return json(401, { message: 'Bad credentials' });
      }
      if (falso.limite) {
        return json(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'retry-after': '60' });
      }
      if (ruta === null) return json(404, { message: 'Not Found' });

      if (ruta === '') {
        return metodo === 'GET' ? json(200, { full_name: repo, private: true }) : json(404, { message: 'Not Found' });
      }

      if (metodo === 'GET') {
        const a = falso.archivos.get(ruta);
        if (!a) return json(404, { message: 'Not Found' });
        const raw = String(cab.get('accept') || '').includes('vnd.github.raw');
        if (raw) {
          return new Response(a.bytes, {
            status: 200, headers: { ...CORS, 'content-type': 'application/vnd.github.raw; charset=utf-8' },
          });
        }
        const grande = a.bytes.length > 1024 * 1024;
        const b64 = Buffer.from(a.bytes).toString('base64').replace(/(.{60})/g, '$1\n');
        return json(200, {
          type: 'file', name: ruta.split('/').pop(), path: ruta, sha: a.sha, size: a.bytes.length,
          content: grande ? '' : b64, encoding: grande ? 'none' : 'base64',
        });
      }

      if (metodo === 'PUT') {
        let cuerpo;
        try { cuerpo = JSON.parse(String(init.body ?? '')); } catch { return json(422, { message: 'Invalid request' }); }
        if (typeof cuerpo.message !== 'string' || typeof cuerpo.content !== 'string') {
          return json(422, { message: 'Invalid request' });
        }
        const actual = falso.archivos.get(ruta);
        if (actual) {
          if (cuerpo.sha === undefined || cuerpo.sha === null) return json(422, { message: "Invalid request. \"sha\" wasn't supplied." });
          if (cuerpo.sha !== actual.sha) return json(409, { message: `${ruta} does not match ${cuerpo.sha}` });
        } else if (cuerpo.sha !== undefined && cuerpo.sha !== null) {
          return json(409, { message: 'sha supplied for a file that does not exist' });
        }
        const limpio = cuerpo.content.replace(/\s+/g, '');
        if (limpio.length % 4 !== 0 || !BASE64_VALIDO.test(limpio)) return json(422, { message: 'content is not valid Base64' });
        const bytes = new Uint8Array(Buffer.from(limpio, 'base64'));
        const sha = shaGit(bytes);
        falso.archivos.set(ruta, { bytes, sha });
        return json(actual ? 200 : 201, { content: { path: ruta, sha }, commit: { sha: nuevoSha() } });
      }

      return json(404, { message: 'Not Found' });
    },
  };
  falso.fetch = falso.fetch.bind(falso);
  return falso;
}
