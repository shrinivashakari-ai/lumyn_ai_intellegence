from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import app.api.routes.intelligence as intelligence_routes
from app.database.session import get_db
from app.dependencies.auth import get_current_user
from app.intelligence.database import get_intelligence_db
from app.intelligence.query_plan import plan_question
from app.intelligence import service
from app.intelligence.after_hours_history import (
    _period_dates,
    _working_windows,
    build_historical_after_hours_meeting_rooms_report,
)
from app.intelligence.runtime_config import (
    normalize_employee_working_hours,
    normalize_employee_working_hours_by_floor,
)
from app.intelligence.time_range import (
    parse_after_hours_reporting_period,
    parse_reporting_period,
)
from app.models.area import Area
from app.models.area_group import AreaGroup, AreaGroupMapping
from app.models.occupancy_logs import OccupancyLog
from app.schemas.installation_config import InstallationSettingsUpdate


_WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday"]


def _historical_session():
    engine = create_engine("sqlite://")
    for model in (Area, AreaGroup, AreaGroupMapping, OccupancyLog):
        model.__table__.create(engine)
    session_factory = sessionmaker(bind=engine, expire_on_commit=False)
    return engine, session_factory()


def _add_history_room(
    db,
    area_id,
    floor_id,
    area_name,
    group_name="Meeting Rooms",
):
    group_id = area_id + 1000
    db.add(
        Area(
            id=area_id,
            code=str(area_id),
            name=area_name,
            processor_id=1,
            floor_id=floor_id,
            is_leaf=True,
        )
    )
    db.add(AreaGroup(id=group_id, name=group_name))
    db.add(
        AreaGroupMapping(
            id=area_id,
            group_id=group_id,
            area_id=area_id,
            floor_id=floor_id,
        )
    )


def _add_history_log(
    db,
    log_id,
    area_id,
    status,
    start_utc,
    timespan,
    floor_id=7,
):
    database_time = start_utc.astimezone().replace(tzinfo=None)
    db.add(
        OccupancyLog(
            id=log_id,
            processor_id=1,
            area_id=area_id,
            area_code=str(area_id),
            floor_id=floor_id,
            occupation_status=status,
            event_date=database_time.date(),
            event_time=database_time,
            timespan=timespan,
        )
    )


@pytest.mark.parametrize(
    "question",
    [
        "Show all occupied meeting rooms after employee hours.",
        "List occupied conference rooms outside employee working hours.",
        "Show occupied huddle rooms after business hours.",
    ],
)
def test_after_hours_meeting_room_questions_use_the_dedicated_intent(question):
    assert plan_question(question).domains == ["after_hours_meeting_rooms"]


@pytest.mark.parametrize(
    "question",
    [
        "Show all occupied meeting rooms after employee hours last week.",
        "Which meeting rooms were occupied after office hours last week?",
        "Show after-hours meeting room occupancy for the previous week.",
        "Give me meeting rooms occupied outside working hours last Monday to Sunday.",
    ],
)
def test_historical_after_hours_questions_use_the_historical_intent(question):
    assert plan_question(question).domains == [
        "historical_after_hours_meeting_rooms"
    ]


def test_unspecified_after_hours_question_keeps_current_snapshot_intent():
    assert plan_question(
        "Show all occupied meeting rooms after employee hours."
    ).domains == ["after_hours_meeting_rooms"]


def test_after_hours_last_week_uses_previous_monday_through_sunday():
    period = parse_after_hours_reporting_period(
        "Show all occupied meeting rooms after employee hours last week.",
        today=datetime(2026, 11, 30).date(),
    )

    assert period["start_date"].isoformat() == "2026-11-23"
    assert period["end_date"].isoformat() == "2026-11-29"


def test_after_hours_specific_date_ranges_are_inclusive_and_missing_dates_clarify():
    period = parse_after_hours_reporting_period(
        "Show meeting rooms occupied after hours from 2026-11-23 to 2026-11-29.",
        today=datetime(2026, 11, 30).date(),
    )
    unspecified = parse_after_hours_reporting_period(
        "Show meeting room occupancy history for a specific period.",
        today=datetime(2026, 11, 30).date(),
    )
    unrelated_period = parse_reporting_period(
        "Show occupancy from November 23 to November 29, 2026.",
        today=date(2026, 11, 30),
    )

    assert period["start_date"].isoformat() == "2026-11-23"
    assert period["end_date"].isoformat() == "2026-11-29"
    assert unspecified["supported"] is False
    assert unspecified["needs_clarification"] is True
    assert unrelated_period["supported"] is False
    assert "include the year" in unrelated_period["reason"].casefold()


def test_explicit_weekdays_and_shared_year_route_to_historical_after_hours():
    today = date.today()
    start = today - timedelta(days=today.weekday() + 7)
    end = start + timedelta(days=6)
    question = (
        "Show all meeting rooms that were occupied outside configured employee "
        f"working hours last week ({start:%A, %B} {start.day} through "
        f"{end:%A, %B} {end.day}, {end.year}). Include the floor, area, "
        "verified duration, first and last verified times, and any "
        "data-coverage limitations."
    )

    plan = plan_question(question)

    assert plan.domains == ["historical_after_hours_meeting_rooms"]
    assert plan.reporting_period["start_date"] == start
    assert plan.reporting_period["end_date"] == end


def test_historical_after_hours_answer_surfaces_missing_period_clarification():
    note = "Please provide the start and end dates for the historical after-hours report."
    intent, answer, evidence = service.answer_from_evidence(
        "Show historical after-hours meeting room occupancy for a specific period.",
        {
            "scope": {"floors": [{"id": 7, "name": "North"}]},
            "after_hours_meeting_rooms": {
                "summary": {
                    "mode": "historical",
                    "period_label": "the selected period",
                },
                "records": [],
                "availability": "unavailable",
                "data_quality": {
                    "status": "unavailable",
                    "note": note,
                    "needs_clarification": True,
                },
            },
        },
    )

    assert intent == "historical_after_hours_meeting_rooms"
    assert answer == note
    assert evidence


def test_historical_after_hours_uses_verified_intervals_and_returns_complete_coverage():
    engine, db = _historical_session()
    _add_history_room(db, 101, 7, "Room 101")
    week_start = datetime(2026, 11, 23, tzinfo=timezone.utc)
    _add_history_log(db, 1, 101, "Unoccupied", week_start, 16 * 3600)
    _add_history_log(
        db,
        2,
        101,
        "Occupied",
        week_start.replace(hour=16),
        2 * 3600,
    )
    _add_history_log(
        db,
        3,
        101,
        "Unoccupied",
        week_start.replace(hour=18),
        540_000,
    )
    db.commit()

    report = build_historical_after_hours_meeting_rooms_report(
        db,
        {"scope": {"floors": [{"id": 7, "name": "North"}]}, "occupancy": {"areas": []}},
        {"start": "09:00", "end": "17:00", "days": _WEEKDAYS},
        "UTC",
        "Show all occupied meeting rooms after employee hours last week.",
        parsed_period=parse_after_hours_reporting_period(
            "Show all occupied meeting rooms after employee hours last week.",
            today=date(2026, 11, 30),
        ),
        now=datetime(2026, 12, 1, 12, tzinfo=timezone.utc),
    )

    assert report["availability"] == "available"
    assert report["summary"]["coverage_status"] == "available"
    assert report["summary"]["verified_meeting_rooms"] == 1
    assert report["summary"]["floors_covered"] == 1
    assert report["summary"]["total_verified_after_hours_seconds"] == 3600
    assert report["records"] == [
        {
            "meeting_room": "Room 101",
            "floor_id": 7,
            "floor": "North",
            "area": "—",
            "after_hours_occupancy": "Verified occupied",
            "verified_duration_seconds": 3600,
            "first_verified_at": "2026-11-23T17:00:00+00:00",
            "last_verified_at": "2026-11-23T18:00:00+00:00",
            "timezone": "UTC",
            "coverage_status": "verified",
            "area_ids": [101],
        }
    ]
    db.close()
    engine.dispose()


def test_historical_after_hours_does_not_infer_from_snapshot_or_incomplete_logs():
    engine, db = _historical_session()
    _add_history_room(db, 101, 7, "Room 101")
    _add_history_log(
        db,
        1,
        101,
        "Occupied",
        datetime(2026, 11, 23, 16, tzinfo=timezone.utc),
        None,
    )
    db.commit()

    report = build_historical_after_hours_meeting_rooms_report(
        db,
        {
            "scope": {"floors": [{"id": 7, "name": "North"}]},
            "occupancy": {
                "areas": [{"area_id": 101, "status": "occupied"}],
                "source": "area_occupancy_stats",
            },
        },
        {"start": "09:00", "end": "17:00", "days": _WEEKDAYS},
        "UTC",
        "Show all occupied meeting rooms after employee hours last week.",
        now=datetime(2026, 12, 1, 12, tzinfo=timezone.utc),
    )

    assert report["availability"] == "partial"
    assert report["records"] == []
    assert report["summary"]["verified_meeting_rooms"] is None
    assert report["summary"]["total_verified_after_hours_seconds"] is None
    assert "not inferred" in report["data_quality"]["note"]
    db.close()
    engine.dispose()


def test_historical_after_hours_full_unoccupied_coverage_can_report_zero():
    engine, db = _historical_session()
    _add_history_room(db, 101, 7, "Room 101")
    _add_history_log(
        db,
        1,
        101,
        "Unoccupied",
        datetime(2026, 11, 23, tzinfo=timezone.utc),
        604_800,
    )
    db.commit()

    report = build_historical_after_hours_meeting_rooms_report(
        db,
        {"scope": {"floors": [{"id": 7, "name": "North"}]}},
        {"start": "09:00", "end": "17:00", "days": _WEEKDAYS},
        "UTC",
        "Show all occupied meeting rooms after employee hours last week.",
        now=datetime(2026, 12, 1, 12, tzinfo=timezone.utc),
    )

    assert report["availability"] == "available"
    assert report["summary"]["verified_meeting_rooms"] == 0
    assert report["summary"]["total_verified_after_hours_seconds"] == 0
    assert report["records"] == []
    db.close()
    engine.dispose()


def test_historical_after_hours_clips_verified_interval_to_requested_period():
    engine, db = _historical_session()
    _add_history_room(db, 101, 7, "Room 101")
    _add_history_log(
        db,
        1,
        101,
        "Occupied",
        datetime(2026, 11, 22, 23, tzinfo=timezone.utc),
        2 * 3600,
    )
    db.commit()

    report = build_historical_after_hours_meeting_rooms_report(
        db,
        {"scope": {"floors": [{"id": 7, "name": "North"}]}},
        {"start": "09:00", "end": "17:00", "days": _WEEKDAYS},
        "UTC",
        "Show meeting rooms occupied after hours from 2026-11-23 to 2026-11-29.",
        parsed_period={
            "supported": True,
            "time_range": "custom",
            "start_date": date(2026, 11, 23),
            "end_date": date(2026, 11, 29),
            "label": "2026-11-23 through 2026-11-29",
        },
        now=datetime(2026, 12, 1, 12, tzinfo=timezone.utc),
    )

    assert report["availability"] == "partial"
    assert report["summary"]["total_verified_after_hours_seconds"] == 3600
    assert report["records"][0]["first_verified_at"] == "2026-11-23T00:00:00+00:00"
    assert report["records"][0]["verified_duration_seconds"] == 3600
    db.close()
    engine.dispose()


def test_historical_after_hours_uses_floor_override_and_authorized_floor_scope():
    engine, db = _historical_session()
    _add_history_room(db, 101, 7, "New York Room")
    _add_history_room(db, 102, 8, "UTC Room")
    _add_history_room(db, 103, 9, "Unauthorized Room")
    for area_id, floor_id in ((101, 7), (102, 8), (103, 9)):
        _add_history_log(
            db,
            area_id,
            area_id,
            "Occupied",
            datetime(2026, 11, 24, 17, tzinfo=timezone.utc),
            3600,
            floor_id=floor_id,
        )
    db.commit()

    report = build_historical_after_hours_meeting_rooms_report(
        db,
        {
            "scope": {
                "floors": [
                    {"id": 7, "name": "North"},
                    {"id": 8, "name": "South"},
                ]
            }
        },
        {"start": "09:00", "end": "17:00", "days": _WEEKDAYS},
        "UTC",
        "Show all occupied meeting rooms after employee hours last week.",
        now=datetime(2026, 12, 1, 12, tzinfo=timezone.utc),
        employee_working_hours_by_floor={
            7: {
                "start": "09:00",
                "end": "17:00",
                "days": _WEEKDAYS,
                "timezone": "America/New_York",
            }
        },
    )

    assert [record["meeting_room"] for record in report["records"]] == ["UTC Room"]
    assert report["records"][0]["floor_id"] == 8
    assert report["records"][0]["timezone"] == "UTC"
    assert report["availability"] == "partial"
    assert report["summary"]["unconfigured_floors"] == 0
    db.close()
    engine.dispose()


def test_historical_after_hours_marks_missing_schedules_and_room_mappings_partial():
    engine, db = _historical_session()
    _add_history_room(db, 101, 7, "Meeting Room 101")
    db.add(
        Area(
            id=102,
            code="102",
            name="Unclassified Area",
            processor_id=1,
            floor_id=8,
            is_leaf=True,
        )
    )
    db.commit()

    missing_schedule = build_historical_after_hours_meeting_rooms_report(
        db,
        {
            "scope": {
                "floors": [
                    {"id": 7, "name": "North"},
                    {"id": 8, "name": "South"},
                ]
            }
        },
        None,
        "UTC",
        "Show all occupied meeting rooms after employee hours last week.",
        now=datetime(2026, 12, 1, 12, tzinfo=timezone.utc),
    )
    missing_room_mapping = build_historical_after_hours_meeting_rooms_report(
        db,
        {"scope": {"floors": [{"id": 8, "name": "South"}]}},
        {"start": "09:00", "end": "17:00", "days": _WEEKDAYS},
        "UTC",
        "Show all occupied meeting rooms after employee hours last week.",
        now=datetime(2026, 12, 1, 12, tzinfo=timezone.utc),
    )

    assert missing_schedule["availability"] == "unavailable"
    assert missing_schedule["summary"]["verified_meeting_rooms"] is None
    assert missing_room_mapping["availability"] == "partial"
    assert missing_room_mapping["summary"]["verified_meeting_rooms"] is None
    db.close()
    engine.dispose()


def test_after_hours_windows_respect_dst_fall_back():
    windows, invalid = _working_windows(
        date(2026, 11, 1),
        date(2026, 11, 1),
        datetime(2026, 11, 1, 4, tzinfo=timezone.utc),
        datetime(2026, 11, 2, 5, tzinfo=timezone.utc),
        {
            "start": "01:00",
            "end": "03:00",
            "days": ["sunday"],
        },
        "America/New_York",
    )

    assert invalid == 0
    assert windows == [
        (
            datetime(2026, 11, 1, 5, tzinfo=timezone.utc),
            datetime(2026, 11, 1, 8, tzinfo=timezone.utc),
        )
    ]


def test_historical_period_bounds_are_timezone_aware_across_dst_transition():
    period = {
        "supported": True,
        "time_range": "custom",
        "start_date": date(2026, 3, 2),
        "end_date": date(2026, 3, 8),
        "label": "2026-03-02 through 2026-03-08",
    }

    start_day, end_day, _db_start, _db_end, start_utc, end_utc = _period_dates(
        period,
        datetime(2026, 3, 10, 12, tzinfo=timezone.utc),
        "America/New_York",
    )

    assert start_day == date(2026, 3, 2)
    assert end_day == date(2026, 3, 8)
    assert start_utc == datetime(2026, 3, 2, 5, tzinfo=timezone.utc)
    assert end_utc == datetime(2026, 3, 9, 4, tzinfo=timezone.utc)


def test_employee_hours_configuration_is_optional_and_validated():
    assert normalize_employee_working_hours(None) is None
    assert normalize_employee_working_hours(
        {
            "start": "22:00",
            "end": "06:00",
            "days": ["monday", "MONDAY", "tuesday"],
        }
    ) == {
        "start": "22:00",
        "end": "06:00",
        "days": ["monday", "tuesday"],
    }
    with pytest.raises(ValueError, match="HH:MM"):
        normalize_employee_working_hours(
            {"start": "9:00", "end": "18:00", "days": ["monday"]}
        )
    with pytest.raises(ValueError, match="weekday names"):
        normalize_employee_working_hours(
            {"start": "09:00", "end": "18:00", "days": []}
        )


def test_floor_hours_configuration_is_normalized_and_validated():
    assert normalize_employee_working_hours_by_floor(
        {
            "7": {
                "start": "09:00",
                "end": "18:00",
                "days": ["monday"],
                "timezone": "America/Los_Angeles",
            }
        }
    ) == {
        7: {
            "start": "09:00",
            "end": "18:00",
            "days": ["monday"],
            "timezone": "America/Los_Angeles",
        }
    }
    with pytest.raises(ValueError, match="floor IDs"):
        normalize_employee_working_hours_by_floor({"north": {}})


def test_superadmin_installation_settings_validates_working_hours(monkeypatch):
    from app.api.routes import installation_config

    saved = {}
    monkeypatch.setattr(
        installation_config.install_crud,
        "merge_settings",
        lambda _db, updates, updated_by: saved.update(
            {"updates": updates, "updated_by": updated_by}
        )
        or updates,
    )
    payload = InstallationSettingsUpdate.model_validate(
        {
            "employee_working_hours": {
                "start": "09:00",
                "end": "18:00",
                "days": ["monday"],
            },
            "employee_working_hours_by_floor": {
                "7": {
                    "start": "08:00",
                    "end": "17:00",
                    "days": ["monday"],
                    "timezone": "America/Los_Angeles",
                }
            },
        }
    )

    result = installation_config.post_installation_settings(
        payload,
        object(),
        SimpleNamespace(id=12),
    )

    assert result.root["employee_working_hours_by_floor"][7]["timezone"] == (
        "America/Los_Angeles"
    )
    assert saved["updated_by"] == 12
    with pytest.raises(HTTPException) as error:
        installation_config.post_installation_settings(
            InstallationSettingsUpdate.model_validate(
                {
                    "employee_working_hours": {
                        "start": "9am",
                        "end": "18:00",
                        "days": ["monday"],
                    }
                }
            ),
            object(),
            SimpleNamespace(id=12),
        )
    assert error.value.status_code == 400


def test_employee_hours_use_installation_timezone_across_daylight_saving():
    schedule = {
        "start": "09:00",
        "end": "18:00",
        "days": _WEEKDAYS,
    }
    during_new_york_summer_time = datetime(2026, 3, 9, 13, 30, tzinfo=timezone.utc)
    after_new_york_summer_time_hours = datetime(
        2026, 3, 9, 22, 30, tzinfo=timezone.utc
    )

    assert service._employee_hours_status(
        during_new_york_summer_time, schedule, "America/New_York"
    )[0] is True
    assert service._employee_hours_status(
        after_new_york_summer_time_hours, schedule, "America/New_York"
    )[0] is False


def test_within_employee_hours_does_not_query_room_hierarchy(monkeypatch):
    monkeypatch.setattr(
        service,
        "build_live_occupancy_report",
        lambda *_args, **_kwargs: pytest.fail(
            "Current room hierarchy is unnecessary during employee hours."
        ),
    )
    report = service.build_after_hours_meeting_rooms_report(
        _GroupsDb(),
        {"scope": {"floors": [{"id": 7, "name": "North"}]}},
        {"start": "09:00", "end": "18:00", "days": _WEEKDAYS},
        "UTC",
        now=datetime(2026, 11, 30, 17, 0, tzinfo=timezone.utc),
    )

    assert report["summary"]["state"] == "within_hours"
    assert report["summary"]["occupied_meeting_rooms"] == 0
    assert report["availability"] == "available"


def test_occupied_since_requires_confirmed_unoccupied_to_occupied_transition():
    engine = create_engine("sqlite://")
    OccupancyLog.__table__.create(engine)
    session = sessionmaker(bind=engine)()
    session.execute(
        OccupancyLog.__table__.insert(),
        [
            {
                "area_id": 1,
                "occupation_status": "Unoccupied",
                "event_time": datetime(2026, 11, 1, 0, 0),
            },
            {
                "area_id": 1,
                "occupation_status": "Occupied",
                "event_time": datetime(2026, 11, 1, 1, 0),
            },
            {
                "area_id": 1,
                "occupation_status": "Occupied",
                "event_time": datetime(2026, 11, 1, 1, 30),
            },
            {
                "area_id": 2,
                "occupation_status": "Occupied",
                "event_time": datetime(2026, 11, 1, 1, 15),
            },
        ],
    )
    session.commit()

    starts = service._occupied_since_by_area(session, [1, 2])

    assert starts == {1: datetime(2026, 11, 1, 1, 0)}
    session.close()
    engine.dispose()


class _GroupQuery:
    def join(self, *_args):
        return self

    def filter(self, *_args):
        return self

    def all(self):
        return []


class _GroupsDb:
    def query(self, *_args):
        return _GroupQuery()


def test_after_hours_report_uses_authorized_rooms_and_handles_missing_start(
    monkeypatch,
):
    now = datetime(2026, 11, 30, 19, 0, tzinfo=timezone.utc)
    room_one_start = datetime(2026, 11, 30, 18, 30, tzinfo=timezone.utc)
    hierarchy = {
        "availability": "partial",
        "data_quality": {"status": "insufficient_hierarchy"},
        "floors": [
            {
                "floor_id": 7,
                "floor_name": "North",
                "records": [
                    {
                        "area_id": 10,
                        "area_name": "North Meeting Room 1",
                        "children": [
                            {
                                "area_id": 101,
                                "area_name": "North Meeting Room 1",
                                "status": "occupied",
                            }
                        ],
                    }
                ],
            },
            {
                "floor_id": 8,
                "floor_name": "South",
                "records": [
                    {
                        "area_id": 20,
                        "area_name": "South Conference Room",
                        "children": [
                            {
                                "area_id": 201,
                                "area_name": "South Conference Room",
                                "status": "occupied",
                            }
                        ],
                    },
                    {
                        "area_id": 30,
                        "area_name": "South Huddle Room",
                        "children": [
                            {
                                "area_id": 301,
                                "area_name": "South Huddle Room",
                                "status": "stale",
                            }
                        ],
                    },
                    {
                        "area_id": 40,
                        "area_name": "South Meeting Room 2",
                        "children": [
                            {
                                "area_id": 401,
                                "area_name": "South Meeting Room 2",
                                "status": "unoccupied",
                            }
                        ],
                    },
                ],
            },
        ],
    }
    monkeypatch.setattr(
        service,
        "build_live_occupancy_report",
        lambda *_args, **_kwargs: hierarchy,
    )
    monkeypatch.setattr(
        service,
        "_occupied_since_by_area",
        lambda _db, area_ids: (
            {101: room_one_start} if area_ids == [101, 201] else {}
        ),
    )
    overview = {
        "scope": {
            "floors": [
                {"id": 7, "name": "North"},
                {"id": 8, "name": "South"},
            ]
        },
        "occupancy": {"areas": []},
    }

    report = service.build_after_hours_meeting_rooms_report(
        _GroupsDb(),
        overview,
        {"start": "09:00", "end": "18:00", "days": _WEEKDAYS},
        "UTC",
        now=now,
    )

    assert report["availability"] == "partial"
    assert report["summary"]["occupied_meeting_rooms"] == 2
    assert report["summary"]["floors_affected"] == 2
    assert report["summary"]["rooms_with_stale_readings"] == 1
    assert report["summary"]["rooms_missing_occupancy_start"] == 1
    assert [row["meeting_room"] for row in report["records"]] == [
        "North Meeting Room 1",
        "South Conference Room",
    ]
    assert report["records"][0]["duration_seconds"] == 1800
    assert report["records"][1]["occupied_since"] is None
    assert report["records"][1]["duration_seconds"] is None


def test_floor_overrides_apply_distinct_hours_timezones_and_authorized_scope(
    monkeypatch,
):
    now = datetime(2026, 11, 30, 19, 0, tzinfo=timezone.utc)
    overview = {
        "scope": {
            "floors": [
                {"id": 7, "name": "North"},
                {"id": 8, "name": "West"},
                {"id": 9, "name": "Unconfigured"},
            ]
        },
        "occupancy": {"areas": []},
    }

    def hierarchy_for_after_hours_floors(_db, scoped_overview, _question):
        assert [floor["id"] for floor in scoped_overview["scope"]["floors"]] == [7]
        return {
            "availability": "available",
            "data_quality": {"status": "available"},
            "floors": [
                {
                    "floor_id": 7,
                    "floor_name": "North",
                    "records": [
                        {
                            "area_id": 10,
                            "area_name": "North Meeting Room",
                            "children": [
                                {
                                    "area_id": 101,
                                    "area_name": "North Meeting Room",
                                    "status": "occupied",
                                }
                            ],
                        }
                    ],
                }
            ],
        }

    monkeypatch.setattr(
        service,
        "build_live_occupancy_report",
        hierarchy_for_after_hours_floors,
    )
    monkeypatch.setattr(service, "_occupied_since_by_area", lambda *_args: {})
    report = service.build_after_hours_meeting_rooms_report(
        _GroupsDb(),
        overview,
        None,
        "UTC",
        now=now,
        employee_working_hours_by_floor={
            7: {
                "start": "09:00",
                "end": "18:00",
                "days": _WEEKDAYS,
                "timezone": "UTC",
            },
            8: {
                "start": "09:00",
                "end": "17:00",
                "days": _WEEKDAYS,
                "timezone": "America/Los_Angeles",
            },
        },
    )

    assert report["availability"] == "partial"
    assert report["summary"]["occupied_meeting_rooms"] is None
    assert report["summary"]["unconfigured_floors"] == 1
    assert report["summary"]["floors_affected"] == 1
    assert [row["floor"] for row in report["records"]] == ["North"]
    assert report["summary"]["working_hours_by_floor"][0]["state"] == "after_hours"
    assert report["summary"]["working_hours_by_floor"][1]["state"] == "within_hours"
    assert report["summary"]["working_hours_by_floor"][2]["state"] == "not_configured"


def test_duration_uses_elapsed_time_across_daylight_saving_fallback(monkeypatch):
    start = datetime(2026, 11, 1, 5, 30, tzinfo=timezone.utc)
    now = datetime(2026, 11, 1, 7, 30, tzinfo=timezone.utc)
    monkeypatch.setattr(
        service,
        "build_live_occupancy_report",
        lambda *_args, **_kwargs: {
            "availability": "available",
            "data_quality": {"status": "available"},
            "floors": [
                {
                    "floor_id": 7,
                    "floor_name": "North",
                    "records": [
                        {
                            "area_id": 10,
                            "area_name": "Meeting Room 1",
                            "children": [
                                {
                                    "area_id": 101,
                                    "area_name": "Meeting Room 1",
                                    "status": "occupied",
                                }
                            ],
                        }
                    ],
                }
            ],
        },
    )
    monkeypatch.setattr(
        service,
        "_occupied_since_by_area",
        lambda *_args: {101: start},
    )

    report = service.build_after_hours_meeting_rooms_report(
        _GroupsDb(),
        {"scope": {"floors": [{"id": 7, "name": "North"}]}},
        {"start": "09:00", "end": "18:00", "days": _WEEKDAYS},
        "America/New_York",
        now=now,
    )

    assert report["records"][0]["duration_seconds"] == 7200


def test_missing_meeting_room_metadata_is_not_reported_as_zero_rooms(monkeypatch):
    monkeypatch.setattr(
        service,
        "build_live_occupancy_report",
        lambda *_args, **_kwargs: {
            "availability": "available",
            "data_quality": {"status": "available"},
            "floors": [
                {
                    "floor_id": 7,
                    "floor_name": "North",
                    "records": [
                        {
                            "area_id": 101,
                            "area_name": "Open Workspace",
                            "status": "unoccupied",
                            "children": [],
                        }
                    ],
                }
            ],
        },
    )
    monkeypatch.setattr(service, "_occupied_since_by_area", lambda *_args: {})

    report = service.build_after_hours_meeting_rooms_report(
        _GroupsDb(),
        {"scope": {"floors": [{"id": 7, "name": "North"}]}},
        {"start": "09:00", "end": "18:00", "days": _WEEKDAYS},
        "UTC",
        now=datetime(2026, 11, 30, 19, 0, tzinfo=timezone.utc),
    )

    assert report["records"] == []
    assert report["availability"] == "partial"
    assert "No meeting-room labels" in report["data_quality"]["note"]


def test_after_hours_report_does_not_invent_a_schedule_or_inspect_hierarchy(
    monkeypatch,
):
    monkeypatch.setattr(
        service,
        "build_live_occupancy_report",
        lambda *_args, **_kwargs: pytest.fail(
            "Hierarchy must not be queried without a configured schedule."
        ),
    )

    report = service.build_after_hours_meeting_rooms_report(
        _GroupsDb(),
        {"scope": {"floors": [{"id": 7, "name": "North"}]}, "occupancy": {"areas": []}},
        None,
        "Asia/Kolkata",
        now=datetime(2026, 11, 30, 19, 0, tzinfo=timezone.utc),
    )

    assert report["availability"] == "unavailable"
    assert report["summary"]["occupied_meeting_rooms"] is None
    assert report["summary"]["state"] == "not_configured"
    assert "not configured" in report["data_quality"]["note"].casefold()


def test_after_hours_chat_returns_a_structured_all_authorized_floors_report(
    monkeypatch,
):
    async def unavailable_explanation(*_args, **_kwargs):
        return {"status": "unavailable", "explanation": None}

    authorized_floors = [
        {"id": 7, "name": "North"},
        {"id": 8, "name": "South"},
    ]
    report_data = {
        "summary": {
            "occupied_meeting_rooms": 2,
            "floors_affected": 2,
            "last_updated": "2026-11-30T19:00:00+00:00",
            "employee_hours_configured": True,
            "timezone": "UTC",
            "working_hours": {
                "start": "09:00",
                "end": "18:00",
                "days": _WEEKDAYS,
            },
            "state": "after_hours",
        },
        "records": [
            {
                "meeting_room": "North Meeting Room 1",
                "floor_id": 7,
                "floor": "North",
                "area": "—",
                "occupancy": "Occupied",
            },
            {
                "meeting_room": "South Conference Room",
                "floor_id": 8,
                "floor": "South",
                "area": "—",
                "occupancy": "Occupied",
            },
        ],
        "availability": "available",
        "data_quality": {"status": "available", "note": "Current readings verified."},
        "source": "authorized occupancy data",
    }
    overview_calls = []
    historical_calls = []

    def fake_build_overview(_db, _user, floor_id, **kwargs):
        overview_calls.append((floor_id, kwargs))
        return {
            "captured_at": "2026-11-30T19:00:00+00:00",
            "scope": {"floors": authorized_floors, "floor_count": 2},
            "occupancy": {"areas": []},
        }

    monkeypatch.setattr(intelligence_routes, "enforce_mutation_rate_limit", lambda *_: None)
    monkeypatch.setattr(intelligence_routes, "resolve_chat_floor_id", lambda *_: 7)
    monkeypatch.setattr(intelligence_routes, "build_overview", fake_build_overview)
    monkeypatch.setattr(
        intelligence_routes,
        "load_intelligence_runtime_config",
        lambda _db: SimpleNamespace(
            employee_working_hours=report_data["summary"]["working_hours"],
            employee_working_hours_by_floor={},
            timezone_name="UTC",
        ),
    )
    monkeypatch.setattr(
        intelligence_routes,
        "build_after_hours_meeting_rooms_report",
        lambda *_args, **_kwargs: report_data,
    )

    historical_report_data = {
        **report_data,
        "summary": {
            **report_data["summary"],
            "mode": "historical",
            "period_label": "Previous calendar week (test period)",
            "period": {"supported": True, "label": "test period"},
            "coverage_status": "verified",
            "verified_meeting_rooms": 2,
            "total_verified_after_hours_seconds": 7200,
        },
        "source": "authorized occupancy transition history",
    }

    def fake_historical_report(
        _db,
        _overview,
        _working_hours,
        _timezone,
        question,
        parsed_period=None,
        **_kwargs,
    ):
        historical_calls.append((question, parsed_period))
        return historical_report_data

    monkeypatch.setattr(
        intelligence_routes,
        "build_historical_after_hours_meeting_rooms_report",
        fake_historical_report,
    )
    monkeypatch.setattr(
        intelligence_routes,
        "explain_evidence",
        unavailable_explanation,
    )
    monkeypatch.setattr(
        intelligence_routes,
        "_record_intelligence_interaction",
        lambda *_args, **_kwargs: None,
    )

    app = FastAPI()
    app.include_router(intelligence_routes.router, prefix="/intelligence")
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(
        id=12,
        role="Admin",
    )
    app.dependency_overrides[get_intelligence_db] = lambda: object()
    app.dependency_overrides[get_db] = lambda: object()

    response = TestClient(app).post(
        "/intelligence/chat",
        json={
            "question": "Show all occupied meeting rooms after employee hours",
            "floor_id": 7,
        },
    )

    assert response.status_code == 200, response.text
    result = response.json()
    assert result["intent"] == "after_hours_meeting_rooms"
    assert result["report"]["module"] == "after_hours_meeting_rooms"
    assert result["report"]["title"] == "Occupied Meeting Rooms — After Employee Hours"
    assert [row["floor"] for row in result["report"]["records"]] == ["North", "South"]
    assert [floor["id"] for floor in result["scope"]["floors"]] == [7, 8]
    assert overview_calls == [
        (
            None,
            {
                "after_hours_meeting_rooms_only": True,
                "historical_after_hours_only": False,
            },
        )
    ]

    historical_response = TestClient(app).post(
        "/intelligence/chat",
        json={
            "question": "Show all occupied meeting rooms after employee hours last week.",
            "floor_id": 7,
        },
    )

    assert historical_response.status_code == 200, historical_response.text
    historical_result = historical_response.json()
    assert historical_result["intent"] == "historical_after_hours_meeting_rooms"
    assert historical_result["report"]["module"] == "after_hours_meeting_rooms"
    assert historical_result["report"]["title"] == (
        "Historical After-Hours Meeting Room Occupancy"
    )
    assert historical_result["report"]["availability"] == "available"
    assert historical_calls[0][0].endswith("last week.")
    assert historical_calls[0][1]["label"].startswith(
        "Previous calendar week ("
    )
    assert historical_calls[0][1]["start_date"].weekday() == 0
    assert historical_calls[0][1]["end_date"].weekday() == 6
    assert overview_calls[1] == (
        None,
        {
            "after_hours_meeting_rooms_only": True,
            "historical_after_hours_only": True,
        },
    )
