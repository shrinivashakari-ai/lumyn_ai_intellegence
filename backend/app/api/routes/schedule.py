import logging
from datetime import date, datetime, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session
from collections import OrderedDict
from typing import List, Optional

from app.database.session import get_db
from app.core.rate_limit import enforce_mutation_rate_limit
from app.dependencies.auth import get_current_user
from app.models.user_model import User
from app.models.schedule import Schedule
from app.models.installation_settings import InstallationSettings
from app.models.ppm_reminder_dismissal import PPMReminderDismissal
from app.crud.installation_settings import (
    DEFAULT_SETTING_VALUES,
    SETTING_KEY_TIMEZONE,
)
from app.schemas.schedule import (
    ScheduleCreate, ScheduleUpdate,
    TriggerRequest, SuccessResponse,
    ScheduleGroupsListResponse
)
from app.schemas.maintenance import ReminderHideResponse
from app.crud.schedule import (
    fetch_combined_schedules,
    create_schedule_with_quick_control,
    update_schedule_with_quick_control,
    create_new_schedule_group,
    delete_schedule,
    get_all_schedule_groups,
    enable_schedule,
    disable_schedule,
    get_schedule_details_logic
)
from app.scheduler import schedule_job_for_schedule_id, scheduler
from app.api.routes.quick_controls import trigger_quick_control as internal_trigger_qc
from app.models.processor import Processor
from app.utils.activity_logger import log_activity
import os
from app.dependencies.permissions import (
    require_area_floor_permissions,
    require_operator_permission_for_scope,
)
from app.models.area import Area
from app.models.quick_controls import QuickControl, QuickControlArea
from app.trigger import trigger_schedule_event_logic
from app.utils.activity_report_logger import activity_report_log
router = APIRouter()


def _schedule_area_ids(db: Session, schedule: Schedule) -> List[Optional[int]]:
    if not schedule.quick_control_id:
        return []
    rows = (
        db.query(QuickControlArea.area_id)
        .filter(QuickControlArea.quick_control_id == schedule.quick_control_id)
        .all()
    )
    return [row[0] for row in rows]


def _reminder_date_for_timezone(
    timezone_name: str,
    now: Optional[datetime] = None,
) -> date:
    """Return the current calendar date in the configured installation timezone."""
    return (now or datetime.now(timezone.utc)).astimezone(ZoneInfo(timezone_name)).date()


@router.post(
    "/{schedule_id}/reminders/hide",
    response_model=ReminderHideResponse,
)
def hide_schedule_reminder(
    request: Request,
    schedule_id: int = Path(..., gt=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ReminderHideResponse:
    """Dismiss today's reminder for the authenticated user without changing a schedule."""
    enforce_mutation_rate_limit(request)

    reminder_date: Optional[date] = None
    try:
        schedule = (
            db.query(Schedule)
            .filter(Schedule.id == schedule_id)
            .with_for_update()
            .first()
        )
        if schedule is None:
            raise HTTPException(status_code=404, detail="Schedule not found")
        if not schedule.is_active:
            raise HTTPException(status_code=409, detail="Schedule is not active")

        if current_user.role not in ("Admin", "Superadmin"):
            require_area_floor_permissions(
                db,
                current_user,
                _schedule_area_ids(db, schedule),
                required_level=1,
            )

        timezone_value = (
            db.query(InstallationSettings.setting_value)
            .filter(InstallationSettings.setting_key == SETTING_KEY_TIMEZONE)
            .scalar()
        )
        timezone_name = (
            str(timezone_value).strip()
            if timezone_value is not None
            else str(DEFAULT_SETTING_VALUES[SETTING_KEY_TIMEZONE])
        )
        try:
            reminder_date = _reminder_date_for_timezone(timezone_name)
        except (ValueError, ZoneInfoNotFoundError) as exc:
            logging.getLogger(__name__).error(
                "Invalid installation timezone %r while hiding a schedule reminder",
                timezone_name,
            )
            raise HTTPException(
                status_code=500,
                detail="Site timezone is not configured correctly",
            ) from exc

        db.add(
            PPMReminderDismissal(
                schedule_id=schedule.id,
                user_id=current_user.id,
                reminder_date=reminder_date,
            )
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        if reminder_date is None:
            logging.getLogger(__name__).exception(
                "PPM reminder dismissal insert failed before determining its date"
            )
            raise HTTPException(status_code=500, detail="Unable to hide reminder")
        try:
            dismissal_exists = (
                db.query(PPMReminderDismissal.id)
                .filter(
                    PPMReminderDismissal.schedule_id == schedule_id,
                    PPMReminderDismissal.user_id == current_user.id,
                    PPMReminderDismissal.reminder_date == reminder_date,
                )
                .first()
                is not None
            )
        except SQLAlchemyError as exc:
            db.rollback()
            logging.getLogger(__name__).exception(
                "Database error checking an existing PPM reminder dismissal"
            )
            raise HTTPException(
                status_code=500,
                detail="Unable to hide reminder",
            ) from exc
        if not dismissal_exists:
            logging.getLogger(__name__).error(
                "PPM reminder dismissal insert failed without a matching duplicate"
            )
            raise HTTPException(status_code=500, detail="Unable to hide reminder")
    except HTTPException:
        db.rollback()
        raise
    except SQLAlchemyError as exc:
        db.rollback()
        logging.getLogger(__name__).exception("Database error hiding a PPM reminder")
        raise HTTPException(
            status_code=500,
            detail="Unable to hide reminder",
        ) from exc

    return ReminderHideResponse(
        success=True,
        reminder_hidden=True,
        schedule_cancelled=False,
        message="Reminder hidden for today",
    )


@router.get("/list")
def get_timeclock_schedule(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    Returns internal and preconfigured schedules to Admin/Superadmin.
    Admin/Superadmin get full access.
    Operators see internal schedules only when all associated floors are permitted.
    """

    result = fetch_combined_schedules(db)

    if result["status"] != "success":
        raise HTTPException(status_code=404, detail=result.get("message", "No schedules found"))

    processor = result.get("processor")
    internal_schedules = result.get("internal_schedules", [])
    preconfigured_schedules = result.get("preconfigured_schedules", [])

    # Admin/Superadmin: Return full result
    if current_user.role in ["Admin", "Superadmin"]:
        return {
            "status": "success",
            "processor": processor,
            "internal_schedules": internal_schedules,
            "preconfigured_schedules": preconfigured_schedules
        }

    # Preconfigured events do not have a trusted application-floor mapping.
    # Do not disclose them or the processor address to Operators.
    permitted_internal_schedules = []

    for sched in internal_schedules:
        qc_id = sched.get("quick_control_id")
        try:
            qc_id = int(qc_id)
        except (TypeError, ValueError):
            continue

        area_ids = [
            row[0]
            for row in db.query(QuickControlArea.area_id)
            .filter(QuickControlArea.quick_control_id == qc_id)
            .all()
        ]
        try:
            require_area_floor_permissions(
                db,
                current_user,
                area_ids,
                required_level=1,
            )
        except HTTPException as exc:
            if exc.status_code != 403:
                raise
            continue
        permitted_internal_schedules.append(sched)

    return {
        "status": "success",
        "processor": None,
        "preconfigured_schedules": [],
        "internal_schedules": permitted_internal_schedules
    }

@router.get("/details")
def get_schedule_details(
    type: str,
    timeclockevent_id: int = None,
    internal_schedule_id: int = None,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user)
):
    if type == "preconfigured" and user.role not in ["Admin", "Superadmin"]:
        raise HTTPException(
            status_code=403,
            detail="Only Admin or Superadmin can view preconfigured schedule details.",
        )

    if type == "internal":
        if not internal_schedule_id:
            raise HTTPException(status_code=400, detail="internal_schedule_id is required")
        schedule_record = (
            db.query(Schedule)
            .filter(Schedule.id == internal_schedule_id)
            .first()
        )
        if not schedule_record:
            raise HTTPException(status_code=404, detail="Internal schedule not found")
        if user.role not in ["Admin", "Superadmin"]:
            require_area_floor_permissions(
                db,
                user,
                _schedule_area_ids(db, schedule_record),
                required_level=1,
            )

    return get_schedule_details_logic(
        db=db,
        type=type,
        timeclockevent_id=timeclockevent_id,
        internal_schedule_id=internal_schedule_id
    )

@router.post("/enable")
def enable_schedule_event(
    request: Request,
    type: str,
    timeclockevent_id: int = None,
    internal_schedule_id: int = None,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user)
):
    enforce_mutation_rate_limit(request)
    if type == "internal":
        if not internal_schedule_id:
            raise HTTPException(status_code=400, detail="Missing internal_schedule_id for internal type")

        schedule = db.query(Schedule).filter(Schedule.id == internal_schedule_id).first()
        if not schedule:
            raise HTTPException(status_code=404, detail="Schedule not found")

        if user.role not in ["Admin", "Superadmin"]:
            require_area_floor_permissions(
                db,
                user,
                _schedule_area_ids(db, schedule),
                required_level=2,
            )

        try:
            result = enable_schedule(schedule_type="internal", db=db, schedule=schedule)

            # ---------- Unified logging ----------
            try:
                # Legacy
                log_activity(
                    db=db,
                    user_id=user.id,
                    floor_id=None,
                    area_id=None,
                    activity_type="GUI Triggered",
                    activity_description=f"Enabled schedule '{schedule.name}'"
                )

                # Resolve area_name if possible
                area_name = None
                area_ids = []
                if schedule.quick_control_id:
                    rows = (
                        db.query(QuickControlArea.area_id)
                        .filter(QuickControlArea.quick_control_id == schedule.quick_control_id)
                        .all()
                    )
                    area_ids = [r[0] for r in rows if r and r[0] is not None]

                unique_area_ids = list({aid for aid in area_ids if aid is not None})
                log_area_id = unique_area_ids[0] if len(unique_area_ids) == 1 else None

                if log_area_id:
                    area_name = db.query(Area.name).filter(Area.id == log_area_id).scalar()

                # New
                activity_report_log(
                    db=db,
                    user_id=user.id,
                    area_id=log_area_id,
                    activity_type="Schedule",
                    activity_description=f"Enabled schedule '{schedule.name}'",
                    area_name=area_name
                )
                activity_report_log(
                    db=db,
                    user_id=user.id,
                    area_id=log_area_id,
                    activity_type="User",
                    activity_description=f"Enabled schedule '{schedule.name}'",
                    area_name=area_name
                )
            except Exception as e:
                print(f"[LOG ERROR] Failed to log schedule enable activity: {e}")

            return result

        except Exception as e:
            logging.getLogger(__name__).exception("Request failed")
            raise HTTPException(status_code=500, detail="Internal Server Error")

    elif type == "preconfigured":
        if not timeclockevent_id:
            raise HTTPException(status_code=400, detail="Missing timeclockevent_id for preconfigured type")

        if user.role not in ["Admin", "Superadmin"]:
            return {
                "status": "failed",
                "message": "Only Admin or Superadmin can enable preconfigured schedules."
            }

        try:
            result = enable_schedule(schedule_type="preconfigured", db=db, timeclockevent_id=timeclockevent_id)

            # ---------- Unified logging ----------
            try:
                schedules_data = fetch_combined_schedules(db)
                pre_schedules = schedules_data.get("preconfigured_schedules", [])
                sched_info = next(
                    (s for s in pre_schedules if s.get("href", "").split("/")[-1] == str(timeclockevent_id)),
                    None
                )
                sched_name = sched_info["name"] if sched_info else f"ID {timeclockevent_id}"

                # Legacy
                log_activity(
                    db=db,
                    user_id=user.id,
                    floor_id=None,
                    area_id=None,
                    activity_type="GUI Triggered",
                    activity_description=f"Enabled schedule '{sched_name}'"
                )

                # New
                activity_report_log(
                    db=db,
                    user_id=user.id,
                    area_id=None,
                    activity_type="Schedule",
                    activity_description=f"Enabled schedule '{sched_name}'",
                    area_name="Preconfigured"
                )
                activity_report_log(
                    db=db,
                    user_id=user.id,
                    area_id=None,
                    activity_type="User",
                    activity_description=f"Enabled schedule '{sched_name}'",
                    area_name="Preconfigured"
                )
            except Exception as e:
                print(f"[LOG ERROR] Failed to log schedule enable activity: {e}")

            return result

        except Exception as e:
            logging.getLogger(__name__).exception("Request failed")
            raise HTTPException(status_code=500, detail="Internal Server Error")

    else:
        raise HTTPException(status_code=400, detail="Invalid type, must be 'internal' or 'preconfigured'")



@router.post("/disable")
def disable_schedule_event(
    request: Request,
    type: str,
    timeclockevent_id: int = None,
    internal_schedule_id: int = None,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user)
):
    enforce_mutation_rate_limit(request)
    if type == "internal":
        if not internal_schedule_id:
            raise HTTPException(status_code=400, detail="Missing internal_schedule_id for internal type")

        schedule = db.query(Schedule).filter(Schedule.id == internal_schedule_id).first()
        if not schedule:
            raise HTTPException(status_code=404, detail="Schedule not found")

        if user.role not in ("Admin", "Superadmin"):
            require_area_floor_permissions(
                db,
                user,
                _schedule_area_ids(db, schedule),
                required_level=2,
            )

        try:
            result = disable_schedule(schedule_type="internal", db=db, schedule=schedule)

            # ---------- Unified logging ----------
            try:
                # Legacy
                log_activity(
                    db=db,
                    user_id=user.id,
                    floor_id=None,
                    area_id=None,
                    activity_type="GUI Triggered",
                    activity_description=f"Disabled schedule '{schedule.name}'"
                )

                # Resolve area_name if possible
                area_name = None
                area_ids = []
                if schedule.quick_control_id:
                    rows = (
                        db.query(QuickControlArea.area_id)
                        .filter(QuickControlArea.quick_control_id == schedule.quick_control_id)
                        .all()
                    )
                    area_ids = [r[0] for r in rows if r and r[0] is not None]

                unique_area_ids = list({aid for aid in area_ids if aid is not None})
                log_area_id = unique_area_ids[0] if len(unique_area_ids) == 1 else None

                if log_area_id:
                    area_name = db.query(Area.name).filter(Area.id == log_area_id).scalar()

                # New
                activity_report_log(
                    db=db,
                    user_id=user.id,
                    area_id=log_area_id,
                    activity_type="Schedule",
                    activity_description=f"Disabled schedule '{schedule.name}'",
                    area_name=area_name
                )
                activity_report_log(
                    db=db,
                    user_id=user.id,
                    area_id=log_area_id,
                    activity_type="User",
                    activity_description=f"Disabled schedule '{schedule.name}'",
                    area_name=area_name
                )
            except Exception as e:
                print(f"[LOG ERROR] Failed to log schedule disable activity: {e}")

            return result

        except Exception as e:
            logging.getLogger(__name__).exception("Request failed")
            raise HTTPException(status_code=500, detail="Internal Server Error")

    elif type == "preconfigured":
        if not timeclockevent_id:
            raise HTTPException(status_code=400, detail="Missing timeclockevent_id for preconfigured type")

        if user.role not in ("Admin", "Superadmin"):
            raise HTTPException(status_code=403, detail="Only Admin or Superadmin can disable preconfigured schedules.")

        try:
            result = disable_schedule(schedule_type="preconfigured", db=db, timeclockevent_id=timeclockevent_id)

            # ---------- Unified logging ----------
            try:
                schedules_data = fetch_combined_schedules(db)
                pre_schedules = schedules_data.get("preconfigured_schedules", [])
                sched_info = next(
                    (s for s in pre_schedules if s.get("href", "").split("/")[-1] == str(timeclockevent_id)),
                    None
                )
                sched_name = sched_info["name"] if sched_info else f"ID {timeclockevent_id}"

                # Legacy
                log_activity(
                    db=db,
                    user_id=user.id,
                    floor_id=None,
                    area_id=None,
                    activity_type="GUI Triggered",
                    activity_description=f"Disabled schedule '{sched_name}'"
                )

                # New
                activity_report_log(
                    db=db,
                    user_id=user.id,
                    area_id=None,
                    activity_type="Schedule",
                    activity_description=f"Disabled schedule '{sched_name}'",
                    area_name="Preconfigured"
                )
                activity_report_log(
                    db=db,
                    user_id=user.id,
                    area_id=None,
                    activity_type="User",
                    activity_description=f"Disabled schedule '{sched_name}'",
                    area_name="Preconfigured"
                )
            except Exception as e:
                print(f"[LOG ERROR] Failed to log schedule disable activity: {e}")

            return result

        except Exception as e:
            logging.getLogger(__name__).exception("Request failed")
            raise HTTPException(status_code=500, detail="Internal Server Error")

    else:
        raise HTTPException(status_code=400, detail="Invalid type, must be 'internal' or 'preconfigured'")



@router.post("/create", response_model=SuccessResponse)
def create_schedule_event(
    request: Request,
    schedule_data: ScheduleCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user)
):
    enforce_mutation_rate_limit(request)
    # ---------- PERMISSION CHECK ----------
    if user.role not in ["Admin", "Superadmin"]:
        require_area_floor_permissions(
            db,
            user,
            [area.area_id for area in schedule_data.areas],
            required_level=3,
        )

    # ---------- SCHEDULE CREATION ----------
    if schedule_data.schedule_group_id is None and schedule_data.new_schedule_group_name:
        new_group = create_new_schedule_group(db, schedule_data.new_schedule_group_name)
        schedule_data.schedule_group_id = new_group.id

    created_schedule: Schedule = create_schedule_with_quick_control(db, schedule_data)
    schedule_job_for_schedule_id(db, created_schedule.id)

    # ---------- RESOLVE AREA IDS ----------
    area_ids: List[int] = []
    if created_schedule.quick_control_id:
        rows = (
            db.query(QuickControlArea.area_id)
              .filter(QuickControlArea.quick_control_id == created_schedule.quick_control_id)
              .all()
        )
        area_ids = [r[0] for r in rows if r and r[0] is not None]

    unique_area_ids = list({aid for aid in area_ids if aid is not None})
    log_area_id = unique_area_ids[0] if len(unique_area_ids) == 1 else None

    legacy_floor_id = None
    if schedule_data.areas:
        legacy_floor_id = getattr(schedule_data.areas[0], "floor_id", None)
    elif log_area_id is not None:
        legacy_floor_id = db.query(Area.floor_id).filter(Area.id == log_area_id).scalar()

    # ---------- ACTIVITY LOGGING ----------
    try:
        # Legacy GUI log
        log_activity(
            db=db,
            user_id=user.id,
            floor_id=legacy_floor_id,
            area_id=None,
            activity_type="GUI Triggered",
            activity_description=f"Created schedule '{created_schedule.name}'"
        )

        # Resolve area_name if possible
        area_name = None
        if log_area_id:
            area_name = db.query(Area.name).filter(Area.id == log_area_id).scalar()

        # New logs (unified style)
        activity_report_log(
            db=db,
            user_id=user.id,
            area_id=log_area_id,
            activity_type="Schedule",
            activity_description=f"Created schedule '{created_schedule.name}'",
            area_name=area_name
        )
        activity_report_log(
            db=db,
            user_id=user.id,
            area_id=log_area_id,
            activity_type="User",
            activity_description=f"Created schedule '{created_schedule.name}'",
            area_name=area_name
        )

    except Exception as e:
        print(f"[LOG ERROR] Failed to log create schedule activity: {e}")

    return SuccessResponse(status="Success")



@router.put("/update/{schedule_id}")
def update_schedule_event(
    request: Request,
    schedule_id: int,
    payload: ScheduleUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user)
):
    enforce_mutation_rate_limit(request)
    schedule = db.query(Schedule).filter(Schedule.id == schedule_id).first()
    if not schedule:
        raise HTTPException(status_code=404, detail="Schedule not found")

    if payload.schedule_type == "SpecificDates" and payload.schedule_span == "Forever":
        raise HTTPException(status_code=400, detail="SpecificDates schedule cannot have span='Forever'")

    # ---------- Permission Enforcement ----------
    if user.role not in ["Admin", "Superadmin"]:
        require_area_floor_permissions(
            db,
            user,
            _schedule_area_ids(db, schedule)
            + [area.area_id for area in payload.areas],
            required_level=3,
        )

    # ---------- Update ----------
    updated_schedule = update_schedule_with_quick_control(db, schedule_id, payload)

    if updated_schedule.is_active:
        try:
            scheduler.remove_job(job_id=str(schedule_id))
        except Exception:
            pass
        schedule_job_for_schedule_id(db=db, schedule_id=schedule_id)

    # ---------- Resolve area_ids ----------
    area_ids = []
    if updated_schedule.quick_control_id:
        rows = (
            db.query(QuickControlArea.area_id)
            .filter(QuickControlArea.quick_control_id == updated_schedule.quick_control_id)
            .all()
        )
        area_ids = [r[0] for r in rows if r and r[0] is not None]

    unique_area_ids = list({aid for aid in area_ids if aid is not None})
    log_area_id = unique_area_ids[0] if len(unique_area_ids) == 1 else None

    # Derive legacy floor_id
    legacy_floor_id = None
    if payload.areas:
        legacy_floor_id = getattr(payload.areas[0], "floor_id", None)
    elif log_area_id is not None:
        legacy_floor_id = db.query(Area.floor_id).filter(Area.id == log_area_id).scalar()

    # ---------- Activity Logging ----------
    try:
        # Legacy log
        log_activity(
            db=db,
            user_id=user.id,
            floor_id=legacy_floor_id,
            area_id=None,
            activity_type="GUI Triggered",
            activity_description=f"Updated schedule '{updated_schedule.name}'"
        )

        # Resolve area_name if possible
        area_name = None
        if log_area_id:
            area_name = db.query(Area.name).filter(Area.id == log_area_id).scalar()

        # New logs (unified style)
        activity_report_log(
            db=db,
            user_id=user.id,
            area_id=log_area_id,
            activity_type="Schedule",
            activity_description=f"Updated schedule '{updated_schedule.name}'",
            area_name=area_name
        )
        activity_report_log(
            db=db,
            user_id=user.id,
            area_id=log_area_id,
            activity_type="User",
            activity_description=f"Updated schedule '{updated_schedule.name}'",
            area_name=area_name
        )

    except Exception as e:
        print(f"[LOG ERROR] Failed to log schedule update activity: {e}")

    return {
        "status": "updated",
        "schedule_id": schedule.id,
        "quick_control_id": schedule.quick_control_id
    }




@router.delete("/delete/{schedule_id}")
def delete_schedule_event(
    request: Request,
    schedule_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user)
):
    enforce_mutation_rate_limit(request)
    schedule = db.query(Schedule).filter(Schedule.id == schedule_id).first()
    if not schedule:
        raise HTTPException(status_code=404, detail="Schedule not found")

    # ---------- Permission Enforcement ----------
    if user.role not in ["Admin", "Superadmin"]:
        require_area_floor_permissions(
            db,
            user,
            _schedule_area_ids(db, schedule),
            required_level=3,
        )

    # ---------- Resolve area_ids ----------
    area_ids = []
    if schedule.quick_control_id:
        rows = (
            db.query(QuickControlArea.area_id)
            .filter(QuickControlArea.quick_control_id == schedule.quick_control_id)
            .all()
        )
        area_ids = [r[0] for r in rows if r and r[0] is not None]

    unique_area_ids = list({aid for aid in area_ids if aid is not None})
    log_area_id = unique_area_ids[0] if len(unique_area_ids) == 1 else None

    # ---------- Activity Logging ----------
    try:
        # Legacy log
        log_activity(
            db=db,
            user_id=user.id,
            floor_id=None,
            area_id=None,
            activity_type="GUI Triggered",
            activity_description=f"Deleted schedule '{schedule.name}'"
        )

        # Resolve area_name if possible
        area_name = None
        if log_area_id:
            area_name = db.query(Area.name).filter(Area.id == log_area_id).scalar()

        # Unified report logs
        activity_report_log(
            db=db,
            user_id=user.id,
            area_id=log_area_id,
            activity_type="Schedule",
            activity_description=f"Deleted schedule '{schedule.name}'",
            area_name=area_name
        )
        activity_report_log(
            db=db,
            user_id=user.id,
            area_id=log_area_id,
            activity_type="User",
            activity_description=f"Deleted schedule '{schedule.name}'",
            area_name=area_name
        )
    except Exception as e:
        print(f"[LOG ERROR] Failed to log delete schedule activity: {e}")

    # ---------- DELETE ----------
    if not delete_schedule(db, schedule_id):
        raise HTTPException(status_code=404, detail="Schedule not found")

    return {
        "status": "success",
        "message": f"Schedule '{schedule.name}' deleted successfully"
    }


@router.get("/groups", response_model=ScheduleGroupsListResponse)
def read_schedule_groups(db: Session = Depends(get_db),user: User = Depends(get_current_user)):
    groups = get_all_schedule_groups(db)
    return {"status": "Success", "groups": groups}

@router.post("/trigger")
def trigger_schedule_event(
    request: Request,
    payload: TriggerRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user)
):
    enforce_mutation_rate_limit(request)
    # ---------------- Preconfigured Schedules ----------------
    if payload.schedule_type == "pre_configure":
        if user.role not in ["Admin", "Superadmin"]:
            return {
                "status": "failed",
                "message": "Only Admin or Superadmin can trigger preconfigured schedules."
            }

    # ---------------- Internal Schedules ----------------
    elif payload.schedule_type == "internal":
        schedule = db.query(Schedule).filter(Schedule.id == payload.schedule_id).first()
        if not schedule:
            raise HTTPException(status_code=404, detail="Schedule not found")
        if user.role not in ["Admin", "Superadmin"]:
            require_area_floor_permissions(
                db,
                user,
                _schedule_area_ids(db, schedule),
                required_level=2,
            )

    # ---------------- Call Logic ----------------
    result = trigger_schedule_event_logic(payload, db, user)

    # ---------------- Activity Logs ----------------
    try:
        if payload.schedule_type == "internal":
            schedule = db.query(Schedule).filter(Schedule.id == payload.schedule_id).first()
            if schedule:
                sched_name = schedule.name

                # Resolve exactly-one area_id
                area_ids = []
                if schedule.quick_control_id:
                    qc = db.query(QuickControl).filter(QuickControl.id == schedule.quick_control_id).first()
                    if qc and qc.quick_control_areas:
                        area_ids = [qca.area_id for qca in qc.quick_control_areas if qca.area_id]

                unique_area_ids = list({aid for aid in area_ids if aid is not None})
                log_area_id = unique_area_ids[0] if len(unique_area_ids) == 1 else None

                # Resolve area_name if possible, else fallback
                area_name = None
                if log_area_id:
                    area_name = db.query(Area.name).filter(Area.id == log_area_id).scalar()
                if not area_name:
                    area_name = None

                # Legacy log
                log_activity(
                    db=db,
                    user_id=user.id,
                    floor_id=None,
                    area_id=None,
                    activity_type="GUI Triggered",
                    activity_description=f"Triggered schedule '{sched_name}'"
                )

                # New logs (unified style)
                activity_report_log(
                    db=db,
                    user_id=user.id,
                    area_id=log_area_id,
                    activity_type="Schedule",
                    activity_description=f"Triggered schedule '{sched_name}'",
                    area_name=area_name
                )
                activity_report_log(
                    db=db,
                    user_id=user.id,
                    area_id=log_area_id,
                    activity_type="User",
                    activity_description=f"Triggered schedule '{sched_name}' ",
                    area_name=area_name
                )

        elif payload.schedule_type == "pre_configure":
            schedules_data = fetch_combined_schedules(db)
            pre_schedules = schedules_data.get("preconfigured_schedules", [])

            sched_info = next(
                (s for s in pre_schedules if s.get("href", "").split("/")[-1] == str(payload.schedule_id)),
                None
            )
            sched_name = sched_info["name"] if sched_info else f"ID {payload.schedule_id}"

            # Legacy log
            log_activity(
                db=db,
                user_id=user.id,
                floor_id=None,
                area_id=None,
                activity_type="GUI Triggered",
                activity_description=f"Triggered schedule '{sched_name}'"
            )

            # New logs (unified style, area_name="Preconfigured")
            activity_report_log(
                db=db,
                user_id=user.id,
                area_id=None,
                activity_type="Schedule",
                activity_description=f"Triggered schedule '{sched_name}'",
                area_name="Preconfigured"
            )
            activity_report_log(
                db=db,
                user_id=user.id,
                area_id=None,
                activity_type="User",
                activity_description=f"Triggered schedule '{sched_name}'",
                area_name="Preconfigured"
            )
    except Exception as e:
        print(f"[LOG ERROR] Failed to log trigger schedule activity: {e}")

    return result
