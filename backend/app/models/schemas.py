"""Strict public DTOs, intentionally separate from database entities."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models.entities import BlacklistState, Role


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class RegisterRequest(StrictModel):
    email: str = Field(min_length=3, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=12, max_length=128)
    role: Role = Field(default=Role.CANDIDATE, strict=False)

    @field_validator("email", mode="before")
    @classmethod
    def normalise_email(cls, value: str) -> str:
        """Store emails lowercase to prevent duplicate accounts via case variation."""
        return value.strip().lower() if isinstance(value, str) else value


class LoginRequest(StrictModel):
    email: str = Field(min_length=3, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=1, max_length=128)


class FirebaseExchangeRequest(StrictModel):
    """One Firebase client ID token, exchanged for an OfferSecure application session."""

    id_token: str = Field(min_length=100, max_length=20_000)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"  # noqa: S105 - OAuth token type, not a credential


class FieldMode(StrEnum):
    EXACT = "EXACT"
    RANGE = "RANGE"
    HIDDEN = "HIDDEN"


class ShareField(StrictModel):
    name: str = Field(pattern="^(base|bonus|joining_bonus|equity|currency|frequency)$")
    mode: FieldMode = Field(strict=False)


class ShareRequest(StrictModel):
    offer_id: str = Field(min_length=36, max_length=36)
    recipient: str = Field(min_length=3, max_length=254)
    fields: list[ShareField] = Field(min_length=1, max_length=6)
    expires_at: datetime = Field(strict=False)
    view_cap: int = Field(default=10, ge=1, le=100)


class ReportRequest(StrictModel):
    category: str = Field(min_length=3, max_length=64)
    description: str = Field(min_length=10, max_length=2000)
    identifier: str = Field(min_length=3, max_length=254)
    offer_id: str | None = Field(default=None, min_length=36, max_length=36)
    evidence: str = Field(min_length=4, max_length=100_000)


class ModeratorTransitionRequest(StrictModel):
    target: BlacklistState = Field(strict=False)
    rationale: str = Field(min_length=10, max_length=2_000)
    evidence_verified: bool = False


class AuditVerification(BaseModel):
    valid: bool
    first_broken_id: int | None = None
    checked: int


class IssueOfferRequest(StrictModel):
    candidate_user_id: str = Field(min_length=36, max_length=36)
    base_minor: int = Field(ge=0, le=10_000_000_000)
    currency: str = Field(pattern="^(INR|USD|EUR|GBP)$")
    title: str = Field(min_length=2, max_length=120)


class CompanyOnboardRequest(StrictModel):
    name: str = Field(min_length=2, max_length=160)
    domain: str = Field(min_length=3, max_length=253, pattern=r"^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$")


class DomainVerifyRequest(StrictModel):
    simulate_demo: bool = False


class AppealRequest(StrictModel):
    rationale: str = Field(min_length=10, max_length=2000)


class AdminUserRoleRequest(StrictModel):
    role: Role = Field(strict=False)
    company_id: str | None = Field(default=None, min_length=36, max_length=36)
