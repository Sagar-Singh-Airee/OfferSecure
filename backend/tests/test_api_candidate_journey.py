from datetime import UTC, datetime, timedelta

from app.main import app
from fastapi.testclient import TestClient


def test_candidate_can_upload_assess_share_and_revoke() -> None:
    """The responsive candidate UI's core API path is exercised as a complete journey."""
    password = "-".join(("secure", "candidate", "password", "one"))
    email = f"journey-{datetime.now(UTC).timestamp()}@example.test"
    with TestClient(app) as client:
        registered = client.post("/auth/register", json={"email": email, "password": password, "role": "CANDIDATE"})
        signed_in = client.post("/auth/login", json={"email": email, "password": password})
        token = signed_in.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}
        uploaded = client.post(
            "/offers",
            headers=headers,
            files={"file": ("offer.pdf", b"%PDF-1.7\nSalary INR 15 LPA\nhr@acme.com", "application/pdf")},
        )
        offer_id = uploaded.json()["id"]
        assessment = client.post(f"/offers/{offer_id}/verify", headers=headers)
        shared = client.post(
            "/shares",
            headers=headers,
            json={
                "offer_id": offer_id,
                "recipient": "recruiter@example.test",
                "fields": [{"name": "base", "mode": "RANGE"}, {"name": "currency", "mode": "EXACT"}],
                "expires_at": (datetime.now(UTC) + timedelta(days=7)).isoformat(),
                "view_cap": 2,
            },
        )
        token_value = shared.json()["share_token"]
        viewed = client.get(f"/shares/{token_value}")
        revoked = client.delete(f"/shares/{shared.json()['id']}", headers=headers)
        unavailable = client.get(f"/shares/{token_value}")
    assert registered.status_code == 201
    assert signed_in.status_code == 200
    assert assessment.json()["trust_level"] == "YELLOW"
    assert set(viewed.json()["fields"]) == {"base", "currency"}
    assert revoked.status_code == 204
    assert unavailable.status_code == 410
