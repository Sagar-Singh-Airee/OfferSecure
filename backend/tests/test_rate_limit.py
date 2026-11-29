from datetime import UTC, datetime, timedelta

from app.core.rate_limit import RollingWindowRateLimiter
from app.main import _rate_limit_bucket


def test_rolling_window_limiter_rejects_then_recovers() -> None:
    limiter = RollingWindowRateLimiter()
    start = datetime(2026, 1, 1, tzinfo=UTC)
    assert limiter.allow("ip:login", 2, start)
    assert limiter.allow("ip:login", 2, start)
    assert not limiter.allow("ip:login", 2, start)
    assert limiter.allow("ip:login", 2, start + timedelta(minutes=1, seconds=1))


def test_dynamic_sensitive_paths_share_one_limit_bucket() -> None:
    """An attacker cannot evade a limit by substituting a document or share ID."""
    assert _rate_limit_bucket("/offers/first-id/verify")[0] == "sensitive"
    assert _rate_limit_bucket("/offers/second-id/verify")[0] == "sensitive"
    assert _rate_limit_bucket("/shares/first-token")[0] == "sensitive"
    assert _rate_limit_bucket("/verify/public-id")[0] == "public-verify"
