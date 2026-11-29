from app.adapters.gcp import gcp_is_configured
from app.core.config import Settings


def test_gcp_configuration_requires_project_bucket_and_kms_key() -> None:
    assert not gcp_is_configured(Settings())
    configured = Settings(
        google_cloud_project="offersecure-prod",
        google_cloud_storage_bucket="private-offers",
        google_cloud_kms_key_name="projects/p/locations/l/keyRings/r/cryptoKeys/k",
    )
    assert gcp_is_configured(configured)
