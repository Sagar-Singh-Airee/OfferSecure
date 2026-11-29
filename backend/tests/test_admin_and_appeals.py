"""Tests for admin endpoints, user reports listing, and blacklist appeals."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

from app.core.config import get_settings
from app.core.database import SessionLocal
from app.core.security import hash_password
from app.main import app, rate_limiter
from app.models.entities import FraudReport, Role, User
from app.services.issuer import register_company
from fastapi.testclient import TestClient


def test_admin_endpoints_and_role_boundaries() -> None:
    rate_limiter._events.clear()
    unique = uuid4().hex[:10]
    password = "-".join(("admin", "pass", "123", "xyz"))
    admin_email = f"sysadmin-{unique}@example.test"
    cand_email = f"cand-adm-{unique}@example.test"

    with TestClient(app) as client:
        cand = client.post("/auth/register", json={"email": cand_email, "password": password, "role": "CANDIDATE"})
        assert cand.status_code == 201
        cand_id = cand.json()["id"]

        with SessionLocal() as session:
            company = register_company(session, f"AdminCo {unique}", f"adm-{unique}.example.test", get_settings())
            session.add(User(email=admin_email, password_hash=hash_password(password), role=Role.SYSTEM_ADMIN))
            session.commit()
            company_id = company.id

        cand_token = client.post("/auth/login", json={"email": cand_email, "password": password}).json()["access_token"]
        admin_token = client.post("/auth/login", json={"email": admin_email, "password": password}).json()["access_token"]
        cand_headers = {"Authorization": f"Bearer {cand_token}"}
        admin_headers = {"Authorization": f"Bearer {admin_token}"}

        # Candidate blocked from all admin endpoints
        assert client.get("/admin/users", headers=cand_headers).status_code == 403
        assert client.get("/admin/companies", headers=cand_headers).status_code == 403
        assert (
            client.post(
                f"/admin/users/{cand_id}/role",
                headers=cand_headers,
                json={"role": "MODERATOR"},
            ).status_code
            == 403
        )

        # Admin lists users and companies
        users = client.get("/admin/users", headers=admin_headers)
        assert users.status_code == 200
        assert any(u["id"] == cand_id for u in users.json()["items"])

        companies = client.get("/admin/companies", headers=admin_headers)
        assert companies.status_code == 200
        assert any(c["id"] == company_id for c in companies.json()["items"])

        # Admin promotes user to VERIFIER and revokes company key
        promoted = client.post(
            f"/admin/users/{cand_id}/role",
            headers=admin_headers,
            json={"role": "VERIFIER"},
        )
        assert promoted.status_code == 200
        assert promoted.json()["role"] == "VERIFIER"

        revoked = client.post(f"/admin/companies/{company_id}/revoke-key", headers=admin_headers)
        assert revoked.status_code == 200
        assert revoked.json()["status"] == "key_revoked"


def test_user_reports_list_and_blacklist_appeal() -> None:
    rate_limiter._events.clear()
    unique = uuid4().hex[:10]
    password = "-".join(("appeal", "pass", "123", "xyz"))
    r1_email = f"rep1-{unique}@example.test"
    r2_email = f"rep2-{unique}@example.test"
    mod_email = f"mod-app-{unique}@example.test"
    identifier = f"appeal-target-{unique}@example.test"

    with TestClient(app) as client:
        for email in (r1_email, r2_email):
            assert client.post("/auth/register", json={"email": email, "password": password, "role": "CANDIDATE"}).status_code == 201
        with SessionLocal() as session:
            session.add(User(email=mod_email, password_hash=hash_password(password), role=Role.MODERATOR))
            session.commit()

        h1 = {"Authorization": f"Bearer {client.post('/auth/login', json={'email': r1_email, 'password': password}).json()['access_token']}"}
        h2 = {"Authorization": f"Bearer {client.post('/auth/login', json={'email': r2_email, 'password': password}).json()['access_token']}"}
        hm = {"Authorization": f"Bearer {client.post('/auth/login', json={'email': mod_email, 'password': password}).json()['access_token']}"}

        payload = {
            "category": "impersonation",
            "description": "Fake offer sent from lookalike domain.",
            "identifier": identifier,
            "evidence": "Email header and PDF hash",
        }
        rep1 = client.post("/reports", headers=h1, json=payload)
        rep2 = client.post("/reports", headers=h2, json=payload)
        assert rep1.status_code == 201
        assert rep2.status_code == 201
        report_id = rep1.json()["id"]

        # Reporter can list their own reports
        my_reports = client.get("/reports", headers=h1)
        assert my_reports.status_code == 200
        assert any(r["id"] == report_id for r in my_reports.json()["items"])

        # Advance report to BLACKLISTED
        for target, verified in (("UNDER_REVIEW", False), ("NOTICE_SENT", True), ("CONFIRMED", False)):
            res = client.post(
                f"/moderation/reports/{report_id}/transition",
                headers=hm,
                json={"target": target, "rationale": f"Verified step {target} with recorded evidence.", "evidence_verified": verified},
            )
            assert res.status_code == 200

        with SessionLocal() as session:
            report = session.get(FraudReport, report_id)
            assert report is not None
            report.notice_sent_at = datetime.now(UTC) - timedelta(days=8)
            session.commit()

        bl = client.post(
            f"/moderation/reports/{report_id}/transition",
            headers=hm,
            json={"target": "BLACKLISTED", "rationale": "Notice window elapsed and corroboration confirmed.", "evidence_verified": False},
        )
        assert bl.status_code == 200

        # Appeal the blacklisted decision
        appealed = client.post(
            f"/reports/{report_id}/appeal",
            headers=h1,
            json={"rationale": "Submitting additional context and domain ownership proof for appeal review."},
        )
        assert appealed.status_code == 200
        assert appealed.json()["status"] == "APPEALED"
