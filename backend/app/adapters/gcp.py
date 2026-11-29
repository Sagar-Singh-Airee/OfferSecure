"""Google Cloud production adapters; imports stay lazy so local tests need no cloud SDK."""

from __future__ import annotations

from typing import Protocol

from app.core.config import Settings


class BlobStoragePort(Protocol):
    """Private encrypted object storage boundary."""

    def put(self, object_name: str, content: bytes, content_type: str) -> None: ...


class KeyWrapperPort(Protocol):
    """Envelope key wrapping boundary. Plaintext data keys must never persist."""

    def wrap(self, plaintext_dek: bytes) -> bytes: ...

    def unwrap(self, wrapped_dek: bytes) -> bytes: ...


class GoogleCloudStorage:
    """GCS private-blob adapter for Cloud Run service identities."""

    def __init__(self, bucket_name: str) -> None:
        self._bucket_name = bucket_name

    def put(self, object_name: str, content: bytes, content_type: str) -> None:
        """Write an encrypted object with no public ACL or generated serving URL."""
        from google.cloud import storage  # type: ignore[import-untyped]

        bucket = storage.Client().bucket(self._bucket_name)
        blob = bucket.blob(object_name)
        blob.upload_from_string(content, content_type=content_type)


class GoogleCloudKms:
    """Cloud KMS KEK wrapper used with one locally generated DEK per protected value."""

    def __init__(self, key_name: str) -> None:
        self._key_name = key_name

    def wrap(self, plaintext_dek: bytes) -> bytes:
        """Wrap a small DEK with the configured KMS key."""
        from google.cloud import kms

        response = kms.KeyManagementServiceClient().encrypt(request={"name": self._key_name, "plaintext": plaintext_dek})
        return bytes(response.ciphertext)

    def unwrap(self, wrapped_dek: bytes) -> bytes:
        """Unwrap a DEK through IAM-authorized Cloud KMS."""
        from google.cloud import kms

        response = kms.KeyManagementServiceClient().decrypt(request={"name": self._key_name, "ciphertext": wrapped_dek})
        return bytes(response.plaintext)


def gcp_is_configured(settings: Settings) -> bool:
    """Report whether all Cloud Run production storage settings are configured."""
    return bool(settings.google_cloud_project and settings.google_cloud_storage_bucket and settings.google_cloud_kms_key_name)
