# Construye el instalador .hisp cifrado. La contraseña se pide con getpass (nunca por argumento).
import argparse
import datetime
import getpass
import io
import json
import os
import sys
import tempfile
import zipfile

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from tools import contenidos
from tools.instalador import cifrar

PRIVADO = contenidos.PRIVADO
REVISION = contenidos.REVISION


def construir_zip(privado=PRIVADO, revision=REVISION):
    datos = contenidos.generar(privado, revision)
    with open(os.path.join(privado, 'config.json'), encoding='utf-8') as f:
        config = json.load(f)
    version = {
        'version': datetime.date.today().isoformat(),
        'contenido': {'paginas': len(datos['manual-indice.json']['paginas']),
                      'medicamentos': len(datos['medicamentos.json']),
                      'modelos': len(datos['modelos.json']),
                      'dosis': len(datos['dosis.json'])},
        'config': config,
    }
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('version.json', json.dumps(version, ensure_ascii=False))
        for nombre in ('hc.xlsx', 'manual.pdf'):
            with open(os.path.join(privado, nombre), 'rb') as f:
                z.writestr(nombre, f.read())
        for nombre, d in datos.items():
            z.writestr(nombre, json.dumps(d, ensure_ascii=False))
    return buf.getvalue()


def main(argv=None):
    ap = argparse.ArgumentParser(description='Genera el instalador cifrado .hisp')
    ap.add_argument('--salida', required=True)
    a = ap.parse_args(argv)
    p1 = getpass.getpass('Contraseña del instalador: ')
    p2 = getpass.getpass('Repite la contraseña: ')
    if not p1 or p1 != p2:
        sys.exit('Las contraseñas no coinciden (o están vacías). No se escribió nada.')
    cifrado = cifrar(construir_zip(), p1)
    _escribir_atomico(a.salida, cifrado)
    print('Instalador escrito:', a.salida)


def _escribir_atomico(ruta, datos):
    """Escribe en un temporal de la misma carpeta y lo renombra: nunca deja un .hisp a medias."""
    carpeta = os.path.dirname(os.path.abspath(ruta))
    fd, tmp = tempfile.mkstemp(prefix='.' + os.path.basename(ruta) + '.', suffix='.tmp', dir=carpeta)
    try:
        with os.fdopen(fd, 'wb') as f:
            f.write(datos)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, ruta)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


if __name__ == '__main__':
    main()
