from datetime import date, datetime, timezone

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.pool import StaticPool
from sqlalchemy.orm import sessionmaker
from starlette.requests import Request

from app.api.routes import schedule as schedule_routes
from app.database.session import Base, get_db
from app.dependencies.auth import get_current_user
from app.models.installation_settings import InstallationSettings
from app.models.ppm_reminder_dismissal import PPMReminderDismissal
from app.models.schedule import Schedule
from app.models.user_model import User


@pytest.fixture
def reminder_session_factory():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(
        engine,
        tables=[
            User.__table__,
            Schedule.__table__,
            InstallationSettings.__table__,
            PPMReminderDismissal.__table__,
        ],
    )
    yield sessionmaker(bind=engine)
    engine.dispose()


def _create_user(db, name, role="Admin"):
    user = User(
        name=name,
        email=f"{name.lower()}@example.com",
        hashed_password="not-a-real-password",
        role=role,
    )
    db.add(user)
    db.flush()
    return user


def _create_schedule(db, is_active=True):
    schedule = Schedule(
        name="Quarterly maintenance",
        schedule_type="SpecificDates",
        schedule_span="CustomDates",
        time_of_day={"hour": 9, "minute": 30, "second": 0},
        specific_dates=[{"year": 2026, "month": 11, "day": 2}],
        begin_date={"year": 2026, "month": 11, "day": 2},
        end_date={"year": 2027, "month": 11, "day": 2},
        is_active=is_active,
    )
    db.add(schedule)
    db.flush()
    return schedule


def _request():
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/schedule/1/reminders/hide",
            "headers": [],
            "query_string": b"",
            "server": ("test", 80),
            "client": ("127.0.0.1", 12345),
            "scheme": "http",
            "http_version": "1.1",
        }
    )


def test_reminder_date_uses_site_timezone():
    now = datetime(2026, 11, 2, 20, 0, tzinfo=timezone.utc)

    assert schedule_routes._reminder_date_for_timezone("Asia/Kolkata", now) == date(
        2026, 11, 3
    )


def test_hide_reminder_is_idempotent_user_scoped_and_preserves_schedule(
    reminder_session_factory, monkeypatch
):
    with reminder_session_factory() as db:
        user_a = _create_user(db, "UserA")
        user_b = _create_user(db, "UserB")
        schedule = _create_schedule(db)
        db.add(
            InstallationSettings(
                setting_key="timezone",
                setting_value="Asia/Kolkata",
            )
        )
        db.commit()
        schedule_id = schedule.id

        def fixed_date(timezone_name):
            assert timezone_name == "Asia/Kolkata"
            return date(2026, 11, 3)

        monkeypatch.setattr(
            schedule_routes, "_reminder_date_for_timezone", fixed_date
        )
        first_response = schedule_routes.hide_schedule_reminder(
            _request(), schedule_id, db, user_a
        )
        repeated_response = schedule_routes.hide_schedule_reminder(
            _request(), schedule_id, db, user_a
        )
        second_user_response = schedule_routes.hide_schedule_reminder(
            _request(), schedule_id, db, user_b
        )

        assert first_response.model_dump() == {
            "success": True,
            "reminder_hidden": True,
            "schedule_cancelled": False,
            "message": "Reminder hidden for today",
        }
        assert repeated_response == first_response
        assert second_user_response == first_response
        assert (
            db.query(PPMReminderDismissal)
            .filter_by(schedule_id=schedule_id, reminder_date=date(2026, 11, 3))
            .count()
            == 2
        )
        assert db.get(Schedule, schedule_id).is_active is True


def test_hide_reminder_rejects_inactive_and_unmapped_operator_schedules(
    reminder_session_factory, monkeypatch
):
    with reminder_session_factory() as db:
        inactive_schedule = _create_schedule(db, is_active=False)
        active_schedule = _create_schedule(db)
        operator = _create_user(db, "Operator", role="Operator")
        db.commit()
        monkeypatch.setattr(
            schedule_routes, "_reminder_date_for_timezone", lambda _: date(2026, 11, 2)
        )

        with pytest.raises(HTTPException) as inactive_error:
            schedule_routes.hide_schedule_reminder(
                _request(), inactive_schedule.id, db, operator
            )
        assert inactive_error.value.status_code == 409

        def deny_operator(*args, **kwargs):
            raise HTTPException(status_code=403, detail="Permission denied")

        monkeypatch.setattr(
            schedule_routes, "require_area_floor_permissions", deny_operator
        )
        with pytest.raises(HTTPException) as denied_error:
            schedule_routes.hide_schedule_reminder(
                _request(), active_schedule.id, db, operator
            )
        assert denied_error.value.status_code == 403
        assert db.query(PPMReminderDismissal).count() == 0


def test_schedule_id_path_validation(reminder_session_factory):
    with reminder_session_factory() as db:
        authenticated_user = _create_user(db, "AuthenticatedUser")
        supplied_user = _create_user(db, "SuppliedUser")
        schedule = _create_schedule(db)
        db.commit()
        schedule_id = schedule.id
        authenticated_user_id = authenticated_user.id
        supplied_user_id = supplied_user.id

        app = FastAPI()
        app.include_router(schedule_routes.router, prefix="/schedule")
        app.dependency_overrides[get_db] = lambda: db
        app.dependency_overrides[get_current_user] = lambda: authenticated_user

        with TestClient(app) as client:
            response = client.post(
                f"/schedule/{schedule_id}/reminders/hide",
                json={"user_id": supplied_user_id},
            )
            invalid_id_response = client.post("/schedule/0/reminders/hide")

    assert response.status_code == 200
    assert response.json() == {
        "success": True,
        "reminder_hidden": True,
        "schedule_cancelled": False,
        "message": "Reminder hidden for today",
    }
    with reminder_session_factory() as verify_db:
        dismissal = verify_db.query(PPMReminderDismissal).one()
        assert dismissal.user_id == authenticated_user_id
        assert dismissal.user_id != supplied_user_id
    assert invalid_id_response.status_code == 422
