"""Resolve analytics fact source from dataset and granularity."""

from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy import Table

from app.custom_dashboard.analytics_tables import ANALYTICS_TABLES, RAW_HYPERTABLES
from app.custom_dashboard.constants import ANALYTICS_FACTS, DATASET_ANALYTICS_SOURCES


@dataclass(frozen=True)
class ResolvedSource:
    dataset_key: str
    source_key: str
    table: Table
    time_column: str
    base_grain: str


def resolve_analytics_source(dataset_key: str, granularity: str) -> ResolvedSource:
    if dataset_key in RAW_HYPERTABLES or dataset_key not in DATASET_ANALYTICS_SOURCES:
        raise ValueError(f"Dataset '{dataset_key}' is not allowed for custom dashboard queries")

    routing = DATASET_ANALYTICS_SOURCES[dataset_key]
    granularity = granularity.lower()

    if dataset_key == "space_utilization":
        source_key = (
            routing["hourly_source"] if granularity == "hour" else routing["daily_source"]
        )
        if source_key is None:
            raise ValueError(f"No analytics source configured for dataset '{dataset_key}'")
        return ResolvedSource(
            dataset_key=dataset_key,
            source_key=source_key,
            table=ANALYTICS_TABLES[source_key],
            time_column="bucket" if granularity == "hour" else "date",
            base_grain="hour" if granularity == "hour" else "day",
        )

    if granularity == "hour":
        source_key = routing["hourly_source"]
        base_grain = "hour"
    else:
        source_key = routing["daily_source"]
        base_grain = "day"

    if source_key is None or source_key not in ANALYTICS_FACTS:
        raise ValueError(
            f"Granularity '{granularity}' is not supported for dataset '{dataset_key}'"
        )

    return ResolvedSource(
        dataset_key=dataset_key,
        source_key=source_key,
        table=ANALYTICS_TABLES[source_key],
        time_column="bucket",
        base_grain=base_grain,
    )
