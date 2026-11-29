"""Thin HTTP endpoints: validate, authorize, delegate, and shape safe responses."""

from __future__ import annotations

import json
from dataclasses import asdict
from datetime import UTC, datetime

from fastapi import APIRouter, Cookie, Depends, File, Query, Response, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.ai import get_ai_explainer
from app.adapters.firebase import verify_firebase_id_token
from app.adapters.ocr import DemoOcr
from app.core.config import Settings, get_settings
from app.core.database import get_session
from app.models.entities import Company, Consent, Offer, RefreshSession, Role, User
from app.models.schemas import (
    AdminUserRoleRequest,
    AppealRequest,
    AuditVerification,
    CompanyOnboardRequest,
    DomainVerifyRequest,
    FirebaseExchangeRequest,
    IssueOfferRequest,
    LoginRequest,
    ModeratorTransitionRequest,
    RegisterRequest,
    ReportRequest,
    ShareRequest,
    TokenResponse,
)
from app.services.audit import verify_audit_chain
from app.services.auth import (
    current_user,
    login,
    login_firebase,
    register,
    require_roles,
    revoke_refresh,
    rotate_refresh,
)
from app.services.consent import create_share, revoke_share, view_share
from app.services.documents import create_offer, owned_offer
from app.services.fraud import (
    appeal_report,
    create_report,
    moderator_queue,
    moderator_report_detail,
    restricted_lookup,
    transition_report,
    user_reports,
)
from app.services.issuer import (
    get_company_profile,
    get_issued_offer_for_artifact,
    issue_offer,
    onboard_company,
    public_verify,
    revoke_company_key,
    revoke_issued_offer,
    verify_company_domain,
)
from app.services.verification import saved_assessment, verify_offer

router = APIRouter()


@router.get("/", include_in_schema=False)
def root_endpoint() -> dict[str, str]:
    """Return service metadata for root health checks."""
    return {"service": "OfferSecure API", "status": "ok", "docs": "/docs"}


@router.get("/health", include_in_schema=False)
def health_endpoint() -> dict[str, str]:
    """Lightweight liveness check for deployment platforms."""
    return {"status": "ok"}


def _set_refresh_cookie(response: Response, refresh_token: str, settings: Settings) -> None:
    """Set the only cookie-authenticated capability with a narrow path and secure defaults."""
    response.set_cookie(
        "refresh_token",
        refresh_token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="strict",
        max_age=settings.refresh_token_days * 86400,
        path="/auth",
    )


@router.post("/auth/register", status_code=201)
def register_endpoint(request: RegisterRequest, session: Session = Depends(get_session)) -> dict[str, str]:
    """Register candidate or verifier accounts."""
    user = register(session, request)
    return {"id": user.id, "role": user.role.value}


@router.post("/auth/login", response_model=TokenResponse)
def login_endpoint(
    request: LoginRequest,
    response: Response,
    session: Session = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> TokenResponse:
    """Issue access token and rotate-ready HTTP-only opaque refresh session."""
    access_token, refresh_token = login(session, request, settings)
    _set_refresh_cookie(response, refresh_token, settings)
    return TokenResponse(access_token=access_token)


@router.post("/auth/firebase/exchange", response_model=TokenResponse)
def firebase_exchange_endpoint(
    request: FirebaseExchangeRequest,
    response: Response,
    session: Session = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> TokenResponse:
    """Verify Firebase client identity server-side, then mint OfferSecure's scoped session."""
    identity = verify_firebase_id_token(request.id_token, settings)
    access_token, refresh_token = login_firebase(session, identity, settings)
    _set_refresh_cookie(response, refresh_token, settings)
    return TokenResponse(access_token=access_token)


@router.post("/auth/refresh", response_model=TokenResponse)
def refresh_endpoint(
    response: Response,
    refresh_token: str | None = Cookie(default=None),
    session: Session = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> TokenResponse:
    """Rotate the refresh session cookie and issue a new short-lived access token."""
    if not refresh_token:
        from app.core.errors import DomainError

        raise DomainError(401, "Authentication required", "Your session has expired. Sign in again.")
    access_token, next_refresh = rotate_refresh(session, refresh_token, settings)
    _set_refresh_cookie(response, next_refresh, settings)
    return TokenResponse(access_token=access_token)


@router.post("/auth/logout", status_code=204)
def logout_endpoint(
    response: Response,
    refresh_token: str | None = Cookie(default=None),
    session: Session = Depends(get_session),
) -> Response:
    """Revoke this device session and clear its browser cookie."""
    revoke_refresh(session, refresh_token)
    response.delete_cookie("refresh_token", path="/auth")
    response.status_code = 204
    return response


@router.get("/me")
def me_endpoint(user: User = Depends(current_user)) -> dict[str, str]:
    """Return the authenticated user's non-sensitive workspace identity."""
    return {"id": user.id, "email": user.email, "role": user.role.value}


@router.get("/me/sessions")
def list_sessions_endpoint(
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict[str, list[dict[str, object]]]:
    """List the current user's refresh sessions without exposing token digests."""
    rows = session.scalars(
        select(RefreshSession)
        .where(RefreshSession.user_id == user.id)
        .order_by(RefreshSession.created_at.desc())
    ).all()
    return {
        "items": [
            {
                "id": row.id,
                "created_at": row.created_at,
                "expires_at": row.expires_at,
                "revoked_at": row.revoked_at,
                "active": row.revoked_at is None,
            }
            for row in rows
        ]
    }


@router.delete("/me/sessions/{session_id}", status_code=204)
def revoke_session_endpoint(
    session_id: str,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> Response:
    """Revoke one refresh session owned by the current user."""
    row = session.scalar(
        select(RefreshSession).where(RefreshSession.id == session_id, RefreshSession.user_id == user.id)
    )
    if not row:
        from app.core.errors import NotFound  # noqa: PLC0415

        raise NotFound()
    if row.revoked_at is None:
        row.revoked_at = datetime.now(UTC)
    return Response(status_code=204)


@router.post("/offers", status_code=201)
async def upload_offer_endpoint(
    file: UploadFile = File(...),
    user: User = Depends(require_roles(Role.CANDIDATE, Role.HR_ADMIN)),
    session: Session = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> dict[str, object]:
    """Receive offer bytes; file names and content type are not trusted."""
    content = await file.read(settings.upload_max_bytes + 1)
    offer = create_offer(session, user, file.filename or "upload", content, DemoOcr(), settings)
    return {"id": offer.id, "state": offer.state.value, "message": "Parsed. Run risk assessment to continue."}


@router.get("/offers")
def list_offers_endpoint(
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> dict[str, object]:
    """List only the current user's offers, newest first, paginated, without document bytes."""
    offers = session.scalars(
        select(Offer).where(Offer.owner_id == user.id).order_by(Offer.created_at.desc()).limit(limit).offset(offset)
    ).all()
    return {
        "items": [
            {
                "id": item.id,
                "filename": item.filename,
                "public_id": item.public_id,
                "state": item.state.value,
                "trust_level": item.trust_level.value if item.trust_level else None,
                "risk_score": item.risk_score,
                "created_at": item.created_at,
            }
            for item in offers
        ],
        "limit": limit,
        "offset": offset,
    }


@router.get("/offers/{offer_id}")
def get_offer_endpoint(
    offer_id: str,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict[str, object]:
    """Return an offer only to its owner, with parsed information but no file bytes."""
    offer = owned_offer(session, offer_id, user)
    return {
        "id": offer.id,
        "filename": offer.filename,
        "public_id": offer.public_id,
        "state": offer.state.value,
        "trust_level": offer.trust_level.value if offer.trust_level else None,
        "risk_score": offer.risk_score,
        "created_at": offer.created_at,
        "parsed": json.loads(offer.parsed_json),
    }


@router.post("/offers/{offer_id}/verify")
def verify_offer_endpoint(
    offer_id: str,
    user: User = Depends(require_roles(Role.CANDIDATE, Role.HR_ADMIN)),
    session: Session = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> dict[str, object]:
    """Run transparent deterministic risk assessment for an owned document."""
    result = verify_offer(session, user, offer_id, settings)
    return {"label": "Risk assessment", "risk_score": result.risk_score, "trust_level": result.trust_level, "reasons": result.reasons, "limit": "Signals are assistive; a signature proves issuance, not employer intent."}


@router.get("/offers/{offer_id}/signals")
def offer_signals_endpoint(
    offer_id: str,
    user: User = Depends(require_roles(Role.CANDIDATE, Role.HR_ADMIN)),
    session: Session = Depends(get_session),
) -> dict[str, object]:
    """Return the full per-signal breakdown so the UI can render each check's name, severity, and evidence."""
    offer = owned_offer(session, offer_id, user)
    stored = json.loads(offer.assessment_json or "{}")
    if offer.trust_level is None or "signals" not in stored:
        from app.core.errors import DomainError  # noqa: PLC0415

        raise DomainError(409, "Assessment not ready", "Run /verify first to generate a risk assessment.")
    return {
        "risk_score": offer.risk_score,
        "trust_level": offer.trust_level.value if offer.trust_level else None,
        "signals": stored.get("signals", []),
        "reasons": stored.get("reasons", []),
    }


@router.post("/offers/{offer_id}/ai-explanation")
def ai_explanation_endpoint(
    offer_id: str,
    user: User = Depends(require_roles(Role.CANDIDATE, Role.HR_ADMIN)),
    session: Session = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    """Create an optional plain-language explanation from redacted persisted signals only."""
    offer = owned_offer(session, offer_id, user)
    assessment = saved_assessment(offer)
    explanation = get_ai_explainer(settings).explain(
        assessment.risk_score, assessment.trust_level, assessment.reasons
    )
    return asdict(explanation)


@router.post("/shares", status_code=201)
def create_share_endpoint(
    request: ShareRequest,
    user: User = Depends(require_roles(Role.CANDIDATE)),
    session: Session = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> dict[str, object]:
    """Create a field-scoped, expiring consent capability."""
    consent, token = create_share(session, user, request, settings)
    return {"id": consent.id, "share_token": token, "expires_at": consent.expires_at, "warning": "Share token is returned once. Store it safely."}


@router.get("/shares")
def list_shares_endpoint(
    user: User = Depends(require_roles(Role.CANDIDATE)),
    session: Session = Depends(get_session),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> dict[str, object]:
    """List a candidate's active/revoked shares without ever exposing stored values or tokens."""
    consents = session.scalars(
        select(Consent).where(Consent.owner_id == user.id).order_by(Consent.created_at.desc()).limit(limit).offset(offset)
    ).all()
    return {
        "items": [{"id": consent.id, "offer_id": consent.offer_id, "recipient": consent.recipient, "state": consent.state.value, "expires_at": consent.expires_at, "view_count": consent.view_count, "view_cap": consent.view_cap, "fields": json.loads(consent.fields_json)} for consent in consents],
        "limit": limit,
        "offset": offset,
    }


@router.get("/shares/{token}")
def view_share_endpoint(token: str, response: Response, session: Session = Depends(get_session), settings: Settings = Depends(get_settings)) -> dict[str, object]:
    """View only the allowlisted compensation fields for a live share."""
    response.headers["Cache-Control"] = "no-store"
    return {"fields": view_share(session, token, settings)}


@router.delete("/shares/{consent_id}", status_code=204)
def revoke_share_endpoint(
    consent_id: str,
    user: User = Depends(require_roles(Role.CANDIDATE)),
    session: Session = Depends(get_session),
) -> Response:
    """Immediately revoke a consent link owned by the candidate."""
    revoke_share(session, user, consent_id)
    return Response(status_code=204, headers={"Cache-Control": "no-store"})


@router.post("/reports", status_code=201)
def report_endpoint(
    request: ReportRequest,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    """File a hash-evidenced fraud report."""
    report = create_report(session, user, request, settings)
    return {"id": report.id, "status": report.status.value}


@router.get("/issuer/offers")
def list_issued_offers_endpoint(
    user: User = Depends(require_roles(Role.HR_ADMIN)),
    session: Session = Depends(get_session),
) -> dict[str, list[dict[str, object]]]:
    """List company-scoped signed offers issued by this HR tenant without exposing candidate PII."""
    if not user.company_id:
        return {"items": []}
    offers = session.scalars(
        select(Offer).where(Offer.company_id == user.company_id).order_by(Offer.created_at.desc())
    ).all()
    items: list[dict[str, object]] = []
    for item in offers:
        parsed = json.loads(item.parsed_json) if item.parsed_json else {}
        items.append(
            {
                "id": item.id,
                "public_id": item.public_id,
                "verify_path": f"/verify/{item.public_id}" if item.public_id else None,
                "state": item.state.value,
                "title": parsed.get("title", "Offer"),
                "currency": parsed.get("currency"),
                "issued_at": item.issued_at,
                "revoked_at": item.revoked_at,
            }
        )
    return {"items": items}


@router.post("/issuer/offers", status_code=201)
def issue_offer_endpoint(
    request: IssueOfferRequest,
    user: User = Depends(require_roles(Role.HR_ADMIN)),
    session: Session = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    """Issue a signed offer; PDF and QR visual generation are demo-adapter work."""
    offer = issue_offer(session, user, request, settings)
    return {
        "id": offer.id,
        "verify_path": f"/verify/{offer.public_id}",
        "note": "Demo: PDF/QR rendering is simulated; signature verification is real.",
    }


@router.get("/verify/{public_id}")
def public_verify_endpoint(public_id: str, session: Session = Depends(get_session)) -> dict[str, str]:
    """Return only public issuer status and masked candidate identity."""
    return public_verify(session, public_id)


@router.post("/issuer/offers/{offer_id}/revoke")
def revoke_issued_offer_endpoint(
    offer_id: str,
    user: User = Depends(require_roles(Role.HR_ADMIN)),
    session: Session = Depends(get_session),
) -> dict[str, str]:
    """Immediately mark a company-scoped issued offer as revoked."""
    offer = revoke_issued_offer(session, user, offer_id)
    return {"id": offer.id, "status": offer.state.value}


@router.get("/blacklist")
def blacklist_lookup_endpoint(
    identifier: str,
    user: User = Depends(require_roles(Role.CANDIDATE, Role.VERIFIER, Role.HR_ADMIN, Role.MODERATOR, Role.SYSTEM_ADMIN)),
    session: Session = Depends(get_session),
) -> dict[str, object]:
    """Return neutral candidate caution or role-restricted status without raw evidence."""
    reports = restricted_lookup(session, identifier)
    if user.role == Role.CANDIDATE:
        return {"caution": bool(reports), "message": "This sender has confirmed fraud reports." if reports else "No confirmed fraud reports found."}
    return {"matches": [{"status": report.status.value, "category": report.category, "decision_date": report.created_at} for report in reports]}


@router.get("/moderation/reports")
def moderation_queue_endpoint(
    _: User = Depends(require_roles(Role.MODERATOR, Role.SYSTEM_ADMIN)),
    session: Session = Depends(get_session),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> dict[str, object]:
    """Return the restricted moderator queue with evidence integrity metadata only."""
    reports = moderator_queue(session)
    page = reports[offset : offset + limit]
    return {
        "items": [{"id": report.id, "status": report.status.value, "category": report.category, "evidence_hash": report.evidence_hash, "evidence_verified": report.evidence_verified, "created_at": report.created_at} for report in page],
        "total": len(reports),
        "limit": limit,
        "offset": offset,
    }


@router.post("/moderation/reports/{report_id}/transition")
def moderation_transition_endpoint(
    report_id: str,
    request: ModeratorTransitionRequest,
    user: User = Depends(require_roles(Role.MODERATOR, Role.SYSTEM_ADMIN)),
    session: Session = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> dict[str, object]:
    """Apply an independently audited, gate-checked blacklist lifecycle transition."""
    report = transition_report(session, user, report_id, request, settings)
    return {"id": report.id, "status": report.status.value, "evidence_verified": report.evidence_verified}


@router.get("/moderation/reports/{report_id}")
def moderation_report_detail_endpoint(
    report_id: str,
    response: Response,
    user: User = Depends(require_roles(Role.MODERATOR, Role.SYSTEM_ADMIN)),
    session: Session = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    """Return encrypted report material only to an independent moderator and prevent caching."""
    response.headers["Cache-Control"] = "no-store"
    return moderator_report_detail(session, user, report_id, settings)


@router.get("/audit/verify", response_model=AuditVerification)
def audit_verify_endpoint(
    _: User = Depends(require_roles(Role.SYSTEM_ADMIN)), session: Session = Depends(get_session)
) -> AuditVerification:
    """Allow only administrators to verify audit-chain integrity."""
    return verify_audit_chain(session)


# ── Company onboarding & domain verification ──────────────────────────


@router.get("/issuer/company")
def company_profile_endpoint(
    user: User = Depends(require_roles(Role.HR_ADMIN)),
    session: Session = Depends(get_session),
) -> dict[str, object]:
    """Return the HR user's company profile with DNS verification instructions."""
    profile = get_company_profile(session, user)
    return {"company": profile}


@router.post("/issuer/company", status_code=201)
def company_onboard_endpoint(
    request: CompanyOnboardRequest,
    user: User = Depends(require_roles(Role.HR_ADMIN)),
    session: Session = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> dict[str, object]:
    """Create a new company with an Ed25519 key pair and issue a DNS TXT token."""
    company = onboard_company(session, user, request.name, request.domain, settings)
    return {
        "id": company.id,
        "domain": company.domain,
        "domain_verified": company.domain_verified,
        "dns_txt_host": f"_offersecure.{company.domain}",
        "dns_txt_record": f"offersecure-verify={company.dns_verification_token}",
        "note": "Add a TXT record to your DNS and call POST /issuer/company/verify-domain.",
    }


@router.post("/issuer/company/verify-domain")
def verify_domain_endpoint(
    request: DomainVerifyRequest,
    user: User = Depends(require_roles(Role.HR_ADMIN)),
    session: Session = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> dict[str, object]:
    """Check DNS TXT ownership proof, or accept demo simulation in demo env."""
    return verify_company_domain(session, user, request.simulate_demo, settings)


@router.post("/issuer/company/revoke-key")
def revoke_key_endpoint(
    user: User = Depends(require_roles(Role.HR_ADMIN)),
    session: Session = Depends(get_session),
) -> dict[str, str]:
    """Revoke the company's Ed25519 signing key permanently."""
    company = revoke_company_key(session, user)
    return {"id": company.id, "status": "key_revoked"}


# ── Issuer PDF / QR artifacts ─────────────────────────────────────────


@router.get("/issuer/offers/{offer_id}/pdf")
def offer_pdf_endpoint(
    offer_id: str,
    user: User = Depends(require_roles(Role.CANDIDATE, Role.HR_ADMIN)),
    session: Session = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Download a generated PDF certificate for an issuer-signed offer."""
    from app.adapters.issuer_artifacts import render_offer_pdf  # noqa: PLC0415

    offer, company = get_issued_offer_for_artifact(session, user, offer_id)
    parsed = json.loads(offer.parsed_json)
    verify_url = f"{settings.cors_origin_list[0]}/verify/{offer.public_id}"
    pdf_bytes = render_offer_pdf(
        company_name=company.name,
        title=parsed.get("title", "Offer"),
        currency=parsed.get("currency", "INR"),
        base_minor=parsed.get("base_minor", 0),
        public_id=offer.public_id or "",
        issued_at=(offer.issued_at.date().isoformat() if offer.issued_at else "N/A"),
        verify_url=verify_url,
        status=offer.state.value,
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="offersecure-{offer.public_id or offer.id[:8]}.pdf"'},
    )


@router.get("/issuer/offers/{offer_id}/qr")
def offer_qr_endpoint(
    offer_id: str,
    user: User = Depends(require_roles(Role.CANDIDATE, Role.HR_ADMIN)),
    session: Session = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Return an SVG verification QR matrix for an issuer-signed offer."""
    from app.adapters.issuer_artifacts import render_verification_qr_svg  # noqa: PLC0415

    offer, company = get_issued_offer_for_artifact(session, user, offer_id)
    verify_url = f"{settings.cors_origin_list[0]}/verify/{offer.public_id}"
    svg = render_verification_qr_svg(verify_url, offer.public_id or offer.id)
    return Response(content=svg, media_type="image/svg+xml")


# ── User fraud reports & appeals ───────────────────────────────────────


@router.get("/reports")
def my_reports_endpoint(
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict[str, list[dict[str, object]]]:
    """List fraud reports filed by the authenticated user."""
    reports = user_reports(session, user)
    return {
        "items": [
            {"id": r.id, "status": r.status.value, "category": r.category, "created_at": r.created_at}
            for r in reports
        ]
    }


@router.post("/reports/{report_id}/appeal")
def appeal_endpoint(
    report_id: str,
    request: AppealRequest,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict[str, str]:
    """Appeal a BLACKLISTED decision for independent moderator review."""
    report = appeal_report(session, user, report_id, request.rationale)
    return {"id": report.id, "status": report.status.value}


# ── Admin endpoints ───────────────────────────────────────────────────


@router.get("/admin/users")
def admin_list_users_endpoint(
    _: User = Depends(require_roles(Role.SYSTEM_ADMIN)),
    session: Session = Depends(get_session),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> dict[str, object]:
    """List all users without exposing password hashes."""
    users = session.scalars(select(User).order_by(User.created_at.desc()).limit(limit).offset(offset)).all()
    return {
        "items": [
            {"id": u.id, "email": u.email, "role": u.role.value, "company_id": u.company_id, "created_at": u.created_at}
            for u in users
        ],
        "limit": limit,
        "offset": offset,
    }


@router.post("/admin/users/{user_id}/role")
def admin_set_role_endpoint(
    user_id: str,
    request: AdminUserRoleRequest,
    _: User = Depends(require_roles(Role.SYSTEM_ADMIN)),
    session: Session = Depends(get_session),
) -> dict[str, str]:
    """Assign a role and optionally a company to a user."""
    from app.core.errors import NotFound  # noqa: PLC0415

    target = session.get(User, user_id)
    if not target:
        raise NotFound()
    target.role = request.role
    if request.company_id is not None:
        target.company_id = request.company_id
    return {"id": target.id, "role": target.role.value}


@router.get("/admin/companies")
def admin_list_companies_endpoint(
    _: User = Depends(require_roles(Role.SYSTEM_ADMIN)),
    session: Session = Depends(get_session),
) -> dict[str, list[dict[str, object]]]:
    """List all registered companies."""
    companies = session.scalars(select(Company).order_by(Company.created_at.desc())).all()
    return {
        "items": [
            {
                "id": c.id,
                "name": c.name,
                "domain": c.domain,
                "domain_verified": c.domain_verified,
                "key_revoked": c.key_revoked,
                "created_at": c.created_at,
            }
            for c in companies
        ]
    }


@router.post("/admin/companies/{company_id}/revoke-key")
def admin_revoke_key_endpoint(
    company_id: str,
    user: User = Depends(require_roles(Role.SYSTEM_ADMIN)),
    session: Session = Depends(get_session),
) -> dict[str, str]:
    """Admin override to revoke any company's signing key."""
    company = revoke_company_key(session, user, company_id)
    return {"id": company.id, "status": "key_revoked"}
