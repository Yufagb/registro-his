# Genera el código de conexión de la copia en la nube a partir de una llave de GitHub.
# Uso: python -I tools/codigo_nube.py DUEÑO/REPO        (la llave está en el portapapeles)
#      python -I tools/codigo_nube.py --renovar          (llave nueva, mismo repositorio y misma clave)
# Nunca escribe en disco ni imprime la llave suelta; el código sí se imprime (es el resultado).
import argparse
import getpass
import os
import re
import subprocess
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from tools import nube

LLAVE = re.compile(r'^github_pat_[A-Za-z0-9_]{30,}$')
SIN_LLAVE = ('El portapapeles no tiene una llave de GitHub (debe empezar con github_pat_). '
             'Cópiala de la página de GitHub y vuelve a ejecutar.')
SIN_PORTAPAPELES = 'No pude usar el portapapeles.'
NOTA = 'Guárdalo en tu gestor de contraseñas: si se pierde, la copia en la nube no se puede leer.'


def _leer_portapapeles():
    r = subprocess.run(['powershell', '-NoProfile', '-Command', 'Get-Clipboard'],
                       capture_output=True, check=True)
    return r.stdout.decode('utf-8', errors='replace')


def _escribir_portapapeles(texto):
    subprocess.run(['clip.exe'], input=texto.encode('ascii'), check=True)


def main(argv=None, leer_portapapeles=_leer_portapapeles, escribir_portapapeles=_escribir_portapapeles,
         pedir=getpass.getpass, salida=print):
    ap = argparse.ArgumentParser(description='Genera el código de conexión de la copia en la nube.')
    ap.add_argument('repo', nargs='?', help='DUEÑO/REPO del repositorio privado')
    ap.add_argument('--renovar', action='store_true', help='cambia solo la llave de un código anterior')
    a = ap.parse_args(argv)
    if a.renovar == bool(a.repo):
        salida('Indica DUEÑO/REPO, o bien --renovar (no los dos).')
        return 1
    k = None
    repo = a.repo
    if a.renovar:
        try:
            ant = nube.leer_codigo(pedir('Pega el código anterior (no se verá): '))
        except ValueError:
            salida('El código anterior no es válido. No se cambió nada.')
            return 1
        repo, k = ant['repo'], ant['k']
    elif not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', repo):
        salida('El repositorio debe tener la forma DUEÑO/REPO.')
        return 1
    try:
        llave = (leer_portapapeles() or '').strip()
    except (OSError, subprocess.SubprocessError):
        salida(SIN_PORTAPAPELES)
        return 1
    if not LLAVE.fullmatch(llave):
        salida(SIN_LLAVE)
        return 1
    codigo = nube.armar_codigo(repo, llave, k if k is not None else os.urandom(32))
    salida(codigo)
    salida(NOTA)
    try:
        escribir_portapapeles(codigo)
    except (OSError, subprocess.SubprocessError):
        salida(SIN_PORTAPAPELES + ' Copia el código de arriba a mano.')
    return 0


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    try:
        sys.exit(main())
    except (EOFError, KeyboardInterrupt):
        print('Cancelado.')
        sys.exit(1)
