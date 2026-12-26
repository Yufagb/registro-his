# Prepara el equipo en Firebase: crea el código de preparación (sirve una sola vez, para la administradora)
# y las reglas de Firestore con su huella. Las dos cosas pasan por el portapapeles.
# Uso: python -I tools/preparar_equipo.py
# No escribe nada en disco. Las reglas solo llevan la huella (sha256): con ellas no se obtiene el código.
import argparse
import hashlib
import os
import secrets
import subprocess
import sys

RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
REGLAS = os.path.join(RAIZ, 'firebase', 'firestore.rules')
MARCA = "'HUELLA_DEL_CODIGO'"
LETRAS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'  # sin I, O, 0 ni 1, que se confunden
SIN_PORTAPAPELES = 'No pude usar el portapapeles. No se cambió nada: vuelve a ejecutar.'


def nuevo_codigo():
    """25 letras (125 bits) en grupos de cinco."""
    return '-'.join(''.join(secrets.choice(LETRAS) for _ in range(5)) for _ in range(5))


def armar_reglas(plantilla, codigo):
    """Reglas listas para pegar: con la huella del código y sin comentarios (quedan en ASCII)."""
    if plantilla.count(MARCA) != 1:
        raise ValueError('Las reglas no tienen el lugar de la huella, o lo tienen más de una vez.')
    lineas = [x for x in plantilla.splitlines() if x.strip() and not x.strip().startswith('//')]
    huella = hashlib.sha256(codigo.encode('ascii')).hexdigest()
    return '\n'.join(lineas).replace(MARCA, f"'{huella}'") + '\n'


def _escribir_portapapeles(texto):
    subprocess.run(['clip.exe'], input=texto.encode('ascii'), check=True)


def main(argv=None, escribir_portapapeles=_escribir_portapapeles, esperar=input, salida=print):
    argparse.ArgumentParser(description='Prepara las reglas y el código para crear el equipo.').parse_args(argv)
    with open(REGLAS, encoding='utf-8') as f:
        plantilla = f.read()
    codigo = nuevo_codigo()
    try:
        escribir_portapapeles(armar_reglas(plantilla, codigo))
        salida('1. Las reglas ya están copiadas. En Firebase abre Firestore, pestaña Reglas (Rules),')
        salida('   borra todo lo que haya, pega (Ctrl+V) y pulsa Publicar (Publish).')
        esperar('   Cuando diga que se publicaron, presiona Enter aquí: ')
        escribir_portapapeles(codigo)
    except (OSError, subprocess.SubprocessError):
        salida(SIN_PORTAPAPELES)
        return 1
    salida('')
    salida('2. Código de preparación (también quedó copiado):')
    salida('')
    salida('   ' + codigo)
    salida('')
    salida('Dáselo solo a la administradora: quien lo use primero crea el equipo. Sirve una sola vez.')
    return 0


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    try:
        sys.exit(main())
    except (EOFError, KeyboardInterrupt):
        print('\nCancelado. Si ya habías publicado las reglas, vuelve a ejecutar y publica las nuevas.')
        sys.exit(1)
