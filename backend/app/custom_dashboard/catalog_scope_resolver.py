"""
Resolve intelligent default scope for catalog widget seeding (Phase 9).

Uses live project data — never hardcoded floor/area/group IDs.
"""

from __future__ import annotations

import logging

from dataclasses import dataclass
from typing import Any

logger = logging.getLogger(__name__)

from sqlalchemy.orm import Session

from app.crud import area_group as area_group_crud
from app.models.area import Area
from app.models.area_group import AreaGroupMapping
from app.models.floor import Floor

MIN_AREAS_FOR_AREA_DIMENSION = 1
MIN_AREAS_FOR_BUBBLE = 2


@dataclass(frozen=True)
class ProjectScope:
    floor_ids: list[int]
    area_ids: list[int]
    first_floor_id: int | None
    special_group_ids: list[int]
    user_group_ids: list[int]
    first_special_group_id: int | None
    first_user_group_id: int | None


@dataclass(frozen=True)
class ResolvedLocationScope:
    dimension: str  # floor | area
    floor_ids: list[int]
    area_ids: list[int]
    group_scope: str | None = None
    scoped_group_ids: list[int] | None = None


def load_project_scope(db: Session) -> ProjectScope:
    try:
        return _load_project_scope(db)
    except Exception:
        logger.exception("Failed to load project scope; using empty scope")
        return ProjectScope(
            floor_ids=[],
            area_ids=[],
            first_floor_id=None,
            special_group_ids=[],
            user_group_ids=[],
            first_special_group_id=None,
            first_user_group_id=None,
        )


def _load_project_scope(db: Session) -> ProjectScope:
    floors = (
        db.query(Floor)
        .order_by(Floor.sort_order.asc().nulls_last(), Floor.name.asc(), Floor.id.asc())
        .all()
    )
    floor_ids = [int(f.id) for f in floors if f.id is not None]

    area_rows = (
        db.query(Area.id)
        .filter(Area.floor_id.isnot(None))
        .order_by(Area.floor_id.asc(), Area.id.asc())
        .all()
    )
    area_ids = [int(row[0]) for row in area_rows if row[0] is not None]

    groups = area_group_crud.get_area_groups(db)
    special_group_ids = [
        int(g.group_id) for g in groups.get("special_area_groups", []) if g.group_id is not None
    ]
    user_group_ids = [
        int(g.group_id) for g in groups.get("user_area_groups", []) if g.group_id is not None
    ]

    return ProjectScope(
        floor_ids=floor_ids,
        area_ids=area_ids,
        first_floor_id=floor_ids[0] if floor_ids else None,
        special_group_ids=special_group_ids,
        user_group_ids=user_group_ids,
        first_special_group_id=special_group_ids[0] if special_group_ids else None,
        first_user_group_id=user_group_ids[0] if user_group_ids else None,
    )


def area_ids_for_group(db: Session, group_id: int) -> list[int]:
    rows = (
        db.query(AreaGroupMapping.area_id)
        .filter(AreaGroupMapping.group_id == group_id)
        .order_by(AreaGroupMapping.area_id.asc())
        .all()
    )
    return [int(row[0]) for row in rows if row[0] is not None]


def resolve_location_scope(
    db: Session,
    scope: ProjectScope,
    comparison: dict[str, Any],
) -> ResolvedLocationScope:
    location_type = comparison.get("location_type") or "floor"

    if location_type == "floor":
        return ResolvedLocationScope(
            dimension="floor",
            floor_ids=list(scope.floor_ids),
            area_ids=[],
        )

    if location_type == "area":
        if len(scope.area_ids) >= MIN_AREAS_FOR_AREA_DIMENSION:
            return ResolvedLocationScope(
                dimension="area",
                floor_ids=[],
                area_ids=list(scope.area_ids),
            )
        return ResolvedLocationScope(
            dimension="floor",
            floor_ids=list(scope.floor_ids),
            area_ids=[],
        )

    if location_type == "special_group":
        group_id = scope.first_special_group_id
        if group_id is not None:
            expanded = area_ids_for_group(db, group_id)
            if expanded:
                return ResolvedLocationScope(
                    dimension="area",
                    floor_ids=[],
                    area_ids=expanded,
                    group_scope=comparison.get("group_scope") or "special_only",
                    scoped_group_ids=[group_id],
                )
        return ResolvedLocationScope(
            dimension="floor",
            floor_ids=list(scope.floor_ids),
            area_ids=[],
        )

    if location_type == "user_group":
        group_id = scope.first_user_group_id
        if group_id is not None:
            expanded = area_ids_for_group(db, group_id)
            if expanded:
                return ResolvedLocationScope(
                    dimension="area",
                    floor_ids=[],
                    area_ids=expanded,
                    group_scope=comparison.get("group_scope") or "user_only",
                    scoped_group_ids=[group_id],
                )
        return ResolvedLocationScope(
            dimension="floor",
            floor_ids=list(scope.floor_ids),
            area_ids=[],
        )

    return ResolvedLocationScope(
        dimension="floor",
        floor_ids=list(scope.floor_ids),
        area_ids=[],
    )


def resolve_bubble_location_scope(
    db: Session,
    scope: ProjectScope,
    comparison: dict[str, Any],
) -> ResolvedLocationScope:
    """Prefer area when enough areas exist; otherwise floor."""
    if len(scope.area_ids) >= MIN_AREAS_FOR_BUBBLE:
        return ResolvedLocationScope(
            dimension="area",
            floor_ids=[],
            area_ids=list(scope.area_ids),
        )
    return resolve_location_scope(db, scope, {**comparison, "location_type": "floor"})


def scope_to_legacy(location: ResolvedLocationScope) -> dict[str, Any] | None:
    legacy: dict[str, Any] = {}
    if location.floor_ids:
        legacy["floor_ids"] = list(location.floor_ids)
    if location.area_ids:
        legacy["area_ids"] = list(location.area_ids)
    if location.group_scope:
        legacy["group_scope"] = location.group_scope
    if location.scoped_group_ids:
        legacy["scoped_group_ids"] = list(location.scoped_group_ids)
    return legacy or None


def scope_to_query_filters(location: ResolvedLocationScope) -> dict[str, list[int]]:
    filters: dict[str, list[int]] = {}
    if location.dimension == "area" and location.area_ids:
        filters["area"] = list(location.area_ids)
    elif location.floor_ids:
        filters["floor"] = list(location.floor_ids)
    return filters
