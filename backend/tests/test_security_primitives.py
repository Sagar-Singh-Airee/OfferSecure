"""Tests for cryptographic primitives, anti-replay JWT claims, and session management."""

from __future__ import annotations

from uuid import uuid4

import jwt
import pytest
from app.core.config import Settings
from app.core.security import (
    decode_access_token,
    decrypt,
    encrypt,
    hash_password,
    issue_access_token,
    verify_password,
)
from app.main import app, rate_limiter
from cryptography.exceptions import InvalidTag
from fastapi.testclient import TestClient


def test_access_token_contains_iat_and_jti_claims() -> None:
    settings = Settings()
    token = issue_access_token("user-1", "CANDIDATE", settings)
    raw = jwt.decode(token, settings.jwt_secret, algorithms=["HS256"])
    assert raw["sub"] == "user-1"
    assert raw["role"] == "CANDIDATE"
    assert "iat" in raw
    assert isinstance(raw["jti"], str) and len(raw["jti"]) == 32
    assert decode_access_token(token, settings) == {"sub": "user-1", "role": "CANDIDATE"}


def test_verify_password_handles_wrong_and_corrupt_hashes() -> None:
    hashed = hash_password("correct-horse-battery-staple")
    assert verify_password(hashed, "correct-horse-battery-staple") is True
    assert verify_password(hashed, "wrong-password") is False
    assert verify_password("not-a-valid-argon2-hash", "anything") is False


def test_aes_gcm_roundtrip_and_aad_binding() -> None:
    key = Settings().master_key_bytes()
    sealed = encrypt(b"sensitive-compensation", key, b"user-a")
    assert decrypt(sealed, key, b"user-a") == b"sensitive-compensation"
    with pytest.raises(InvalidTag):
        decrypt(sealed, key, b"user-b")


def test_user_can_list_and_revoke_own_sessions() -> None:
    rate_limiter._events.clear()
    unique = uuid4().hex
    email = f"session-{unique}@example.test"
    password = "-".join(("long", "session", "test", "password"))
    with TestClient(app) as client:
        assert client.post("/auth/register", json={"email": email, "password": password}).status_code == 201
        login_res = client.post("/auth/login", json={"email": email, "password": password})
        assert login_res.status_code == 200
        headers = {"Authorization": f"Bearer {login_res.json()['access_token']}"}

        listed = client.get("/me/sessions", headers=headers)
        assert listed.status_code == 200
        items = listed.json()["items"]
        assert len(items) >= 1
        assert items[0]["active"] is True
        assert "token_hash" not in items[0]

        session_id = items[0]["id"]
        assert client.delete(f"/me/sessions/{session_id}", headers=headers).status_code == 204

        listed_after = client.get("/me/sessions", headers=headers)
        assert listed_after.status_code == 200
        revoked = next(item for item in listed_after.json()["items"] if item["id"] == session_id)
        assert revoked["active"] is False
