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
RESPONSABLE = ('dniResp', 'nombreResp', 'sello1', 'sello2', 'sello3')
ENLACE = 'https://yufagb.github.io/registro-his/'
INSTRUCCIONES = f'''REGISTRO HIS - CÓMO INSTALARLO

1. Descomprime este ZIP en una carpeta (clic derecho > Extraer todo).
2. Con internet, abre este enlace en Chrome o Edge:
   {ENLACE}
3. En la ventana "Cargar instalador" elige el archivo que termina en .hisp,
   escribe la contraseña (te la damos aparte) y pulsa Instalar.
4. Pulsa el botón Instalar que aparece a la derecha de la barra de direcciones
   (un monitor con una flecha). Queda un acceso directo y ya funciona sin internet.
5. Abre "Datos generales" (arriba a la derecha) y completa TU nombre, TU DNI y TU sello.
   Salen en tus hojas HIS. Revisa también que la UPS sea la tuya.
6. En el cuadro "Respaldo" pulsa "Respaldo automático" y guarda el archivo en Documentos.

IMPORTANTE
- El archivo .hisp trae la lista de pacientes: no lo reenvíes ni lo subas a ningún sitio.
- Tus atenciones se guardan solo en tu computadora. Haz tu propio respaldo.
- La guía completa está en "Datos generales" > "Guía de uso".
'''


def construir_zip(privado=None, revision=None, basico=False, ups=None):
    """basico: mismo formato, pero sin manual, medicamentos ni dosis, y sin los datos del responsable."""
    privado, revision = privado or PRIVADO, revision or REVISION
    with open(os.path.join(privado, 'config.json'), encoding='utf-8') as f:
        config = json.load(f)
    if basico:
        datos = {'manual-indice.json': {'paginas': []}, 'medicamentos.json': [], 'dosis.json': [],
                 'modelos.json': contenidos.construir_modelos(os.path.join(revision, 'out_modelos_his.json'))}
        config = {k: v for k, v in config.items() if k not in RESPONSABLE}
    else:
        datos = contenidos.generar(privado, revision)
    if ups:
        config['ups'] = ups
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
            if basico and nombre == 'manual.pdf':
                z.writestr(nombre, b'')
                continue
            with open(os.path.join(privado, nombre), 'rb') as f:
                z.writestr(nombre, f.read())
        for nombre, d in datos.items():
            z.writestr(nombre, json.dumps(d, ensure_ascii=False))
    return buf.getvalue()


def main(argv=None):
    ap = argparse.ArgumentParser(description='Genera el instalador cifrado .hisp')
    ap.add_argument('--salida', required=True, help='.hisp, o .zip para meterlo junto con las instrucciones')
    ap.add_argument('--basico', action='store_true', help='sin manual, medicamentos, dosis ni datos del responsable')
    ap.add_argument('--ups', help='UPS que propone el instalador (por defecto, la de config.json)')
    a = ap.parse_args(argv)
    p1 = getpass.getpass('Contraseña del instalador: ')
    p2 = getpass.getpass('Repite la contraseña: ')
    if not p1 or p1 != p2:
        sys.exit('Las contraseñas no coinciden (o están vacías). No se escribió nada.')
    opciones = {k: v for k, v in (('basico', a.basico), ('ups', a.ups)) if v}
    cifrado = cifrar(construir_zip(**opciones), p1)
    if a.salida.lower().endswith('.zip'):
        cifrado = _con_instrucciones(cifrado, os.path.splitext(os.path.basename(a.salida))[0])
    _escribir_atomico(a.salida, cifrado)
    print('Instalador escrito:', a.salida)


def _con_instrucciones(hisp, nombre):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr(f'Instalador {nombre}.hisp', hisp)
        z.writestr('LEEME primero.txt', INSTRUCCIONES.replace('\n', '\r\n').encode('utf-8-sig'))
    return buf.getvalue()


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
