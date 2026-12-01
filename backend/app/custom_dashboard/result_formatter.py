"""Format SQLAlchemy query rows into generic chart dataset."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any

from app.custom_dashboard.registry import MetricDefinition
from app.custom_dashboard.schemas import (
    DashboardQueryResult,
    ResultColumn,
)


def _serialize_value(value: Any) -> Any:
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if value is None:
        return None
    if isinstance(value, float):
        return round(value, 4)
    return value


def format_query_result(
    rows: list[Any],
    dimension_keys: list[str],
    metrics: list[MetricDefinition],
) -> DashboardQueryResult:
    columns: list[ResultColumn] = []
    for dimension_key in dimension_keys:
        columns.append(ResultColumn(key=dimension_key, type="dimension"))

    metric_units = {metric.key: metric.unit for metric in metrics}
    for metric in metrics:
        columns.append(
            ResultColumn(
                key=metric.key,
                type="metric",
                unit=metric_units.get(metric.key),
            )
        )

    formatted_rows: list[dict[str, Any]] = []
    for row in rows:
        mapping = row._mapping if hasattr(row, "_mapping") else row
        item: dict[str, Any] = {}
        for column in columns:
            item[column.key] = _serialize_value(mapping.get(column.key))
        formatted_rows.append(item)

    return DashboardQueryResult(columns=columns, rows=formatted_rows)
