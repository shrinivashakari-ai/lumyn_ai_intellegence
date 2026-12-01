"""Access control hook for custom dashboard queries."""

from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy.orm import Session

from app.models.area import Area
from app.models.user_model import User, UserPermission


@dataclass(frozen=True)
class QueryAccessContext:
    """Scoped area/processor visibility for dashboard queries."""

    allowed_area_ids: set[int] | None
    allowed_processor_ids: set[int] | None
    allowed_floor_ids: set[int] | None


def resolve_query_access(db: Session, user: User) -> QueryAccessContext:
    if user.role in {"Superadmin", "Admin"}:
        return QueryAccessContext(
            allowed_area_ids=None,
            allowed_processor_ids=None,
            allowed_floor_ids=None,
        )

    floor_ids = {
        floor_id
        for (floor_id,) in db.query(UserPermission.floor_id)
        .filter(UserPermission.user_id == user.id)
        .all()
        if floor_id is not None
    }

    if not floor_ids:
        return QueryAccessContext(
            allowed_area_ids=set(),
            allowed_processor_ids=set(),
            allowed_floor_ids=set(),
        )

    area_rows = (
        db.query(Area.id, Area.processor_id)
        .filter(Area.floor_id.in_(floor_ids))
        .all()
    )
    allowed_area_ids = {area_id for area_id, _ in area_rows}
    allowed_processor_ids = {
        processor_id for _, processor_id in area_rows if processor_id is not None
    }

    return QueryAccessContext(
        allowed_area_ids=allowed_area_ids,
        allowed_processor_ids=allowed_processor_ids,
        allowed_floor_ids=floor_ids,
    )
