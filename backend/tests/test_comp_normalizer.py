from app.domain.comp_normalizer import parse_amount


def test_parses_indian_lpa_to_minor_units() -> None:
    result = parse_amount("CTC: INR 15 LPA")
    assert result.minor_units == 150_000_000
    assert result.currency == "INR"
    assert result.confidence > 0.9


def test_ambiguous_amount_is_not_claimed_as_certain() -> None:
    result = parse_amount("Salary 50000")
    assert result.currency is None
    assert result.confidence < 0.5
    assert result.reason == "Currency ambiguous"
