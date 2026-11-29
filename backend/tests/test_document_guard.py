import pytest
from app.adapters.document_guard import validate_upload
from app.core.errors import DomainError


def test_rejects_extension_bypass_with_wrong_magic() -> None:
    with pytest.raises(DomainError) as error:
        validate_upload(b"PK\x03\x04zip", 1024)
    assert error.value.status == 415


def test_rejects_active_pdf() -> None:
    with pytest.raises(DomainError) as error:
        validate_upload(b"%PDF-1.7\n/JavaScript", 1024)
    assert error.value.status == 422


def test_rejects_oversize_document() -> None:
    with pytest.raises(DomainError) as error:
        validate_upload(b"x" * 12, 10)
    assert error.value.status == 413
