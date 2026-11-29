"""Small deterministic rolling-window limiter for the demo deployment profile.

Production must replace this process-local adapter with a shared Redis/Cloud
Memorystore implementation so Cloud Run instances enforce one global limit.
"""

from __future__ import annotations

from collections import defaultdict, deque
from datetime import UTC, datetime, timedelta


class RollingWindowRateLimiter:
    """Bound per-key requests in one rolling minute without storing request content."""

    def __init__(self) -> None:
        self._events: dict[str, deque[datetime]] = defaultdict(deque)

    def allow(self, key: str, limit: int, now: datetime | None = None) -> bool:
        """Return whether the key remains within its one-minute request budget."""
        current = now or datetime.now(UTC)
        events = self._events[key]
        cutoff = current - timedelta(minutes=1)
        while events and events[0] <= cutoff:
            events.popleft()
        if len(events) >= limit:
            return False
        events.append(current)
        return True
