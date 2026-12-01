"""Custom dashboard query execution coordinator (Phase 3 + 5.5 hardening + Phase 2 ranking)."""

from __future__ import annotations

import time
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy.orm import Session

from app.custom_dashboard.aggregation_engine import build_metric_expression
from app.custom_dashboard.dimension_resolver import (
    apply_dimension_joins,
    apply_semantic_filters,
    apply_time_range_filter,
    resolve_dimensions,
)
from app.custom_dashboard.persistence_service import touch_widget_refreshed
from app.custom_dashboard.query_cache import get_query_cache, resolve_cache_ttl_seconds
from app.custom_dashboard.query_guardrails import (
    ensure_query_within_limits,
    parse_time_range,
)
from app.custom_dashboard.query_logging import QueryExecutionMetrics, log_query_execution
from app.custom_dashboard.query_permissions import QueryAccessContext, resolve_query_access
from app.custom_dashboard.query_validator import validate_dashboard_query_from_db
from app.custom_dashboard.registry import MetricDefinition, SemanticRegistry, load_semantic_registry
from app.custom_dashboard.result_formatter import format_query_result
from app.custom_dashboard.schemas import (
    BatchQueryItem,
    BatchQueryRequest,
    BatchQueryResponse,
    BatchQueryResultItem,
    DashboardQueryRequest,
    DashboardQueryResult,
    QueryValidationError,
    RankingSpec,
    ResultColumn,
    TimeRangeSpec,
)
from app.custom_dashboard.location_series_split import apply_time_location_series_split
from app.custom_dashboard.source_resolver import ResolvedSource, resolve_analytics_source
from app.models.user_model import User


@dataclass(frozen=True)
class QueryExecutionPlan:
    dataset_key: str
    source_key: str
    granularity: str
    dimension_keys: list[str]
    metric_keys: list[str]


@dataclass(frozen=True)
class _ExecutedQuery:
    result: DashboardQueryResult
    metrics: QueryExecutionMetrics


@dataclass(frozen=True)
class _BuiltAggregatedQuery:
    query: Any
    source: ResolvedSource
    metric_definitions: list[MetricDefinition]
    metric_keys: list[str]
    metric_expressions: list[Any]
    dimension_keys: list[str]


def build_execution_plan(request: DashboardQueryRequest) -> QueryExecutionPlan:
    source = resolve_analytics_source(request.dataset, request.granularity or "day")
    return QueryExecutionPlan(
        dataset_key=request.dataset,
        source_key=source.source_key,
        granularity=request.granularity or "day",
        dimension_keys=list(request.dimensions),
        metric_keys=[metric.name for metric in request.metrics],
    )


def execute_dashboard_query(
    db: Session,
    request: DashboardQueryRequest,
    user: User,
    *,
    use_cache: bool = True,
    log_execution: bool = True,
) -> DashboardQueryResult:
    validation = validate_dashboard_query_from_db(db, request)
    if not validation.valid or validation.normalized is None:
        raise QueryValidationError(validation.errors)

    normalized = validation.normalized
    access = resolve_query_access(db, user)
    ensure_query_within_limits(db, normalized, access)

    cache = get_query_cache()
    if use_cache:
        cached = cache.get(user.id, access, normalized)
        if cached is not None:
            if log_execution:
                log_query_execution(
                    db,
                    user_id=user.id,
                    metrics=QueryExecutionMetrics(
                        dataset=normalized.dataset,
                        source_table=resolve_analytics_source(
                            normalized.dataset,
                            normalized.granularity or "day",
                        ).source_key,
                        execution_time_ms=0,
                        row_count=len(cached.rows),
                        cache_hit=True,
                    ),
                )
            return cached

    if normalized.period_comparison == "month_over_month":
        executed = _execute_month_over_month_query(db, normalized, user, access)
    else:
        executed = _execute_dashboard_query_uncached(db, normalized, user, access)
    result = executed.result

    if use_cache:
        cache.set(
            user.id,
            access,
            normalized,
            result,
            ttl_seconds=resolve_cache_ttl_seconds(normalized),
        )

    if log_execution:
        log_query_execution(db, user_id=user.id, metrics=executed.metrics)

    return result


def execute_dashboard_query_batch(
    db: Session,
    payload: BatchQueryRequest,
    user: User,
) -> BatchQueryResponse:
    results: list[BatchQueryResultItem] = []
    for item in payload.queries:
        try:
            result = execute_dashboard_query(db, item.query, user, use_cache=True, log_execution=True)
            try:
                touch_widget_refreshed(db, user, item.widget_id)
            except LookupError:
                pass
            results.append(
                BatchQueryResultItem(
                    widget_id=item.widget_id,
                    result=result,
                    cache_hit=bool(result.cache_hit),
                    execution_time_ms=result.execution_time_ms,
                )
            )
        except QueryValidationError as exc:
            results.append(
                BatchQueryResultItem(
                    widget_id=item.widget_id,
                    error="; ".join(error.message for error in exc.errors),
                )
            )
        except Exception as exc:
            results.append(
                BatchQueryResultItem(
                    widget_id=item.widget_id,
                    error=str(exc),
                )
            )
    return BatchQueryResponse(results=results)


def apply_ranking_to_query(
    query: Any,
    ranking: RankingSpec | None,
    metric_keys: list[str],
    metric_expressions: list[Any],
) -> Any:
    """Apply ORDER BY / LIMIT after aggregation using the SELECT metric expression.

    When ranking is absent or disabled, returns ``query`` unchanged (no ORDER BY / LIMIT).
    """
    if ranking is None or not ranking.enabled:
        return query

    metric_key = ranking.metric_key
    if not metric_key:
        raise ValueError("Ranking requires metric_key when enabled")

    try:
        index = metric_keys.index(metric_key)
    except ValueError as exc:
        raise ValueError(
            f"Ranking metric '{metric_key}' was not found among query metrics: {', '.join(metric_keys)}"
        ) from exc

    expression = metric_expressions[index]
    direction = (ranking.direction or "desc").strip().lower()
    if direction == "asc":
        query = query.order_by(expression.asc())
    else:
        query = query.order_by(expression.desc())

    if ranking.limit is not None:
        query = query.limit(int(ranking.limit))

    return query


def _build_aggregated_query(
    db: Session,
    normalized: DashboardQueryRequest,
    access: QueryAccessContext,
    registry: SemanticRegistry,
) -> _BuiltAggregatedQuery:
    """Build SELECT + joins + filters + permissions + GROUP BY (before ranking)."""
    source = resolve_analytics_source(normalized.dataset, normalized.granularity or "day")
    # ≤4 scoped areas/floors → GROUP BY time + location (separate series);
    # >4 → time only (combined), matching classic energy charts.
    split_dimensions = apply_time_location_series_split(
        list(normalized.dimensions or []),
        normalized.filters,
    )
    dimension_plan = resolve_dimensions(
        split_dimensions,
        source,
        normalized.granularity or "day",
    )

    metric_definitions: list[MetricDefinition] = []
    metric_expressions: list[Any] = []
    metric_keys: list[str] = []
    for metric_request in normalized.metrics:
        metric_definition = registry.get_metric(normalized.dataset, metric_request.name)
        if metric_definition is None:
            raise ValueError(f"Metric '{metric_request.name}' is not defined")
        metric_definitions.append(metric_definition)
        metric_keys.append(metric_definition.key)
        metric_expressions.append(
            build_metric_expression(
                metric_definition,
                metric_request.aggregation or metric_definition.default_aggregation or "SUM",
                source.table,
            )
        )

    select_columns = [binding.label for binding in dimension_plan.bindings] + metric_expressions
    query = db.query(*select_columns).select_from(source.table)
    query = apply_dimension_joins(query, source, dimension_plan)

    time_range = parse_time_range(normalized)
    if time_range is not None:
        query = apply_time_range_filter(
            query,
            source,
            time_range.start,
            time_range.end,
        )

    query = apply_semantic_filters(query, source, normalized.filters, dimension_plan)
    query = _apply_access_filters(query, source, access)

    group_by_columns = []
    for binding in dimension_plan.bindings:
        group_by_columns.extend(binding.group_by)
    if group_by_columns:
        query = query.group_by(*group_by_columns)
        if not normalized.ranking or not normalized.ranking.enabled:
            time_columns = [
                column
                for binding in dimension_plan.bindings
                if binding.key == "time"
                for column in binding.group_by
            ]
            other_columns = [
                column
                for binding in dimension_plan.bindings
                if binding.key != "time"
                for column in binding.group_by
            ]
            query = query.order_by(*(time_columns + other_columns))

    return _BuiltAggregatedQuery(
        query=query,
        source=source,
        metric_definitions=metric_definitions,
        metric_keys=metric_keys,
        metric_expressions=metric_expressions,
        dimension_keys=[binding.key for binding in dimension_plan.bindings],
    )


def _execute_dashboard_query_uncached(
    db: Session,
    normalized: DashboardQueryRequest,
    user: User,
    access: QueryAccessContext | None = None,
) -> _ExecutedQuery:
    started = time.perf_counter()
    access = access or resolve_query_access(db, user)
    split_dimensions = apply_time_location_series_split(
        list(normalized.dimensions or []),
        normalized.filters,
    )
    if split_dimensions != list(normalized.dimensions or []):
        normalized = normalized.model_copy(update={"dimensions": split_dimensions})
    ensure_query_within_limits(db, normalized, access)

    registry = load_semantic_registry(db)
    built = _build_aggregated_query(db, normalized, access, registry)
    query = apply_ranking_to_query(
        built.query,
        normalized.ranking,
        built.metric_keys,
        built.metric_expressions,
    )

    rows = query.all()
    result = format_query_result(
        rows,
        built.dimension_keys,
        built.metric_definitions,
    )
    elapsed_ms = int((time.perf_counter() - started) * 1000)
    result = result.model_copy(
        update={
            "cache_hit": False,
            "execution_time_ms": elapsed_ms,
        }
    )
    metrics = QueryExecutionMetrics(
        dataset=normalized.dataset,
        source_table=built.source.source_key,
        execution_time_ms=elapsed_ms,
        row_count=len(result.rows),
        cache_hit=False,
    )
    return _ExecutedQuery(result=result, metrics=metrics)


def _execute_month_over_month_query(
    db: Session,
    normalized: DashboardQueryRequest,
    user: User,
    access: QueryAccessContext,
) -> _ExecutedQuery:
    periods = _month_comparison_windows(normalized)
    started = time.perf_counter()
    results: list[tuple[str, DashboardQueryResult]] = []
    for period_start, period_end in periods:
        period_request = normalized.model_copy(
            update={
                "dimensions": [],
                "time_range": TimeRangeSpec(
                    start=period_start.isoformat(),
                    end=period_end.isoformat(),
                ),
                "time_range_spec": TimeRangeSpec(
                    start=period_start.isoformat(),
                    end=period_end.isoformat(),
                ),
                "period_comparison": None,
            }
        )
        executed_period = _execute_dashboard_query_uncached(
            db,
            period_request,
            user,
            access,
        )
        results.append(
            (period_start.strftime("%b %Y"), executed_period.result)
        )

    metric_columns = results[0][1].columns
    columns = [ResultColumn(key="period", type="dimension"), *metric_columns]
    rows: list[dict[str, Any]] = []
    for label, result in results:
        values = result.rows[0] if result.rows else {}
        rows.append(
            {
                "period": label,
                **{column.key: values.get(column.key) for column in metric_columns},
            }
        )

    elapsed_ms = int((time.perf_counter() - started) * 1000)
    result = DashboardQueryResult(
        columns=columns,
        rows=rows,
        cache_hit=False,
        execution_time_ms=elapsed_ms,
    )
    metrics = QueryExecutionMetrics(
        dataset=normalized.dataset,
        source_table=resolve_analytics_source(
            normalized.dataset,
            normalized.granularity or "day",
        ).source_key,
        execution_time_ms=elapsed_ms,
        row_count=len(rows),
        cache_hit=False,
    )
    return _ExecutedQuery(result=result, metrics=metrics)


def _month_comparison_windows(
    normalized: DashboardQueryRequest,
) -> tuple[tuple[date, date], tuple[date, date]]:
    parsed = parse_time_range(normalized)
    if parsed is None:
        raise ValueError("Month-over-month comparison requires a time range")

    current_start = parsed.start.date() if isinstance(parsed.start, datetime) else parsed.start
    current_end = parsed.end.date() if isinstance(parsed.end, datetime) else parsed.end
    if not isinstance(current_start, date) or not isinstance(current_end, date):
        raise ValueError("Month-over-month comparison requires calendar dates")

    previous_end = current_start - timedelta(days=1)
    previous_start = previous_end.replace(day=1)
    return (
        (previous_start, previous_end),
        (current_start, current_end),
    )


def _apply_access_filters(query, source: ResolvedSource, access: QueryAccessContext):
    if access.allowed_area_ids is not None:
        if not access.allowed_area_ids:
            return query.filter(source.table.c.area_id == -1)
        query = query.filter(source.table.c.area_id.in_(access.allowed_area_ids))

    if (
        access.allowed_processor_ids is not None
        and "processor_id" in source.table.c
    ):
        if not access.allowed_processor_ids:
            return query.filter(source.table.c.processor_id == -1)
        query = query.filter(
            source.table.c.processor_id.in_(access.allowed_processor_ids)
        )

    return query


def compile_dashboard_query_sql(
    db: Session,
    request: DashboardQueryRequest,
    user: User,
) -> tuple[QueryExecutionPlan, str]:
    """Debug helper: validate and compile SQL without executing."""
    from sqlalchemy.dialects import postgresql

    validation = validate_dashboard_query_from_db(db, request)
    if not validation.valid or validation.normalized is None:
        raise QueryValidationError(validation.errors)

    normalized = validation.normalized
    access = resolve_query_access(db, user)
    ensure_query_within_limits(db, normalized, access)

    registry = load_semantic_registry(db)
    built = _build_aggregated_query(db, normalized, access, registry)
    query = apply_ranking_to_query(
        built.query,
        normalized.ranking,
        built.metric_keys,
        built.metric_expressions,
    )

    compiled = query.statement.compile(
        dialect=postgresql.dialect(),
        compile_kwargs={"literal_binds": True},
    )
    plan = build_execution_plan(normalized)
    return plan, str(compiled)
