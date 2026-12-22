# Descifra la copia de la nube y escribe un respaldo versión 2 que la app puede importar.
# Uso: python -I tools/descifrar_nube.py --salida ARCHIVO [--clon CARPETA]
# Pide el código de conexión con entrada oculta. Con --clon lee los .bin de esa carpeta; sin él los
# baja de GitHub. Imprime solo cantidades y la fecha del índice.
import argparse
import base64
import binascii
import getpass
import json
import os
import re
import sys
import tempfile
import urllib.error
import urllib.request

from cryptography.exceptions import InvalidTag

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from tools import nube

RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
NOMBRE = re.compile(r'^(indice|p|g|[ah]-[0-9]{4}-[0-9]{2})\.bin$')


def _dentro(ruta, carpeta):
    try:
        return os.path.commonpath([os.path.realpath(ruta), os.path.realpath(carpeta)]) == os.path.realpath(carpeta)
    except ValueError:
        return False


def _pedir_json(abrir_url, d, camino):
    req = urllib.request.Request(
        f"https://api.github.com/repos/{d['repo']}/{camino}",
        headers={'Authorization': f"Bearer {d['token']}", 'X-GitHub-Api-Version': '2022-11-28',
                 'Accept': 'application/vnd.github+json'})
    with abrir_url(req, timeout=30) as r:
        return json.loads(r.read())


def _bajar(abrir_url, d, nombre):
    """Baja un archivo byte a byte. La API de contenidos devuelve alterados los binarios pequeños
    (los "convierte" a texto, también en bruto): de ella solo se toma el sha, y los bytes salen
    del objeto git."""
    try:
        sha = _pedir_json(abrir_url, d, f'contents/{nombre}')['sha']
        if not isinstance(sha, str) or not re.fullmatch(r'[0-9a-f]{40,64}', sha):
            raise ValueError(nombre)
        blob = _pedir_json(abrir_url, d, f'git/blobs/{sha}')
        if blob.get('encoding') != 'base64':
            raise ValueError(nombre)
        datos = base64.b64decode(blob['content'], validate=False)
        if blob.get('size') != len(datos):
            raise ValueError(nombre)
        return datos
    except (KeyError, TypeError, AttributeError, binascii.Error, json.JSONDecodeError):
        raise ValueError(nombre) from None


class _Incoherente(Exception):
    pass


def _contar(nombre, obj):
    if nombre == 'g.bin':
        return 1
    if not isinstance(obj, dict):
        raise _Incoherente()
    lista = obj.get('pacientes' if nombre == 'p.bin' else 'historial' if nombre.startswith('h-') else 'atenciones')
    if not isinstance(lista, list):
        raise _Incoherente()
    return len(lista)


def _comprobar(indice, partes):
    """El índice debe describir exactamente las partes bajadas."""
    try:
        if not isinstance(indice['partes'], dict) or not {'p.bin', 'g.bin'} <= set(indice['partes']):
            raise _Incoherente()
        pac = ate = 0
        for n, info in indice['partes'].items():
            c = _contar(n, partes[n])
            if type(info.get('n')) is not int or info['n'] != c:
                raise _Incoherente()
            if n == 'p.bin':
                pac = c
            elif n.startswith('a-'):
                ate += c
        cuenta = indice['cuenta']
        if cuenta.get('pacientes') != pac or cuenta.get('atenciones') != ate:
            raise _Incoherente()
    except (KeyError, AttributeError, TypeError):
        raise _Incoherente() from None


def _escribir(ruta, respaldo):
    """Escribe en un temporal junto al destino y lo renombra: nunca queda un archivo a medias."""
    carpeta = os.path.dirname(os.path.abspath(ruta))
    fd, tmp = tempfile.mkstemp(prefix='.respaldo.', suffix='.tmp', dir=carpeta)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            json.dump(respaldo, f, ensure_ascii=False)
        if os.path.exists(ruta):
            raise FileExistsError(ruta)
        os.rename(tmp, ruta)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def main(argv=None, pedir=getpass.getpass, abrir_url=urllib.request.urlopen, salida=print):
    ap = argparse.ArgumentParser(description='Descifra la copia de la nube y escribe un respaldo.')
    ap.add_argument('--salida', required=True, help='archivo de respaldo a crear (no debe existir)')
    ap.add_argument('--clon', help='carpeta con los .bin ya descargados (en lugar de bajarlos)')
    a = ap.parse_args(argv)
    if _dentro(a.salida, RAIZ):
        salida('El archivo de salida quedaría dentro de la carpeta de la app: elige otra ubicación.')
        return 1
    if os.path.exists(a.salida):
        salida('El archivo de salida ya existe: elige otro nombre. No se escribió nada.')
        return 1
    try:
        d = nube.leer_codigo(pedir('Pega el código de conexión (no se verá): '))
    except ValueError:
        salida('El código no es válido o está incompleto.')
        return 1

    def leer(nombre):
        if a.clon:
            with open(os.path.join(a.clon, nombre), 'rb') as f:
                return f.read()
        return _bajar(abrir_url, d, nombre)

    def leer_parte(nombre):
        # una parte que el índice anuncia y GitHub no tiene: la copia quedó a medias, la llave sí sirvió
        try:
            return leer(nombre)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                raise _Incoherente() from None
            raise

    try:
        indice = nube.descifrar(d['k'], leer('indice.bin'))
        nombres = list(indice['partes'])
        if not all(NOMBRE.fullmatch(n) for n in nombres):
            raise _Incoherente()
        partes = {n: nube.descifrar(d['k'], leer_parte(n)) for n in nombres}
        _comprobar(indice, partes)
    except urllib.error.HTTPError as e:
        if e.code in (401, 403, 404):
            salida('GitHub rechazó la llave o el repositorio. Genera un código nuevo.')
        else:
            salida('GitHub no pudo entregar la copia. Vuelve a intentarlo más tarde.')
        return 1
    except (urllib.error.URLError, TimeoutError, ConnectionError):
        salida('Sin conexión con GitHub.')
        return 1
    except InvalidTag:
        salida('El código no corresponde a esta copia.')
        return 1
    except FileNotFoundError:
        salida('Falta una parte de la copia en la carpeta indicada.')
        return 1
    except (_Incoherente, KeyError, AttributeError, TypeError, ValueError):
        salida('La copia de la nube está a medias: abre la app y pulsa Subir ahora, y vuelve a intentarlo.')
        return 1
    except OSError:
        salida('No pude leer la copia.')
        return 1
    respaldo = nube.unir(partes)
    try:
        _escribir(a.salida, respaldo)
    except OSError:
        salida('No pude escribir el archivo de salida (carpeta inexistente, sin permiso o disco lleno). No se escribió nada.')
        return 1
    salida(f"Respaldo escrito: {len(respaldo['pacientes'])} pacientes, {len(respaldo['atenciones'])} atenciones "
           f"(copia generada {indice.get('generado', 'sin fecha')}).")
    return 0


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    try:
        sys.exit(main())
    except (EOFError, KeyboardInterrupt):
        print('Cancelado.')
        sys.exit(1)
