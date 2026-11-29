"""Environment-only application configuration."""

from __future__ import annotations

import os
from base64 import urlsafe_b64decode
from functools import lru_cache
from urllib.parse import urlparse

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_DEMO_JWT_SECRET = "demo-only-secret-change-me-before-production"  # noqa: S105 - explicit startup sentinel, never a production secret
_DEMO_MASTER_KEY = "ZGVtby1vbmx5LTMyLWJ5dGUtbWFzdGVyLWtleS0xMjM="


class Settings(BaseSettings):
    """Validated runtime configuration; secrets are never logged."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    env: str = "demo"
    database_url: str = "sqlite:///./offersecure.db"
    jwt_secret: str = Field(min_length=32, default=_DEMO_JWT_SECRET)
    master_key: str = _DEMO_MASTER_KEY
    # A comma-separated scalar works naturally in a .env file and avoids the
    # surprising JSON-array syntax required by pydantic-settings for tuples.
    cors_origins: str = "http://localhost:5173"
    access_token_minutes: int = Field(default=15, ge=1, le=60)
    upload_max_bytes: int = Field(default=5 * 1024 * 1024, ge=1)
    public_verify_per_minute: int = Field(default=30, ge=1)
    simhash_distance_threshold: int = Field(default=3, ge=0, le=16)
    refresh_token_days: int = Field(default=7, ge=1, le=30)
    cookie_secure: bool = True
    google_cloud_project: str | None = None
    google_cloud_location: str = "us-central1"
    google_cloud_storage_bucket: str | None = None
    google_cloud_kms_key_name: str | None = None
    vertex_ai_model: str = "gemini-2.5-flash"
    ai_explanations_enabled: bool = False
    firebase_auth_enabled: bool = False
    firebase_project_id: str | None = None
    blacklist_notice_days: int = Field(default=7, ge=1, le=30)
    auth_rate_limit_per_minute: int = Field(default=10, ge=1, le=100)
    sensitive_rate_limit_per_minute: int = Field(default=30, ge=1, le=300)

    @model_validator(mode="after")
    def adapt_serverless_sqlite(self) -> Settings:
        """Use /tmp for SQLite when running in a read-only serverless container (e.g. Vercel)."""
        if os.getenv("VERCEL") and self.database_url == "sqlite:///./offersecure.db":
            self.database_url = "sqlite:////tmp/offersecure.db"
        return self

    @field_validator("cors_origins")
    @classmethod
    def validate_cors_origins(cls, value: str) -> str:
        """Require explicit http(s) origins; credentials must never use a wildcard."""
        origins = [origin.strip().rstrip("/") for origin in value.split(",") if origin.strip()]
        if not origins or "*" in origins:
            raise ValueError("CORS_ORIGINS must contain explicit http(s) origins, never '*'.")
        if any(urlparse(origin).scheme not in {"http", "https"} or not urlparse(origin).netloc for origin in origins):
            raise ValueError("Each CORS origin must be an absolute http(s) origin.")
        return ",".join(origins)

    @property
    def cors_origin_list(self) -> tuple[str, ...]:
        """Return validated origins in the form FastAPI's middleware expects."""
        return tuple(self.cors_origins.split(","))

    @field_validator("master_key")
    @classmethod
    def validate_master_key(cls, value: str) -> str:
        """Require an AES-256-sized encoded master key in non-demo environments."""
        try:
            decoded = urlsafe_b64decode(value + "=" * (-len(value) % 4))
        except ValueError as exc:
            raise ValueError("MASTER_KEY must be base64") from exc
        if len(decoded) < 32:
            raise ValueError("MASTER_KEY must decode to at least 32 bytes")
        return value

    def master_key_bytes(self) -> bytes:
        """Return exactly 32 bytes for AES-256 key derivation."""
        return urlsafe_b64decode(self.master_key + "=" * (-len(self.master_key) % 4))[:32]

    def assert_production_safety(self) -> None:
        """Reject deployment defaults that would make a production service unsafe."""
        if self.env.lower() != "production":
            return
        issues: list[str] = []
        if self.database_url.startswith("sqlite"):
            issues.append("DATABASE_URL must use durable PostgreSQL")
        if self.jwt_secret == _DEMO_JWT_SECRET:
            issues.append("JWT_SECRET must be replaced")
        if self.master_key == _DEMO_MASTER_KEY:
            issues.append("MASTER_KEY must be replaced")
        if not self.cookie_secure:
            issues.append("COOKIE_SECURE must be true")
        if any(urlparse(origin).scheme != "https" for origin in self.cors_origin_list):
            issues.append("CORS_ORIGINS must use HTTPS origins")
        if issues:
            raise ValueError("Unsafe production configuration: " + "; ".join(issues))


@lru_cache
def get_settings() -> Settings:
    """Return process-wide validated settings."""
    return Settings()
