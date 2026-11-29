"""Tests for verification signal breakdown, domain checks, payment scam patterns, and /signals endpoint."""

from __future__ import annotations

import json
from uuid import uuid4

from app.domain.risk_scoring import SignalLevel
from app.main import app, rate_limiter
from app.services.verification import _PAYMENT_PATTERNS, _domain_signal, _payment_signal
from fastapi.testclient import TestClient


def test_domain_signal_flags_free_email_and_recognizes_known_domains() -> None:
    yahoo_sig = _domain_signal({"email_domain": "yahoo.in"})
    assert yahoo_sig.level == SignalLevel.HARD_RED_FLAG

    icloud_sig = _domain_signal({"email_domain": "icloud.com"})
    assert icloud_sig.level == SignalLevel.HARD_RED_FLAG

    known_sig = _domain_signal({"email_domain": "acme.test"})
    assert known_sig.level == SignalLevel.POSITIVE

    unknown_sig = _domain_signal({"email_domain": "startup-xyz.io"})
    assert unknown_sig.level == SignalLevel.RISK


def test_payment_patterns_and_signal() -> None:
    assert _PAYMENT_PATTERNS.search("Please transfer a refundable deposit of 5000")
    assert _PAYMENT_PATTERNS.search("Equipment fee required before onboarding")
    assert not _PAYMENT_PATTERNS.search("Base salary INR 18,00,000 per annum")

    sig = _payment_signal({"payment_language": True})
    assert sig is not None
    assert sig.level == SignalLevel.HARD_RED_FLAG
    assert _payment_signal({"payment_language": False}) is None


def test_offer_signals_endpoint_returns_persisted_breakdown() -> None:
    rate_limiter._events.clear()
    unique = uuid4().hex
    email = f"signals-{unique}@example.test"
    password = "-".join(("signals", "test", "password", "123"))
    with TestClient(app) as client:
        assert client.post("/auth/register", json={"email": email, "password": password}).status_code == 201
        token = client.post("/auth/login", json={"email": email, "password": password}).json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        upload = client.post(
            "/offers",
            headers=headers,
            files={"file": ("offer.pdf", b"%PDF-1.7\nSalary INR 12 LPA\nhr@gmail.com\nPay security deposit", "application/pdf")},
        )
        assert upload.status_code == 201
        offer_id = upload.json()["id"]

        # Before verify, /signals returns 409
        before = client.get(f"/offers/{offer_id}/signals", headers=headers)
        assert before.status_code == 409

        verify = client.post(f"/offers/{offer_id}/verify", headers=headers)
        assert verify.status_code == 200
        assert verify.json()["trust_level"] == "RED"

        signals_res = client.get(f"/offers/{offer_id}/signals", headers=headers)
        assert signals_res.status_code == 200
        body = signals_res.json()
        assert body["trust_level"] == "RED"
        names = {s["name"] for s in body["signals"]}
        assert {"domain", "duplicate", "payment_request"}.issubset(names)
        assert json.dumps(body["signals"])  # serializable
