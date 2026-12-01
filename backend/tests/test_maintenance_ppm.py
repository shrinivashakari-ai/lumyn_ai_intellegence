from datetime import date, datetime, timezone
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.maintenance.ppm import _quarter_after, complete_schedule, generate_due_reminders
from app.models.maintenance_ppm import (
    MaintenanceEvent,
    MaintenanceReminder,
    MaintenanceSchedule,
)
from app.models.user_model import User
from app.schemas.maintenance_ppm import MaintenanceScheduleCreate
from app.intelligence.maintenance_queries import answer_maintenance_question


def _session():
    engine = create_engine("sqlite+pysqlite:///:memory:")
    with engine.begin() as connection:
        User.__table__.create(connection)
        MaintenanceSchedule.__table__.create(connection)
        MaintenanceReminder.__table__.create(connection)
        MaintenanceEvent.__table__.create(connection)
    return engine, Session(engine, expire_on_commit=False)


def _schedule(user_id: int, scheduled_date: date, timezone_name: str) -> MaintenanceSchedule:
    return MaintenanceSchedule(
        series_id="a" * 32,
        occurrence_number=1,
        site_name="North",
        service_provider="Configured provider",
        service_provider_contact_email="maintenance@example.test",
        scheduled_date=scheduled_date,
        maintenance_type="Quarterly PPM",
        site_timezone=timezone_name,
        recurrence="quarterly",
        status="planned",
        created_by=user_id,
    )


def test_reminders_are_site_timezone_aware_and_unique_per_user_date():
    engine, db = _session()
    try:
        admin = User(name="Admin", email="admin@example.test", hashed_password="x", role="Admin")
        superadmin = User(name="Superadmin", email="super@example.test", hashed_password="x", role="Superadmin")
        operator = User(name="Operator", email="operator@example.test", hashed_password="x", role="Operator")
        db.add_all([admin, superadmin, operator])
        db.commit()
        db.add(_schedule(admin.id, date(2025, 3, 10), "America/Los_Angeles"))
        db.commit()

        before_local_morning = datetime(2025, 3, 3, 15, 59, tzinfo=timezone.utc)
        assert generate_due_reminders(db, before_local_morning) == 0

        local_morning = datetime(2025, 3, 3, 16, 0, tzinfo=timezone.utc)
        assert generate_due_reminders(db, local_morning) == 2
        assert generate_due_reminders(db, local_morning) == 0
        rows = db.query(MaintenanceReminder).all()
        assert {(row.user_id, row.reminder_date) for row in rows} == {
            (admin.id, date(2025, 3, 3)),
            (superadmin.id, date(2025, 3, 3)),
        }
        assert all(row.user_id != operator.id for row in rows)
    finally:
        db.close()
        engine.dispose()


def test_quarterly_completion_creates_next_occurrence_idempotently_by_state():
    engine, db = _session()
    try:
        admin = User(name="Admin", email="admin@example.test", hashed_password="x", role="Admin")
        db.add(admin)
        db.commit()
        schedule = _schedule(admin.id, date(2025, 1, 31), "UTC")
        db.add(schedule)
        db.commit()

        completed = complete_schedule(db, schedule, admin.id)
        assert completed.status == "completed"
        next_schedule = (
            db.query(MaintenanceSchedule)
            .filter(
                MaintenanceSchedule.series_id == schedule.series_id,
                MaintenanceSchedule.occurrence_number == 2,
            )
            .one()
        )
        assert next_schedule.scheduled_date == date(2025, 4, 30)
        assert complete_schedule(db, completed, admin.id).status == "completed"
        assert db.query(MaintenanceSchedule).filter(
            MaintenanceSchedule.series_id == schedule.series_id,
        ).count() == 2
    finally:
        db.close()
        engine.dispose()


def test_intelligence_maintenance_due_returns_scheduled_records():
    engine, db = _session()
    try:
        admin = User(name="Admin", email="admin@example.test", hashed_password="x", role="Admin")
        db.add(admin)
        db.commit()
        db.add(_schedule(admin.id, date(2026, 11, 25), "UTC"))
        db.commit()

        result = answer_maintenance_question(
            db,
            admin,
            "What maintenance is due?",
            [{"id": 1, "name": "North"}],
            1,
            schedule_db=db,
        )

        assert result is not None
        assert result["intent"] == "maintenance_schedule_due"
        assert "2026-11-25" in result["answer"]
        assert result["records"][0]["maintenance_type"] == "Quarterly PPM"
    finally:
        db.close()
        engine.dispose()


def test_schedule_schema_requires_configured_provider_email_and_iana_timezone():
    valid = {
        "site_name": "North",
        "service_provider": "Configured provider",
        "service_provider_contact_email": "provider@example.com",
        "scheduled_date": "2025-03-10",
        "maintenance_type": "Quarterly PPM",
        "site_timezone": "Asia/Kolkata",
    }
    assert MaintenanceScheduleCreate.model_validate(valid).recurrence == "quarterly"

    invalid_email = {**valid, "service_provider_contact_email": "not-an-address"}
    try:
        MaintenanceScheduleCreate.model_validate(invalid_email)
    except ValueError as error:
        assert "email" in str(error).lower()
    else:
        raise AssertionError("Invalid provider email was accepted")

    invalid_timezone = {**valid, "site_timezone": "Not/A_Timezone"}
    try:
        MaintenanceScheduleCreate.model_validate(invalid_timezone)
    except ValueError as error:
        assert "timezone" in str(error).lower()
    else:
        raise AssertionError("Invalid timezone was accepted")


def test_quarter_date_handles_short_months_and_leap_years():
    assert _quarter_after(date(2024, 1, 31)) == date(2024, 4, 30)
    assert _quarter_after(date(2024, 11, 30)) == date(2025, 2, 28)
