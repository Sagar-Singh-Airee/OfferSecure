"""Explainable deterministic offer risk assessment."""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum


class SignalLevel(StrEnum):
    POSITIVE = "POSITIVE"
    NEUTRAL = "NEUTRAL"
    RISK = "RISK"
    HARD_RED_FLAG = "HARD_RED_FLAG"


@dataclass(frozen=True, slots=True)
class Signal:
    """An independently testable piece of verification evidence."""

    name: str
    weight: int
    level: SignalLevel
    evidence: str
    explanation: str


@dataclass(frozen=True, slots=True)
class Assessment:
    """Result displayed as an assistive risk assessment, never a certainty claim."""

    risk_score: int
    trust_level: str
    reasons: tuple[str, ...]


def assess(signals: list[Signal]) -> Assessment:
    """Combine bounded weighted signals into a reproducible risk assessment."""
    score = 0
    for signal in signals:
        if signal.level in {SignalLevel.RISK, SignalLevel.HARD_RED_FLAG}:
            score += signal.weight
        elif signal.level == SignalLevel.POSITIVE:
            score -= signal.weight
    bounded = max(0, min(100, score))
    hard_flag = any(signal.level == SignalLevel.HARD_RED_FLAG for signal in signals)
    signed = any(signal.name == "issuer_signature" and signal.level == SignalLevel.POSITIVE for signal in signals)
    level = "RED" if hard_flag or bounded >= 60 else "GREEN" if signed else "YELLOW"
    reasons = tuple(signal.explanation for signal in signals if signal.level != SignalLevel.NEUTRAL)
    return Assessment(risk_score=bounded, trust_level=level, reasons=reasons)
