"""Build SQLAlchemy metric aggregation expressions from semantic definitions."""

from __future__ import annotations

from typing import Any

from sqlalchemy import ColumnElement, Table, cast, func
from sqlalchemy.types import Numeric

from app.custom_dashboard.registry import MetricDefinition

_AGGREGATION_BUILDERS = {
    "SUM": lambda column: func.sum(column),
    "AVG": lambda column: func.avg(column),
    "MIN": lambda column: func.min(column),
    "MAX": lambda column: func.max(column),
    "COUNT": lambda column: func.count(column),
}


def _resolve_internal_column(table: Table, column_name: str) -> ColumnElement[Any]:
    if column_name not in table.c:
        raise ValueError(f"Internal analytics column '{column_name}' is not available")
    return table.c[column_name]


def build_metric_expression(
    metric: MetricDefinition,
    aggregation: str,
    source_table: Table,
) -> ColumnElement[Any]:
    aggregation = aggregation.upper()
    if aggregation not in _AGGREGATION_BUILDERS:
        raise ValueError(f"Unsupported aggregation '{aggregation}'")

    if metric.calculation_config:
        return _build_calculated_expression(metric, aggregation, source_table)

    if not metric.internal_column:
        raise ValueError(f"Metric '{metric.key}' has no internal column mapping")

    column = _resolve_internal_column(source_table, metric.internal_column)
    return _AGGREGATION_BUILDERS[aggregation](column).label(metric.key)


def _build_calculated_expression(
    metric: MetricDefinition,
    aggregation: str,
    source_table: Table,
) -> ColumnElement[Any]:
    config = metric.calculation_config or {}
    calc_type = config.get("type")

    if calc_type == "ratio_sum":
        numerator = _resolve_internal_column(source_table, config["numerator_column"])
        denominator = _resolve_internal_column(source_table, config["denominator_column"])
        multiply = float(config.get("multiply", 1))

        # SUM (default): weighted utilization — total occupied / total available.
        # AVG: mean of per-row ratios (e.g. average across areas in a group).
        if aggregation == "AVG":
            row_ratio = cast(numerator, Numeric) / func.nullif(cast(denominator, Numeric), 0)
            expression = func.avg(row_ratio * multiply)
            return expression.label(metric.key)

        numerator_sum = func.sum(numerator)
        denominator_sum = func.sum(denominator)
        ratio = cast(numerator_sum, Numeric) / func.nullif(cast(denominator_sum, Numeric), 0)
        expression = ratio * multiply
        return expression.label(metric.key)

    if calc_type == "ratio_difference_sum":
        numerator_left = _resolve_internal_column(
            source_table, config["numerator_column"]
        )
        numerator_right = _resolve_internal_column(
            source_table, config["subtract_column"]
        )
        denominator = _resolve_internal_column(source_table, config["denominator_column"])
        multiply = float(config.get("multiply", 1))
        if aggregation == "AVG":
            numerator = cast(numerator_left, Numeric) - cast(numerator_right, Numeric)
            ratio = numerator / func.nullif(cast(denominator, Numeric), 0)
            return func.avg(ratio * multiply).label(metric.key)

        numerator = func.sum(numerator_left) - func.sum(numerator_right)
        denominator_sum = func.sum(denominator)
        ratio = cast(numerator, Numeric) / func.nullif(
            cast(denominator_sum, Numeric), 0
        )
        return (ratio * multiply).label(metric.key)

    if calc_type == "difference_sum":
        left = _resolve_internal_column(source_table, config["left_column"])
        right = _resolve_internal_column(source_table, config["right_column"])
        divide_by = float(config.get("divide_by", 1))
        expression = (func.sum(left) - func.sum(right)) / divide_by
        return expression.label(metric.key)

    if calc_type == "sum_divide":
        column = _resolve_internal_column(source_table, config["column"])
        divide_by = float(config.get("divide_by", 1))
        aggregate = _AGGREGATION_BUILDERS[aggregation](column)
        return (aggregate / divide_by).label(metric.key)

    raise ValueError(f"Unsupported calculation type '{calc_type}' for metric '{metric.key}'")
