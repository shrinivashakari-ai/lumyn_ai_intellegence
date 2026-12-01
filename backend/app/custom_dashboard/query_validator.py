from __future__ import annotations

import re
import calendar
from datetime import date
from typing import Any

from app.custom_dashboard.analytics_tables import RAW_HYPERTABLES
from app.custom_dashboard.constants import (
    ALLOWED_GRANULARITIES,
    BLOCKED_QUERY_TOKENS,
    DEFAULT_GRANULARITY,
    SEMANTIC_KEY_PATTERN,
)
from app.custom_dashboard.registry import SemanticRegistry, load_semantic_registry
from app.custom_dashboard.schemas import (
    ALLOWED_AGGREGATIONS,
    ALLOWED_FILTER_DIMENSIONS,
    ALLOWED_RANKING_DIRECTIONS,
    DashboardQueryRequest,
    MetricQuerySpec,
    RankingSpec,
    QueryValidationError,
    QueryValidationResult,
    ValidationErrorDetail,
)
from sqlalchemy.orm import Session


def _error(field: str, message: str) -> ValidationErrorDetail:
    return ValidationErrorDetail(field=field, message=message)


def _contains_blocked_token(value: str) -> bool:
    lowered = value.lower()
    for token in BLOCKED_QUERY_TOKENS:
        if token in lowered:
            return True
    if re.search(r"['\"`;]", value):
        return True
    return False


def _validate_semantic_key(field: str, value: str) -> ValidationErrorDetail | None:
    if not value or not isinstance(value, str):
        return _error(field, "Value must be a non-empty string")
    if _contains_blocked_token(value):
        return _error(field, "Value contains blocked SQL or table reference patterns")
    if not SEMANTIC_KEY_PATTERN.match(value):
        return _error(field, "Value must be a lowercase semantic key (letters, numbers, underscore)")
    return None


def _normalize_metrics(
    metrics: list[str | MetricQuerySpec],
) -> tuple[list[MetricQuerySpec] | None, list[ValidationErrorDetail]]:
    normalized: list[MetricQuerySpec] = []
    errors: list[ValidationErrorDetail] = []

    for index, metric in enumerate(metrics):
        field = f"metrics[{index}]"
        if isinstance(metric, str):
            key_error = _validate_semantic_key(field, metric)
            if key_error:
                errors.append(key_error)
                continue
            normalized.append(MetricQuerySpec(name=metric))
            continue

        if isinstance(metric, MetricQuerySpec):
            key_error = _validate_semantic_key(f"{field}.name", metric.name)
            if key_error:
                errors.append(key_error)
                continue
            if metric.aggregation is not None:
                aggregation = metric.aggregation.upper()
                if aggregation not in ALLOWED_AGGREGATIONS:
                    errors.append(
                        _error(
                            f"{field}.aggregation",
                            "Aggregation must be one of SUM, AVG, MAX, MIN, COUNT",
                        )
                    )
                    continue
                metric = MetricQuerySpec(name=metric.name, aggregation=aggregation)
            normalized.append(metric)
            continue

        errors.append(_error(field, "Metric must be a semantic key string or metric object"))

    if not normalized and not errors:
        errors.append(_error("metrics", "At least one metric is required"))

    return (normalized if not errors else None, errors)


def _validate_filters(
    filters: dict[str, Any] | None,
    *,
    dataset_key: str,
    registry: SemanticRegistry,
) -> list[ValidationErrorDetail]:
    if filters is None:
        return []

    errors: list[ValidationErrorDetail] = []
    for key, value in filters.items():
        key_error = _validate_semantic_key(f"filters.{key}", key)
        if key_error:
            errors.append(key_error)
            continue
        if key not in ALLOWED_FILTER_DIMENSIONS:
            errors.append(
                _error(
                    f"filters.{key}",
                    f"Filter '{key}' is not allowed. Allowed filters: {', '.join(sorted(ALLOWED_FILTER_DIMENSIONS))}",
                )
            )
            continue
        if not registry.has_dimension(dataset_key, key):
            errors.append(
                _error(
                    f"filters.{key}",
                    f"Filter dimension '{key}' is not available for dataset '{dataset_key}'",
                )
            )
            continue
        if not isinstance(value, list) or not value:
            errors.append(_error(f"filters.{key}", "Filter value must be a non-empty list of IDs"))
            continue
        for index, item in enumerate(value):
            if isinstance(item, bool):
                errors.append(_error(f"filters.{key}[{index}]", "Filter ID must be an integer"))
                continue
            if isinstance(item, str):
                if _contains_blocked_token(item):
                    errors.append(
                        _error(f"filters.{key}[{index}]", "Filter value contains blocked patterns")
                    )
                    continue
                if not item.isdigit():
                    errors.append(_error(f"filters.{key}[{index}]", "Filter ID must be an integer"))
                continue
            if not isinstance(item, int):
                errors.append(_error(f"filters.{key}[{index}]", "Filter ID must be an integer"))
    return errors


def _validate_and_normalize_ranking(
    ranking: RankingSpec | None,
    *,
    resolved_metrics: list[MetricQuerySpec] | None,
) -> tuple[list[ValidationErrorDetail], RankingSpec | None]:
    """Validate ranking and normalize for persistence/execution.

    Absent ranking or ``enabled=false`` → ``None`` (query behavior unchanged).
    """
    if ranking is None or not ranking.enabled:
        return [], None

    errors: list[ValidationErrorDetail] = []
    if not resolved_metrics:
        errors.append(
            _error(
                "ranking",
                "Ranking requires at least one valid metric on the query",
            )
        )
        return errors, None

    metric_keys = [m.name for m in resolved_metrics if m.name]
    metric_key = ranking.metric_key
    if metric_key is None or metric_key == "":
        metric_key = metric_keys[0]
    else:
        key_error = _validate_semantic_key("ranking.metric_key", metric_key)
        if key_error:
            errors.append(key_error)
        elif metric_key not in metric_keys:
            errors.append(
                _error(
                    "ranking.metric_key",
                    f"Metric '{metric_key}' is not among the query metrics: {', '.join(metric_keys)}",
                )
            )

    direction = (ranking.direction or "desc").strip().lower()
    if direction not in ALLOWED_RANKING_DIRECTIONS:
        errors.append(_error("ranking.direction", "direction must be 'asc' or 'desc'"))

    # limit already constrained by RankingSpec; re-check for safety
    if ranking.limit is not None and ranking.limit < 1:
        errors.append(_error("ranking.limit", "limit must be a positive integer (>= 1) or null"))

    if errors:
        return errors, None

    return [], RankingSpec(
        enabled=True,
        direction=direction,
        limit=ranking.limit,
        metric_key=metric_key,
    )


def validate_dashboard_query(
    request: DashboardQueryRequest,
    registry: SemanticRegistry,
) -> QueryValidationResult:
    errors: list[ValidationErrorDetail] = []

    dataset_error = _validate_semantic_key("dataset", request.dataset)
    if dataset_error:
        errors.append(dataset_error)
        return QueryValidationResult(valid=False, errors=errors)

    if request.dataset in RAW_HYPERTABLES:
        errors.append(
            _error(
                "dataset",
                f"Dataset '{request.dataset}' is not available. Raw analytics tables cannot be queried.",
            )
        )
        return QueryValidationResult(valid=False, errors=errors)

    dataset = registry.get_dataset(request.dataset)
    if dataset is None:
        errors.append(_error("dataset", f"Unknown dataset '{request.dataset}'"))
        return QueryValidationResult(valid=False, errors=errors)

    normalized_metrics, metric_errors = _normalize_metrics(request.metrics)
    errors.extend(metric_errors)

    if normalized_metrics:
        for index, metric in enumerate(normalized_metrics):
            definition = registry.get_metric(request.dataset, metric.name)
            field = f"metrics[{index}]"
            if definition is None:
                errors.append(
                    _error(field, f"Metric '{metric.name}' is not defined for dataset '{request.dataset}'")
                )
                continue

            aggregation = (
                metric.aggregation.upper()
                if metric.aggregation
                else (definition.default_aggregation or "")
            )
            if not aggregation:
                errors.append(_error(f"{field}.aggregation", "Aggregation is required"))
                continue
            if aggregation not in definition.allowed_aggregations:
                allowed = ", ".join(definition.allowed_aggregations)
                errors.append(
                    _error(
                        f"{field}.aggregation",
                        f"Aggregation '{aggregation}' is not allowed for metric '{metric.name}'. Allowed: {allowed}",
                    )
                )

    for index, dimension in enumerate(request.dimensions):
        field = f"dimensions[{index}]"
        dimension_error = _validate_semantic_key(field, dimension)
        if dimension_error:
            errors.append(dimension_error)
            continue
        if dimension == "period" and request.period_comparison == "month_over_month":
            continue
        if not registry.has_dimension(request.dataset, dimension):
            errors.append(
                _error(field, f"Dimension '{dimension}' is not allowed for dataset '{request.dataset}'")
            )

    if request.period_comparison == "month_over_month":
        if request.dimensions != ["period"]:
            errors.append(
                _error(
                    "dimensions",
                    "Month-over-month comparison requires only the 'period' dimension",
                )
            )
        range_spec = request.time_range_spec or request.time_range
        if range_spec is None:
            errors.append(
                _error(
                    "time_range",
                    "Month-over-month comparison requires one complete calendar month",
                )
            )
        else:
            try:
                start = date.fromisoformat(range_spec.start[:10])
                end = date.fromisoformat(range_spec.end[:10])
                last_day = calendar.monthrange(start.year, start.month)[1]
                if (
                    end.year != start.year
                    or end.month != start.month
                    or start.day != 1
                    or end.day != last_day
                ):
                    raise ValueError
            except ValueError:
                errors.append(
                    _error(
                        "time_range",
                        "Month-over-month comparison requires the full current calendar month",
                    )
                )

    granularity = request.granularity
    if granularity is not None:
        granularity_error = _validate_semantic_key("granularity", granularity)
        if granularity_error:
            errors.append(granularity_error)
        elif granularity not in ALLOWED_GRANULARITIES.get(request.dataset, frozenset()):
            allowed = ", ".join(sorted(ALLOWED_GRANULARITIES.get(request.dataset, frozenset())))
            errors.append(
                _error(
                    "granularity",
                    f"Granularity '{granularity}' is not allowed for dataset '{request.dataset}'. Allowed: {allowed}",
                )
            )

    errors.extend(
        _validate_filters(
            request.filters,
            dataset_key=request.dataset,
            registry=registry,
        )
    )

    # Resolve metrics before ranking validation so metric_key can default / be checked.
    resolved_metrics: list[MetricQuerySpec] | None = None
    if normalized_metrics is not None and not metric_errors:
        resolved_metrics = []
        for index, metric in enumerate(normalized_metrics):
            definition = registry.get_metric(request.dataset, metric.name)
            field = f"metrics[{index}]"
            if definition is None:
                # Already reported above when iterating metrics with registry.
                continue
            aggregation = (
                metric.aggregation.upper()
                if metric.aggregation
                else (definition.default_aggregation or "")
            )
            if not aggregation or aggregation not in definition.allowed_aggregations:
                # Already reported above.
                continue
            resolved_metrics.append(
                MetricQuerySpec(
                    name=metric.name,
                    aggregation=aggregation,
                )
            )

    ranking_errors, normalized_ranking = _validate_and_normalize_ranking(
        request.ranking,
        resolved_metrics=resolved_metrics,
    )
    errors.extend(ranking_errors)

    if errors:
        return QueryValidationResult(valid=False, errors=errors)

    assert resolved_metrics is not None and len(resolved_metrics) > 0

    normalized = DashboardQueryRequest(
        dataset=request.dataset,
        metrics=resolved_metrics,
        dimensions=request.dimensions,
        filters=request.filters,
        time_range=request.time_range,
        start_date=request.start_date,
        end_date=request.end_date,
        granularity=granularity or DEFAULT_GRANULARITY.get(request.dataset),
        ranking=normalized_ranking,
        period_comparison=request.period_comparison,
    )
    return QueryValidationResult(valid=True, errors=[], normalized=normalized)


def validate_dashboard_query_from_db(
    db: Session,
    request: DashboardQueryRequest,
) -> QueryValidationResult:
    registry = load_semantic_registry(db)
    return validate_dashboard_query(request, registry)
