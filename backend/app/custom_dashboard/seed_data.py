"""Seed definitions for dashboard semantic model (Phase 2)."""

from __future__ import annotations

from typing import Any


def _metric(
    key: str,
    display_name: str,
    *,
    internal_column: str | None,
    unit: str | None,
    allowed_aggregations: list[str],
    default_aggregation: str,
    calculation_config: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "key": key,
        "display_name": display_name,
        "internal_column": internal_column,
        "value_type": "number",
        "unit": unit,
        "allowed_aggregations": allowed_aggregations,
        "default_aggregation": default_aggregation,
        "calculation_config": calculation_config,
        "enabled": True,
    }


def _dimension(
    key: str,
    display_name: str,
    dimension_type: str,
    join_config: dict[str, Any],
) -> dict[str, Any]:
    return {
        "key": key,
        "display_name": display_name,
        "dimension_type": dimension_type,
        "join_config": join_config,
        "enabled": True,
    }


_TIME_JOIN = {
    "analytics_column": "bucket",
    "dimension_type": "time",
}

_AREA_JOIN = {
    "analytics_column": "area_id",
    "join_table": "areas",
    "display_column": "name",
}

_FLOOR_JOIN = {
    "analytics_column": "floor_id",
    "join_table": "floors",
    "display_column": "name",
}

_PROCESSOR_JOIN = {
    "analytics_column": "processor_id",
    "join_table": "processors",
    "display_column": "name",
}


SEMANTIC_SEED_DATA: list[dict[str, Any]] = [
    {
        "key": "energy_usage",
        "display_name": "Energy Usage",
        "description": "Energy consumption and savings from hourly and daily analytics summaries.",
        "enabled": True,
        "metrics": [
            _metric(
                "consumption",
                "Energy Consumption",
                internal_column="total_energy_consumed",
                unit="Wh",
                allowed_aggregations=["SUM", "AVG"],
                default_aggregation="SUM",
            ),
            _metric(
                "savings",
                "Energy Saved",
                internal_column="total_energy_saved",
                unit="Wh",
                allowed_aggregations=["SUM", "AVG"],
                default_aggregation="SUM",
            ),
            _metric(
                "avg_power",
                "Average Power",
                internal_column="avg_power",
                unit="W",
                allowed_aggregations=["AVG"],
                default_aggregation="AVG",
            ),
            _metric(
                "peak_power",
                "Peak Power",
                internal_column="peak_power",
                unit="W",
                allowed_aggregations=["MAX"],
                default_aggregation="MAX",
            ),
        ],
        "dimensions": [
            _dimension("time", "Time", "time", _TIME_JOIN),
            _dimension("area", "Area", "entity", _AREA_JOIN),
            _dimension("floor", "Floor", "entity", _FLOOR_JOIN),
            _dimension("processor", "Processor", "entity", _PROCESSOR_JOIN),
        ],
    },
    {
        "key": "space_utilization",
        "display_name": "Space Utilization",
        "description": (
            "Space utilization and observed unoccupied duration from occupancy "
            "event intervals. Availability describes observed intervals, not "
            "calendar or reservation availability."
        ),
        "enabled": True,
        "metrics": [
            _metric(
                "utilization_percentage",
                "Utilization Percentage",
                internal_column=None,
                unit="%",
                # AVG = mean of per-area (or per-row) utilization ratios — used when
                # comparing / rolling up area groups (e.g. average workstation util).
                allowed_aggregations=["SUM", "AVG"],
                default_aggregation="SUM",
                calculation_config={
                    "type": "ratio_sum",
                    "numerator_column": "occupied_seconds",
                    "denominator_column": "available_seconds",
                    "multiply": 100,
                },
            ),
            _metric(
                "availability_percentage",
                "Observed Availability Percentage",
                internal_column=None,
                unit="%",
                allowed_aggregations=["SUM", "AVG"],
                default_aggregation="SUM",
                calculation_config={
                    "type": "ratio_difference_sum",
                    "numerator_column": "available_seconds",
                    "subtract_column": "occupied_seconds",
                    "denominator_column": "available_seconds",
                    "multiply": 100,
                },
            ),
            _metric(
                "occupied_hours",
                "Occupied Hours",
                internal_column=None,
                unit="h",
                allowed_aggregations=["SUM", "AVG"],
                default_aggregation="SUM",
                calculation_config={
                    "type": "sum_divide",
                    "column": "occupied_seconds",
                    "divide_by": 3600,
                },
            ),
            _metric(
                "unoccupied_hours",
                "Unoccupied Hours",
                internal_column=None,
                unit="h",
                allowed_aggregations=["SUM"],
                default_aggregation="SUM",
                calculation_config={
                    "type": "difference_sum",
                    "left_column": "available_seconds",
                    "right_column": "occupied_seconds",
                    "divide_by": 3600,
                },
            ),
            _metric(
                "observed_hours",
                "Observed Hours",
                internal_column=None,
                unit="h",
                allowed_aggregations=["SUM"],
                default_aggregation="SUM",
                calculation_config={
                    "type": "sum_divide",
                    "column": "available_seconds",
                    "divide_by": 3600,
                },
            ),
        ],
        "dimensions": [
            _dimension("time", "Time", "time", {"analytics_column": "date", "dimension_type": "time"}),
            _dimension("area", "Area", "entity", _AREA_JOIN),
            _dimension("floor", "Floor", "entity", _FLOOR_JOIN),
            _dimension("processor", "Processor", "entity", _PROCESSOR_JOIN),
        ],
    },
    {
        "key": "occupancy_trend",
        "display_name": "Occupancy Trend",
        "description": "Occupancy sample trends from hourly and daily analytics summaries.",
        "enabled": True,
        "metrics": [
            _metric(
                "occupied_samples",
                "Occupied Samples",
                internal_column="occupied_samples",
                unit=None,
                allowed_aggregations=["SUM"],
                default_aggregation="SUM",
            ),
            _metric(
                "empty_samples",
                "Empty Samples",
                internal_column="empty_samples",
                unit=None,
                allowed_aggregations=["SUM"],
                default_aggregation="SUM",
            ),
            _metric(
                "occupancy_count",
                "Occupancy Count",
                internal_column="total_samples",
                unit=None,
                allowed_aggregations=["SUM"],
                default_aggregation="SUM",
            ),
        ],
        "dimensions": [
            _dimension("time", "Time", "time", _TIME_JOIN),
            _dimension("area", "Area", "entity", _AREA_JOIN),
            _dimension("floor", "Floor", "entity", _FLOOR_JOIN),
        ],
    },
]
