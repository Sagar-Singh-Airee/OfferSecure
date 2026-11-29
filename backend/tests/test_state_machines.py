import pytest
from app.core.errors import InvalidState
from app.domain.state_machines import BlacklistGates, transition_blacklist, transition_consent
from app.models.entities import BlacklistState, ConsentState


def test_consent_cannot_be_reactivated() -> None:
    assert transition_consent(ConsentState.ACTIVE, ConsentState.REVOKED) == ConsentState.REVOKED
    with pytest.raises(InvalidState):
        transition_consent(ConsentState.REVOKED, ConsentState.ACTIVE)


@pytest.mark.parametrize(
    "gates",
    [
        BlacklistGates(False, True, True, True, "reason"),
        BlacklistGates(True, False, True, True, "reason"),
        BlacklistGates(True, True, False, True, "reason"),
        BlacklistGates(True, True, True, False, "reason"),
        BlacklistGates(True, True, True, True, ""),
    ],
)
def test_blacklist_requires_every_gate(gates: BlacklistGates) -> None:
    with pytest.raises(InvalidState):
        transition_blacklist(BlacklistState.CONFIRMED, BlacklistState.BLACKLISTED, gates)
