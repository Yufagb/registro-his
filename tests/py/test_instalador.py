import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..'))
import pytest
from cryptography.exceptions import InvalidTag
from tools.instalador import cifrar, descifrar


def test_ida_y_vuelta():
    datos = b'PK\x03\x04 contenido de prueba'
    c = cifrar(datos, 'prueba123')
    assert c[:5] == b'HISP1'
    assert len(c) == 5 + 16 + 12 + len(datos) + 16
    assert descifrar(c, 'prueba123') == datos


def test_sal_e_iv_aleatorios():
    assert cifrar(b'x', 'p') != cifrar(b'x', 'p')


def test_contrasena_mala():
    with pytest.raises(InvalidTag):
        descifrar(cifrar(b'x', 'bien'), 'mal')


def test_formato_invalido():
    with pytest.raises(ValueError):
        descifrar(b'XXXXX' + bytes(40), 'p')
