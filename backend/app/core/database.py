"""SQLAlchemy session lifecycle."""

from __future__ import annotations

from collections.abc import Generator

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import get_settings


class Base(DeclarativeBase):
    """Base class for persistent models."""


def _connect_args(database_url: str) -> dict[str, bool]:
    return {"check_same_thread": False} if database_url.startswith("sqlite") else {}


engine = create_engine(get_settings().database_url, connect_args=_connect_args(get_settings().database_url))
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def upgrade_demo_sqlite_schema() -> None:
    """Additive compatibility upgrade for a local demo SQLite file.

    Production uses reviewed Alembic migrations; this narrow helper avoids silently
    breaking a developer's existing demo database after a model expansion.
    """
    if not engine.url.drivername.startswith("sqlite") or "offers" not in inspect(engine).get_table_names():
        return
    columns = {column["name"] for column in inspect(engine).get_columns("offers")}
    additions = {
        "company_id": "VARCHAR(36)",
        "public_id": "VARCHAR(64)",
        "assessment_json": "TEXT NOT NULL DEFAULT '{}'",
        "issuer_signature": "BLOB",
        "issued_at": "DATETIME",
        "revoked_at": "DATETIME",
    }
    with engine.begin() as connection:
        for name, definition in additions.items():
            if name not in columns:
                connection.execute(text(f"ALTER TABLE offers ADD COLUMN {name} {definition}"))
    user_columns = {column["name"] for column in inspect(engine).get_columns("users")}
    if "firebase_uid" not in user_columns:
        with engine.begin() as connection:
            connection.execute(text("ALTER TABLE users ADD COLUMN firebase_uid VARCHAR(128)"))
    with engine.begin() as connection:
        connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_firebase_uid ON users (firebase_uid)"))
    report_columns = {column["name"] for column in inspect(engine).get_columns("fraud_reports")}
    report_additions = {
        "evidence_verified": "BOOLEAN NOT NULL DEFAULT 0",
        "encrypted_description": "BLOB",
        "encrypted_evidence": "BLOB",
        "notice_sent_at": "DATETIME",
        "moderator_id": "VARCHAR(36)",
    }
    with engine.begin() as connection:
        for name, definition in report_additions.items():
            if name not in report_columns:
                connection.execute(text(f"ALTER TABLE fraud_reports ADD COLUMN {name} {definition}"))
    if "companies" in inspect(engine).get_table_names():
        company_columns = {column["name"] for column in inspect(engine).get_columns("companies")}
        if "dns_verification_token" not in company_columns:
            with engine.begin() as connection:
                connection.execute(text("ALTER TABLE companies ADD COLUMN dns_verification_token VARCHAR(64)"))


def get_session() -> Generator[Session, None, None]:
    """Provide a request-scoped database transaction."""
    session = SessionLocal()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()
