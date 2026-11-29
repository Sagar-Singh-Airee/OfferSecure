"""Tests for HR company onboarding, domain verification, and key revocation."""

from uuid import uuid4

from app.core.database import SessionLocal
from app.core.security import hash_password
from app.main import app, rate_limiter
from app.models.entities import Role, User
from fastapi.testclient import TestClient


def test_hr_company_onboarding_domain_verify_and_key_revocation() -> None:
    rate_limiter._events.clear()
    unique = uuid4().hex[:10]
    password = "-".join(("onboard", "pass", "123", "xyz"))
    hr_email = f"hr-onboard-{unique}@example.test"
    candidate_email = f"cand-onboard-{unique}@example.test"

    with TestClient(app) as client:
        with SessionLocal() as session:
            session.add(User(email=hr_email, password_hash=hash_password(password), role=Role.HR_ADMIN))
            session.commit()

        cand = client.post("/auth/register", json={"email": candidate_email, "password": password, "role": "CANDIDATE"})
        assert cand.status_code == 201
        cand_token = client.post("/auth/login", json={"email": candidate_email, "password": password}).json()["access_token"]
        cand_headers = {"Authorization": f"Bearer {cand_token}"}

        hr_token = client.post("/auth/login", json={"email": hr_email, "password": password}).json()["access_token"]
        hr_headers = {"Authorization": f"Bearer {hr_token}"}

        # Candidate cannot access issuer company endpoints
        assert client.get("/issuer/company", headers=cand_headers).status_code == 403
        assert (
            client.post(
                "/issuer/company",
                headers=cand_headers,
                json={"name": "Blocked Corp", "domain": f"blocked-{unique}.example.test"},
            ).status_code
            == 403
        )

        # Initially no company profile
        initial = client.get("/issuer/company", headers=hr_headers)
        assert initial.status_code == 200
        assert initial.json()["company"] is None

        # Onboard company
        domain = f"corp-{unique}.example.test"
        onboarded = client.post(
            "/issuer/company",
            headers=hr_headers,
            json={"name": f"Corp {unique}", "domain": domain},
        )
        assert onboarded.status_code == 201
        body = onboarded.json()
        assert body["domain"] == domain
        assert body["domain_verified"] is False
        assert body["dns_txt_host"] == f"_offersecure.{domain}"
        assert body["dns_txt_record"].startswith("offersecure-verify=")

        # Duplicate onboarding by same HR user fails with 409
        dup = client.post(
            "/issuer/company",
            headers=hr_headers,
            json={"name": f"Corp2 {unique}", "domain": f"other-{unique}.example.test"},
        )
        assert dup.status_code == 409

        # Profile now populated
        profile = client.get("/issuer/company", headers=hr_headers)
        assert profile.status_code == 200
        assert profile.json()["company"]["domain"] == domain

        # Verify domain in demo mode
        verified = client.post(
            "/issuer/company/verify-domain",
            headers=hr_headers,
            json={"simulate_demo": True},
        )
        assert verified.status_code == 200
        assert verified.json()["verified"] is True
        assert verified.json()["mode"] == "simulated_demo"

        # Revoke signing key
        revoked = client.post("/issuer/company/revoke-key", headers=hr_headers)
        assert revoked.status_code == 200
        assert revoked.json()["status"] == "key_revoked"
