"""Password, token, encryption, and constant-time primitives."""

from __future__ import annotations

import hashlib
import hmac
import secrets
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core.config import Settings

# Argon2id with explicit, conservative memory/time parameters to future-proof
# password storage. Tune m_cost and t_cost for your production deployment budget.
_PASSWORDS = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=4)


def hash_password(password: str) -> str:
    """Hash a password with Argon2id defaults."""
    return _PASSWORDS.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    """Verify an Argon2id password, returning False on any mismatch or hash error."""
    try:
        return _PASSWORDS.verify(password_hash, password)
    except (VerifyMismatchError, InvalidHashError):
        return False
    except Exception:  # noqa: BLE001 — absorb unexpected argon2 errors without leaking info
        return False


def issue_access_token(subject: str, role: str, settings: Settings) -> str:
    """Issue a short-lived HS256 JWT with 'iat' and 'jti' claims to prevent replay."""
    now = datetime.now(UTC)
    return jwt.encode(
        {
            "sub": subject,
            "role": role,
            "iat": now,
            "jti": secrets.token_hex(16),
            "exp": now + timedelta(minutes=settings.access_token_minutes),
        },
        settings.jwt_secret,
        algorithm="HS256",
    )


def decode_access_token(token: str, settings: Settings) -> dict[str, str]:
    """Decode only an HS256 JWT, rejecting algorithm confusion."""
    payload = jwt.decode(token, settings.jwt_secret, algorithms=["HS256"])
    return {"sub": str(payload["sub"]), "role": str(payload["role"])}


def random_token(bytes_count: int = 32) -> str:
    """Create URL-safe entropy for opaque public capabilities."""
    return secrets.token_urlsafe(bytes_count)


def token_hash(token: str) -> str:
    """Return a SHA-256 token digest suitable for database storage."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def secure_equals(left: str, right: str) -> bool:
    """Compare secrets in constant time."""
    return hmac.compare_digest(left.encode(), right.encode())


def encrypt(plaintext: bytes, key: bytes, associated_data: bytes = b"") -> bytes:
    """Encrypt bytes as nonce plus AES-256-GCM ciphertext."""
    nonce = secrets.token_bytes(12)
    return nonce + AESGCM(key).encrypt(nonce, plaintext, associated_data)


def decrypt(ciphertext: bytes, key: bytes, associated_data: bytes = b"") -> bytes:
    """Decrypt bytes produced by :func:`encrypt`."""
    return AESGCM(key).decrypt(ciphertext[:12], ciphertext[12:], associated_data)
