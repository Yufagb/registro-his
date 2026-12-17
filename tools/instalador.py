# Formato HISP1: b'HISP1' + sal(16) + iv(12) + AES-256-GCM(zip) con la etiqueta (16) al final.
# Clave = PBKDF2-HMAC-SHA256(contraseña, sal, 310000 iteraciones, 32 bytes). Sin datos asociados.
import os

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

MAGIC = b'HISP1'
SAL = 16
IV = 12
ITER = 310000


def _clave(password: str, sal: bytes) -> bytes:
    kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=sal, iterations=ITER)
    return kdf.derive(password.encode('utf-8'))


def cifrar(zip_bytes: bytes, password: str) -> bytes:
    sal, iv = os.urandom(SAL), os.urandom(IV)
    return MAGIC + sal + iv + AESGCM(_clave(password, sal)).encrypt(iv, zip_bytes, None)


def descifrar(data: bytes, password: str) -> bytes:
    if data[:5] != MAGIC or len(data) < 5 + SAL + IV + 16:
        raise ValueError('formato')
    sal = data[5:5 + SAL]
    iv = data[5 + SAL:5 + SAL + IV]
    return AESGCM(_clave(password, sal)).decrypt(iv, data[5 + SAL + IV:], None)
