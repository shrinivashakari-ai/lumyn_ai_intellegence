"""Emergency feature flags for Custom Dashboard v1 rollout."""

from __future__ import annotations

import os


def is_custom_dashboard_enabled() -> bool:
    """When false, /custom-dashboard routes return 503. Legacy /dashboard/* APIs are unaffected."""
    raw = os.getenv("CUSTOM_DASHBOARD_ENABLED", "true").strip().lower()
    return raw not in ("0", "false", "no", "off")
