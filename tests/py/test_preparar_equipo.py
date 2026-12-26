# Pruebas de tools/preparar_equipo.py. Sin portapapeles real.
import hashlib
import os
import re
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..'))
import pytest

from tools import preparar_equipo as pe


def test_reglas_con_la_huella_del_codigo_y_sin_el_codigo():
    copiado, dicho = [], []
    assert pe.main([], escribir_portapapeles=copiado.append, esperar=lambda t: '', salida=dicho.append) == 0
    reglas, codigo = copiado
    assert re.fullmatch(r'([A-HJ-NP-Z2-9]{5}-){4}[A-HJ-NP-Z2-9]{5}', codigo)
    assert hashlib.sha256(codigo.encode()).hexdigest() in reglas
    assert codigo not in reglas and 'HUELLA_DEL_CODIGO' not in reglas
    reglas.encode('ascii')
    assert reglas.startswith("rules_version = '2';") and reglas.count('{') == reglas.count('}')
    assert any(codigo in x for x in dicho)


def test_cada_vez_un_codigo_distinto():
    assert len({pe.nuevo_codigo() for _ in range(50)}) == 50


@pytest.mark.parametrize('texto', ['sin marca', "a == 'HUELLA_DEL_CODIGO' || b == 'HUELLA_DEL_CODIGO'"])
def test_reglas_sin_el_lugar_exacto_no_se_arman(texto):
    with pytest.raises(ValueError):
        pe.armar_reglas(texto, 'X')


def test_sin_portapapeles_no_muestra_un_codigo_inservible():
    dicho = []

    def falla(_):
        raise OSError

    assert pe.main([], escribir_portapapeles=falla, esperar=lambda t: '', salida=dicho.append) == 1
    assert dicho == [pe.SIN_PORTAPAPELES]
