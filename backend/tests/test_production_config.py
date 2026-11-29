import base64

import pytest
from app.core.config import Settings


def test_cors_accepts_comma_separated_env_origins(monkeypatch: pytest.MonkeyPatch) -> None:
    """The documented .env format produces exact CORS origins, not JSON parsing errors."""
    monkeypatch.setenv("CORS_ORIGINS", "http://localhost:5173, http://localhost:4173")
    settings = Settings(_env_file=None)
    assert settings.cors_origin_list == ("http://localhost:5173", "http://localhost:4173")


def test_wildcard_cors_is_rejected_when_credentials_are_enabled() -> None:
    with pytest.raises(ValueError, match=r"never '\*'"):
        Settings(cors_origins="*")


def test_production_rejects_demo_secrets_and_sqlite() -> None:
    with pytest.raises(ValueError, match="Unsafe production configuration"):
        Settings(env="production").assert_production_safety()


def test_production_accepts_explicit_durable_secure_configuration() -> None:
    settings = Settings(
        env="production",
        database_url="postgresql+psycopg://user:password@db.example.test/offersecure",
        jwt_secret="x" * 48,
        master_key=base64.urlsafe_b64encode(b"k" * 32).decode(),
        cors_origins="https://app.example.test",
        cookie_secure=True,
    )
    settings.assert_production_safety()
