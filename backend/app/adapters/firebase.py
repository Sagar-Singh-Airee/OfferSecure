"""Firebase Authentication token verification boundary.

Firebase performs identity-provider authentication. OfferSecure then issues its
own short-lived, role-aware session so authorization remains centralized here.
"""

from __future__ import annotations

from dataclasses import dataclass

from app.core.config import Settings
from app.core.errors import DomainError


@dataclass(frozen=True, slots=True)
class FirebaseIdentity:
    """Minimal verified Firebase identity permitted across the app boundary."""

    uid: str
    email: str


def verify_firebase_id_token(id_token: str, settings: Settings) -> FirebaseIdentity:
    """Verify an ID token server-side with Firebase Admin and expected project binding."""
    if not settings.firebase_auth_enabled or not settings.firebase_project_id:
        raise DomainError(503, "Firebase sign-in unavailable", "Firebase sign-in is not configured for this environment.")
    try:
        import firebase_admin  # type: ignore[import-not-found]
        from firebase_admin import auth

        if not firebase_admin._apps:
            firebase_admin.initialize_app(options={"projectId": settings.firebase_project_id})
        claims = auth.verify_id_token(id_token, check_revoked=True)
    except Exception as exc:
        raise DomainError(401, "Authentication failed", "Firebase sign-in could not be verified.") from exc
    uid = claims.get("uid")
    email = claims.get("email")
    if not isinstance(uid, str) or not isinstance(email, str):
        raise DomainError(401, "Authentication failed", "Firebase did not provide a usable email identity.")
    return FirebaseIdentity(uid=uid, email=email.lower())
