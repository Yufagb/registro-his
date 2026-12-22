// División del respaldo en partes (p.bin, g.bin, a-AAAA-MM.bin, h-AAAA-MM.bin) y unión. Sin DOM.
import { mesDe } from './historial.js';

const esObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const lista = (x) => (Array.isArray(x) ? x : []);

function numero(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? v : NaN;
  if (typeof v === 'string' && /^\d+$/.test(v)) return Number(v);
  return NaN;
}

function claveMes(a) {
  const anio = numero(a && a.anio), mes = numero(a && a.mes);
  if (!(anio >= 1000 && anio <= 9999) || !(mes >= 1 && mes <= 12)) return 'a-0000-00.bin';
  return `a-${anio}-${String(mes).padStart(2, '0')}.bin`;
}

export function dividir(respaldo) {
  const r = esObj(respaldo) ? respaldo : {};
  const { ultimoRespaldo, ...kv } = esObj(r.kv) ? r.kv : {};
  const partes = {
    'p.bin': { pacientes: lista(r.pacientes).slice() },
    'g.bin': { config: esObj(r.config) ? r.config : {}, kv },
  };
  for (const a of lista(r.atenciones)) {
    const k = claveMes(a);
    (partes[k] ||= { atenciones: [] }).atenciones.push(a);
  }
  // historial: una parte por mes, en orden fijo (hora e id) para que la huella no cambie sin motivo
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const hist = lista(r.historial).filter(esObj)
    .sort((a, b) => cmp(String(a.ts), String(b.ts)) || cmp(String(a.id), String(b.id)));
  for (const e of hist) (partes[`h-${mesDe(e)}.bin`] ||= { historial: [] }).historial.push(e);
  return partes;
}

export function unir(partes) {
  const p = esObj(partes) ? partes : {};
  const g = esObj(p['g.bin']) ? p['g.bin'] : {};
  const atenciones = [];
  const historial = [];
  for (const k of Object.keys(p).sort()) {
    if (/^a-\d{4}-\d{2}\.bin$/.test(k)) atenciones.push(...lista(p[k] && p[k].atenciones));
    else if (/^h-\d{4}-\d{2}\.bin$/.test(k)) historial.push(...lista(p[k] && p[k].historial));
  }
  return {
    formato: 'registroHIS', version: 2, exportado: new Date().toISOString(),
    config: esObj(g.config) ? g.config : {},
    pacientes: lista(p['p.bin'] && p['p.bin'].pacientes).slice(),
    atenciones,
    kv: esObj(g.kv) ? g.kv : {},
    historial,
  };
}

function canonico(v, ordenar) {
  if (Array.isArray(v)) return v.map((x) => canonico(x, false));
  if (esObj(v)) {
    const o = {};
    for (const k of Object.keys(v).sort()) {
      let x = v[k];
      if (ordenar && (k === 'pacientes' || k === 'atenciones') && Array.isArray(x)) {
        const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
        // desempate por id (cadena) y luego por el JSON canónico: estable aunque falte o se repita el id
        x = x.map((r) => { const c = canonico(r, false); return [String(r && r.id !== undefined ? r.id : ''), JSON.stringify(c), c]; })
          .sort((a, b) => cmp(a[0], b[0]) || cmp(a[1], b[1])).map((t) => t[2]);
      }
      o[k] = canonico(x, false);
    }
    return o;
  }
  return v;
}

export async function huella(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(canonico(obj, true)));
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function contar(archivo, obj) {
  if (archivo === 'g.bin') return 1;
  const o = esObj(obj) ? obj : {};
  return lista(archivo === 'p.bin' ? o.pacientes : archivo.startsWith('h-') ? o.historial : o.atenciones).length;
}
