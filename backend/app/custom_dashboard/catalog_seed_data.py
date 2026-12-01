"""
Built-in widget catalog seed definitions.

Named product widgets are not seeded — users create them in Custom Graph Builder.
Keep this list empty unless product explicitly requests system presets again.
"""

from __future__ import annotations

from typing import Any

TIME_THIS_MONTH = {"type": "time", "time_range": "this-month"}
LOC_FLOOR = {"type": "location", "location_type": "floor"}
LOC_AREA = {"type": "location", "location_type": "area"}
LOC_SPECIAL = {
    "type": "location",
    "location_type": "special_group",
    "group_scope": "special_only",
}

FS_CUSTOM = {"time": "custom", "area": "custom"}
FS_DASHBOARD_TIME = {"time": "dashboard", "area": "custom"}

CATEGORY_DATASET = {
    "energy": "energy_usage",
    "space": "space_utilization",
}


def _preset(
    *,
    system_key: str,
    name: str,
    page: str,
    visualization: str,
    metrics: list[dict[str, str]] | None = None,
    comparison: dict[str, Any] | None = None,
    filter_sources: dict[str, str] | None = None,
    ranking: dict[str, Any] | None = None,
    playback: dict[str, Any] | None = None,
    bubble: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "system_key": system_key,
        "name": name,
        "page": page,
        "visualization": visualization,
        "metrics": metrics or [],
        "comparison": comparison or TIME_THIS_MONTH,
        "filter_sources": filter_sources or FS_CUSTOM,
        "ranking": ranking,
        "playback": playback,
        "bubble": bubble,
    }


# No seeded named widgets — Custom Builder creates graphs as users save them.
WIDGET_CATALOG_SEED_PRESETS: tuple[dict[str, Any], ...] = ()


def catalog_system_keys() -> frozenset[str]:
    return frozenset(p["system_key"] for p in WIDGET_CATALOG_SEED_PRESETS)
