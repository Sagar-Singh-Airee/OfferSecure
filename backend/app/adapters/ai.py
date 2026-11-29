"""AI explanation adapter. AI output is assistive copy, never an authorization or trust decision."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

from app.core.config import Settings


@dataclass(frozen=True, slots=True)
class AiExplanation:
    """Safe explanatory copy derived from deterministic, non-sensitive signals."""

    summary: str
    provider: str
    disclaimer: str


class AiExplanationPort(Protocol):
    """Generate plain-language guidance from redacted deterministic results."""

    def explain(self, risk_score: int, trust_level: str, reasons: tuple[str, ...]) -> AiExplanation: ...


class LocalAiExplanation:
    """Deterministic no-network fallback used when Vertex AI is disabled."""

    def explain(self, risk_score: int, trust_level: str, reasons: tuple[str, ...]) -> AiExplanation:
        """Translate the assessment without adding facts or claims."""
        reason = reasons[0] if reasons else "No material risk signals were recorded."
        return AiExplanation(
            summary=f"This offer is marked {trust_level} with a risk score of {risk_score}/100. Review: {reason}",
            provider="local deterministic explainer",
            disclaimer="AI explanation is assistive only. It cannot verify an offer or make a fraud decision.",
        )


class VertexAiExplanation:
    """Vertex AI adapter that sends redacted signals only, never documents, identity, or compensation."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def explain(self, risk_score: int, trust_level: str, reasons: tuple[str, ...]) -> AiExplanation:
        """Ask Vertex for concise, non-decisive guidance using Application Default Credentials."""
        from google import genai

        client = genai.Client(vertexai=True, project=self._settings.google_cloud_project, location=self._settings.google_cloud_location)
        prompt = self._prompt(risk_score, trust_level, reasons)
        response = client.models.generate_content(model=self._settings.vertex_ai_model, contents=prompt)
        return AiExplanation(
            summary=(response.text or "No explanation was returned.").strip()[:800],
            provider="Vertex AI (redacted-signal mode)",
            disclaimer="AI explanation is assistive only. It cannot verify an offer or make a fraud decision.",
        )

    @staticmethod
    def _prompt(risk_score: int, trust_level: str, reasons: tuple[str, ...]) -> str:
        reasons_text = "\n".join(f"- {reason}" for reason in reasons) or "- No material risk signal"
        return (
            "Explain these deterministic recruitment-offer risk signals in plain language. "
            "Do not make legal, fraud, employment, or verification decisions. Do not infer missing facts. "
            "Return at most three short sentences and suggest a cautious next step.\n"
            f"Trust level: {trust_level}\nRisk score: {risk_score}/100\nSignals:\n{reasons_text}"
        )


def get_ai_explainer(settings: Settings) -> AiExplanationPort:
    """Select Vertex only when explicitly enabled and configured; otherwise use local deterministic copy."""
    if settings.ai_explanations_enabled and settings.google_cloud_project:
        return VertexAiExplanation(settings)
    return LocalAiExplanation()
