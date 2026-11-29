"""HTTP acceptance coverage for the restricted, evidence-backed R3 workflow."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

from app.core.database import SessionLocal
from app.core.security import hash_password
from app.main import app
from app.models.entities import FraudReport, Role, User
from fastapi.testclient import TestClient


def _token(client: TestClient, email: str, password: str) -> str:
    response = client.post("/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200
    return response.json()["access_token"]


def test_restricted_blacklist_requires_moderated_http_lifecycle() -> None:
    """Two reporters, evidence review, notice, and elapsed time precede restricted lookup."""
    unique = uuid4().hex
    password = "-".join(("safe", "demo", "password", "123"))
    first_email = f"first-{unique}@example.test"
    second_email = f"second-{unique}@example.test"
    moderator_email = f"moderator-{unique}@example.test"
    identifier = f"scam-{unique}@example.test"

    with TestClient(app) as client:
        for email in (first_email, second_email):
            registered = client.post("/auth/register", json={"email": email, "password": password, "role": "CANDIDATE"})
            assert registered.status_code == 201
        with SessionLocal() as session:
            session.add(User(email=moderator_email, password_hash=hash_password(password), role=Role.MODERATOR))
            session.commit()

        first_headers = {"Authorization": f"Bearer {_token(client, first_email, password)}"}
        second_headers = {"Authorization": f"Bearer {_token(client, second_email, password)}"}
        payload = {
            "category": "payment scam",
            "description": "The recruiter requested a deposit before an interview.",
            "identifier": identifier,
            "evidence": "Screenshot and payment request reference",
        }
        first_report = client.post("/reports", headers=first_headers, json=payload)
        second_report = client.post("/reports", headers=second_headers, json=payload)
        assert first_report.status_code == 201
        assert second_report.status_code == 201
        report_id = first_report.json()["id"]

        moderator_headers = {"Authorization": f"Bearer {_token(client, moderator_email, password)}"}
        queue = client.get("/moderation/reports?limit=200", headers=moderator_headers)
        assert queue.status_code == 200
        assert any(item["id"] == report_id and "description" not in item for item in queue.json()["items"])
        detail = client.get(f"/moderation/reports/{report_id}", headers=moderator_headers)
        assert detail.status_code == 200
        assert detail.headers["cache-control"] == "no-store"
        assert detail.json()["narrative"] == payload["description"]
        assert detail.json()["evidence"] == payload["evidence"]
        for target, evidence_verified in (("UNDER_REVIEW", False), ("NOTICE_SENT", True), ("CONFIRMED", False)):
            moved = client.post(
                f"/moderation/reports/{report_id}/transition",
                headers=moderator_headers,
                json={"target": target, "rationale": f"Moderator reviewed lifecycle step {target} with recorded evidence.", "evidence_verified": evidence_verified},
            )
            assert moved.status_code == 200

        blocked = client.post(
            f"/moderation/reports/{report_id}/transition",
            headers=moderator_headers,
            json={"target": "BLACKLISTED", "rationale": "The notice period is not complete yet.", "evidence_verified": False},
        )
        assert blocked.status_code == 409
        with SessionLocal() as session:
            report = session.get(FraudReport, report_id)
            assert report is not None
            report.notice_sent_at = datetime.now(UTC) - timedelta(days=8)
            session.commit()
        completed = client.post(
            f"/moderation/reports/{report_id}/transition",
            headers=moderator_headers,
            json={"target": "BLACKLISTED", "rationale": "Evidence, corroboration, independent review, and notice are complete.", "evidence_verified": False},
        )
        assert completed.status_code == 200

        candidate_view = client.get(f"/blacklist?identifier={identifier}", headers=first_headers)
        moderator_view = client.get(f"/blacklist?identifier={identifier}", headers=moderator_headers)
    assert candidate_view.json() == {"caution": True, "message": "This sender has confirmed fraud reports."}
    assert moderator_view.json()["matches"][0]["status"] == "BLACKLISTED"
    assert "evidence" not in str(moderator_view.json())
