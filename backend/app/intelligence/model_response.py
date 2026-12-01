"""Public model metadata for Intelligence API responses."""

from __future__ import annotations

from typing import Any, Optional


def public_model_metadata(raw: Optional[dict[str, Any]]) -> Optional[dict[str, Any]]:
    """
    Return client-visible model metadata.

    Deterministic answers stand alone when the local model fails, returns empty
    content, or is unavailable. Only successful explanations are exposed.
    """
    if not raw or not isinstance(raw, dict):
        return None
    explanation = raw.get("explanation")
    if isinstance(explanation, str) and explanation.strip():
        return {
            "status": "ready",
            "explanation": explanation.strip()[:4000],
        }
    return None
