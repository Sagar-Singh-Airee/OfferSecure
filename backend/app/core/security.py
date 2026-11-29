"""Password, token, encryption, and constant-time primitives."""

from __future__ import annotations

import hashlib
import hmac
import secrets
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core.config import Settings

_PASSWORDS = PasswordHasher()


def hash_password(password: str) -> str:
    """Hash a password with Argon2id defaults."""
    return _PASSWORDS.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    """Verify an Argon2id password without exposing verifier errors."""
    try:
        return _PASSWORDS.verify(password_hash, password)
    except Exception:
        return False


def issue_access_token(subject: str, role: str, settings: Settings) -> str:
    """Issue a short-lived signed HS256 access token."""
    expiry = datetime.now(UTC) + timedelta(minutes=settings.access_token_minutes)
    return jwt.encode({"sub": subject, "role": role, "exp": expiry}, settings.jwt_secret, algorithm="HS256")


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
