from app.adapters.firebase import FirebaseIdentity
from app.core.config import Settings
from app.core.database import Base
from app.models import entities as _entities
from app.models.entities import Role, User
from app.services.auth import login_firebase
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

del _entities


def test_verified_firebase_identity_creates_a_candidate_session() -> None:
    """Firebase identity may authenticate, but OfferSecure assigns the candidate role itself."""
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        access_token, refresh_token = login_firebase(
            session,
            FirebaseIdentity(uid="firebase-uid-1", email="candidate@example.test"),
            Settings(),
        )
        assert access_token
        assert refresh_token
        user = session.scalar(select(User))
        assert user is not None
        assert user.role == Role.CANDIDATE
        assert user.firebase_uid == "firebase-uid-1"
    engine.dispose()
