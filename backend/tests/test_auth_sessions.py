import pytest
from app.core.config import Settings
from app.core.database import Base
from app.core.errors import DomainError
from app.models import entities as _entities
from app.models.schemas import LoginRequest, RegisterRequest
from app.services.auth import login, register, rotate_refresh
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

del _entities


def test_refresh_tokens_rotate_and_cannot_be_replayed() -> None:
    """A refresh token is one-time after rotation, preventing replay on a stolen value."""
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    password = "-".join(("correct", "horse", "battery", "staple"))
    with Session(engine) as session:
        register(session, RegisterRequest(email="refresh@example.test", password=password))
        _, original = login(session, LoginRequest(email="refresh@example.test", password=password), Settings())
        access, replacement = rotate_refresh(session, original, Settings())
        assert access
        assert replacement != original
        with pytest.raises(DomainError) as error:
            rotate_refresh(session, original, Settings())
    engine.dispose()
    assert error.value.status == 401
