
"""OfferSecure ASGI composition and baseline HTTP security controls."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.routes import router
from app.core.config import get_settings
from app.core.database import Base, engine, upgrade_demo_sqlite_schema
from app.core.errors import DomainError, domain_error_handler
from app.core.rate_limit import RollingWindowRateLimiter
from app.models import entities as _entities

del _entities

settings = get_settings()


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    """Create local schema at startup; production applies Alembic migrations first."""
    settings.assert_production_safety()
    Base.metadata.create_all(engine)
    if settings.env == "demo":
        upgrade_demo_sqlite_schema()
    try:
        yield
    finally:
        engine.dispose()


app = FastAPI(title="OfferSecure API", version="0.1.0", lifespan=lifespan)
app.add_exception_handler(DomainError, domain_error_handler)
app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.cors_origin_list),
    allow_credentials=True,
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)
app.include_router(router)

rate_limiter = RollingWindowRateLimiter()

_AUTH_PATHS = {
    "/auth/login",
    "/auth/register",
    "/auth/firebase/exchange",
    "/auth/refresh",
}

_SENSITIVE_PATHS = {
    "/offers",
    "/reports",
    "/shares",
    "/blacklist",
}


def _rate_limit_bucket(path: str) -> tuple[str, int] | None:
    """Group dynamic URLs so changing an ID/token cannot bypass an IP limit."""
    if path in _AUTH_PATHS:
        return "auth", settings.auth_rate_limit_per_minute

    if path.startswith("/verify/"):
        return "public-verify", settings.public_verify_per_minute

    if path in _SENSITIVE_PATHS or path.startswith(
        ("/offers/", "/shares/", "/moderation/")
    ):
        return "sensitive", settings.sensitive_rate_limit_per_minute

    return None


@app.middleware("http")
async def security_headers(
    request: Request,
    call_next: Callable[[Request], Awaitable[Response]],
) -> Response:
    """Attach baseline anti-injection and privacy headers to every response."""

    rate_rule = _rate_limit_bucket(request.url.path)
    client_ip = request.client.host if request.client else "unknown"

    if rate_rule and not rate_limiter.allow(
        f"{rate_rule[0]}:{client_ip}", rate_rule[1]
    ):
        return JSONResponse(
            status_code=429,
            media_type="application/problem+json",
            content={
                "type": "about:blank",
                "title": "Too many requests",
                "status": 429,
                "detail": "Try again in one minute.",
            },
            headers={"Retry-After": "60"},
        )

    response = await call_next(request)

    response.headers["X-Request-ID"] = request.headers.get(
        "X-Request-ID", str(uuid.uuid4())
    )

    # Swagger UI needs inline initialization scripts and styles.
    # Keep this exception limited to the documentation page.
    if request.url.path == "/docs":
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; "
            "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
            "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
            "img-src 'self' data: https://fastapi.tiangolo.com; "
            "font-src 'self' https://cdn.jsdelivr.net data:; "
            "connect-src 'self'; "
            "object-src 'none'; "
            "base-uri 'self'; "
            "frame-ancestors 'none'; "
            "form-action 'self'"
        )
    else:
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; "
            "script-src 'self'; "
            "style-src 'self' https://fonts.googleapis.com; "
            "font-src 'self' https://fonts.gstatic.com; "
            "img-src 'self' data:; "
            "connect-src 'self'; "
            "object-src 'none'; "
            "base-uri 'self'; "
            "frame-ancestors 'none'; "
            "form-action 'self'"
        )

    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = (
        "camera=(), microphone=(), geolocation=(), payment=()"
    )
    response.headers["Strict-Transport-Security"] = (
        "max-age=63072000; includeSubDomains; preload"
    )
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
    response.headers["Cross-Origin-Resource-Policy"] = "same-origin"

    return response
