from app.main import app
from fastapi.testclient import TestClient


def test_authentication_is_required_for_offers() -> None:
    with TestClient(app) as client:
        response = client.get("/offers/not-an-offer")
    assert response.status_code == 401
    assert response.headers["content-type"].startswith("application/problem+json")


def test_security_headers_are_set() -> None:
    with TestClient(app) as client:
        response = client.get("/openapi.json")
    assert "default-src 'self'" in response.headers["content-security-policy"]
    assert response.headers["x-content-type-options"] == "nosniff"
