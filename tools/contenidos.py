# Genera los contenidos del instalador (índice del manual, medicamentos, modelos HIS, dosis).
# Lee insumos fuera del repo; escribe solo donde se le indique.
import argparse
import json
import os
import re
import sys
import unicodedata

# Insumos fuera del repo: carpetas hermanas de la del repositorio (nunca dentro de él)
_AFUERA = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
PRIVADO = os.path.abspath(os.path.join(_AFUERA, 'privado'))
REVISION = os.path.abspath(os.path.join(_AFUERA, 'docs', 'revision'))

MAX_TEXTO = 4000
PAGINAS = 108
MANUALES = ('medicina', 'gineco', 'pedia')


def _norm(s):
    s = unicodedata.normalize('NFD', str(s or ''))
    return ''.join(c for c in s if unicodedata.category(c) != 'Mn').lower().strip()


def _limpio(s):
    return re.sub(r'\s+', ' ', str(s or '').replace('**', '')).strip()


def _tablas_md(ruta):
    """Devuelve filas como dict {encabezado normalizado: celda} de cada tabla markdown."""
    cols = None
    with open(ruta, encoding='utf-8') as f:
        for linea in f:
            if not linea.startswith('|'):
                cols = None
                continue
            celdas = [_limpio(c) for c in linea.strip().strip('|').split('|')]
            if re.fullmatch(r'[-: ]+', ''.join(celdas)):
                continue
            if cols is None:
                cols = [_norm(c) for c in celdas]
                continue
            yield dict(zip(cols, celdas)), cols


def _col(cols, *prefijos):
    for c in cols:
        if any(c.startswith(p) for p in prefijos):
            return c
    return None


def _paginas_de(celda):
    m = re.fullmatch(r'p?\.?\s*(\d+)\s*(?:[-–—]\s*p?(\d+))?', _norm(celda))
    if not m:
        return []
    a = int(m.group(1))
    b = int(m.group(2)) if m.group(2) else a
    return list(range(a, b + 1)) if b >= a else [a]


def _gravedad(celda):
    m = re.search(r'\b(alta|media|baja)\b', _norm(celda))
    return m.group(1).upper() if m else ''


_ESTADO = re.compile(r'\b(OK|CORREGIR|REVISAR)\b')


def _estado(celda, fila):
    """OK / CORREGIR / REVISAR como palabra completa; si no se reconoce, REVISAR con aviso."""
    m = _ESTADO.search(str(celda or '').upper())
    if m:
        return m.group(1)
    print(f'Aviso: estado no reconocido en la fila {fila} ({celda!r}); se marca REVISAR.', file=sys.stderr)
    return 'REVISAR'


def _texto_paginas(pdf):
    import pymupdf
    out = {}
    with pymupdf.open(pdf) as doc:
        for i, pg in enumerate(doc, 1):
            out[i] = re.sub(r'\s+', ' ', pg.get_text()).strip()[:MAX_TEXTO]
    return out


def construir_indice(revision, pdf):
    cie, tema, erratas = {}, {}, {}
    for m in MANUALES:
        with open(os.path.join(revision, f'out_manual_{m}.json'), encoding='utf-8') as f:
            for e in json.load(f):
                p = int(e['pagina'])
                tema.setdefault(p, e.get('tema', ''))
                cie.setdefault(p, [])
                for c in e.get('cie', []):
                    c = str(c).replace(' ', '')
                    if c not in cie[p]:
                        cie[p].append(c)
        for fila, cols in _tablas_md(os.path.join(revision, f'out_manual_{m}.md')):
            cp, ce = _col(cols, 'pag'), _col(cols, 'estado')
            cd, cc = _col(cols, 'que dice'), _col(cols, 'correccion')
            cg, cf = _col(cols, 'gravedad'), _col(cols, 'fuente')
            if not (cp and ce and cd and cc):
                continue
            for p in _paginas_de(fila.get(cp, '')):
                erratas.setdefault(p, []).append({
                    'gravedad': _gravedad(fila.get(cg, '')) if cg else '',
                    'estado': fila[ce], 'dice': fila[cd], 'correccion': fila[cc],
                    'fuente': fila.get(cf, '') if cf else ''})
    textos = _texto_paginas(pdf)
    return {'paginas': [{'pagina': p, 'tema': tema.get(p, ''), 'cie': cie.get(p, []),
                         'texto': textos.get(p, ''), 'erratas': erratas.get(p, [])}
                        for p in range(1, PAGINAS + 1)]}


def construir_medicamentos(xlsx, md):
    import openpyxl
    rev = {}
    for fila, cols in _tablas_md(md):
        cn, ce = _col(cols, 'n'), _col(cols, 'estado')
        if not (cn and ce) or not fila.get(cn, '').isdigit():
            continue
        cc, cg, cf = _col(cols, 'correccion'), _col(cols, 'gravedad'), _col(cols, 'fuente')
        rev[int(fila[cn])] = {
            'estado': _estado(fila[ce], fila[cn]),
            'correccion': fila.get(cc, ''), 'gravedad': _gravedad(fila.get(cg, '')),
            'fuente': fila.get(cf, '')}
    wb = openpyxl.load_workbook(xlsx, read_only=True, data_only=True)
    ws = wb['MEDICAMENTOS BÁSICOS']
    out = []
    for r in ws.iter_rows(min_row=2, values_only=True):
        if not isinstance(r[0], (int, float)):
            continue
        n = int(r[0])
        v = rev.get(n, {'estado': 'REVISAR', 'correccion': '', 'gravedad': '', 'fuente': ''})
        out.append({'n': n, 'nombre': _limpio(r[1]), 'forma': _limpio(r[2]),
                    'concentracion': _limpio(r[3]), 'posologia': _limpio(r[4]),
                    'enfermedades': _limpio(r[5]), **v,
                    'suspendido': bool(re.search(r'suspendid|retirad', _norm(v['correccion'])))})
    return out


def construir_modelos(ruta):
    with open(ruta, encoding='utf-8') as f:
        modelos = json.load(f)
    for m in modelos:
        for fila in m.get('filas', []):
            fila['cod'] = re.sub(r'\s+', '', str(fila['cod']))
            if 'alt' in fila:
                fila['alt'] = [re.sub(r'\s+', '', str(a)) for a in fila['alt']]
    return modelos


def construir_dosis(ruta):
    with open(ruta, encoding='utf-8') as f:
        return json.load(f)


def generar(privado, revision):
    return {
        'manual-indice.json': construir_indice(revision, os.path.join(privado, 'manual.pdf')),
        'medicamentos.json': construir_medicamentos(os.path.join(privado, 'serums.xlsx'),
                                                    os.path.join(revision, 'out_medicamentos.md')),
        'modelos.json': construir_modelos(os.path.join(revision, 'out_modelos_his.json')),
        'dosis.json': construir_dosis(os.path.join(revision, 'dosis_v2.json')),
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description='Escribe los JSON de contenidos en una carpeta.')
    ap.add_argument('--privado', default=PRIVADO)
    ap.add_argument('--revision', default=REVISION)
    ap.add_argument('--salida', required=True, help='carpeta de salida (fuera del repo)')
    a = ap.parse_args(argv)
    os.makedirs(a.salida, exist_ok=True)
    for nombre, datos in generar(a.privado, a.revision).items():
        with open(os.path.join(a.salida, nombre), 'w', encoding='utf-8') as f:
            json.dump(datos, f, ensure_ascii=False)


if __name__ == '__main__':
    main()
