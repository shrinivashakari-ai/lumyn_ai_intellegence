from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import sessionmaker

from app.intelligence.alerts import _severity, _status, build_alert_report
from app.intelligence import utilization as utilization_module
from app.intelligence.runtime_config import (
    IntelligenceRuntimeConfig,
    _normalize_aliases,
    operational_reports_enabled,
)
from app.intelligence.utilization import (
    _period,
    build_utilization_report,
    format_utilization_answer,
)
from app.intelligence.query_plan import plan_question
from app.models.alert_workflow import AlertAcknowledgement
from app.models.area import Area
from app.models.area_occupancy_stats import AreaOccupancyStat
from app.models.drivers import Driver
from app.models.floor import Floor
from app.models.floor_proc_mapping import FloorProcMapping
from app.models.processor import Processor
from app.models.sensors_and_modules import SensorAndModule
from app.models.space_utilization_daily_fact import SpaceUtilizationDailyFact
from app.models.space_utilization_hourly_fact import SpaceUtilizationHourlyFact
from app.utils.alert_identity import alert_reference
from app.api.routes import intelligence as intelligence_route
from app.database.session import get_db
from app.dependencies.auth import get_current_user
from app.intelligence.database import get_intelligence_db


@compiles(JSONB, "sqlite")
def _compile_jsonb_for_sqlite(_type, _compiler, **_kw):
    return "JSON"


@pytest.fixture
def db():
    engine = create_engine("sqlite:///:memory:")
    models = (
        Floor,
        Area,
        AreaOccupancyStat,
        SpaceUtilizationDailyFact,
        SpaceUtilizationHourlyFact,
        Processor,
        FloorProcMapping,
        SensorAndModule,
        Driver,
        AlertAcknowledgement,
    )
    for model in models:
        model.__table__.create(engine)
    session = sessionmaker(bind=engine)()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def _config(**overrides):
    values = {
        "timezone_name": "Asia/Kolkata",
        "employee_working_hours": None,
        "employee_working_hours_by_floor": {},
        "aliases": {},
        "forecast_lookback_days": 28,
        "forecast_min_days": 3,
        "long_pending_hours": 24,
        "stale_after_seconds": 1800,
    }
    values.update(overrides)
    return IntelligenceRuntimeConfig(**values)


def test_plural_recent_alert_question_requests_multiple_results():
    from app.intelligence.query_plan import plan_question

    plural = plan_question("Show the most recent alerts.")
    singular = plan_question("What is the most recent alert?")

    assert plural.alert_question == "most_recent"
    assert plural.alert_limit == 5
    assert singular.alert_question == "most_recent"
    assert singular.alert_limit == 1


def _floor(floor_id, name, tree):
    return Floor(
        id=floor_id,
        name=name,
        image_path="floor.png",
        area_tree=tree,
    )


def _area(area_id, floor_id, name, code=None):
    return Area(
        id=area_id,
        floor_id=floor_id,
        processor_id=1,
        name=name,
        code=code or str(area_id),
        is_leaf=True,
    )


def _fact(fact_id, day, area_id, floor_id, occupied, available):
    return SpaceUtilizationDailyFact(
        id=fact_id,
        date=day,
        area_id=area_id,
        floor_id=floor_id,
        processor_id=1,
        occupied_seconds=occupied,
        available_seconds=available,
        event_count=1,
    )


def test_operational_reporting_flag_obeys_enabled_and_disabled_states(monkeypatch):
    monkeypatch.delenv("INTELLIGENCE_OPERATIONAL_REPORTS_ENABLED", raising=False)
    assert operational_reports_enabled() is False
    monkeypatch.setenv("INTELLIGENCE_OPERATIONAL_REPORTS_ENABLED", "true")
    assert operational_reports_enabled() is True
    monkeypatch.setenv("INTELLIGENCE_OPERATIONAL_REPORTS_ENABLED", "false")
    assert operational_reports_enabled() is False


@pytest.mark.parametrize(
    ("question", "domains", "alert_question", "ordinary_intent"),
    [
        (
            "Show historical space utilization yesterday",
            {"area_utilisation"},
            None,
            "occupancy",
        ),
        (
            "What is the most recent alert?",
            set(),
            "most_recent",
            "alarms",
        ),
    ],
)
def test_disabled_operational_reporting_uses_ordinary_intelligence(
    question,
    domains,
    alert_question,
    ordinary_intent,
    monkeypatch,
):
    monkeypatch.setenv("INTELLIGENCE_OPERATIONAL_REPORTS_ENABLED", "false")
    overview = {
        "scope": {"floors": []},
        "captured_at": datetime(2026, 11, 7, tzinfo=timezone.utc),
        "occupancy": {},
        "energy": {},
    }
    ordinary_calls = []
    monkeypatch.setattr(
        intelligence_route,
        "plan_question",
        lambda _question: SimpleNamespace(
            domains=domains,
            alert_question=alert_question,
            alert_type=None,
        ),
    )
    monkeypatch.setattr(
        intelligence_route,
        "build_utilization_report",
        lambda *_args, **_kwargs: pytest.fail(
            "Disabled operational utilization report was invoked."
        ),
    )
    monkeypatch.setattr(
        intelligence_route,
        "build_alert_report",
        lambda *_args, **_kwargs: pytest.fail(
            "Disabled operational alert report was invoked."
        ),
    )
    monkeypatch.setattr(
        intelligence_route,
        "resolve_chat_floor_id",
        lambda *_args, **_kwargs: None,
    )
    monkeypatch.setattr(
        intelligence_route,
        "build_overview",
        lambda *_args, **_kwargs: overview,
    )

    def ordinary_answer(_question, _overview):
        ordinary_calls.append(True)
        return ordinary_intent, "Ordinary deterministic answer.", []

    monkeypatch.setattr(intelligence_route, "answer_from_evidence", ordinary_answer)
    monkeypatch.setattr(
        intelligence_route,
        "build_structured_report",
        lambda *_args, **_kwargs: None,
    )

    app = FastAPI()
    app.include_router(intelligence_route.router, prefix="/intelligence")
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(
        id=1,
        role="Admin",
    )
    app.dependency_overrides[get_intelligence_db] = lambda: None
    app.dependency_overrides[get_db] = lambda: None

    response = TestClient(app).post(
        "/intelligence/chat",
        json={"question": question},
    )

    assert response.status_code == 200, response.text
    assert response.json()["answer"] == "Ordinary deterministic answer."
    assert response.json()["intent"] == ordinary_intent
    assert ordinary_calls == [True]


def test_parent_cabin_tree_selects_individual_children_and_weights_rollup(db):
    floor = _floor(
        1,
        "1st Floor",
        [
            {
                "name": "CABIN",
                "area_id": 10,
                "area_code": "10",
                "children": [
                    {"name": "PRAJWAL", "area_id": 11, "area_code": "11"},
                    {"name": "SAKSHI", "area_id": 12, "area_code": "12"},
                ],
            }
        ],
    )
    db.add_all(
        [
            floor,
            _area(10, 1, "CABIN"),
            _area(11, 1, "PRAJWAL"),
            _area(12, 1, "SAKSHI"),
        ]
    )
    yesterday = date(2026, 11, 17)
    db.add_all(
        [
            _fact(1, yesterday, 10, 1, 900, 1000),
            _fact(2, yesterday, 11, 1, 80, 100),
            _fact(3, yesterday, 12, 1, 10, 100),
        ]
    )
    db.commit()

    report = build_utilization_report(
        db,
        [{"id": 1, "name": "1st Floor", "area_tree": floor.area_tree}],
        "Show utilization for each cabin yesterday",
        _config(),
        now=datetime(2026, 11, 18, 8, tzinfo=timezone.utc),
    )

    records = report["groups"][0]["records"]
    assert {record["area_id"] for record in records} == {11, 12}
    assert all(record["area_path"].startswith("1st Floor > CABIN > ") for record in records)
    assert report["groups"][0]["summary"]["duration_weighted"]["utilization_percent"] == 45.0
    assert report["summary"]["duration_weighted"]["utilization_percent"] == 45.0
    assert report["data_quality"]["selected_area_count"] == 2


def test_floor_tree_filter_uses_preloaded_area_ids(monkeypatch, db):
    tree = [{"name": "Open Office", "area_id": 11, "area_code": "11"}]
    floor = _floor(1, "1st Floor", tree)
    db.add_all([floor, _area(11, 1, "Open Office")])
    db.commit()
    original_filter = utilization_module.filter_area_tree_for_floor
    observed_valid_ids = []

    def filter_with_preloaded_ids(
        cached_tree,
        session,
        floor_id,
        *,
        valid_area_ids=None,
    ):
        observed_valid_ids.append(valid_area_ids)
        return original_filter(
            cached_tree,
            session,
            floor_id,
            valid_area_ids=valid_area_ids,
        )

    monkeypatch.setattr(
        utilization_module,
        "filter_area_tree_for_floor",
        filter_with_preloaded_ids,
    )
    build_utilization_report(
        db,
        [{"id": 1, "name": "1st Floor", "area_tree": tree}],
        "What is today's utilization?",
        _config(),
        now=datetime(2026, 11, 18, 8, tzinfo=timezone.utc),
    )

    assert observed_valid_ids == [{11}]


def test_valid_sample_formula_excludes_unknown_and_filler_rows(db):
    tree = [{"name": "Open Office", "area_id": 11, "area_code": "11"}]
    floor = _floor(1, "1st Floor", tree)
    sample_day = date(2026, 11, 17)
    db.add_all(
        [
            floor,
            _area(11, 1, "Open Office"),
            AreaOccupancyStat(
                id=1,
                area_id=11,
                area_code="11",
                occupancy_status="Occupied",
                approximated_filler=False,
                created_at=datetime(2026, 11, 17, 1),
                created_date=sample_day,
            ),
            *[
                AreaOccupancyStat(
                    id=sample_id,
                    area_id=11,
                    area_code="11",
                    occupancy_status="Unoccupied",
                    approximated_filler=False,
                    created_at=datetime(2026, 11, 17, sample_id),
                    created_date=sample_day,
                )
                for sample_id in (2, 3, 4)
            ],
            *[
                AreaOccupancyStat(
                    id=sample_id,
                    area_id=11,
                    area_code="11",
                    occupancy_status="Unknown",
                    approximated_filler=False,
                    created_at=datetime(2026, 11, 17, sample_id),
                    created_date=sample_day,
                )
                for sample_id in (5, 6)
            ],
            AreaOccupancyStat(
                id=7,
                area_id=11,
                area_code="11",
                occupancy_status="Occupied",
                approximated_filler=True,
                created_at=datetime(2026, 11, 17, 7),
                created_date=sample_day,
            ),
        ]
    )
    db.commit()

    report = build_utilization_report(
        db,
        [{"id": 1, "name": "1st Floor", "area_tree": tree}],
        "What was utilization yesterday?",
        _config(),
        now=datetime(2026, 11, 18, 8, tzinfo=timezone.utc),
    )

    sample_metric = report["summary"]["valid_sample_counts"]
    assert sample_metric["utilization_percent"] == 25.0
    assert sample_metric["valid_samples"] == 4
    assert sample_metric["unknown_samples"] == 2


def test_same_area_name_is_floor_scoped_and_exact_alias_precedes_alias(db):
    floor_1_tree = [
        {"name": "Conference", "area_id": 11, "area_code": "11"},
        {"name": "Meeting Space", "area_id": 12, "area_code": "12"},
    ]
    floor_2_tree = [{"name": "Conference", "area_id": 21, "area_code": "21"}]
    db.add_all(
        [
            _floor(1, "1st Floor", floor_1_tree),
            _floor(2, "2nd Floor", floor_2_tree),
            _area(11, 1, "Conference"),
            _area(12, 1, "Meeting Space"),
            _area(21, 2, "Conference"),
        ]
    )
    yesterday = date(2026, 11, 17)
    db.add_all(
        [
            _fact(1, yesterday, 11, 1, 25, 100),
            _fact(2, yesterday, 12, 1, 50, 100),
            _fact(3, yesterday, 21, 2, 75, 100),
        ]
    )
    db.commit()

    report = build_utilization_report(
        db,
        [
            {"id": 1, "name": "1st Floor", "area_tree": floor_1_tree},
            {"id": 2, "name": "2nd Floor", "area_tree": floor_2_tree},
        ],
        "What was conference utilization yesterday by floor?",
        _config(aliases={1: {"conference": (12,)}}),
        now=datetime(2026, 11, 18, 8, tzinfo=timezone.utc),
    )

    assert [group["records"][0]["area_id"] for group in report["groups"]] == [11, 21]
    assert report["groups"][0]["records"][0]["area_path"] == "1st Floor > Conference"
    assert report["groups"][1]["records"][0]["area_path"] == "2nd Floor > Conference"
    assert report["summary"]["selected_areas"] == 2


def test_inconsistent_tree_and_normalized_area_name_is_reported_not_guessed(db):
    tree = [{"name": "Conference", "area_id": 11, "area_code": "11"}]
    floor = _floor(1, "1st Floor", tree)
    db.add_all(
        [
            floor,
            _area(11, 1, "Conf Room"),
            _fact(1, date(2026, 11, 17), 11, 1, 50, 100),
        ]
    )
    db.commit()

    report = build_utilization_report(
        db,
        [{"id": 1, "name": "1st Floor", "area_tree": tree}],
        "What was utilization yesterday?",
        _config(),
        now=datetime(2026, 11, 18, 8, tzinfo=timezone.utc),
    )

    assert report["summary"]["duration_weighted"]["utilization_percent"] is None
    assert report["data_quality"]["tree_name_mismatches"] == 1
    assert report["groups"][0]["records"] == []


def test_forecast_uses_mean_comparable_daily_percentages_and_minimum_history(db):
    tree = [{"name": "Open Office", "area_id": 11, "area_code": "11"}]
    floor = _floor(1, "1st Floor", tree)
    db.add_all([floor, _area(11, 1, "Open Office")])
    tomorrow = date(2026, 11, 19)
    matching_days = [date(2026, 10, 22), date(2026, 10, 29), date(2026, 11, 5)]
    for fact_id, (day, percent) in enumerate(
        zip(matching_days, (20, 40, 60)), start=1
    ):
        db.add(_fact(fact_id, day, 11, 1, percent, 100))
    db.commit()

    report = build_utilization_report(
        db,
        [{"id": 1, "name": "1st Floor", "area_tree": tree}],
        "Predict tomorrow's utilization for open office",
        _config(),
        now=datetime(2026, 11, 18, 8, tzinfo=timezone.utc),
    )

    forecast = report["summary"]["forecast"]["duration_weighted_facts"]
    assert forecast["forecast_for"] == tomorrow.isoformat()
    assert forecast["predicted_utilization_percent"] == 40.0
    assert forecast["valid_sample_count"] == 3
    assert report["filters"]["reporting_period"]["kind"] == "predicted"
    assert _period(
        "What was utilization yesterday?",
        _config(),
        datetime(2026, 11, 18, 8, tzinfo=timezone.utc),
    )["start_date"] == date(2026, 11, 17)


def test_custom_historical_range_keeps_both_inclusive_endpoints(db):
    tree = [{"name": "Open Office", "area_id": 11, "area_code": "11"}]
    db.add_all(
        [
            _floor(1, "1st Floor", tree),
            _area(11, 1, "Open Office"),
            _fact(1, date(2026, 10, 31), 11, 1, 100, 100),
            _fact(2, date(2026, 11, 1), 11, 1, 20, 100),
            _fact(3, date(2026, 11, 15), 11, 1, 40, 100),
            _fact(4, date(2026, 11, 16), 11, 1, 100, 100),
        ]
    )
    db.commit()

    report = build_utilization_report(
        db,
        [{"id": 1, "name": "1st Floor", "area_tree": tree}],
        "Show utilization from 1 November 2026 to 15 November 2026",
        _config(),
        now=datetime(2026, 11, 17, 8, tzinfo=timezone.utc),
    )

    period = report["filters"]["reporting_period"]
    assert period["start_date"] == "2026-11-01"
    assert period["end_date"] == "2026-11-15"
    assert period["timezone"] == "Asia/Kolkata"
    assert report["summary"]["duration_weighted"]["utilization_percent"] == 30.0


def test_named_month_report_uses_full_month_for_daily_facts_and_valid_samples(db):
    tree = [{"name": "Open Office", "area_id": 11, "area_code": "11"}]
    db.add_all(
        [
            _floor(1, "1st Floor", tree),
            _area(11, 1, "Open Office"),
            _fact(1, date(2026, 10, 1), 11, 1, 25, 100),
            _fact(2, date(2026, 10, 31), 11, 1, 75, 100),
            _fact(3, date(2026, 11, 1), 11, 1, 100, 100),
            AreaOccupancyStat(
                area_id=11,
                area_code="11",
                processor_id=1,
                occupancy_status="Occupied",
                approximated_filler=False,
                created_date=date(2026, 10, 1),
            ),
            AreaOccupancyStat(
                area_id=11,
                area_code="11",
                processor_id=1,
                occupancy_status="Unoccupied",
                approximated_filler=False,
                created_date=date(2026, 10, 31),
            ),
            AreaOccupancyStat(
                area_id=11,
                area_code="11",
                processor_id=1,
                occupancy_status="Occupied",
                approximated_filler=False,
                created_date=date(2026, 11, 1),
            ),
        ]
    )
    db.commit()

    report = build_utilization_report(
        db,
        [{"id": 1, "name": "1st Floor", "area_tree": tree}],
        "What was the whole-building occupancy percentage for October 2026?",
        _config(),
        now=datetime(2026, 11, 23, 8, tzinfo=timezone.utc),
    )

    period = report["filters"]["reporting_period"]
    assert period["start_date"] == "2026-10-01"
    assert period["end_date"] == "2026-10-31"
    assert period["label"] == "October 2026"
    assert report["summary"]["duration_weighted"]["utilization_percent"] == 50.0
    assert report["summary"]["valid_sample_counts"]["utilization_percent"] == 50.0
    assert report["summary"]["valid_sample_counts"]["occupied_samples"] == 1
    assert report["summary"]["valid_sample_counts"]["valid_samples"] == 2


def test_historical_all_floor_scope_excludes_unassigned_area_records(db):
    from app.intelligence.analytics import _authorized_area_rows

    db.add_all(
        [
            _floor(1, "1st Floor", []),
            _floor(2, "2nd Floor", []),
            _area(11, 1, "Assigned"),
            _area(21, 2, "Other floor"),
            _area(99, None, "Unassigned"),
        ]
    )
    db.commit()

    rows = _authorized_area_rows(
        db,
        SimpleNamespace(role="Admin"),
        [1],
        None,
    )

    assert {row[0] for row in rows} == {11}


def test_unresolved_named_area_does_not_fall_back_to_all_leaf_areas():
    entry = {
        "name": "Lobby",
        "normalized_name": "lobby",
        "path": ["Lobby"],
        "area_id": 11,
        "area_code": "11",
        "has_children": False,
    }
    area = SimpleNamespace(id=11, name="Lobby", code="11", floor_id=1)

    selected, _wants_cabins, _warnings = utilization_module._select_areas(
        "What was occupancy in Secret Office last Saturday?",
        {"id": 1, "name": "1st Floor"},
        [entry],
        {11: {"area_id": 11, "area_name": "Lobby", "area_path": "Lobby"}},
        {11},
        [entry],
        {11: area},
        _config(),
    )

    assert selected == set()


def test_explicit_forecasts_target_the_requested_relative_day(db):
    tree = [{"name": "Open Office", "area_id": 11, "area_code": "11"}]
    floor = _floor(1, "1st Floor", tree)
    db.add_all([floor, _area(11, 1, "Open Office")])
    matching_days = [
        date(2026, 10, 20),
        date(2026, 10, 27),
        date(2026, 11, 3),
        date(2026, 11, 10),
    ]
    for fact_id, (day, percent) in enumerate(
        zip(matching_days, (20, 40, 60, 80)), start=1
    ):
        db.add(_fact(fact_id, day, 11, 1, percent, 100))
    db.add(_fact(5, date(2026, 11, 24), 11, 1, 100, 100))
    db.commit()
    now = datetime(2026, 11, 18, 8, tzinfo=timezone.utc)

    report = build_utilization_report(
        db,
        [{"id": 1, "name": "1st Floor", "area_tree": tree}],
        "What was the estimated utilization for yesterday?",
        _config(),
        now=now,
    )

    metric = report["summary"]["forecast"]["duration_weighted_facts"]
    assert report["filters"]["reporting_period"]["date"] == "2026-11-17"
    assert metric["forecast_for"] == "2026-11-17"
    assert metric["predicted_utilization_percent"] == 50.0
    assert metric["comparable_days"] == [day.isoformat() for day in matching_days]

    from app.intelligence.query_plan import plan_question

    assert plan_question("What is tentative utilization today?").asks_forecast is True
    assert plan_question("What is the estimated utilization for yesterday?").asks_forecast is True
    occupancy_prediction = plan_question(
        "What will the occupancy percentage be tomorrow?"
    )
    assert occupancy_prediction.domains == ["area_utilisation"]
    assert occupancy_prediction.asks_forecast is True


def test_multiple_cabin_forecasts_are_independent_and_floor_rollup_is_weighted(db):
    tree = [
        {
            "name": "CABIN",
            "area_id": 10,
            "area_code": "10",
            "children": [
                {"name": "Cabin A", "area_id": 11, "area_code": "11"},
                {"name": "Cabin B", "area_id": 12, "area_code": "12"},
            ],
        }
    ]
    floor = _floor(1, "1st Floor", tree)
    db.add_all(
        [
            floor,
            _area(10, 1, "CABIN"),
            _area(11, 1, "Cabin A"),
            _area(12, 1, "Cabin B"),
        ]
    )
    matching_days = [date(2026, 10, 22), date(2026, 10, 29), date(2026, 11, 5)]
    area_duration = {
        11: [(20, 100), (40, 100), (60, 100)],
        12: [(240, 300), (210, 300), (180, 300)],
    }
    fact_id = 1
    sample_id = 1
    for day_index, day in enumerate(matching_days):
        for area_id in (11, 12):
            occupied_seconds, available_seconds = area_duration[area_id][day_index]
            db.add(
                _fact(
                    fact_id,
                    day,
                    area_id,
                    1,
                    occupied_seconds,
                    available_seconds,
                )
            )
            fact_id += 1
            valid_samples = 10 if area_id == 11 else 30
            occupied_samples = (
                (1, 2, 3)[day_index]
                if area_id == 11
                else (24, 21, 18)[day_index]
            )
            for index in range(valid_samples):
                db.add(
                    AreaOccupancyStat(
                        id=sample_id,
                        area_id=area_id,
                        area_code=str(area_id),
                        occupancy_status=(
                            "Occupied" if index < occupied_samples else "Unoccupied"
                        ),
                        approximated_filler=False,
                        created_at=datetime.combine(day, datetime.min.time())
                        + timedelta(seconds=index),
                        created_date=day,
                    )
                )
                sample_id += 1
    db.commit()

    report = build_utilization_report(
        db,
        [{"id": 1, "name": "1st Floor", "area_tree": tree}],
        "Predict tomorrow's utilization for each cabin",
        _config(),
        now=datetime(2026, 11, 18, 8, tzinfo=timezone.utc),
    )

    group = report["groups"][0]
    areas = {row["area_id"]: row["forecast"] for row in group["records"]}
    assert areas[11]["duration_weighted_facts"]["predicted_utilization_percent"] == 40.0
    assert areas[12]["duration_weighted_facts"]["predicted_utilization_percent"] == 70.0
    assert areas[11]["valid_sample_counts"]["predicted_utilization_percent"] == 20.0
    assert areas[12]["valid_sample_counts"]["predicted_utilization_percent"] == 70.0
    assert (
        group["summary"]["forecast"]["duration_weighted_facts"][
            "predicted_utilization_percent"
        ]
        == 62.5
    )
    assert (
        group["summary"]["forecast"]["valid_sample_counts"][
            "predicted_utilization_percent"
        ]
        == 57.5
    )
    assert (
        group["summary"]["forecast"]["duration_weighted_facts"][
            "valid_measurement_count"
        ]
        == 1200
    )

    answer = format_utilization_answer(report, "Predict tomorrow's utilization for each cabin")
    assert "1st Floor > CABIN > Cabin A" in answer
    assert "1st Floor > CABIN > Cabin B" in answer
    assert "1st Floor roll-up" in answer
    assert "Overall selected-floors roll-up" not in answer


def test_long_pending_alert_keeps_acknowledged_unresolved_and_uses_reported_time(db):
    floor = _floor(7, "1st Floor", [])
    area = _area(70, 7, "Meeting Room")
    now = datetime(2026, 11, 18, 12, tzinfo=timezone.utc)
    reported = now - timedelta(hours=26)
    db.add_all(
        [
            floor,
            area,
            FloorProcMapping(id=1, floor_id=7, processor_id=1),
            Processor(
                id=1,
                system="Processor 1",
                ping_status="not_ok",
                display=True,
                reported_time=reported.replace(tzinfo=None),
                created_at=now.replace(tzinfo=None),
            ),
        ]
    )
    ref = alert_reference("processor", 1, reported.replace(tzinfo=None))
    db.add(AlertAcknowledgement(alert_ref=ref, acknowledged_at=now))
    db.commit()

    report = build_alert_report(
        db,
        [{"id": 7, "name": "1st Floor"}],
        _config(),
        "long_pending",
        now=now,
    )

    assert report["summary"]["count"] == 1
    assert report["records"][0]["status"] == "acknowledged"
    assert report["records"][0]["event_time"] == reported.isoformat()
    assert report["records"][0]["elapsed_hours"] == 26.0
    assert report["records"][0]["floor_names"] == ["1st Floor"]


def test_most_recent_alert_uses_reported_time_and_includes_resolved_events(db):
    floor = _floor(7, "1st Floor", [])
    area = _area(70, 7, "Meeting Room")
    now = datetime(2026, 11, 18, 12, tzinfo=timezone.utc)
    processor_event = now - timedelta(hours=5)
    device_event = now - timedelta(hours=1)
    db.add_all(
        [
            floor,
            area,
            FloorProcMapping(id=1, floor_id=7, processor_id=1),
            Processor(
                id=1,
                system="Processor 1",
                ping_status="not_ok",
                display=True,
                reported_time=processor_event.replace(tzinfo=None),
                created_at=now.replace(tzinfo=None),
            ),
            SensorAndModule(
                id=10,
                processor_id=1,
                device_code=10,
                device_name="Occupancy Sensor",
                area_id=70,
                alert_status="ok",
                display=True,
                reported_time=device_event,
                solved_time=now - timedelta(minutes=10),
                created_at=(now - timedelta(days=1)),
            ),
        ]
    )
    db.commit()

    report = build_alert_report(
        db,
        [{"id": 7, "name": "1st Floor"}],
        _config(),
        "most_recent",
        now=now,
    )

    assert report["summary"]["count"] == 1
    assert report["records"][0]["source"] == "device"
    assert report["records"][0]["status"] == "resolved"
    assert report["records"][0]["area_name"] == "Meeting Room"
    assert report["records"][0]["event_time"] == device_event.isoformat()

    plural_report = build_alert_report(
        db,
        [{"id": 7, "name": "1st Floor"}],
        _config(),
        "most_recent",
        now=now,
        limit=2,
    )
    from app.intelligence.alerts import format_alert_answer

    assert plural_report["summary"]["count"] == 2
    assert plural_report["records"][0]["source"] == "device"
    assert plural_report["records"][1]["source"] == "processor"
    assert format_alert_answer(plural_report).startswith("Most recent alerts:")


def test_timezone_day_boundary_and_stale_today_facts_remain_unknown(db):
    tree = [{"name": "Open Office", "area_id": 11, "area_code": "11"}]
    floor = _floor(1, "1st Floor", tree)
    db.add_all([floor, _area(11, 1, "Open Office")])
    stale_bucket = datetime(2026, 11, 18, 2, 0, tzinfo=timezone.utc)
    db.add(
        SpaceUtilizationHourlyFact(
            id=1,
            bucket=stale_bucket,
            area_id=11,
            floor_id=1,
            processor_id=1,
            occupied_seconds=100,
            available_seconds=200,
            event_count=1,
        )
    )
    db.commit()
    now = datetime(2026, 11, 18, 4, 30, tzinfo=timezone.utc)

    report = build_utilization_report(
        db,
        [{"id": 1, "name": "1st Floor", "area_tree": tree}],
        "What is today's utilization for open office?",
        _config(),
        now=now,
    )

    assert report["filters"]["reporting_period"]["start_date"] == "2026-11-18"
    assert report["summary"]["duration_weighted"]["utilization_percent"] is None
    assert report["data_quality"]["stale_areas"] == 1
    assert _period(
        "What was utilization yesterday?",
        _config(),
        datetime(2026, 11, 17, 20, tzinfo=timezone.utc),
    )["start_date"] == date(2026, 11, 17)


@pytest.mark.parametrize(
    ("alert_type", "source", "device_kind", "device_type", "expected"),
    [
        ("Processor Not Responding", "processor", None, None, "Critical"),
        ("DALI communication fault", "device", None, "DALI module", "High"),
        ("Module fault", "device", "module", None, "High"),
        ("Sensor fault", "device", "sensor", None, "Low"),
        ("Driver Alert", "driver", "driver", None, "Low"),
        (
            "Device Not Responding",
            "device",
            "sensor_or_module",
            "AthenaWirelessNode",
            "High",
        ),
        (
            "Device Not Responding",
            "device",
            "sensor_or_module",
            "AthenaWirelessNodeWithSensor",
            "Low",
        ),
    ],
)
def test_alert_severity_classification(
    alert_type, source, device_kind, device_type, expected
):
    assert _severity(
        alert_type,
        source=source,
        device_kind=device_kind,
        device_type=device_type,
    ) == expected


def test_alert_acknowledgement_is_not_resolution():
    assert _status("not_ok", None, True) == "acknowledged"
    assert _status("not_ok", None, False) == "active"
    assert _status("not_ok", datetime.now(timezone.utc), True) == "resolved"


def test_configured_alias_and_exact_term_overlap_deduplicate_canonical_ids(db):
    tree = [
        {"name": "Open Office", "area_id": 11, "area_code": "11"},
        {"name": "Workstation", "area_id": 12, "area_code": "12"},
    ]
    floor = _floor(1, "1st Floor", tree)
    db.add_all(
        [
            floor,
            _area(11, 1, "Open Office"),
            _area(12, 1, "Workstation"),
            _fact(1, date(2026, 11, 17), 11, 1, 25, 100),
        ]
    )
    db.commit()

    separate = build_utilization_report(
        db,
        [{"id": 1, "name": "1st Floor", "area_tree": tree}],
        "Utilization for workstation/open office yesterday",
        _config(),
        now=datetime(2026, 11, 18, 8, tzinfo=timezone.utc),
    )
    assert separate["summary"]["selected_areas"] == 2

    report = build_utilization_report(
        db,
        [{"id": 1, "name": "1st Floor", "area_tree": tree}],
        "Utilization for workstations/open office yesterday",
        _config(aliases={1: {"workstations": (11, 11)}}),
        now=datetime(2026, 11, 18, 8, tzinfo=timezone.utc),
    )

    assert report["summary"]["selected_areas"] == 1
    assert [record["area_id"] for record in report["groups"][0]["records"]] == [11]


@pytest.mark.parametrize(
    "question",
    [
        "What was toilet utilization yesterday?",
        "What was TOILET utilization yesterday?",
        "What was washroom utilization yesterday?",
        "What was WASHROOM utilization yesterday?",
    ],
)
def test_toilet_and_washroom_terms_resolve_through_floor_scoped_alias(db, question):
    tree = [{"name": "Washroom", "area_id": 11, "area_code": "11"}]
    db.add_all(
        [
            _floor(1, "Ground Floor", tree),
            _area(11, 1, "Washroom"),
            _fact(1, date(2026, 11, 17), 11, 1, 25, 100),
        ]
    )
    db.commit()

    report = build_utilization_report(
        db,
        [{"id": 1, "name": "Ground Floor", "area_tree": tree}],
        question,
        _config(aliases={1: {"toilet": (11,), "washroom": (11,)}}),
        now=datetime(2026, 11, 18, 8, tzinfo=timezone.utc),
    )

    assert report["summary"]["selected_areas"] == 1
    assert report["groups"][0]["records"][0]["area_id"] == 11


def test_alias_targets_are_floor_scoped_and_keep_repeated_area_names_separate(db):
    first_tree = [{"name": "WS_1", "area_id": 11, "area_code": "11"}]
    second_tree = [{"name": "WS_1", "area_id": 21, "area_code": "21"}]
    db.add_all(
        [
            _floor(1, "Ground Floor", first_tree),
            _floor(2, "3rd Floor", second_tree),
            _area(11, 1, "WS_1"),
            _area(21, 2, "WS_1"),
            _fact(1, date(2026, 11, 17), 11, 1, 25, 100),
            _fact(2, date(2026, 11, 17), 21, 2, 75, 100),
        ]
    )
    db.commit()

    report = build_utilization_report(
        db,
        [
            {"id": 1, "name": "Ground Floor", "area_tree": first_tree},
            {"id": 2, "name": "3rd Floor", "area_tree": second_tree},
        ],
        "Show utilization for each workstation yesterday",
        _config(
            aliases={
                1: {"workstation": (11,)},
                2: {"workstation": (21,)},
            }
        ),
        now=datetime(2026, 11, 18, 8, tzinfo=timezone.utc),
    )

    assert {
        floor["floor_id"]: [record["area_id"] for record in floor["records"]]
        for floor in report["groups"]
    } == {1: [11], 2: [21]}
    assert [
        floor["summary"]["duration_weighted"]["utilization_percent"]
        for floor in report["groups"]
    ] == [25.0, 75.0]


def test_duplicate_alias_spellings_after_normalization_are_rejected():
    with pytest.raises(ValueError, match="duplicated after normalization"):
        _normalize_aliases({"1": {"Open Office": [11], "open  office": [12]}})


@pytest.mark.parametrize(
    "question",
    [
        "What percentage of rooms or desks are currently in use?",
        "Which rooms are used most or least this month?",
        "Show room utilization by floor and time of day.",
        "Which spaces are available now or usually underused?",
        "Which floors are busy but have available capacity nearby?",
        "Which floors have low utilization during working hours?",
        "Are there times when occupancy exceeds a chosen threshold?",
        "Which rooms in the Cabin are used most or least yesterday?",
    ],
)
def test_space_utilization_question_wordings_route_to_structured_report(question):
    assert "area_utilisation" in plan_question(question).domains


def test_parent_folder_question_returns_leaf_ranking_not_parent_double_count(db):
    tree = [
        {
            "name": "CABIN",
            "area_id": None,
            "area_code": "",
            "children": [
                {"name": "A", "area_id": 11, "area_code": "11"},
                {"name": "B", "area_id": 12, "area_code": "12"},
            ],
        }
    ]
    db.add_all(
        [
            _floor(1, "1st Floor", tree),
            _area(11, 1, "A"),
            _area(12, 1, "B"),
            _fact(1, date(2026, 11, 17), 11, 1, 80, 100),
            _fact(2, date(2026, 11, 17), 12, 1, 20, 100),
        ]
    )
    db.commit()

    report = build_utilization_report(
        db,
        [{"id": 1, "name": "1st Floor", "area_tree": tree}],
        "Which rooms in the Cabin are used most or least yesterday?",
        _config(),
        now=datetime(2026, 11, 18, 8, tzinfo=timezone.utc),
    )
    answer = format_utilization_answer(
        report,
        "Which rooms in the Cabin are used most or least yesterday?",
    )

    assert report["summary"]["selected_areas"] == 2
    assert "Highest utilization:" in answer
    assert "lowest utilization:" in answer
    assert "A" in answer
    assert "B" in answer


def test_unspecified_threshold_asks_for_clarification():
    answer = format_utilization_answer(
        {
            "availability": "available",
            "filters": {"reporting_period": {"label": "today", "kind": "today"}},
            "summary": {
                "duration_weighted": {
                    "utilization_percent": 50,
                    "occupied_seconds": 50,
                    "available_seconds": 100,
                },
                "valid_sample_counts": {
                    "utilization_percent": 50,
                    "occupied_samples": 1,
                    "valid_samples": 2,
                },
            },
            "groups": [],
            "data_quality": {},
        },
        "Are there times when occupancy exceeds a chosen threshold?",
    )

    assert "No threshold was supplied" in answer


def test_forecast_reports_insufficient_history_instead_of_fabricating_value(db):
    tree = [{"name": "Open Office", "area_id": 11, "area_code": "11"}]
    floor = _floor(1, "1st Floor", tree)
    db.add_all([floor, _area(11, 1, "Open Office")])
    db.add(_fact(1, date(2026, 10, 22), 11, 1, 20, 100))
    db.commit()

    report = build_utilization_report(
        db,
        [{"id": 1, "name": "1st Floor", "area_tree": tree}],
        "Predict tomorrow's utilization for open office",
        _config(),
        now=datetime(2026, 11, 18, 8, tzinfo=timezone.utc),
    )

    metric = report["summary"]["forecast"]["duration_weighted_facts"]
    assert metric["status"] == "insufficient_history"
    assert metric["predicted_utilization_percent"] is None
    assert metric["valid_sample_count"] == 1
    answer = format_utilization_answer(report, "Predict tomorrow's utilization for open office")
    assert "1 of 3 comparable days; insufficient same-weekday history." in answer
    sample_metric = report["summary"]["forecast"]["valid_sample_counts"]
    assert sample_metric["status"] == "no_valid_denominator"
    assert "Unavailable: no valid denominator on comparable days (0 of 3 required)." in answer


def test_utilization_answer_is_direct_and_does_not_repeat_all_area_paths():
    answer = format_utilization_answer(
        {
            "availability": "available",
            "filters": {
                "reporting_period": {
                    "kind": "measured",
                    "label": "2026-11-05",
                }
            },
            "summary": {
                "duration_weighted": {
                    "utilization_percent": 9.58,
                    "non_utilization_percent": 90.42,
                    "occupied_seconds": 646718,
                    "available_seconds": 6748900,
                },
                "valid_sample_counts": {
                    "utilization_percent": 16.67,
                    "non_utilization_percent": 83.33,
                    "occupied_samples": 186,
                    "valid_samples": 1116,
                },
            },
            "groups": [
                {
                    "floor_name": "1st Floor",
                    "summary": {
                        "duration_weighted": {
                            "utilization_percent": 9.58,
                        },
                        "valid_sample_counts": {
                            "utilization_percent": 16.67,
                        },
                    },
                    "records": [
                        {
                            "area_path": "1st Floor > BUILDING A > CABIN > PRAJWAL",
                            "duration_utilization_percent": 42.0,
                        }
                    ],
                }
            ],
            "data_quality": {},
        },
        "What was yesterday's utilization?",
    )

    assert "time-weighted utilization 9.58%" in answer
    assert "valid-sample utilization 16.67%" in answer
    assert "1st Floor roll-up" in answer
    assert "PRAJWAL" not in answer


def test_chat_sends_compact_authorized_evidence_and_falls_back_on_timeout(monkeypatch):
    monkeypatch.setenv("INTELLIGENCE_OPERATIONAL_REPORTS_ENABLED", "true")
    captured = {}
    authorized_floors = [
        {
            "id": 1,
            "name": "1st Floor",
            "area_tree": [{"name": "Cabin", "area_id": 11}],
        }
    ]
    report = {
        "module": "area_utilisation",
        "title": "Space utilization",
        "availability": "available",
        "captured_at": "2026-11-18T04:30:00+00:00",
        "filters": {
            "floor_ids": [1],
            "area_ids": [11],
            "reporting_period": {"kind": "observed_to_date", "label": "today"},
            "metric_bases": ["duration_weighted_facts", "valid_sample_counts"],
        },
        "summary": {"duration_weighted": {"utilization_percent": 50.0}},
        "groups": [
            {
                "floor_id": 1,
                "floor_name": "1st Floor",
                "summary": {},
                "records": [
                    {
                        "area_id": 11,
                        "area_path": "1st Floor > Cabin",
                        "duration_utilization_percent": 50.0,
                    }
                ],
            }
        ],
        "data_quality": {},
        "sources": [
            {
                "source": "space_utilization_hourly_fact",
                "captured_at": "2026-11-18T04:30:00+00:00",
            }
        ],
    }

    async def explain(question, answer, evidence):
        captured["question"] = question
        captured["answer"] = answer
        captured["evidence"] = evidence
        return {"status": "ready", "explanation": None}

    async def timeout_after_evidence(awaitable, timeout):
        assert timeout == 2.0
        await awaitable
        raise TimeoutError

    monkeypatch.setattr(
        intelligence_route,
        "visible_floors",
        lambda _db, _user, floor_id=None, *, include_area_tree=False: authorized_floors,
    )
    monkeypatch.setattr(
        intelligence_route,
        "load_intelligence_runtime_config",
        lambda _db: _config(),
    )
    monkeypatch.setattr(
        intelligence_route,
        "build_utilization_report",
        lambda *_args, **_kwargs: report,
    )
    monkeypatch.setattr(intelligence_route, "explain_evidence", explain)
    monkeypatch.setattr(
        intelligence_route,
        "asyncio",
        SimpleNamespace(wait_for=timeout_after_evidence, TimeoutError=TimeoutError),
    )
    monkeypatch.setattr(intelligence_route, "enforce_mutation_rate_limit", lambda _request: None)

    app = FastAPI()
    app.include_router(intelligence_route.router, prefix="/intelligence")
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(
        id=1,
        role="Admin",
    )
    app.dependency_overrides[get_intelligence_db] = lambda: None
    app.dependency_overrides[get_db] = lambda: None
    response = TestClient(app).post(
        "/intelligence/chat",
        json={"question": "What is utilization percentage?"},
    )

    assert response.status_code == 200, response.text
    assert captured["evidence"][0]["authorized_floors"] == [
        {"id": 1, "name": "1st Floor"}
    ]
    assert captured["evidence"][0]["resolved_areas"] == [
        {"area_id": 11, "path": "1st Floor > Cabin"}
    ]
    assert "area_tree" not in captured["evidence"][0]
    assert response.json()["answer"].startswith("Observed to date")
    assert response.json()["model"] is None


@pytest.mark.parametrize(
    "question",
    [
        "What was the whole-building occupancy percentage last Saturday?",
        "What was the whole-building occupancy percentage yesterday?",
        "What was the whole-building occupancy percentage last week?",
        "What was the whole-building occupancy percentage for October 2026?",
    ],
)
def test_chat_routes_historical_whole_building_query_to_utilization_report(
    question,
    monkeypatch,
):
    monkeypatch.setenv("INTELLIGENCE_OPERATIONAL_REPORTS_ENABLED", "true")
    captured = {}
    authorized_floors = [
        {"id": 1, "name": "North Floor", "area_tree": []},
        {"id": 2, "name": "South Floor", "area_tree": []},
    ]
    report = {
        "availability": "available",
        "captured_at": "2026-11-22T00:00:00+00:00",
        "filters": {
            "floor_ids": [1, 2],
            "area_ids": [],
            "reporting_period": {
                "kind": "measured",
                "label": "2026-11-21",
            },
            "metric_bases": [],
        },
        "summary": {},
        "groups": [],
        "data_quality": {},
        "sources": [],
    }

    async def explain(_question, _answer, _evidence):
        return {"status": "ready", "explanation": None}

    def build_report(db, floors, question, config):
        captured.update(floors=floors, question=question, config=config)
        return report

    monkeypatch.setattr(
        intelligence_route,
        "visible_floors",
        lambda _db, _user, floor_id=None, *, include_area_tree=False: authorized_floors,
    )
    monkeypatch.setattr(
        intelligence_route,
        "load_intelligence_runtime_config",
        lambda _db: _config(timezone_name="America/Los_Angeles"),
    )
    monkeypatch.setattr(
        intelligence_route,
        "build_utilization_report",
        build_report,
    )
    monkeypatch.setattr(
        intelligence_route,
        "format_utilization_answer",
        lambda *_args: "Historical utilization report",
    )
    monkeypatch.setattr(intelligence_route, "explain_evidence", explain)
    monkeypatch.setattr(
        intelligence_route,
        "enforce_mutation_rate_limit",
        lambda _request: None,
    )

    app = FastAPI()
    app.include_router(intelligence_route.router, prefix="/intelligence")
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(
        id=1,
        role="Admin",
    )
    app.dependency_overrides[get_intelligence_db] = lambda: None
    app.dependency_overrides[get_db] = lambda: None
    response = TestClient(app).post(
        "/intelligence/chat",
        json={
            "question": question,
            "floor_id": 1,
        },
    )

    assert response.status_code == 200, response.text
    assert response.json()["intent"] == "area_utilisation"
    assert [floor["id"] for floor in captured["floors"]] == [1, 2]
    assert captured["question"] == question
    assert captured["config"].timezone_name == "America/Los_Angeles"
