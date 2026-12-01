from datetime import date

import pytest
from sqlalchemy import create_engine, inspect
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker

from app.database.session import Base
from app.models.ppm_reminder_dismissal import PPMReminderDismissal
from app.models.schedule import Schedule
from app.models.user_model import User


@pytest.fixture
def dismissal_session_factory():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(
        engine,
        tables=[
            User.__table__,
            Schedule.__table__,
            PPMReminderDismissal.__table__,
        ],
    )
    yield sessionmaker(bind=engine)
    engine.dispose()


def _create_user(db, name):
    user = User(
        name=name,
        email=f"{name.lower()}@example.com",
        hashed_password="not-a-real-password",
        role="Admin",
    )
    db.add(user)
    db.flush()
    return user


def _create_schedule(db):
    schedule = Schedule(
        name="Quarterly maintenance",
        schedule_type="SpecificDates",
        schedule_span="CustomDates",
        time_of_day={"hour": 9, "minute": 30, "second": 0},
        specific_dates=[{"year": 2026, "month": 11, "day": 2}],
        begin_date={"year": 2026, "month": 11, "day": 2},
        end_date={"year": 2027, "month": 11, "day": 2},
        is_active=True,
    )
    db.add(schedule)
    db.flush()
    return schedule


def test_dismissal_is_scoped_to_user_and_reminder_date(dismissal_session_factory):
    reminder_date = date(2026, 11, 2)
    with dismissal_session_factory() as db:
        user_a = _create_user(db, "UserA")
        user_b = _create_user(db, "UserB")
        schedule = _create_schedule(db)
        db.add(
            PPMReminderDismissal(
                schedule_id=schedule.id,
                user_id=user_a.id,
                reminder_date=reminder_date,
            )
        )
        db.commit()
        user_a_id, user_b_id, schedule_id = user_a.id, user_b.id, schedule.id

    with dismissal_session_factory() as db:
        dismissed_for_a = (
            db.query(PPMReminderDismissal)
            .filter_by(
                schedule_id=schedule_id,
                user_id=user_a_id,
                reminder_date=reminder_date,
            )
            .one_or_none()
        )
        dismissed_for_b = (
            db.query(PPMReminderDismissal)
            .filter_by(
                schedule_id=schedule_id,
                user_id=user_b_id,
                reminder_date=reminder_date,
            )
            .one_or_none()
        )
        next_day_dismissal = (
            db.query(PPMReminderDismissal)
            .filter_by(
                schedule_id=schedule_id,
                user_id=user_a_id,
                reminder_date=date(2026, 11, 3),
            )
            .one_or_none()
        )

    assert dismissed_for_a is not None
    assert dismissed_for_b is None
    assert next_day_dismissal is None


def test_duplicate_dismissal_for_same_user_schedule_and_date_is_rejected(
    dismissal_session_factory,
):
    with dismissal_session_factory() as db:
        user = _create_user(db, "UserA")
        schedule = _create_schedule(db)
        key = {
            "schedule_id": schedule.id,
            "user_id": user.id,
            "reminder_date": date(2026, 11, 2),
        }
        db.add(PPMReminderDismissal(**key))
        db.commit()

        db.add(PPMReminderDismissal(**key))
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

        assert db.query(PPMReminderDismissal).filter_by(**key).count() == 1


def test_dismissal_persists_after_session_restart_and_schedule_is_unchanged(
    dismissal_session_factory,
):
    reminder_date = date(2026, 11, 2)
    with dismissal_session_factory() as db:
        user = _create_user(db, "UserA")
        schedule = _create_schedule(db)
        schedule_id, user_id = schedule.id, user.id
        expected_schedule_state = (
            schedule.is_active,
            schedule.time_of_day,
            schedule.specific_dates,
            schedule.begin_date,
            schedule.end_date,
        )
        db.add(
            PPMReminderDismissal(
                schedule_id=schedule_id,
                user_id=user_id,
                reminder_date=reminder_date,
            )
        )
        db.commit()

    with dismissal_session_factory() as restarted_db:
        schedule = restarted_db.get(Schedule, schedule_id)
        dismissal = (
            restarted_db.query(PPMReminderDismissal)
            .filter_by(
                schedule_id=schedule_id,
                user_id=user_id,
                reminder_date=reminder_date,
            )
            .one()
        )

        assert dismissal.reminder_date == reminder_date
        assert (
            schedule.is_active,
            schedule.time_of_day,
            schedule.specific_dates,
            schedule.begin_date,
            schedule.end_date,
        ) == expected_schedule_state


def test_dismissal_migration_is_repeatable_and_downgrade_removes_only_its_table():
    from migrations.apply_ppm_reminder_dismissals import downgrade, upgrade

    engine = create_engine("sqlite://")
    try:
        with engine.begin() as connection:
            connection.exec_driver_sql("CREATE TABLE schedules (id INTEGER PRIMARY KEY)")
            connection.exec_driver_sql("CREATE TABLE users (id INTEGER PRIMARY KEY)")

        upgrade(engine)
        upgrade(engine)
        assert inspect(engine).has_table("ppm_reminder_dismissals")

        downgrade(engine)
        downgrade(engine)
        inspector = inspect(engine)
        assert not inspector.has_table("ppm_reminder_dismissals")
        assert inspector.has_table("schedules")
        assert inspector.has_table("users")
    finally:
        engine.dispose()
