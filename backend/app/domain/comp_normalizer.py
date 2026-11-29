"""Conservative compensation parser for common Indian and western formats."""

from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation


@dataclass(frozen=True, slots=True)
class ParsedAmount:
    """A parsed integer-minor-unit amount with transparent uncertainty."""

    minor_units: int | None
    currency: str | None
    confidence: float
    reason: str | None = None


_AMOUNT = re.compile(
    r"(?P<currency>₹|rs\.?|inr|\$|usd|€|eur|£|gbp)?\s*"
    r"(?P<amount>\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*"
    r"(?P<unit>lakh|lakhs|lpa|crore|crores)?",
    re.IGNORECASE,
)
_CURRENCIES = {"₹": "INR", "rs": "INR", "rs.": "INR", "inr": "INR", "$": "USD", "usd": "USD", "€": "EUR", "eur": "EUR", "£": "GBP", "gbp": "GBP"}


def parse_amount(value: str, default_currency: str | None = None) -> ParsedAmount:
    """Parse a money phrase; ambiguity lowers confidence rather than guessing."""
    match = _AMOUNT.search(value)
    if not match:
        return ParsedAmount(None, None, 0.0, "No amount found")
    try:
        amount = Decimal(match.group("amount").replace(",", ""))
    except InvalidOperation:
        return ParsedAmount(None, None, 0.0, "Invalid numeric amount")
    unit = (match.group("unit") or "").lower()
    multiplier = (
        Decimal(100_000)
        if unit in {"lakh", "lakhs", "lpa"}
        else Decimal(10_000_000)
        if unit in {"crore", "crores"}
        else Decimal(1)
    )
    raw_currency = (match.group("currency") or "").lower()
    currency = _CURRENCIES.get(raw_currency, default_currency)
    confidence = 0.98 if raw_currency else 0.60 if default_currency else 0.35
    return ParsedAmount(int(amount * multiplier * 100), currency, confidence, None if currency else "Currency ambiguous")
