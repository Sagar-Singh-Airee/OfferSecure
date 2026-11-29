"""Postgres-compatible SQLAlchemy persistence entities."""

from __future__ import annotations

import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import (
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


def uuid_str() -> str:
    """Generate non-sequential public identifiers."""
    return str(uuid.uuid4())


class Role(StrEnum):
    CANDIDATE = "CANDIDATE"
    HR_ADMIN = "HR_ADMIN"
    VERIFIER = "VERIFIER"
    MODERATOR = "MODERATOR"
    SYSTEM_ADMIN = "SYSTEM_ADMIN"


class OfferState(StrEnum):
    UPLOADED = "UPLOADED"
    PARSED = "PARSED"
    VERIFIED = "VERIFIED"
    FLAGGED = "FLAGGED"
    FAILED = "FAILED"
    REVOKED = "REVOKED"


class TrustLevel(StrEnum):
    GREEN = "GREEN"
    YELLOW = "YELLOW"
    RED = "RED"


class ConsentState(StrEnum):
    ACTIVE = "ACTIVE"
    REVOKED = "REVOKED"
    EXPIRED = "EXPIRED"


class BlacklistState(StrEnum):
    REPORTED = "REPORTED"
    UNDER_REVIEW = "UNDER_REVIEW"
    NOTICE_SENT = "NOTICE_SENT"
    CONFIRMED = "CONFIRMED"
    DISMISSED = "DISMISSED"
    BLACKLISTED = "BLACKLISTED"
    APPEALED = "APPEALED"
    UPHELD = "UPHELD"
    REMOVED = "REMOVED"


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid_str)
    email: Mapped[str] = mapped_column(String(254), unique=True, index=True)
    firebase_uid: Mapped[str | None] = mapped_column(String(128), unique=True, nullable=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[Role] = mapped_column(Enum(Role), default=Role.CANDIDATE)
    company_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    failed_logins: Mapped[int] = mapped_column(Integer, default=0)
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class RefreshSession(Base):
    __tablename__ = "refresh_sessions"
    __table_args__ = (Index("ix_refresh_token_hash", "token_hash", unique=True),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid_str)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Company(Base):
    __tablename__ = "companies"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid_str)
    name: Mapped[str] = mapped_column(String(160), unique=True)
    domain: Mapped[str] = mapped_column(String(253), unique=True, index=True)
    public_key: Mapped[bytes] = mapped_column(LargeBinary)
    encrypted_private_key: Mapped[bytes] = mapped_column(LargeBinary)
    key_revoked: Mapped[bool] = mapped_column(default=False)
    domain_verified: Mapped[bool] = mapped_column(default=False)
    dns_verification_token: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Offer(Base):
    __tablename__ = "offers"
    __table_args__ = (
        Index("ix_offer_owner_created", "owner_id", "created_at"),
        Index("ix_offer_simhash_band", "simhash_band"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid_str)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    company_id: Mapped[str | None] = mapped_column(ForeignKey("companies.id"), nullable=True, index=True)
    public_id: Mapped[str | None] = mapped_column(String(64), unique=True, index=True, nullable=True)
    filename: Mapped[str] = mapped_column(String(128))
    encrypted_blob: Mapped[bytes] = mapped_column(LargeBinary)
    fingerprint: Mapped[str] = mapped_column(String(64), index=True)
    simhash: Mapped[int] = mapped_column(Integer)
    simhash_band: Mapped[str] = mapped_column(String(64), index=True)
    state: Mapped[OfferState] = mapped_column(Enum(OfferState), default=OfferState.UPLOADED)
    trust_level: Mapped[TrustLevel | None] = mapped_column(Enum(TrustLevel), nullable=True)
    risk_score: Mapped[int | None] = mapped_column(Integer, nullable=True)
    parsed_json: Mapped[str] = mapped_column(Text, default="{}")
    assessment_json: Mapped[str] = mapped_column(Text, default="{}")
    issuer_signature: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    issued_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class OfferLshBand(Base):
    """One indexed SimHash band per offer for bounded near-duplicate retrieval."""

    __tablename__ = "offer_lsh_bands"
    __table_args__ = (Index("ix_offer_lsh_bands_band", "band"),)
    offer_id: Mapped[str] = mapped_column(ForeignKey("offers.id"), primary_key=True)
    band: Mapped[str] = mapped_column(String(16), primary_key=True)


class Consent(Base):
    __tablename__ = "consents"
    __table_args__ = (Index("ix_consent_token_hash", "token_hash", unique=True),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid_str)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    offer_id: Mapped[str] = mapped_column(ForeignKey("offers.id"), index=True)
    recipient: Mapped[str] = mapped_column(String(254))
    fields_json: Mapped[str] = mapped_column(Text)
    encrypted_values: Mapped[bytes] = mapped_column(LargeBinary)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    state: Mapped[ConsentState] = mapped_column(Enum(ConsentState), default=ConsentState.ACTIVE)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    view_count: Mapped[int] = mapped_column(Integer, default=0)
    view_cap: Mapped[int] = mapped_column(Integer, default=10)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class FraudReport(Base):
    __tablename__ = "fraud_reports"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid_str)
    reporter_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    offer_id: Mapped[str | None] = mapped_column(ForeignKey("offers.id"), nullable=True, index=True)
    category: Mapped[str] = mapped_column(String(64))
    # Legacy column remains non-null for compatibility; new narratives are never
    # stored there in plaintext.  The encrypted column is the source of truth.
    description: Mapped[str] = mapped_column(Text)
    encrypted_description: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    encrypted_evidence: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    evidence_hash: Mapped[str] = mapped_column(String(64))
    status: Mapped[BlacklistState] = mapped_column(Enum(BlacklistState), default=BlacklistState.REPORTED)
    identifier_hash: Mapped[str] = mapped_column(String(64), index=True)
    evidence_verified: Mapped[bool] = mapped_column(default=False)
    notice_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    moderator_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    moderator_rationale: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AuditEvent(Base):
    __tablename__ = "audit_events"
    __table_args__ = (UniqueConstraint("row_hash", name="uq_audit_row_hash"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    actor_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    event_type: Mapped[str] = mapped_column(String(64))
    payload_json: Mapped[str] = mapped_column(Text)
    prev_hash: Mapped[str] = mapped_column(String(64), default="0" * 64)
    row_hash: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
