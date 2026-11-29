from hashlib import sha256

from app.core.config import Settings
from app.core.database import Base
from app.models import entities as _entities
from app.models.entities import Role, User
from app.models.schemas import IssueOfferRequest
from app.services.issuer import issue_offer, public_verify, register_company, revoke_issued_offer
from app.services.verification import verify_offer
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

del _entities


def test_signed_offer_verifies_and_revocation_propagates() -> None:
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    settings = Settings()
    with Session(engine) as session:
        company = register_company(session, "Acme Corp", "acme.com", settings)
        hr = User(email="hr@acme.com", password_hash=sha256(b"hr").hexdigest(), role=Role.HR_ADMIN, company_id=company.id)
        candidate = User(email="alice@example.com", password_hash=sha256(b"candidate").hexdigest(), role=Role.CANDIDATE)
        session.add_all([hr, candidate])
        session.flush()
        offer = issue_offer(session, hr, IssueOfferRequest(candidate_user_id=candidate.id, base_minor=180_000_000, currency="INR", title="Engineer"), settings)
        session.commit()
        verified = public_verify(session, offer.public_id or "")
        assert verified["status"] == "ACTIVE"
        assert verified["identity"] == "Candidate identity hidden"
        assert verify_offer(session, candidate, offer.id, settings).trust_level == "GREEN"
        signed_parsed_json = offer.parsed_json
        offer.parsed_json = '{"base_minor": 1}'
        assert verify_offer(session, candidate, offer.id, settings).trust_level == "RED"
        offer.parsed_json = signed_parsed_json
        revoke_issued_offer(session, hr, offer.id)
        assert verify_offer(session, candidate, offer.id, settings).trust_level == "RED"
        assert public_verify(session, offer.public_id or "")["status"] == "REVOKED"
    engine.dispose()
