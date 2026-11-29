"""Tests for issuer-signed PDF and QR verification artifact endpoints."""

from uuid import uuid4

from app.core.config import get_settings
from app.core.database import SessionLocal
from app.core.security import hash_password
from app.main import app, rate_limiter
from app.models.entities import Role, User
from app.services.issuer import register_company
from fastapi.testclient import TestClient


def test_issuer_offer_pdf_and_qr_generation() -> None:
    rate_limiter._events.clear()
    unique = uuid4().hex[:10]
    password = "-".join(("artifact", "pass", "123", "xyz"))
    cand_email = f"cand-art-{unique}@example.test"
    other_email = f"other-art-{unique}@example.test"
    hr_email = f"hr-art-{unique}@example.test"

    with TestClient(app) as client:
        cand = client.post("/auth/register", json={"email": cand_email, "password": password, "role": "CANDIDATE"})
        other = client.post("/auth/register", json={"email": other_email, "password": password, "role": "CANDIDATE"})
        assert cand.status_code == 201
        assert other.status_code == 201

        with SessionLocal() as session:
            company = register_company(session, f"Artifact {unique}", f"art-{unique}.example.test", get_settings())
            session.add(User(email=hr_email, password_hash=hash_password(password), role=Role.HR_ADMIN, company_id=company.id))
            session.commit()

        hr_token = client.post("/auth/login", json={"email": hr_email, "password": password}).json()["access_token"]
        cand_token = client.post("/auth/login", json={"email": cand_email, "password": password}).json()["access_token"]
        other_token = client.post("/auth/login", json={"email": other_email, "password": password}).json()["access_token"]

        issued = client.post(
            "/issuer/offers",
            headers={"Authorization": f"Bearer {hr_token}"},
            json={"candidate_user_id": cand.json()["id"], "base_minor": 240000000, "currency": "INR", "title": "Staff Engineer"},
        )
        assert issued.status_code == 201
        offer_id = issued.json()["id"]

        # HR can download PDF and QR
        pdf_resp = client.get(f"/issuer/offers/{offer_id}/pdf", headers={"Authorization": f"Bearer {hr_token}"})
        assert pdf_resp.status_code == 200
        assert pdf_resp.headers["content-type"].startswith("application/pdf")
        assert pdf_resp.content.startswith(b"%PDF-1.4")

        qr_resp = client.get(f"/issuer/offers/{offer_id}/qr", headers={"Authorization": f"Bearer {hr_token}"})
        assert qr_resp.status_code == 200
        assert qr_resp.headers["content-type"].startswith("image/svg+xml")
        assert "<svg" in qr_resp.text

        # Candidate owner can download their own offer's PDF and QR
        cand_pdf = client.get(f"/issuer/offers/{offer_id}/pdf", headers={"Authorization": f"Bearer {cand_token}"})
        assert cand_pdf.status_code == 200

        # Unrelated candidate is denied
        other_pdf = client.get(f"/issuer/offers/{offer_id}/pdf", headers={"Authorization": f"Bearer {other_token}"})
        assert other_pdf.status_code in {403, 404}
        other_qr = client.get(f"/issuer/offers/{offer_id}/qr", headers={"Authorization": f"Bearer {other_token}"})
        assert other_qr.status_code in {403, 404}
