"""DNS TXT domain ownership verification adapter."""

from __future__ import annotations

import dns.exception
import dns.resolver


def verify_domain_txt(domain: str, expected_token: str, timeout: float = 3.0) -> bool:
    """Resolve _offersecure.<domain> TXT records and check for offersecure-verify=<token>."""
    host = f"_offersecure.{domain.strip().lower().rstrip('.')}"
    expected_record = f"offersecure-verify={expected_token}"
    resolver = dns.resolver.Resolver()
    resolver.lifetime = timeout
    resolver.timeout = timeout
    try:
        answers = resolver.resolve(host, "TXT")
    except (dns.exception.DNSException, OSError):
        return False
    for rdata in answers:
        txt_value = "".join(
            part.decode("utf-8", errors="ignore") if isinstance(part, bytes) else str(part)
            for part in getattr(rdata, "strings", [])
        )
        if not txt_value:
            txt_value = rdata.to_text().strip('"')
        if expected_record in txt_value:
            return True
    return False
