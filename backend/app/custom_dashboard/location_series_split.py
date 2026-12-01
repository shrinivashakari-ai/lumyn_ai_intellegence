"""Classic parity: time charts split ≤4 locations into series; >4 stay combined."""

from __future__ import annotations

from typing import Any

MAX_SEPARATE_LOCATION_SERIES = 4
_LOCATION_DIMS = frozenset({"area", "floor", "processor"})


def _location_filter_ids(filters: dict[str, Any] | None) -> tuple[str | None, list[int]]:
    if not filters:
        return None, []
    area = filters.get("area")
    if isinstance(area, list) and len(area) > 0:
        ids = sorted({int(v) for v in area})
        return "area", ids
    floor = filters.get("floor")
    if isinstance(floor, list) and len(floor) > 0:
        ids = sorted({int(v) for v in floor})
        return "floor", ids
    return None, []


def apply_time_location_series_split(dimensions: list[str], filters: dict[str, Any] | None) -> list[str]:
    """
    When query is time-based and scoped to 1–4 areas/floors, GROUP BY that location
    so Line/Bar can show separate series. When >4, keep time-only (combined).
    """
    dims = list(dimensions or [])
    if "time" not in dims:
        return dims

    location_key, ids = _location_filter_ids(filters)
    without_location = [d for d in dims if d not in _LOCATION_DIMS]
    if "time" not in without_location:
        without_location.insert(0, "time")

    count = len(ids)
    if location_key and 1 <= count <= MAX_SEPARATE_LOCATION_SERIES:
        if location_key not in without_location:
            without_location.append(location_key)
        return without_location

    return without_location
