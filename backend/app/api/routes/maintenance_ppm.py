from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Path, Request
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.rate_limit import enforce_mutation_rate_limit
from app.database.session import get_db
from app.dependencies.auth import get_current_user
from app.dependencies.permissions import require_admin_or_superadmin
from app.maintenance.ppm import complete_schedule
from app.models.maintenance_ppm import (
    MaintenanceEmailDelivery,
    MaintenanceEvent,
    MaintenanceReminder,
    MaintenanceSchedule,
)
from app.models.user_model import User
from app.schemas.maintenance_ppm import (
    MaintenanceConfirmation,
    MaintenanceScheduleCreate,
    MaintenanceScheduleUpdate,
)
from app.utils.local_only import reject_email_delivery

router = APIRouter()

_EMAIL_RE = re.compile(r"^[^@\s]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,63}$")


def _schedule_or_404(db: Session, schedule_id: int, *, lock: bool = False) -> MaintenanceSchedule:
    query = db.query(MaintenanceSchedule).filter(MaintenanceSchedule.id == schedule_id)
    if lock:
        query = query.with_for_update()
    schedule = query.first()
    if schedule is None:
        raise HTTPException(status_code=404, detail="Maintenance schedule not found.")
    return schedule


def _event(
    db: Session,
    schedule_id: int,
    actor_id: int | None,
    event_type: str,
    details: dict | None = None,
) -> None:
    db.add(
        MaintenanceEvent(
            schedule_id=schedule_id,
            actor_user_id=actor_id,
            event_type=event_type,
            details=json.dumps(details or {}),
        )
    )


def _schedule_payload(schedule: MaintenanceSchedule) -> dict:
    return {
        "id": schedule.id,
        "series_id": schedule.series_id,
        "occurrence_number": schedule.occurrence_number,
        "site_name": schedule.site_name,
        "site_details": schedule.site_details,
        "service_provider": schedule.service_provider,
        "service_provider_contact_name": schedule.service_provider_contact_name,
        "service_provider_contact_email": schedule.service_provider_contact_email,
        "scheduled_date": schedule.scheduled_date.isoformat(),
        "maintenance_type": schedule.maintenance_type,
        "site_timezone": schedule.site_timezone,
        "recurrence": schedule.recurrence,
        "status": schedule.status,
        "confirmation_status": schedule.confirmation_status,
        "confirmed_at": schedule.confirmed_at.isoformat() if schedule.confirmed_at else None,
        "last_completed_at": (
            schedule.last_completed_at.isoformat() if schedule.last_completed_at else None
        ),
    }


@router.post("/schedules")
def create_maintenance_schedule(
    payload: MaintenanceScheduleCreate,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin_or_superadmin),
):
    enforce_mutation_rate_limit(request)
    schedule = MaintenanceSchedule(
        series_id=uuid4().hex,
        occurrence_number=1,
        **payload.model_dump(),
        created_by=current_user.id,
        status="planned",
        confirmation_status="pending",
    )
    db.add(schedule)
    db.flush()
    _event(db, schedule.id, current_user.id, "created", {"recurrence": schedule.recurrence})
    db.commit()
    db.refresh(schedule)
    return _schedule_payload(schedule)


@router.get("/schedules")
def list_maintenance_schedules(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin_or_superadmin),
):
    del current_user
    schedules = (
        db.query(MaintenanceSchedule)
        .order_by(MaintenanceSchedule.scheduled_date, MaintenanceSchedule.id)
        .all()
    )
    return {"schedules": [_schedule_payload(schedule) for schedule in schedules]}


@router.patch("/schedules/{schedule_id}")
def update_maintenance_schedule(
    payload: MaintenanceScheduleUpdate,
    request: Request,
    schedule_id: int = Path(..., gt=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin_or_superadmin),
):
    enforce_mutation_rate_limit(request)
    schedule = _schedule_or_404(db, schedule_id, lock=True)
    if schedule.status not in {"planned", "overdue"}:
        raise HTTPException(status_code=409, detail="Only planned or overdue schedules can be changed.")

    changes = payload.model_dump(exclude_unset=True)
    required_fields = {
        "site_name",
        "service_provider",
        "service_provider_contact_email",
        "scheduled_date",
        "maintenance_type",
        "site_timezone",
    }
    if any(key in changes and changes[key] is None for key in required_fields):
        raise HTTPException(status_code=422, detail="Required schedule fields cannot be cleared.")
    if "service_provider_contact_email" in changes:
        email = changes["service_provider_contact_email"]
        if email is not None:
            email = email.strip()
            if not _EMAIL_RE.fullmatch(email):
                raise HTTPException(status_code=422, detail="A valid configured provider contact email is required.")
            changes["service_provider_contact_email"] = email
    if "site_timezone" in changes and changes["site_timezone"] is not None:
        from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

        try:
            ZoneInfo(changes["site_timezone"].strip())
            changes["site_timezone"] = changes["site_timezone"].strip()
        except (ValueError, ZoneInfoNotFoundError):
            raise HTTPException(status_code=422, detail="A valid IANA site timezone is required.") from None
    for key in ("site_name", "service_provider", "maintenance_type"):
        if key in changes and changes[key] is not None:
            changes[key] = changes[key].strip()
            if not changes[key]:
                raise HTTPException(status_code=422, detail=f"{key} must not be blank.")

    for key, value in changes.items():
        setattr(schedule, key, value)
    if "scheduled_date" in changes or "site_timezone" in changes:
        local_today = datetime.now(timezone.utc).astimezone(ZoneInfo(schedule.site_timezone)).date()
        schedule.status = (
            "planned" if schedule.scheduled_date >= local_today else "overdue"
        )
    _event(db, schedule.id, current_user.id, "rescheduled" if "scheduled_date" in changes else "updated", changes)
    db.commit()
    db.refresh(schedule)
    return _schedule_payload(schedule)


@router.post("/schedules/{schedule_id}/cancel")
def cancel_maintenance_schedule(
    request: Request,
    schedule_id: int = Path(..., gt=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin_or_superadmin),
):
    enforce_mutation_rate_limit(request)
    schedule = _schedule_or_404(db, schedule_id, lock=True)
    if schedule.status in {"completed", "cancelled"}:
        raise HTTPException(status_code=409, detail="Schedule is already closed.")
    schedule.status = "cancelled"
    _event(db, schedule.id, current_user.id, "cancelled")
    db.commit()
    return {"schedule_id": schedule.id, "status": schedule.status}


@router.post("/schedules/{schedule_id}/complete")
def complete_maintenance_schedule(
    request: Request,
    schedule_id: int = Path(..., gt=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin_or_superadmin),
):
    enforce_mutation_rate_limit(request)
    schedule = _schedule_or_404(db, schedule_id, lock=True)
    if schedule.status == "completed":
        next_schedule = (
            db.query(MaintenanceSchedule)
            .filter(
                MaintenanceSchedule.series_id == schedule.series_id,
                MaintenanceSchedule.occurrence_number == schedule.occurrence_number + 1,
            )
            .first()
        )
        return {
            "schedule": _schedule_payload(schedule),
            "next_schedule": _schedule_payload(next_schedule) if next_schedule else None,
        }
    if schedule.status == "cancelled":
        raise HTTPException(status_code=409, detail="A cancelled schedule cannot be completed.")
    schedule = complete_schedule(db, schedule, current_user.id)
    next_schedule = (
        db.query(MaintenanceSchedule)
        .filter(
            MaintenanceSchedule.series_id == schedule.series_id,
            MaintenanceSchedule.occurrence_number == schedule.occurrence_number + 1,
        )
        .first()
    )
    return {
        "schedule": _schedule_payload(schedule),
        "next_schedule": _schedule_payload(next_schedule) if next_schedule else None,
    }


@router.get("/reminders")
def list_maintenance_reminders(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    rows = (
        db.query(MaintenanceReminder, MaintenanceSchedule)
        .join(MaintenanceSchedule, MaintenanceSchedule.id == MaintenanceReminder.schedule_id)
        .filter(MaintenanceReminder.user_id == current_user.id)
        .order_by(MaintenanceReminder.reminder_date.desc(), MaintenanceReminder.id.desc())
        .limit(250)
        .all()
    )
    return {
        "reminders": [
            {
                "id": reminder.id,
                "schedule": _schedule_payload(schedule),
                "reminder_date": reminder.reminder_date.isoformat(),
                "generated_at": reminder.generated_at.isoformat(),
                "dismissed_at": reminder.dismissed_at.isoformat() if reminder.dismissed_at else None,
                "is_today": _reminder_is_for_site_today(reminder, schedule),
            }
            for reminder, schedule in rows
        ]
    }


def _reminder_is_for_site_today(
    reminder: MaintenanceReminder,
    schedule: MaintenanceSchedule,
) -> bool:
    from zoneinfo import ZoneInfoNotFoundError

    try:
        today = datetime.now(timezone.utc).astimezone(ZoneInfo(schedule.site_timezone)).date()
    except (ValueError, ZoneInfoNotFoundError):
        return False
    return reminder.reminder_date == today


@router.post("/reminders/{reminder_id}/hide")
def hide_maintenance_reminder(
    request: Request,
    reminder_id: int = Path(..., gt=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    enforce_mutation_rate_limit(request)
    reminder = (
        db.query(MaintenanceReminder)
        .filter(
            MaintenanceReminder.id == reminder_id,
            MaintenanceReminder.user_id == current_user.id,
        )
        .with_for_update()
        .first()
    )
    if reminder is None:
        raise HTTPException(status_code=404, detail="Reminder not found.")
    if reminder.dismissed_at is None:
        reminder.dismissed_at = datetime.now(timezone.utc)
        _event(db, reminder.schedule_id, current_user.id, "reminder_hidden", {"reminder_id": reminder.id})
        db.commit()
    return {"reminder_id": reminder.id, "hidden": True}


@router.get("/schedules/{schedule_id}/email-draft")
def get_maintenance_email_draft(
    schedule_id: int = Path(..., gt=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin_or_superadmin),
):
    del current_user
    schedule = _schedule_or_404(db, schedule_id)
    if not _EMAIL_RE.fullmatch(schedule.service_provider_contact_email):
        raise HTTPException(status_code=409, detail="No valid configured provider contact is available.")
    greeting = (
        f"Hello {schedule.service_provider_contact_name},"
        if schedule.service_provider_contact_name
        else "Hello,"
    )
    body = (
        f"{greeting}\n\n"
        f"We would like to schedule {schedule.maintenance_type} at {schedule.site_name} "
        f"for {schedule.scheduled_date.isoformat()}.\n"
        f"Service provider: {schedule.service_provider}.\n"
        f"Site details: {schedule.site_details or 'Not provided'}.\n\n"
        "Please confirm availability for the requested maintenance date."
    )
    return {
        "to": schedule.service_provider_contact_email,
        "subject": f"Maintenance scheduling request - {schedule.site_name}",
        "body": body,
        "schedule_id": schedule.id,
        "delivery_enabled": False,
    }


@router.post("/schedules/{schedule_id}/send-email")
def send_maintenance_email(
    request: Request,
    schedule_id: int = Path(..., gt=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin_or_superadmin),
):
    enforce_mutation_rate_limit(request)
    schedule = _schedule_or_404(db, schedule_id)
    existing = (
        db.query(MaintenanceEmailDelivery)
        .filter(
            MaintenanceEmailDelivery.schedule_id == schedule.id,
            MaintenanceEmailDelivery.user_id == current_user.id,
        )
        .first()
    )
    if existing is not None:
        reject_email_delivery()

    if not _EMAIL_RE.fullmatch(schedule.service_provider_contact_email):
        raise HTTPException(status_code=409, detail="No valid configured provider contact is available.")
    delivery = MaintenanceEmailDelivery(
        schedule_id=schedule.id,
        user_id=current_user.id,
        recipient=schedule.service_provider_contact_email,
        status="local_only_blocked",
        error_detail="Outbound email is disabled in local-only mode.",
    )
    db.add(delivery)
    _event(db, schedule.id, current_user.id, "email_blocked_local_only")
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = (
            db.query(MaintenanceEmailDelivery)
            .filter(
                MaintenanceEmailDelivery.schedule_id == schedule.id,
                MaintenanceEmailDelivery.user_id == current_user.id,
            )
            .first()
        )
        if existing is None:
            raise HTTPException(status_code=409, detail="Email attempt could not be recorded.")
        reject_email_delivery()
    reject_email_delivery()


@router.post("/schedules/{schedule_id}/confirmation")
def set_maintenance_confirmation(
    payload: MaintenanceConfirmation,
    request: Request,
    schedule_id: int = Path(..., gt=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin_or_superadmin),
):
    enforce_mutation_rate_limit(request)
    schedule = _schedule_or_404(db, schedule_id, lock=True)
    if schedule.status not in {"planned", "overdue"}:
        raise HTTPException(status_code=409, detail="Closed schedules cannot be confirmed.")
    schedule.confirmation_status = "confirmed" if payload.confirmed else "pending"
    schedule.confirmed_at = datetime.now(timezone.utc) if payload.confirmed else None
    _event(db, schedule.id, current_user.id, "confirmation_updated", {"confirmed": payload.confirmed})
    db.commit()
    return {
        "schedule_id": schedule.id,
        "confirmation_status": schedule.confirmation_status,
        "confirmed_at": schedule.confirmed_at.isoformat() if schedule.confirmed_at else None,
    }


@router.get("/notification-history")
def list_maintenance_email_history(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin_or_superadmin),
):
    rows = (
        db.query(MaintenanceEmailDelivery, MaintenanceSchedule)
        .join(MaintenanceSchedule, MaintenanceSchedule.id == MaintenanceEmailDelivery.schedule_id)
        .filter(MaintenanceEmailDelivery.user_id == current_user.id)
        .order_by(MaintenanceEmailDelivery.attempted_at.desc())
        .limit(250)
        .all()
    )
    return {
        "deliveries": [
            {
                "schedule_id": delivery.schedule_id,
                "site_name": schedule.site_name,
                "recipient": delivery.recipient,
                "status": delivery.status,
                "attempted_at": delivery.attempted_at.isoformat(),
                "error_detail": delivery.error_detail,
                "confirmation_status": schedule.confirmation_status,
            }
            for delivery, schedule in rows
        ]
    }
