from app.adapters.ai import LocalAiExplanation


def test_local_ai_explainer_only_restates_safe_signal_input() -> None:
    """The offline AI boundary cannot add an authoritative decision."""
    result = LocalAiExplanation().explain(70, "RED", ("A fee or deposit was requested.",))
    assert "70/100" in result.summary
    assert "fee or deposit" in result.summary
    assert "assistive only" in result.disclaimer
