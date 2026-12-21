# Verifica que el repositorio no contiene datos del Excel real (DNI ni nombres de pacientes).
# Uso: python -I tools/verificar_sin_datos.py RUTA_DEL_EXCEL [--raiz CARPETA_DEL_REPO] [--no-historial]
#
# Busca en: los archivos versionados (también dentro de .xlsx/.zip y en texto UTF-16), sus rutas,
# y con --historial (activado por defecto) todo blob alcanzable desde cualquier ref y todos los
# mensajes de commit.
# También cuenta como hallazgo (tipo llave, solo ubicación) toda llave de GitHub, suelta o dentro de un
# código de conexión HISN1.
# Imprime solo cantidades y ubicaciones (ruta:línea, blob). Nunca imprime el DNI ni el nombre
# encontrados; si el dato está en la ruta misma, la ruta se reemplaza por su blob.
# Código de salida: 0 sin coincidencias, 1 con coincidencias, 2 si el Excel no dio ningún dato
# (nada que buscar: no se puede dar el visto bueno).
import argparse
import base64
import io
import json
import os
import re
import subprocess
import sys
import unicodedata
import zipfile

import openpyxl

VENTANA = 6               # palabras de un nombre deben aparecer dentro de 6 tokens seguidos
MIN_COMUNES = 3           # al menos 3 palabras del nombre (o todas, si tiene 2)
# palabras que nunca identifican a nadie (partículas de apellidos)
PARTICULAS = {'de', 'del', 'la', 'las', 'los', 'y', 'vda', 'viuda', 'van', 'da', 'di'}
# palabras de encabezados y rótulos: una celda hecha solo de estas no es un nombre
ROTULOS = {
    'hc', 'historia', 'historias', 'clinica', 'dni', 'nombre', 'nombres', 'apellido', 'apellidos',
    'paterno', 'materno', 'paciente', 'pacientes', 'fecha', 'fechas', 'nacimiento', 'fnac', 'ficha',
    'fichas', 'familiar', 'familia', 'familias', 'sector', 'sectores', 'ubicacion', 'direccion',
    'edad', 'actual', 'sexo', 'telefono', 'celular', 'nro', 'numero', 'observacion', 'observaciones',
    'total', 'item', 'jefe', 'parentesco', 'documento', 'centro', 'poblado', 'anexo', 'caserio',
    'comunidad', 'establecimiento', 'sin', 'dato', 'datos', 'otro', 'otros', 'n', 'no', 'y', 'de',
    'del', 'la', 'el', 'los', 'las', 'etnia', 'financiador', 'seguro', 'sis', 'lista', 'padron',
}
RE_DIGITOS = re.compile(r'(?<!\d)\d+(?!\d)')
# DNI dentro de un texto, con espacios o guiones opcionales: "DNI: 70 123-456"
RE_DNI_TEXTO = re.compile(r'(?<![\d])\d(?:[ \-]?\d){7}(?![\d])')
RE_FECHA = re.compile(r'^\d{1,2}[ \-]\d{1,2}[ \-]\d{4}$')
# llaves de GitHub (clásicas y de grano fino) y códigos de conexión HISN1.<P>.<S> que las llevan dentro
RE_LLAVE = re.compile(r'(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{30,}')
RE_CODIGO = re.compile(r'HISN1\.([A-Za-z0-9_-]+)\.[0-9a-f]{8}')
RE_UNICODE = re.compile(r'\\u([0-9a-fA-F]{4})')
TEXTO_UNICODE = ('.js', '.mjs', '.cjs', '.json', '.webmanifest')
CIFRADOS = ('.hisp',)
GENERADOR_HISP = 'tests/py/crear_fixtures.py (fixtures) o tools/construir_instalador.py (instalador real)'


def normalizar(texto):
    # minúsculas, sin tildes y con todo lo que no es letra/número convertido en un espacio
    t = unicodedata.normalize('NFKD', str(texto)).lower()
    t = ''.join(c for c in t if not unicodedata.combining(c))
    return ' '.join(re.sub(r'[^a-z0-9]+', ' ', t).split())


def palabras_de_nombre(texto):
    """Conjunto de palabras que identifican a una persona (sin partículas ni rótulos sueltos)."""
    return {p for p in normalizar(texto).split() if p.isalpha() and len(p) >= 2 and p not in PARTICULAS}


# ---------------------------------------------------------------- lectura del Excel

def _rol_de_encabezado(norm):
    pal = set(norm.split())
    if not pal or not pal <= ROTULOS:
        return None
    if 'dni' in pal or 'documento' in pal:
        return 'dni'
    if 'apellido' in pal or 'apellidos' in pal:
        return 'apellido' if not ({'nombre', 'nombres'} & pal) else 'nombre'
    if {'nombre', 'nombres', 'paciente'} & pal:
        return 'nombre'
    return 'otro'


def _dnis_en_texto(texto):
    salida = set()
    for m in RE_DNI_TEXTO.finditer(texto):
        bruto = m.group(0)
        if RE_FECHA.match(bruto):
            continue
        salida.add(re.sub(r'[ \-]', '', bruto))
    return salida


def leer_excel(ruta):
    """Devuelve (dnis, personas). dnis: set de 8 dígitos. personas: lista de frozenset de palabras."""
    wb = openpyxl.load_workbook(ruta, read_only=True, data_only=True)
    titulos = {normalizar(h.title) for h in wb.worksheets}
    dnis, personas = set(), set()
    for hoja in wb.worksheets:
        roles = {}          # columna -> rol, según el último encabezado visto en la hoja
        for fila in hoja.iter_rows(values_only=True):
            partes_nombre = []   # (rol, palabras) de esta fila
            encabezado = {}
            con_numeros = False
            for col, valor in enumerate(fila):
                if valor is None or hasattr(valor, 'year'):
                    continue   # vacío o fecha
                rol = roles.get(col)
                if isinstance(valor, bool):
                    continue
                if isinstance(valor, (int, float)):
                    con_numeros = True
                    if isinstance(valor, float) and not valor.is_integer():
                        continue
                    s = str(int(valor))
                    if len(s) == 8:
                        dnis.add(s)
                    elif rol == 'dni' and 1 <= len(s) <= 7:
                        dnis.add(s.zfill(8))      # el Excel perdió el cero inicial
                    continue
                texto = str(valor)
                norm = normalizar(texto)
                r = _rol_de_encabezado(norm)
                if r:
                    encabezado[col] = r   # rótulo ("Sin dato", "DNI"...): nunca es un nombre
                    continue
                dnis |= _dnis_en_texto(texto)
                if rol == 'dni':
                    solo = re.sub(r'[ \-\.]', '', texto.strip())
                    if solo.isdigit() and 1 <= len(solo) <= 7:
                        dnis.add(solo.zfill(8))
                    continue
                if norm in titulos or rol == 'otro':
                    continue   # rótulo de sector u otra columna (ubicación, edad...)
                if re.search(r'\d', norm):
                    continue   # ficha familiar, códigos, direcciones con número
                pal = palabras_de_nombre(texto)
                if pal and len(pal) <= 8:
                    partes_nombre.append((rol, pal))
            if len(encabezado) >= 2 and not con_numeros and not partes_nombre:
                roles = encabezado   # fila de encabezados: define el papel de cada columna
                continue
            separados = [p for r, p in partes_nombre if r in ('apellido', 'nombre')]
            if len(separados) >= 2:
                # apellidos y nombres en columnas distintas de la misma fila: una sola persona
                junta = frozenset().union(*separados)
                personas.add(junta)
                partes_nombre = [(r, p) for r, p in partes_nombre if r not in ('apellido', 'nombre')]
            for _r, p in partes_nombre:
                if len(p) >= 2:
                    personas.add(frozenset(p))
    wb.close()
    return dnis, sorted(personas, key=sorted)


# ---------------------------------------------------------------- buscadores

class Buscador:
    def __init__(self, dnis, personas):
        self.dnis = set(dnis)
        # la forma sin ceros iniciales (si quedan al menos 6 dígitos, para no buscar números cortos)
        self.sin_cero = {d.lstrip('0') for d in dnis if d.startswith('0') and len(d.lstrip('0')) >= 6}
        self.personas = [p for p in personas if len(p) >= 2]
        self.indice = {}
        for i, p in enumerate(self.personas):
            for w in p:
                self.indice.setdefault(w, []).append(i)

    def _necesarias(self, p):
        return len(p) if len(p) <= MIN_COMUNES else MIN_COMUNES

    def en_texto(self, texto):
        """Devuelve [(línea, tipo)] de las coincidencias en un texto (una por línea y tipo)."""
        hallazgos = set()
        tokens = []          # (palabra, línea)
        for nlinea, linea in enumerate(texto.splitlines() or [''], 1):
            for num in RE_DIGITOS.findall(linea):
                if num in self.dnis or num in self.sin_cero:
                    hallazgos.add((nlinea, 'dni'))
            if self.personas:
                for w in normalizar(linea).split():
                    tokens.append((w, nlinea))
        for i, (w, nlinea) in enumerate(tokens):
            candidatos = self.indice.get(w)
            if not candidatos:
                continue
            ventana = {t for t, _ in tokens[i:i + VENTANA]}
            for c in candidatos:
                p = self.personas[c]
                if len(p & ventana) >= self._necesarias(p):
                    hallazgos.add((nlinea, 'nombre'))
                    break
        return sorted(hallazgos)


# ---------------------------------------------------------------- llaves de GitHub

def _token_del_codigo(p):
    try:
        d = json.loads(base64.urlsafe_b64decode(p + '=' * (-len(p) % 4)).decode('utf-8'))
        t = d.get('t') if isinstance(d, dict) else None
        return t if isinstance(t, str) else ''
    except (ValueError, RecursionError):
        return ''


def llaves_en_texto(texto):
    """Números de línea con una llave de GitHub, suelta o dentro de un código HISN1. Nunca devuelve la llave."""
    lineas = set()
    for nlinea, linea in enumerate(texto.splitlines() or [''], 1):
        if RE_LLAVE.search(linea):
            lineas.add(nlinea)
            continue
        for m in RE_CODIGO.finditer(linea):
            if RE_LLAVE.search(_token_del_codigo(m.group(1))):
                lineas.add(nlinea)
                break
    return sorted(lineas)


# ---------------------------------------------------------------- lectura de archivos

def _decodificar(datos, nombre):
    """Devuelve el texto de unos bytes, o None si son binarios."""
    if datos.startswith((b'\xff\xfe', b'\xfe\xff')):
        return datos.decode('utf-16', errors='replace')
    muestra = datos[:8192]
    if b'\0' in muestra:
        pares, impares = muestra[0::2], muestra[1::2]
        if impares and impares.count(0) > 0.9 * len(impares):
            return datos.decode('utf-16-le', errors='replace')
        if pares and pares.count(0) > 0.9 * len(pares):
            return datos.decode('utf-16-be', errors='replace')
        return None
    texto = datos.decode('utf-8', errors='replace')
    if nombre.lower().endswith(TEXTO_UNICODE):
        texto = RE_UNICODE.sub(lambda m: chr(int(m.group(1), 16)), texto)
    return texto


def revisar_bytes(buscador, datos, nombre, donde, hallazgos, sin_buscar):
    """Busca en el contenido de un archivo; anota coincidencias y lo que no se pudo buscar."""
    if nombre.lower().endswith(CIFRADOS):
        sin_buscar.append(f'{donde} (cifrado: no se puede buscar; lo genera {GENERADOR_HISP})')
        return
    if datos.startswith(b'PK\x03\x04') or datos.startswith(b'PK\x05\x06'):
        try:
            with zipfile.ZipFile(io.BytesIO(datos)) as z:
                for i, miembro in enumerate(z.namelist(), 1):
                    if miembro.endswith('/'):
                        continue
                    # el nombre del miembro también se revisa; si trae el dato, nunca se imprime
                    oculto = f'{donde}!(miembro con el dato n.º {i})'
                    etiqueta = etiqueta_de(buscador, miembro, oculto, hallazgos)
                    revisar_bytes(buscador, z.read(miembro), miembro,
                                  oculto if etiqueta == oculto else f'{donde}!{miembro}', hallazgos, sin_buscar)
            return
        except (zipfile.BadZipFile, RuntimeError, NotImplementedError, OSError):
            sin_buscar.append(f'{donde} (comprimido dañado o cifrado: no se puede buscar)')
            return
    texto = _decodificar(datos, nombre)
    if texto is None:
        sin_buscar.append(f'{donde} (binario: no se puede buscar)')
        return
    for nlinea, tipo in buscador.en_texto(texto):
        hallazgos.append((f'{donde}:{nlinea}', tipo))
    for nlinea in llaves_en_texto(texto):
        hallazgos.append((f'{donde}:{nlinea}', 'llave'))


def etiqueta_de(buscador, ruta, enmascarada, hallazgos):
    """Decide una sola vez si una ruta (o nombre de miembro) trae el dato. Si lo trae, anota la
    coincidencia y devuelve la etiqueta enmascarada, que se usa en TODA línea de salida en lugar de
    la ruta; si no, devuelve la ruta tal cual."""
    tipos = sorted({tipo for _l, tipo in buscador.en_texto(ruta.replace('/', ' / '))})
    if not tipos:
        return ruta
    for tipo in tipos:
        hallazgos.append((enmascarada, tipo + ' en la ruta'))
    return enmascarada


def revisar_ruta(buscador, ruta, blob, hallazgos):
    return etiqueta_de(buscador, ruta, f'(ruta con el dato; blob {blob[:10]})', hallazgos)


def _git(raiz, *args, entrada=None, check=True):
    return subprocess.run(['git', '-C', raiz, *args], input=entrada, capture_output=True, check=check).stdout


def archivos_versionados(raiz):
    """[(ruta, blob)] del índice."""
    salida = _git(raiz, 'ls-files', '-s', '-z').decode('utf-8')
    filas = []
    for reg in salida.split('\0'):
        if not reg:
            continue
        meta, ruta = reg.split('\t', 1)
        filas.append((ruta, meta.split()[1]))
    return filas


def buscar(raiz, buscador):
    """Archivos versionados (contenido actual del disco). Devuelve (hallazgos, sin_buscar, blobs)."""
    hallazgos, sin_buscar, blobs = [], [], set()
    for rel, blob in archivos_versionados(raiz):
        blobs.add(blob)
        etiqueta = revisar_ruta(buscador, rel, blob, hallazgos)
        ruta = os.path.join(raiz, rel)
        if not os.path.isfile(ruta):
            continue
        with open(ruta, 'rb') as f:
            datos = f.read()
        revisar_bytes(buscador, datos, rel, etiqueta, hallazgos, sin_buscar)
    return hallazgos, sin_buscar, blobs


def _leer_blobs(raiz, shas):
    """Lee varios blobs con una sola llamada a git cat-file --batch."""
    if not shas:
        return {}
    salida = _git(raiz, 'cat-file', '--batch', entrada=('\n'.join(shas) + '\n').encode())
    datos, pos = {}, 0
    while pos < len(salida):
        fin = salida.index(b'\n', pos)
        cab = salida[pos:fin].decode().split()
        tam = int(cab[2])
        datos[cab[0]] = salida[fin + 1:fin + 1 + tam]
        pos = fin + 1 + tam + 1
    return datos


def buscar_historial(raiz, buscador, ya_revisados):
    """Todo blob alcanzable desde cualquier ref (menos los del árbol actual) y todos los mensajes."""
    hallazgos, sin_buscar = [], []
    objetos = _git(raiz, 'rev-list', '--all', '--objects').decode('utf-8', errors='replace').splitlines()
    rutas = {}
    for linea in objetos:
        sha, _, ruta = linea.partition(' ')
        if sha not in rutas:
            rutas[sha] = ruta
    if rutas:
        tipos = _git(raiz, 'cat-file', '--batch-check=%(objectname) %(objecttype)',
                     entrada=('\n'.join(rutas) + '\n').encode()).decode().split('\n')
        blobs = [t.split()[0] for t in tipos if t.endswith(' blob')]
    else:
        blobs = []
    nuevos = [b for b in blobs if b not in ya_revisados]
    contenido = _leer_blobs(raiz, nuevos)
    for sha in nuevos:
        ruta = rutas[sha] or '(sin ruta)'
        etiqueta = revisar_ruta(buscador, ruta, sha, hallazgos)
        donde = f'historial {ruta} (blob {sha[:10]})' if etiqueta == ruta else f'historial {etiqueta}'
        revisar_bytes(buscador, contenido[sha], ruta, donde, hallazgos, sin_buscar)
    # check=False: un repositorio sin commits no tiene mensajes
    msgs = _git(raiz, 'log', '--all', '--format=%H%x00%B%x1e', check=False).decode('utf-8', errors='replace')
    for reg in msgs.split('\x1e'):
        reg = reg.strip('\n')
        if not reg:
            continue
        sha, _, cuerpo = reg.partition('\0')
        for nlinea, tipo in buscador.en_texto(cuerpo):
            hallazgos.append((f'mensaje del commit {sha[:10]}, línea {nlinea}', tipo))
        for nlinea in llaves_en_texto(cuerpo):
            hallazgos.append((f'mensaje del commit {sha[:10]}, línea {nlinea}', 'llave'))
    return hallazgos, sin_buscar, len(nuevos)


def main(argv=None):
    ap = argparse.ArgumentParser(description='Verifica que el repositorio no trae DNI ni nombres del Excel real.')
    ap.add_argument('excel')
    ap.add_argument('--raiz', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
    ap.add_argument('--historial', action=argparse.BooleanOptionalAction, default=True,
                    help='buscar también en todo el historial de git (por defecto sí)')
    args = ap.parse_args(argv)
    dnis, personas = leer_excel(args.excel)
    if not dnis and not personas:
        print('El Excel no dio ningún DNI ni nombre: no hay nada que buscar. ¿Es el archivo correcto?')
        return 2
    buscador = Buscador(dnis, personas)
    raiz = os.path.abspath(args.raiz)
    print(f'Se buscan {len(dnis)} DNI ({len(buscador.sin_cero)} también sin su cero inicial) '
          f'y {len(buscador.personas)} nombres de personas.')
    hallazgos, sin_buscar, blobs = buscar(raiz, buscador)
    print(f'Archivos versionados: {len(blobs)} blobs revisados, {len(hallazgos)} coincidencias.')
    for donde, tipo in hallazgos:
        print(f'  {donde} ({tipo})')
    hist = []
    if args.historial:
        hist, sin_hist, n = buscar_historial(raiz, buscador, blobs)
        sin_buscar += sin_hist
        print(f'Historial de git: {n} blobs más y todos los mensajes de commit, {len(hist)} coincidencias.')
        for donde, tipo in hist:
            print(f'  {donde} ({tipo})')
    if sin_buscar:
        print(f'{len(sin_buscar)} archivos no se pudieron buscar (revisar a mano si hace falta):')
        for s in sin_buscar:
            print(f'  {s}')
    total = len(hallazgos) + len(hist)
    print(f'{total} coincidencias ({len(hallazgos)} en el árbol actual, {len(hist)} solo en el historial)')
    return 1 if total else 0


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    sys.exit(main())
