from __future__ import annotations

import calendar
import json
import logging
from datetime import date, datetime, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.maintenance_ppm import (
    MaintenanceEvent,
    MaintenanceReminder,
    MaintenanceSchedule,
)
from app.models.user_model import User

logger = logging.getLogger("lumyn.maintenance.ppm")
REMINDER_HOUR = 8


def _quarter_after(value: date) -> date:
    month_index = value.month - 1 + 3
    year = value.year + month_index // 12
    month = month_index % 12 + 1
    return date(year, month, min(value.day, calendar.monthrange(year, month)[1]))


def _eligible_user_ids(db: Session, schedule: MaintenanceSchedule) -> list[int]:
    user_ids = {
        user_id
        for (user_id,) in db.query(User.id)
        .filter(User.is_active.is_(True), User.role.in_(("Admin", "Superadmin")))
        .all()
    }
    if schedule.created_by is not None:
        creator = (
            db.query(User.id)
            .filter(User.id == schedule.created_by, User.is_active.is_(True))
            .scalar()
        )
        if creator is not None:
            user_ids.add(creator)
    return sorted(user_ids)


def generate_due_reminders(
    db: Session,
    now: datetime | None = None,
) -> int:
    """Create unique user reminders once the local site morning has arrived."""
    utc_now = now or datetime.now(timezone.utc)
    if utc_now.tzinfo is None:
        utc_now = utc_now.replace(tzinfo=timezone.utc)
    generated = 0

    schedules = (
        db.query(MaintenanceSchedule)
        .filter(MaintenanceSchedule.status.in_(("planned", "overdue")))
        .with_for_update(skip_locked=True)
        .all()
    )
    for schedule in schedules:
        try:
            site_now = utc_now.astimezone(ZoneInfo(schedule.site_timezone))
        except (ValueError, ZoneInfoNotFoundError):
            logger.error(
                "Invalid site timezone on maintenance schedule id=%s",
                schedule.id,
            )
            continue

        days_until_due = (schedule.scheduled_date - site_now.date()).days
        if site_now.hour < REMINDER_HOUR:
            continue
        if 1 <= days_until_due <= 7:
            generated_for_schedule = 0
            for user_id in _eligible_user_ids(db, schedule):
                db.add(
                    MaintenanceReminder(
                        schedule_id=schedule.id,
                        user_id=user_id,
                        reminder_date=site_now.date(),
                    )
                )
                try:
                    db.commit()
                    generated += 1
                    generated_for_schedule += 1
                except IntegrityError:
                    db.rollback()
                    exists = (
                        db.query(MaintenanceReminder.id)
                        .filter(
                            MaintenanceReminder.schedule_id == schedule.id,
                            MaintenanceReminder.user_id == user_id,
                            MaintenanceReminder.reminder_date == site_now.date(),
                        )
                        .first()
                    )
                    if exists is None:
                        raise
            if generated_for_schedule:
                db.add(
                    MaintenanceEvent(
                        schedule_id=schedule.id,
                        actor_user_id=None,
                        event_type="reminders_generated",
                        details=json.dumps({"date": site_now.date().isoformat()}),
                    )
                )
        elif days_until_due < 0 and schedule.status == "planned":
            schedule.status = "overdue"
            db.add(
                MaintenanceEvent(
                    schedule_id=schedule.id,
                    actor_user_id=None,
                    event_type="overdue",
                    details=json.dumps({"date": site_now.date().isoformat()}),
                )
            )
        db.commit()
    return generated


def complete_schedule(db: Session, schedule: MaintenanceSchedule, actor_id: int) -> MaintenanceSchedule:
    if schedule.status not in {"planned", "overdue"}:
        return schedule

    schedule.status = "completed"
    schedule.last_completed_at = datetime.now(timezone.utc)
    db.add(
        MaintenanceEvent(
            schedule_id=schedule.id,
            actor_user_id=actor_id,
            event_type="completed",
            details="{}",
        )
    )
    if schedule.recurrence == "quarterly":
        next_number = schedule.occurrence_number + 1
        next_due = _quarter_after(schedule.scheduled_date)
        db.add(
            MaintenanceSchedule(
                series_id=schedule.series_id,
                occurrence_number=next_number,
                site_name=schedule.site_name,
                site_details=schedule.site_details,
                service_provider=schedule.service_provider,
                service_provider_contact_name=schedule.service_provider_contact_name,
                service_provider_contact_email=schedule.service_provider_contact_email,
                scheduled_date=next_due,
                maintenance_type=schedule.maintenance_type,
                site_timezone=schedule.site_timezone,
                recurrence=schedule.recurrence,
                status="planned",
                created_by=schedule.created_by,
            )
        )
        db.add(
            MaintenanceEvent(
                schedule_id=schedule.id,
                actor_user_id=actor_id,
                event_type="next_quarter_scheduled",
                details=json.dumps({"scheduled_date": next_due.isoformat()}),
            )
        )
    db.commit()
    db.refresh(schedule)
    return schedule
