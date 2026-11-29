import json
from datetime import UTC, datetime, timedelta
from hashlib import sha256

import pytest
from app.core.config import Settings
from app.core.database import Base
from app.core.errors import DomainError
from app.models import entities as _entities
from app.models.entities import Offer, OfferState, Role, User
from app.models.schemas import FieldMode, ShareField, ShareRequest
from app.services.consent import create_share, revoke_share, view_share
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

del _entities


def test_share_response_is_an_exact_field_allowlist_and_revocation_is_immediate() -> None:
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    settings = Settings()
    with Session(engine) as session:
        owner = User(email="owner@example.test", password_hash=sha256(b"fixture").hexdigest(), role=Role.CANDIDATE)
        session.add(owner)
        session.flush()
        offer = Offer(owner_id=owner.id, filename="document", encrypted_blob=b"blob", fingerprint="a" * 64, simhash=0, simhash_band="0:0000", state=OfferState.VERIFIED, parsed_json=json.dumps({"base_minor": 180_000_000, "bonus": 20_000_000, "currency": "INR"}))
        session.add(offer)
        session.flush()
        request = ShareRequest(offer_id=offer.id, recipient="recruiter@example.test", fields=[ShareField(name="base", mode=FieldMode.RANGE), ShareField(name="currency", mode=FieldMode.EXACT)], expires_at=datetime.now(UTC) + timedelta(days=7))
        consent, token = create_share(session, owner, request, settings)
        response = view_share(session, token, settings)
        assert set(response) == {"base", "currency"}
        assert "bonus" not in response
        revoke_share(session, owner, consent.id)
        with pytest.raises(DomainError) as error:
            view_share(session, token, settings)
    engine.dispose()
    assert error.value.status == 410
