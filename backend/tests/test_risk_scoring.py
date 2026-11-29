from app.domain.risk_scoring import Signal, SignalLevel, assess


def test_payment_request_is_hard_red_flag() -> None:
    result = assess([Signal("payment_request", 70, SignalLevel.HARD_RED_FLAG, "fee", "A fee was requested.")])
    assert result.trust_level == "RED"
    assert result.risk_score == 70


def test_signature_signal_can_make_low_risk_offer_green() -> None:
    result = assess([Signal("issuer_signature", 30, SignalLevel.POSITIVE, "valid", "Issuer signature is valid.")])
    assert result.trust_level == "GREEN"
    assert result.risk_score == 0
