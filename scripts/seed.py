"""Idempotently seed explicit demo identities; no real personal data is used."""

from __future__ import annotations

from app.core.config import get_settings
from app.core.database import Base, SessionLocal, engine
from app.core.security import hash_password
from app.models.entities import Company, Role, User
from app.services.issuer import register_company
from sqlalchemy import select


def main() -> None:
    """Create Acme and typed demo role accounts for local walkthroughs."""
    Base.metadata.create_all(engine)
    with SessionLocal() as session:
        company = session.scalar(select(Company).where(Company.domain == "acme.com"))
        if not company:
            company = register_company(session, "Acme Corp", "acme.com", get_settings())
        accounts = [
            ("alice@example.test", Role.CANDIDATE, None),
            ("hr@acme.test", Role.HR_ADMIN, company.id),
            ("verifier@example.test", Role.VERIFIER, None),
            ("moderator@example.test", Role.MODERATOR, None),
            ("admin@example.test", Role.SYSTEM_ADMIN, None),
        ]
        for email, role, company_id in accounts:
            if not session.scalar(select(User).where(User.email == email)):
                session.add(User(email=email, password_hash=hash_password("demo-password-change-me"), role=role, company_id=company_id))
        session.commit()
    print("Demo seed completed. Password: demo-password-change-me")


if __name__ == "__main__":
    main()
