"""Internal analytics routing — not exposed via metadata API."""

import re

# Whitelisted Phase 1 analytics fact objects (no raw hypertables).
ANALYTICS_FACTS = frozenset(
    {
        "energy_hourly_summary",
        "energy_daily_summary",
        "occupancy_hourly_summary",
        "occupancy_daily_summary",
        "space_utilization_daily_fact",
        "space_utilization_hourly_fact",
    }
)

DATASET_ANALYTICS_SOURCES: dict[str, dict[str, str | None]] = {
    "energy_usage": {
        "hourly_source": "energy_hourly_summary",
        "daily_source": "energy_daily_summary",
    },
    "occupancy_trend": {
        "hourly_source": "occupancy_hourly_summary",
        "daily_source": "occupancy_daily_summary",
    },
    "space_utilization": {
        "hourly_source": "space_utilization_hourly_fact",
        "daily_source": "space_utilization_daily_fact",
    },
}

ALLOWED_GRANULARITIES: dict[str, frozenset[str]] = {
    "energy_usage": frozenset({"hour", "day", "month", "year"}),
    "occupancy_trend": frozenset({"hour", "day", "month", "year"}),
    "space_utilization": frozenset({"hour", "day", "month", "year"}),
}

DEFAULT_GRANULARITY: dict[str, str] = {
    "energy_usage": "day",
    "occupancy_trend": "day",
    "space_utilization": "day",
}

SEMANTIC_KEY_PATTERN = re.compile(r"^[a-z][a-z0-9_]{0,63}$")

BLOCKED_QUERY_TOKENS = frozenset(
    {
        "select",
        "insert",
        "update",
        "delete",
        "drop",
        "union",
        "users",
        "password",
        "--",
        ";",
    }
)
