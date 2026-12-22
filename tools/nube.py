# Respaldo en la nube: código de conexión y cifrado de partes (compatible con web/js/nube-cifrado.js).
# Código: HISN1.<P>.<S>; P = base64url(JSON {"v":1,"r","t","k"}), S = 8 primeros hex de SHA-256(P).
# Clave AES = PBKDF2-HMAC-SHA256(k, 'registro-his-nube-v1', 310000, 32).
# Parte: b'HISC1' + iv(12) + AES-256-GCM(gzip(JSON)) con la etiqueta (16) al final. Sin datos asociados.
import base64
import gzip
import hashlib
import json
import os
import re

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

MAGIC = b'HISC1'
IV = 12
ITER = 310000
SAL = 'registro-his-nube-v1'.encode('utf-8')
_REPO = re.compile(r'^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$')


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode('ascii').rstrip('=')


def _unb64(s: str) -> bytes:
    if not re.fullmatch(r'[A-Za-z0-9_-]*', s):
        raise ValueError('codigo')
    return base64.urlsafe_b64decode(s + '=' * (-len(s) % 4))


def _suma(p: str) -> str:
    return hashlib.sha256(p.encode('ascii')).hexdigest()[:8]


def armar_codigo(repo: str, token: str, k: bytes) -> str:
    cuerpo = json.dumps({'v': 1, 'r': repo, 't': token, 'k': _b64(k)},
                        ensure_ascii=False, separators=(',', ':'))
    p = _b64(cuerpo.encode('utf-8'))
    return f'HISN1.{p}.{_suma(p)}'


def leer_codigo(texto: str) -> dict:
    try:
        limpio = re.sub(r'[ \t\n\r\f\v]+', '', texto)
        partes = limpio.split('.')
        if len(partes) != 3 or partes[0] != 'HISN1' or partes[2] != _suma(partes[1]):
            raise ValueError('codigo')
        d = json.loads(_unb64(partes[1]).decode('utf-8'))
        if not isinstance(d, dict) or type(d.get('v')) is not int or d['v'] != 1:
            raise ValueError('codigo')
        r, t = d.get('r'), d.get('t')
        if not isinstance(r, str) or not _REPO.fullmatch(r) or not isinstance(t, str) or not t:
            raise ValueError('codigo')
        k = _unb64(d.get('k')) if isinstance(d.get('k'), str) else b''
        if len(k) != 32:
            raise ValueError('codigo')
        return {'repo': r, 'token': t, 'k': k}
    except (ValueError, RecursionError):
        raise ValueError('codigo') from None


def huella_clave(k: bytes) -> str:
    return hashlib.sha256(b'huella-nube-v1:' + k).hexdigest()[:16]


def _clave(k: bytes) -> bytes:
    return PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=SAL, iterations=ITER).derive(k)


def cifrar(k: bytes, obj) -> bytes:
    datos = gzip.compress(json.dumps(obj, ensure_ascii=False, separators=(',', ':')).encode('utf-8'))
    iv = os.urandom(IV)
    return MAGIC + iv + AESGCM(_clave(k)).encrypt(iv, datos, None)


def descifrar(k: bytes, datos: bytes):
    if datos[:5] != MAGIC or len(datos) < 5 + IV + 16:
        raise ValueError('formato')
    iv = datos[5:5 + IV]
    plano = AESGCM(_clave(k)).decrypt(iv, datos[5 + IV:], None)
    return json.loads(gzip.decompress(plano).decode('utf-8'))


def unir(partes) -> dict:
    """Une las partes (p.bin, g.bin, a-AAAA-MM.bin, h-AAAA-MM.bin) en un respaldo versión 2; igual que unir de nube-partes.js."""
    import datetime
    p = partes if isinstance(partes, dict) else {}

    def obj(x):
        return x if isinstance(x, dict) else {}

    def lista(x):
        return list(x) if isinstance(x, list) else []

    g = obj(p.get('g.bin'))
    atenciones = []
    historial = []
    for k in sorted(p):
        if re.fullmatch(r'a-[0-9]{4}-[0-9]{2}\.bin', k):
            atenciones.extend(lista(obj(p[k]).get('atenciones')))
        elif re.fullmatch(r'h-[0-9]{4}-[0-9]{2}\.bin', k):
            historial.extend(lista(obj(p[k]).get('historial')))
    ahora = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
    return {'formato': 'registroHIS', 'version': 2, 'exportado': ahora,
            'config': obj(g.get('config')), 'pacientes': lista(obj(p.get('p.bin')).get('pacientes')),
            'atenciones': atenciones, 'kv': obj(g.get('kv')), 'historial': historial}
