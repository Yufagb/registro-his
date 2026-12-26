// Unión de los pacientes de varias computadoras. Módulo puro.
import { normalizarNombre } from './padron.js';

export const CAMPOS_EQUIPO = ['nombre', 'dni', 'hc', 'ff', 'cp', 'fnac', 'sexo', 'parentesco', 'telefono', 'fin', 'etnia', 'obs'];
export const camposDe = (p) => Object.fromEntries(CAMPOS_EQUIPO.map((k) => [k, p?.[k] == null ? '' : String(p[k])]));
export const iguales = (a, b) => CAMPOS_EQUIPO.every((k) => a[k] === b[k]);
const ms = (v) => { const t = Date.parse(v); return Number.isNaN(t) ? 0 : t; };
export const masNuevo = (a, b) => ms(a) > ms(b);

const partes = (s) => s.split(';').map((x) => x.trim()).filter(Boolean);
const juntar = (gana, otro) => { const g = partes(gana), mas = partes(otro).filter((x) => !g.includes(x)); return mas.length ? [gana, ...mas].join('; ') : gana; };

// base: lo último que se sabe que tenían las dos partes (null si nunca se unieron). Con base, manda quien
// cambió el campo, sin mirar relojes, y borrar un dato también es un cambio. Sin base, un vacío no borra.
export function unirCampos(base, local, remoto) {
  const out = {}, ganaLocal = masNuevo(local.actualizado, remoto.actualizado);
  const l = camposDe(local), r = camposDe(remoto), b = base && camposDe(base);
  for (const k of CAMPOS_EQUIPO) {
    if (l[k] === r[k]) out[k] = l[k];
    else if (b && l[k] === b[k]) out[k] = r[k];
    else if (b && r[k] === b[k]) out[k] = l[k];
    else {
      const [gana, otro] = ganaLocal ? [l[k], r[k]] : [r[k], l[k]];
      // las observaciones pueden llevar alergias: si las dos escribieron, quedan las dos
      out[k] = k === 'obs' && gana && otro ? juntar(gana, otro) : gana || otro;
    }
  }
  out.actualizado = ganaLocal ? local.actualizado : remoto.actualizado;
  return out;
}

const claveExacta = (p) => [normalizarNombre(p.nombre), p.dni, p.hc, p.ff, p.fnac, p.cp].map((x) => x || '').join('|');

const chocan = (a, b, k) => !!(a[k] && b[k] && a[k] !== b[k]);
// El mismo nombre, en otro orden o sin alguno de los nombres. Ni los apellidos solos ni un nombre parecido
// bastan: dos hermanos (Luis y Luisa, Mario y María) pueden figurar con la misma historia familiar, la misma
// fecha de nacimiento o el DNI de la madre. Una errata deja dos fichas, a la vista.
function mismoNombre(a, b) {
  const ta = new Set(normalizarNombre(a).split(' ').filter(Boolean)), tb = new Set(normalizarNombre(b).split(' ').filter(Boolean));
  if (!ta.size || !tb.size) return false;
  const [menor, mayor] = ta.size <= tb.size ? [ta, tb] : [tb, ta];
  return [...menor].every((t) => mayor.has(t)) && (menor.size >= 3 || menor.size === mayor.size);
}

// Busca a la misma persona. Ante la duda no se une: una ficha repetida se ve; dos personas fundidas, no.
export function buscarPersona(candidatos, r) {
  const n = normalizarNombre(r.nombre), igual = (p) => !!n && normalizarNombre(p.nombre) === n;
  const posibles = candidatos.filter((p) => !chocan(p, r, 'dni'));
  const sinChoque = posibles.filter((p) => !chocan(p, r, 'sexo') && !chocan(p, r, 'fnac'));
  const pasos = [
    // con el mismo DNI y el mismo nombre, una fecha o un sexo distintos son un dato corregido
    r.dni ? posibles.filter((p) => p.dni === r.dni && (igual(p) || (sinChoque.includes(p) && mismoNombre(p.nombre, r.nombre)))) : [],
    r.hc ? sinChoque.filter((p) => p.hc === r.hc && mismoNombre(p.nombre, r.nombre)) : [],
    r.fnac ? sinChoque.filter((p) => p.fnac === r.fnac && igual(p) && !chocan(p, r, 'hc')) : [],
  ];
  const p = pasos.find((x) => x.length);
  return p && p.length === 1 ? p[0] : null;
}

// locales: pacientes de aquí. usados: Map idLocal → { eq } de los ya unidos a uno remoto (eq: la
// computadora que lo creó). remotos: los que llegan sin pareja conocida. Devuelve Map idRemoto → idLocal.
// Primero las fichas idénticas, de a una: dos padrones iguales quedan emparejados aunque haya homónimos.
export function emparejar(locales, usados, remotos) {
  const pares = new Map();
  let libres = locales.filter((p) => !usados.has(p.id));
  const porClave = new Map();
  for (const p of libres) { const c = claveExacta(p); if (!porClave.has(c)) porClave.set(c, []); porClave.get(c).push(p); }
  const tomados = new Set(), resto = [];
  for (const r of remotos) {
    // solo el nombre no identifica a nadie
    const iguales = r.dni || r.hc || r.fnac || r.ff ? porClave.get(claveExacta(r)) || [] : [];
    const i = iguales.findIndex((x) => !chocan(x, r, 'sexo')), p = i < 0 ? null : iguales.splice(i, 1)[0];
    if (p) { pares.set(r.id, p.id); tomados.add(p.id); } else resto.push(r);
  }
  libres = libres.filter((p) => !tomados.has(p.id));
  const ocupados = locales.filter((p) => usados.has(p.id));
  for (const r of resto) {
    let p = buscarPersona(libres, r);
    if (p) libres.splice(libres.indexOf(p), 1);
    // registrado a la vez en dos computadoras: es la misma persona. Dos fichas de una misma computadora no
    // se juntan: allí ya se decidió que son personas distintas.
    else p = buscarPersona(ocupados.filter((x) => usados.get(x.id).eq !== r.eq), r);
    if (p) pares.set(r.id, p.id);
  }
  return pares;
}
