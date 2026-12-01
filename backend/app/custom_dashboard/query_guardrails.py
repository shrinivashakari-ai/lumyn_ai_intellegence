"""Estimate query result size and enforce guardrails."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta
from math import ceil
from typing import Any

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.custom_dashboard.schemas import DashboardQueryRequest
from app.custom_dashboard.query_permissions import QueryAccessContext
from app.models.area import Area
from app.models.floor import Floor
from app.models.processor import Processor

MAX_RESULT_POINTS = 5000


class QueryTooLargeError(Exception):
    def __init__(self, message: str, estimated_points: int):
        self.message = message
        self.estimated_points = estimated_points
        super().__init__(message)


@dataclass(frozen=True)
class ParsedTimeRange:
    start: datetime | date
    end: datetime | date


def parse_time_range(request: DashboardQueryRequest) -> ParsedTimeRange | None:
    range_spec = request.time_range_spec or request.time_range
    if range_spec is not None:
        start = _parse_date_value(range_spec.start)
        end = _parse_date_value(range_spec.end)
        return ParsedTimeRange(
            start=_inclusive_range_start(start),
            end=_inclusive_range_end(end),
        )
    if request.start_date and request.end_date:
        start = _parse_date_value(request.start_date)
        end = _parse_date_value(request.end_date)
        return ParsedTimeRange(
            start=_inclusive_range_start(start),
            end=_inclusive_range_end(end),
        )
    return None


def _parse_date_value(value: str) -> datetime | date:
    if "T" in value:
        return datetime.fromisoformat(value)
    return date.fromisoformat(value)


def _inclusive_range_start(value: datetime | date) -> datetime | date:
    """Date-only starts begin at midnight so hour buckets on that day are included."""
    if isinstance(value, datetime):
        return value
    return datetime.combine(value, datetime.min.time())


def _inclusive_range_end(value: datetime | date) -> datetime | date:
    """Date-only ends include the full calendar day (hour / timestamptz sources)."""
    if isinstance(value, datetime):
        return value
    return datetime.combine(value, datetime.max.time().replace(microsecond=999999))


def _count_time_buckets(
    time_range: ParsedTimeRange,
    granularity: str,
) -> int:
    start = time_range.start
    end = time_range.end

    if isinstance(start, date) and not isinstance(start, datetime):
        start_dt = datetime.combine(start, datetime.min.time())
    else:
        start_dt = start  # type: ignore[assignment]

    if isinstance(end, date) and not isinstance(end, datetime):
        end_dt = datetime.combine(end, datetime.max.time())
    else:
        end_dt = end  # type: ignore[assignment]

    delta = end_dt - start_dt
    if delta.total_seconds() < 0:
        return 0

    granularity = granularity.lower()
    if granularity == "hour":
        return max(1, int(ceil(delta.total_seconds() / 3600)) + 1)
    if granularity == "day":
        return max(1, delta.days + 1)
    if granularity == "month":
        months = (end_dt.year - start_dt.year) * 12 + (end_dt.month - start_dt.month) + 1
        return max(1, months)
    if granularity == "year":
        return max(1, end_dt.year - start_dt.year + 1)
    return 1


def _dimension_cardinality(
    db: Session,
    dimension_key: str,
    filters: dict[str, Any] | None,
    access: QueryAccessContext,
) -> int:
    if dimension_key == "time":
        return 1

    if dimension_key in (filters or {}):
        values = filters[dimension_key]
        if not isinstance(values, list):
            values = [values]
        return max(1, len(values))

    if dimension_key == "floor":
        query = db.query(func.count(Floor.id))
        if access.allowed_floor_ids is not None:
            if not access.allowed_floor_ids:
                return 0
            query = query.filter(Floor.id.in_(access.allowed_floor_ids))
        return int(query.scalar() or 0) or 1

    if dimension_key == "area":
        query = db.query(func.count(Area.id))
        if access.allowed_area_ids is not None:
            if not access.allowed_area_ids:
                return 0
            query = query.filter(Area.id.in_(access.allowed_area_ids))
        return int(query.scalar() or 0) or 1

    if dimension_key == "processor":
        query = db.query(func.count(Processor.id))
        if access.allowed_processor_ids is not None:
            if not access.allowed_processor_ids:
                return 0
            query = query.filter(Processor.id.in_(access.allowed_processor_ids))
        return int(query.scalar() or 0) or 1

    return 1


def estimate_result_size(
    db: Session,
    request: DashboardQueryRequest,
    access: QueryAccessContext,
) -> int:
    dimensions = request.dimensions or []
    if not dimensions:
        return 1

    time_range = parse_time_range(request)
    granularity = request.granularity or "day"

    cardinality = 1
    for dimension in dimensions:
        if dimension == "time" and time_range is not None:
            cardinality *= _count_time_buckets(time_range, granularity)
        else:
            cardinality *= _dimension_cardinality(
                db,
                dimension,
                request.filters,
                access,
            )

    return max(cardinality, 1)


def ensure_query_within_limits(
    db: Session,
    request: DashboardQueryRequest,
    access: QueryAccessContext,
    *,
    max_points: int = MAX_RESULT_POINTS,
) -> int:
    estimated = estimate_result_size(db, request, access)
    if estimated > max_points:
        raise QueryTooLargeError(
            "Please select a larger time interval or fewer areas",
            estimated_points=estimated,
        )
    return estimated
