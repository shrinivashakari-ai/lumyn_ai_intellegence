"""Resolve semantic dimensions to SQLAlchemy join and group-by expressions."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any

from sqlalchemy import ColumnElement, DateTime, Table, cast, func
from sqlalchemy.orm import Query, Session

from app.custom_dashboard.source_resolver import ResolvedSource
from app.models.area import Area
from app.models.floor import Floor
from app.models.processor import Processor


@dataclass
class DimensionBinding:
    key: str
    label: ColumnElement[Any]
    group_by: list[ColumnElement[Any]] = field(default_factory=list)


@dataclass
class DimensionPlan:
    bindings: list[DimensionBinding] = field(default_factory=list)
    joins_applied: set[str] = field(default_factory=set)


def _time_bucket_expression(
    source: ResolvedSource,
    granularity: str,
) -> ColumnElement[Any]:
    time_col = source.table.c[source.time_column]

    granularity = granularity.lower()
    if granularity == "hour":
        trunc = "hour"
    elif granularity == "day":
        trunc = "day"
    elif granularity == "month":
        trunc = "month"
    elif granularity == "year":
        trunc = "year"
    else:
        raise ValueError(f"Unsupported time granularity '{granularity}'")

    if source.time_column == "date":
        bucket = func.date_trunc(trunc, cast(time_col, DateTime(timezone=True)))
    else:
        bucket = func.date_trunc(trunc, time_col)
    return bucket.label("time")


def resolve_dimensions(
    dimensions: list[str],
    source: ResolvedSource,
    granularity: str,
) -> DimensionPlan:
    plan = DimensionPlan()

    for dimension_key in dimensions:
        if dimension_key == "time":
            bucket = _time_bucket_expression(source, granularity)
            plan.bindings.append(
                DimensionBinding(
                    key="time",
                    label=bucket,
                    group_by=[bucket],
                )
            )
            continue

        if dimension_key == "area":
            plan.joins_applied.add("area")
            label = Area.name.label("area")
            plan.bindings.append(
                DimensionBinding(key="area", label=label, group_by=[Area.id, Area.name])
            )
            continue

        if dimension_key == "floor":
            if source.dataset_key == "space_utilization":
                plan.joins_applied.add("floor")
                label = Floor.name.label("floor")
                plan.bindings.append(
                    DimensionBinding(
                        key="floor",
                        label=label,
                        group_by=[Floor.id, Floor.name],
                    )
                )
            else:
                plan.joins_applied.add("area")
                plan.joins_applied.add("floor")
                label = Floor.name.label("floor")
                plan.bindings.append(
                    DimensionBinding(
                        key="floor",
                        label=label,
                        group_by=[Floor.id, Floor.name],
                    )
                )
            continue

        if dimension_key == "processor":
            plan.joins_applied.add("processor")
            label = func.coalesce(Processor.system, Processor.serial).label("processor")
            plan.bindings.append(
                DimensionBinding(
                    key="processor",
                    label=label,
                    group_by=[Processor.id, label],
                )
            )
            continue

        raise ValueError(f"Unknown dimension '{dimension_key}'")

    return plan


def apply_dimension_joins(
    query: Query,
    source: ResolvedSource,
    plan: DimensionPlan,
) -> Query:
    joined = plan.joins_applied

    if "area" in joined:
        query = query.join(Area, Area.id == source.table.c.area_id)

    if "floor" in joined:
        if source.dataset_key == "space_utilization":
            query = query.join(Floor, Floor.id == source.table.c.floor_id)
        else:
            query = query.join(Floor, Floor.id == Area.floor_id)

    if "processor" in joined:
        query = query.join(Processor, Processor.id == source.table.c.processor_id)

    return query


def apply_time_range_filter(
    query: Query,
    source: ResolvedSource,
    start: datetime | date,
    end: datetime | date,
) -> Query:
    time_col = source.table.c[source.time_column]
    if isinstance(start, datetime):
        start_value: Any = start
    else:
        start_value = start
    if isinstance(end, datetime):
        end_value: Any = end
    else:
        end_value = end
    return query.filter(time_col >= start_value, time_col <= end_value)


def apply_semantic_filters(
    query: Query,
    source: ResolvedSource,
    filters: dict[str, Any] | None,
    plan: DimensionPlan,
) -> Query:
    if not filters:
        return query

    for key, raw_value in filters.items():
        values = raw_value if isinstance(raw_value, list) else [raw_value]
        values = [int(value) for value in values]

        if key == "area":
            query = query.filter(source.table.c.area_id.in_(values))
        elif key == "processor":
            query = query.filter(source.table.c.processor_id.in_(values))
        elif key == "floor":
            if source.dataset_key == "space_utilization":
                query = query.filter(source.table.c.floor_id.in_(values))
            else:
                if "area" not in plan.joins_applied:
                    query = query.join(Area, Area.id == source.table.c.area_id)
                    plan.joins_applied.add("area")
                query = query.filter(Area.floor_id.in_(values))
        else:
            raise ValueError(f"Unsupported filter dimension '{key}'")

    return query
