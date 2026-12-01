from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from sqlalchemy.orm import Session

from app.crud.alert import update_alert_timestamps
from app.database.session import engine
from app.loadcontroller.area_index import AreaHit
from app.loadcontroller.batch_writer import BatchWriter
from app.models.drivers import Driver
from app.models.processor import Processor
from app.loadcontroller.state_machine import AlertEvent, AlertState
from app.crud.active_alerts import _format_datetime_to_ist, _iso
from app.utils.utc import iso_utc


def test_iso_utc_serializes_legacy_naive_timestamps_as_utc():
    legacy_timestamp = datetime(2026, 11, 26, 12, 2, 57, 109127)

    assert iso_utc(legacy_timestamp) == "2026-11-26T12:02:57.109127+00:00"


def test_alert_transition_timestamps_are_aware_utc():
    record = SimpleNamespace(
        alert_status="ok",
        reported_time=None,
        solved_time=None,
        created_at=None,
    )

    update_alert_timestamps(record, "not_ok")

    assert record.reported_time.tzinfo == timezone.utc
    assert record.created_at.tzinfo == timezone.utc
    assert abs((datetime.now(timezone.utc) - record.reported_time).total_seconds()) < 2


def test_first_loadcontroller_alert_uses_aware_utc_timestamps(monkeypatch):
    from app.utils import system_identity

    monkeypatch.setattr(
        system_identity,
        "find_driver_for_upsert",
        lambda *_args, **_kwargs: None,
    )

    class FakeDb:
        def __init__(self):
            self.rows = []

        def add(self, row):
            self.rows.append(row)

        def flush(self):
            pass

        def commit(self):
            pass

        def rollback(self):
            pass

        def close(self):
            pass

    class FakeAreaIndex:
        def get(self, _processor_id, _loadcontroller_code):
            return AreaHit(
                area_id=3,
                area_code=4286,
                zone_code=10,
                zone_id=5,
                area_path="Building/Floor/Room",
            )

    db = FakeDb()
    writer = BatchWriter(
        SimpleNamespace(id=8, system_key=None),
        FakeAreaIndex(),
        session_factory=lambda: db,
    )
    event = AlertEvent(
        processor_id=8,
        loadcontroller_code=5000,
        previous=AlertState.UNKNOWN,
        next=AlertState.OPEN,
        kind="open",
        error_code="E2",
        description="MissingInAction",
        full_snapshot=False,
    )

    result = writer.persist([event])

    assert result["writes"] == 1
    assert db.rows[0].reported_time.tzinfo == timezone.utc
    assert db.rows[0].created_at.tzinfo == timezone.utc


def test_postgres_alert_timestamps_round_trip_in_calcutta_timezone():
    if engine.dialect.name != "postgresql":
        pytest.skip("This regression test requires PostgreSQL.")

    from datetime import timedelta

    ist = timezone(timedelta(hours=5, minutes=30))
    connection = engine.connect()
    transaction = connection.begin()
    session = Session(bind=connection, expire_on_commit=False)
    try:
        connection.exec_driver_sql("SET LOCAL TIME ZONE 'Asia/Calcutta'")
        assert connection.exec_driver_sql("SHOW TIME ZONE").scalar_one() == "Asia/Calcutta"

        driver = Driver(alert_status="ok", loadcontroller_code=987654321)
        before_create = datetime.now(timezone.utc)
        update_alert_timestamps(driver, "not_ok")
        session.add(driver)
        session.flush()
        session.expire(driver, ["reported_time", "created_at"])

        reported_utc = datetime.fromisoformat(_iso(driver.reported_time))
        after_create = datetime.now(timezone.utc)
        assert before_create <= reported_utc <= after_create
        assert _format_datetime_to_ist(driver.reported_time) == reported_utc.astimezone(
            ist
        ).strftime("%d-%m-%Y %H.%M")

        before_resolve = datetime.now(timezone.utc)
        update_alert_timestamps(driver, "ok")
        session.flush()
        session.expire(driver, ["solved_time"])

        solved_utc = datetime.fromisoformat(_iso(driver.solved_time))
        after_resolve = datetime.now(timezone.utc)
        assert before_resolve <= solved_utc <= after_resolve
        assert _format_datetime_to_ist(driver.solved_time) == solved_utc.astimezone(
            ist
        ).strftime("%d-%m-%Y %H.%M")

        processor = Processor(serial=f"tz-test-{datetime.now(timezone.utc).timestamp()}")
        processor.ping_status = "ok"
        before_processor_create = datetime.now(timezone.utc)
        update_alert_timestamps(processor, "not_ok")
        session.add(processor)
        session.flush()
        session.expire(processor, ["reported_time", "created_at"])

        processor_reported_utc = datetime.fromisoformat(_iso(processor.reported_time))
        after_processor_create = datetime.now(timezone.utc)
        assert before_processor_create <= processor_reported_utc <= after_processor_create
        assert _format_datetime_to_ist(
            processor.reported_time
        ) == processor_reported_utc.astimezone(ist).strftime("%d-%m-%Y %H.%M")
        assert processor.reported_time.tzinfo is None

        before_processor_resolve = datetime.now(timezone.utc)
        update_alert_timestamps(processor, "ok")
        session.flush()
        session.expire(processor, ["solved_time"])

        processor_solved_utc = datetime.fromisoformat(_iso(processor.solved_time))
        after_processor_resolve = datetime.now(timezone.utc)
        assert before_processor_resolve <= processor_solved_utc <= after_processor_resolve
        assert _format_datetime_to_ist(
            processor.solved_time
        ) == processor_solved_utc.astimezone(ist).strftime("%d-%m-%Y %H.%M")
        assert processor.solved_time.tzinfo is None
    finally:
        session.close()
        transaction.rollback()
        connection.close()
