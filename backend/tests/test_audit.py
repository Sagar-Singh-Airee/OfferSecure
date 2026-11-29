from app.core.database import Base
from app.models import entities as _entities
from app.services.audit import append_audit, verify_audit_chain
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

del _entities


def test_audit_chain_detects_exact_tampered_row() -> None:
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        append_audit(session, "actor-1", "offer.uploaded", {"offer_id": "offer-1"})
        append_audit(session, "actor-1", "offer.verified", {"offer_id": "offer-1"})
        session.commit()
        assert verify_audit_chain(session).valid
        session.execute(
            text("UPDATE audit_events SET payload_json = :payload WHERE id = 2"),
            {"payload": '{"tampered":true}'},
        )
        session.commit()
        result = verify_audit_chain(session)
    engine.dispose()
    assert not result.valid
    assert result.first_broken_id == 2
