import base64
import hashlib
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..'))
import pytest
from cryptography.exceptions import InvalidTag
from tools.nube import armar_codigo, leer_codigo, huella_clave, cifrar, descifrar

K = bytes(range(32))
TOKEN = 'llave-de-prueba-0123456789'


def test_codigo_ida_y_vuelta():
    c = armar_codigo('dueno/datos', TOKEN, K)
    assert c.startswith('HISN1.') and c.count('.') == 2
    assert leer_codigo(c) == {'repo': 'dueno/datos', 'token': TOKEN, 'k': K}


def test_codigo_con_espacios_y_saltos():
    c = armar_codigo('dueno/datos', TOKEN, K)
    assert leer_codigo('  ' + c[:20] + '\n ' + c[20:] + '\r\n')['k'] == K


@pytest.mark.parametrize('malo', ['', 'hola', 'HISN1.abc', 'HISN1.abc.00000000'])
def test_codigo_malo(malo):
    with pytest.raises(ValueError):
        leer_codigo(malo)


def test_codigo_cortado():
    with pytest.raises(ValueError):
        leer_codigo(armar_codigo('dueno/datos', TOKEN, K)[:-3])


def test_parte_ida_y_vuelta():
    obj = {'pacientes': [{'id': 'p1', 'nombre': 'Prueba Uno, Ana'}]}
    c = cifrar(K, obj)
    assert c[:5] == b'HISC1' and b'Prueba' not in c
    assert descifrar(K, c) == obj
    assert cifrar(K, obj) != c  # iv aleatorio


def test_parte_clave_mala_y_formato():
    with pytest.raises(InvalidTag):
        descifrar(bytes(32), cifrar(K, {'a': 1}))
    with pytest.raises(ValueError):
        descifrar(K, b'XXXXX' + bytes(40))


def test_huella_no_es_la_clave():
    h = huella_clave(K)
    assert len(h) == 16 and h != K.hex()[:16] and huella_clave(bytes(32)) != h


def _con_suma(cuerpo: str) -> str:
    # Arma un código con la suma correcta a partir de un JSON (o texto) a mano.
    p = base64.urlsafe_b64encode(cuerpo.encode('utf-8')).decode('ascii').rstrip('=')
    return f'HISN1.{p}.{hashlib.sha256(p.encode("ascii")).hexdigest()[:8]}'


_KB = base64.urlsafe_b64encode(K).decode('ascii').rstrip('=')
_KC = base64.urlsafe_b64encode(bytes(31)).decode('ascii').rstrip('=')
_KL = base64.urlsafe_b64encode(bytes(33)).decode('ascii').rstrip('=')


@pytest.mark.parametrize('cuerpo', [
    'esto no es json',
    '{"v":2,"r":"dueno/datos","t":"x","k":"%s"}' % _KB,
    '{"v":true,"r":"dueno/datos","t":"x","k":"%s"}' % _KB,
    '{"v":1,"r":"duenodatos","t":"x","k":"%s"}' % _KB,
    '{"v":1,"r":"dueno/datos\\n","t":"x","k":"%s"}' % _KB,
    '{"v":1,"r":"dueno/datos","t":"x","k":"%s"}' % _KC,
    '{"v":1,"r":"dueno/datos","t":"x","k":"%s"}' % _KL,
    '{"v":1,"r":"dueno/datos","t":"","k":"%s"}' % _KB,
    '[' * 100000,
])
def test_codigo_suma_correcta_pero_contenido_malo(cuerpo):
    with pytest.raises(ValueError, match='codigo'):
        leer_codigo(_con_suma(cuerpo))


def test_codigo_valido_a_mano():
    c = _con_suma('{"v":1,"r":"dueno/datos","t":"%s","k":"%s"}' % (TOKEN, _KB))
    assert leer_codigo(c)['k'] == K


def test_fixture_codigo_igual_a_armar():
    with open(os.path.join(os.path.dirname(__file__), '..', 'fixtures', 'nube_codigo.txt'), encoding='utf-8') as f:
        assert armar_codigo('dueno/datos', TOKEN, bytes(range(32))) == f.read().strip()


def test_fixture_parte_descifra():
    with open(os.path.join(os.path.dirname(__file__), '..', 'fixtures', 'nube_parte.bin'), 'rb') as f:
        assert descifrar(bytes(range(32)), f.read()) == {
            'pacientes': [{'id': 'p1', 'nombre': 'Prueba Uno, Ana'}], 'ñ': 'año'}
