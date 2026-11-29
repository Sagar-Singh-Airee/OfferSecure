"""HTTP acceptance coverage for company-scoped issuance and public status checks."""

from uuid import uuid4

from app.core.config import get_settings
from app.core.database import SessionLocal
from app.core.security import hash_password
from app.main import app
from app.models.entities import Role, User
from app.services.issuer import register_company
from fastapi.testclient import TestClient


def test_hr_can_issue_publicly_verify_and_revoke_a_signed_offer() -> None:
    unique = uuid4().hex
    password = "-".join(("issuer", "demo", "password", "123"))
    candidate_email = f"candidate-{unique}@example.test"
    hr_email = f"hr-{unique}@example.test"
    with TestClient(app) as client:
        candidate = client.post("/auth/register", json={"email": candidate_email, "password": password, "role": "CANDIDATE"})
        assert candidate.status_code == 201
        with SessionLocal() as session:
            company = register_company(session, f"Example {unique}", f"{unique}.example.test", get_settings())
            session.add(User(email=hr_email, password_hash=hash_password(password), role=Role.HR_ADMIN, company_id=company.id))
            session.commit()
        signed_in = client.post("/auth/login", json={"email": hr_email, "password": password})
        assert signed_in.status_code == 200
        headers = {"Authorization": f"Bearer {signed_in.json()['access_token']}"}
        issued = client.post(
            "/issuer/offers",
            headers=headers,
            json={"candidate_user_id": candidate.json()["id"], "base_minor": 180000000, "currency": "INR", "title": "Software Engineer"},
        )
        assert issued.status_code == 201
        verify_path = issued.json()["verify_path"]
        listed = client.get("/issuer/offers", headers=headers)
        assert listed.status_code == 200
        assert len(listed.json()["items"]) == 1
        assert listed.json()["items"][0]["verify_path"] == verify_path
        public_status = client.get(verify_path)
        assert public_status.json() == {
            "status": "ACTIVE",
            "company": f"Example {unique}",
            "issue_date": public_status.json()["issue_date"],
            "identity": "Candidate identity hidden",
        }
        revoked = client.post(f"/issuer/offers/{issued.json()['id']}/revoke", headers=headers)
        assert revoked.status_code == 200
        assert client.get(verify_path).json()["status"] == "REVOKED"
