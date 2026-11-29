"""Tests for strict request DTO validation and privilege-escalation prevention."""

from __future__ import annotations

from uuid import uuid4

from app.main import app, rate_limiter
from app.models.schemas import RegisterRequest
from fastapi.testclient import TestClient


def test_register_request_normalises_email() -> None:
    req = RegisterRequest(email="  Candidate.One@Example.COM ", password="-".join(("a", "very", "long", "password")))
    assert req.email == "candidate.one@example.com"


def test_self_registration_rejects_privileged_roles() -> None:
    rate_limiter._events.clear()
    unique = uuid4().hex
    with TestClient(app) as client:
        for role in ("HR_ADMIN", "MODERATOR", "SYSTEM_ADMIN"):
            res = client.post(
                "/auth/register",
                json={"email": f"{role.lower()}-{unique}@example.test", "password": "strong-password-1234", "role": role},
            )
            assert res.status_code == 403
