from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.crud.alert_reconciliation import clear_driver_alert
from app.models.area import Area
from app.models.drivers import Driver
from app.models.user_model import User
from app.utils.activity_report_logger import activity_report_log
from app.intelligence.service import visible_floors

logger = logging.getLogger("lumyn.intelligence.writes")
WRITE_ROLES = frozenset({"Admin", "Superadmin"})


def user_can_write(current_user: User) -> bool:
    return getattr(current_user, "role", None) in WRITE_ROLES


def require_intelligence_writer(current_user: User) -> None:
    if user_can_write(current_user):
        return
    logger.warning(
        "Intelligence write denied user_id=%s role=%s",
        getattr(current_user, "id", None),
        getattr(current_user, "role", None),
    )
    raise HTTPException(
        status_code=403,
        detail="Write actions are limited to Admin and Superadmin.",
    )


def resolve_unresolved_driver(
    db: Session,
    current_user: User,
    driver_id: int,
    *,
    confirmed_resolved: bool,
) -> dict[str, Any]:
    """Mark one in-scope unresolved driver error resolved.

    The model never calls this. The application database session performs the
    update after the existing role check. Database credentials stay on the server.
    """
    require_intelligence_writer(current_user)
    if not confirmed_resolved:
        raise HTTPException(
            status_code=422,
            detail="Confirm that the driver issue has been resolved.",
        )
    floor_ids = [floor["id"] for floor in visible_floors(db, current_user)]
    if not floor_ids:
        raise HTTPException(status_code=404, detail="Driver record not found in your scope.")

    driver = (
        db.query(Driver)
        .join(Area, Area.id == Driver.area_id)
        .filter(Driver.id == driver_id, Area.floor_id.in_(floor_ids))
        .first()
    )
    if driver is None:
        raise HTTPException(status_code=404, detail="Driver record not found in your scope.")

    alert_status = (driver.alert_status or "").strip().lower()
    if alert_status not in {"not_ok", "not_okay"} or driver.solved_time is not None:
        raise HTTPException(
            status_code=409,
            detail="This driver error is already resolved or is not an active error.",
        )

    clear_driver_alert(driver)
    solved_at = driver.solved_time or datetime.now(timezone.utc)
    activity_report_log(
        db,
        user_id=current_user.id,
        area_id=driver.area_id,
        activity_type="Device Control",
        sub_activity_type="Intelligence",
        activity_description=f"Resolved driver error record {driver.id}.",
    )
    logger.info(
        "Intelligence driver resolved user_id=%s driver_id=%s area_id=%s",
        current_user.id,
        driver.id,
        driver.area_id,
    )
    return {
        "resolved": True,
        "driver_id": driver.id,
        "solved_at": solved_at.isoformat(),
    }
