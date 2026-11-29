import base64
from hashlib import sha256

import pytest
from app.core.config import Settings
from app.core.database import Base
from app.core.errors import NotFound
from app.core.security import (
    decode_access_token,
    hash_password,
    issue_access_token,
    verify_password,
)
from app.models import entities as _entities
from app.models.entities import Offer, Role, User
from app.services.documents import owned_offer
from jwt import InvalidTokenError
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

del _entities


def test_offer_lookup_is_owner_scoped_to_prevent_idor() -> None:
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        alice = User(email="alice@example.test", password_hash=sha256(b"alice").hexdigest(), role=Role.CANDIDATE)
        bob = User(email="bob@example.test", password_hash=sha256(b"bob").hexdigest(), role=Role.CANDIDATE)
        session.add_all([alice, bob])
        session.flush()
        offer = Offer(owner_id=alice.id, filename="document", encrypted_blob=b"", fingerprint="a" * 64, simhash=0, simhash_band="0:0000")
        session.add(offer)
        session.flush()
        with pytest.raises(NotFound):
            owned_offer(session, offer.id, bob)
    engine.dispose()


def test_jwt_algorithm_confusion_is_rejected() -> None:
    settings = Settings()
    token = issue_access_token("user-id", Role.CANDIDATE.value, settings)
    header, payload, _ = token.split(".")
    none_header = base64.urlsafe_b64encode(b'{"alg":"none","typ":"JWT"}').decode().rstrip("=")
    forged = f"{none_header}.{payload}."
    with pytest.raises(InvalidTokenError):
        decode_access_token(forged, settings)


def test_passwords_use_a_non_reversible_argon2_hash() -> None:
    password_hash = hash_password("correct-horse-battery-staple")
    assert password_hash.startswith("$argon2")
    assert verify_password(password_hash, "correct-horse-battery-staple")
    assert not verify_password(password_hash, "incorrect-password")
