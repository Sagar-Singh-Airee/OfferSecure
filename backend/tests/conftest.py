"""Shared pytest fixtures for OfferSecure backend tests."""

from collections.abc import Iterator

import pytest
from app.main import rate_limiter


@pytest.fixture(autouse=True)
def _reset_rate_limiter() -> Iterator[None]:
    """Ensure each test starts with an empty in-memory rate-limiter window."""
    rate_limiter._events.clear()
    yield
