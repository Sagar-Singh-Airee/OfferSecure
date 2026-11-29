from app.domain.fingerprint import hamming_distance, lsh_bands, sha256_fingerprint, simhash64


def test_canonical_hash_ignores_case_and_whitespace() -> None:
    assert sha256_fingerprint("Acme  Offer") == sha256_fingerprint(" acme\n offer ")


def test_identical_simhash_has_zero_distance() -> None:
    fingerprint = simhash64("Offer from Acme for a software engineer")
    assert hamming_distance(fingerprint, fingerprint) == 0


def test_lsh_returns_four_stable_bands() -> None:
    assert lsh_bands(0x123456789ABCDEF0) == ("0:def0", "1:9abc", "2:5678", "3:1234")
