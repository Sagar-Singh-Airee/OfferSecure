
"""Authentication and central deny-by-default role policy."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime, timedelta

from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.firebase import FirebaseIdentity
from app.core.config import Settings, get_settings
from app.core.database import get_session
from app.core.errors import DomainError, Forbidden
from app.core.security import (
    decode_access_token,
    hash_password,
    issue_access_token,
    random_token,
    token_hash,
    verify_password,
)
from app.models.entities import RefreshSession, Role, User
from app.models.schemas import LoginRequest, RegisterRequest
from app.services.audit import append_audit


# Register Bearer authentication in OpenAPI so Swagger displays Authorize.
bearer_scheme = HTTPBearer(auto_error=False)


def _utc(value: datetime) -> datetime:
    """Normalize SQLite's timezone-naive development values to UTC for safe comparison."""
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def register(session: Session, request: RegisterRequest) -> User:
    """Register an account, limiting privileged roles to seeded/admin provisioning."""
    if request.role not in {Role.CANDIDATE, Role.VERIFIER}:
        raise DomainError(
            403,
            "Registration restricted",
            "This role must be provisioned by an administrator.",
        )

    if session.scalar(select(User).where(User.email == str(request.email).lower())):
        raise DomainError(
            409,
            "Registration failed",
            "An account could not be created with those details.",
        )

    user = User(
        email=str(request.email).lower(),
        password_hash=hash_password(request.password),
        role=request.role,
    )
    session.add(user)
    session.flush()
    append_audit(session, user.id, "account.registered", {"user_id_hash": user.id})
    return user


def login(session: Session, request: LoginRequest, settings: Settings) -> tuple[str, str]:
    """Authenticate with generic failure and progressive lockout after five failures."""
    user = session.scalar(select(User).where(User.email == str(request.email).lower()))
    now = datetime.now(UTC)

    if (
        not user
        or (user.locked_until and user.locked_until > now)
        or not verify_password(user.password_hash, request.password)
    ):
        if user:
            user.failed_logins += 1
            if user.failed_logins >= 5:
                user.locked_until = now + timedelta(
                    minutes=min(30, 2 ** (user.failed_logins - 5))
                )
        raise DomainError(401, "Authentication failed", "Invalid email or password.")

    user.failed_logins = 0
    user.locked_until = None
    append_audit(session, user.id, "auth.login", {"user_id_hash": user.id})
    return create_session(session, user, settings)


def create_session(session: Session, user: User, settings: Settings) -> tuple[str, str]:
    """Create an OfferSecure access/refresh pair for any independently verified identity."""
    now = datetime.now(UTC)
    refresh_token = random_token()

    session.add(
        RefreshSession(
            user_id=user.id,
            token_hash=token_hash(refresh_token),
            expires_at=now + timedelta(days=settings.refresh_token_days),
        )
    )

    return issue_access_token(user.id, user.role.value, settings), refresh_token


def login_firebase(
    session: Session,
    identity: FirebaseIdentity,
    settings: Settings,
) -> tuple[str, str]:
    """Map a verified Firebase identity to a candidate account and create a local session."""
    user = session.scalar(
        select(User).where(User.firebase_uid == identity.uid)
    )

    if not user:
        user = session.scalar(
            select(User).where(User.email == identity.email)
        )

        if user and user.firebase_uid and user.firebase_uid != identity.uid:
            raise DomainError(
                409,
                "Account conflict",
                "This email is already linked to another sign-in method.",
            )

    if not user:
        user = User(
            email=identity.email,
            firebase_uid=identity.uid,
            password_hash=hash_password(random_token()),
            role=Role.CANDIDATE,
        )
        session.add(user)
        session.flush()
        append_audit(
            session,
            user.id,
            "account.firebase_registered",
            {"user_id_hash": user.id},
        )
    elif not user.firebase_uid:
        user.firebase_uid = identity.uid

    append_audit(session, user.id, "auth.firebase_login", {"user_id_hash": user.id})
    return create_session(session, user, settings)


def rotate_refresh(
    session: Session,
    refresh_token: str,
    settings: Settings,
) -> tuple[str, str]:
    """Rotate one opaque refresh capability; replayed/revoked tokens cannot be reused."""
    record = session.scalar(
        select(RefreshSession).where(
            RefreshSession.token_hash == token_hash(refresh_token)
        )
    )
    now = datetime.now(UTC)

    if not record or record.revoked_at or _utc(record.expires_at) <= now:
        raise DomainError(
            401,
            "Authentication required",
            "Your session has expired. Sign in again.",
        )

    user = session.get(User, record.user_id)

    if not user:
        raise DomainError(
            401,
            "Authentication required",
            "Your session has expired. Sign in again.",
        )

    record.revoked_at = now
    new_token = random_token()

    session.add(
        RefreshSession(
            user_id=user.id,
            token_hash=token_hash(new_token),
            expires_at=now + timedelta(days=settings.refresh_token_days),
        )
    )

    append_audit(session, user.id, "auth.refreshed", {"user_id_hash": user.id})
    return issue_access_token(user.id, user.role.value, settings), new_token


def revoke_refresh(session: Session, refresh_token: str | None) -> None:
    """Revoke a refresh token if it exists without disclosing whether it was valid."""
    if not refresh_token:
        return

    record = session.scalar(
        select(RefreshSession).where(
            RefreshSession.token_hash == token_hash(refresh_token)
        )
    )

    if record and not record.revoked_at:
        record.revoked_at = datetime.now(UTC)


def current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    session: Session = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> User:
    """Resolve a valid bearer token to an active user, without trusting JWT role alone."""
    if not credentials or credentials.scheme.lower() != "bearer":
        raise DomainError(
            401,
            "Authentication required",
            "A valid access token is required.",
        )

    try:
        claims = decode_access_token(credentials.credentials, settings)
    except Exception as exc:
        raise DomainError(
            401,
            "Authentication required",
            "A valid access token is required.",
        ) from exc

    user = session.get(User, claims["sub"])

    if not user:
        raise DomainError(
            401,
            "Authentication required",
            "A valid access token is required.",
        )

    return user


def require_roles(*roles: Role) -> Callable[..., User]:
    """Create a FastAPI dependency implementing central explicit allow-lists."""

    def policy(user: User = Depends(current_user)) -> User:
        if user.role not in roles:
            raise Forbidden()
        return user

    return policy
