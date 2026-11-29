import pytest
from app.adapters.firebase import verify_firebase_id_token
from app.core.config import Settings
from app.core.errors import DomainError


def test_firebase_exchange_is_unavailable_until_explicitly_configured() -> None:
    """No external Firebase network path is touched in a default/local test environment."""
    with pytest.raises(DomainError) as error:
        verify_firebase_id_token("x" * 100, Settings())
    assert error.value.status == 503
