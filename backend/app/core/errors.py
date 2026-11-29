"""Typed application failures mapped to RFC 7807 responses."""

from __future__ import annotations

from dataclasses import dataclass

from fastapi import Request
from fastapi.responses import JSONResponse


@dataclass
class DomainError(Exception):
    """A safe-to-return application error."""

    status: int
    title: str
    detail: str
    type_uri: str = "about:blank"


class Forbidden(DomainError):
    """Access was denied by central policy."""

    def __init__(self) -> None:
        super().__init__(403, "Forbidden", "You do not have access to this resource.")


class NotFound(DomainError):
    """Object is intentionally indistinguishable from missing."""

    def __init__(self) -> None:
        super().__init__(404, "Not found", "The requested resource was not found.")


class InvalidState(DomainError):
    """A guarded state transition was not valid."""

    def __init__(self, detail: str) -> None:
        super().__init__(409, "Invalid state transition", detail)


class Conflict(DomainError):
    """A uniqueness or precondition conflict."""

    def __init__(self, detail: str) -> None:
        super().__init__(409, "Conflict", detail)


async def domain_error_handler(_: Request, exc: Exception) -> JSONResponse:
    """Return an RFC 7807-compatible JSON problem without sensitive details."""
    if not isinstance(exc, DomainError):
        raise exc
    return JSONResponse(
        status_code=exc.status,
        media_type="application/problem+json",
        content={"type": exc.type_uri, "title": exc.title, "status": exc.status, "detail": exc.detail},
    )
