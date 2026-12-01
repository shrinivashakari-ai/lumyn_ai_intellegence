from __future__ import annotations

import asyncio
import threading
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.api.routes.intelligence as intelligence_routes
import app.api.routes.settings as settings_routes
from app.api.routes.intelligence import router
from app.api.routes.settings import router as settings_router
import app.crud.maintenance_report as maintenance_report
import app.intelligence.live_serial_lookup as live_serial_lookup
from app.utils.json_connection import JsonReceiveError
from app.dependencies.auth import get_current_user
import app.intelligence.database as intelligence_database
from app.intelligence.database import get_intelligence_db
import app.intelligence.maintenance_queries as maintenance_queries
from app.crud.maintenance_report import format_serial, serial_for_maintenance_csv
from app.models.drivers import Driver
from app.models.sensors_and_modules import SensorAndModule
from app.intelligence.serial_lookup import (
    SerialLookupResult,
    canonical_serial,
    format_serial_answer,
    format_serial_answers,
    format_serial_location_answers,
    lookup_serial,
    parse_serial_question,
)
from app.intelligence.maintenance_queries import (
    answer_maintenance_question,
    maintenance_question_kind,
)


@pytest.fixture
def serial_db():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE floors (id INTEGER PRIMARY KEY, name TEXT, sort_order INTEGER)"
        )
        connection.exec_driver_sql(
            "CREATE TABLE areas (id INTEGER PRIMARY KEY, name TEXT, floor_id INTEGER, "
            "processor_id INTEGER, code TEXT)"
        )
        connection.exec_driver_sql(
            """
            CREATE TABLE sensors_and_modules (
                id INTEGER PRIMARY KEY,
                processor_id INTEGER,
                system_key TEXT,
                device_code INTEGER,
                serial_number TEXT,
                device_name TEXT,
                device_model TEXT,
                device_type TEXT,
                device_kind TEXT,
                area_code TEXT,
                availability TEXT,
                alert_status TEXT DEFAULT 'ok',
                display BOOLEAN,
                created_at DATETIME,
                reported_time DATETIME,
                solved_time DATETIME,
                area_id INTEGER
            )
            """
        )
        connection.exec_driver_sql(
            """
            CREATE TABLE processor (
                id INTEGER PRIMARY KEY,
                server TEXT,
                ipv4 TEXT,
                serial TEXT,
                system TEXT,
                mac TEXT,
                claimed TEXT,
                sw_version TEXT,
                created_at DATETIME,
                updated_at DATETIME,
                model_number TEXT,
                status TEXT,
                ping_status TEXT,
                pinged_at DATETIME,
                reported_time DATETIME,
                solved_time DATETIME,
                display BOOLEAN,
                associated_area TEXT,
                device_code TEXT,
                installed_at DATETIME,
                handshake_status BOOLEAN,
                system_key TEXT,
                project_name TEXT
            )
            """
        )
        connection.exec_driver_sql(
            """
            CREATE TABLE floor_proc_mapping (
                id INTEGER PRIMARY KEY,
                floor_id INTEGER,
                processor_id INTEGER
            )
            """
        )
        connection.exec_driver_sql(
            """
            CREATE TABLE drivers (
                id INTEGER PRIMARY KEY,
                area_id INTEGER,
                device_name TEXT,
                device_type TEXT,
                alert_status TEXT,
                error_code TEXT,
                description TEXT,
                reported_time DATETIME
            )
            """
        )
        connection.exec_driver_sql(
            "INSERT INTO floors (id, name, sort_order) VALUES (1, 'North', 1), (2, 'South', 2)"
        )
        connection.exec_driver_sql(
            "INSERT INTO areas (id, name, floor_id, processor_id, code) VALUES "
            "(11, 'Lobby', 1, 1, '11'), (12, 'Office', 2, 2, '12'), "
            "(13, 'Unmapped', NULL, 1, '13'), (14, NULL, 1, 1, '14')"
        )

    session = sessionmaker(bind=engine)()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def _insert_sensor(
    db,
    *,
    serial: str,
    area_id: int,
    name: str | None = "Wall sensor",
    model: str | None = "LRF2-OCR2B-P-WH",
    device_type: str | None = "Occupancy Sensor",
    status: str | None = "Available",
    reported_time: datetime | None = None,
):
    db.execute(
        text(
            """
            INSERT INTO sensors_and_modules
                (processor_id, device_code, serial_number, device_name, device_model,
                 device_type, device_kind, availability, reported_time, area_id)
            VALUES (1, 1, :serial, :name, :model, :device_type, 'other',
                    :status, :reported_time, :area_id)
            """
        ),
        {
            "serial": serial,
            "name": name,
            "model": model,
            "device_type": device_type,
            "status": status,
            "reported_time": reported_time,
            "area_id": area_id,
        },
    )
    db.commit()


def _insert_processor(
    db,
    *,
    serial: str,
    floor_id: int | None,
    name: str | None = "Main processor",
    status: str | None = "Online",
    pinged_at: datetime | None = None,
    system_key: str | None = None,
):
    processor_id = db.execute(
        text("SELECT COALESCE(MAX(id), 0) + 1 FROM processor")
    ).scalar_one()
    ipv4 = f"192.0.2.{processor_id}"
    db.execute(
        text(
            """
            INSERT INTO processor
                (server, ipv4, serial, system, mac, model_number, status,
                 ping_status, pinged_at, system_key)
            VALUES (:server, :ipv4, :serial, :name, :mac, 'QSE-CORE', :status,
                    'reachable', :pinged_at, :system_key)
            """
        ),
        {
            "server": ipv4,
            "ipv4": ipv4,
            "serial": serial,
            "name": name,
            "mac": f"00:00:00:00:00:{processor_id:02X}",
            "status": status,
            "pinged_at": pinged_at,
            "system_key": system_key or f"sys:test-{processor_id}",
        },
    )
    if floor_id is not None:
        db.execute(
            text(
                "INSERT INTO floor_proc_mapping (floor_id, processor_id) "
                "VALUES (:floor_id, :processor_id)"
            ),
            {"floor_id": floor_id, "processor_id": processor_id},
        )
    db.commit()


def _insert_driver(
    db,
    *,
    area_id: int,
    name: str = "Driver 1",
    alert_status: str | None = "ok",
    error_code: str | None = None,
    description: str | None = None,
    reported_time: datetime | None = None,
):
    db.execute(
        text(
            """
            INSERT INTO drivers
                (area_id, device_name, device_type, alert_status, error_code,
                 description, reported_time)
            VALUES (:area_id, :name, 'dimmer', :alert_status, :error_code,
                    :description, :reported_time)
            """
        ),
        {
            "area_id": area_id,
            "name": name,
            "alert_status": alert_status,
            "error_code": error_code,
            "description": description,
            "reported_time": reported_time,
        },
    )
    db.commit()


def test_serial_location_answer_exposes_only_floor_and_area():
    verified = SerialLookupResult(
        matches=[
            {
                "serial": "SENSITIVE-SERIAL",
                "device_name": "Sensitive Device",
                "floor_names": ["North"],
                "area_name": "Lobby",
            }
        ]
    )
    incomplete = SerialLookupResult(
        matches=[
            {
                "serial": "SENSITIVE-SERIAL",
                "device_name": "Sensitive Device",
                "floor_names": ["North"],
                "area_name": "Lobby",
            }
        ],
        complete=False,
        fallback_used=True,
    )

    answer = format_serial_location_answers(
        [("SENSITIVE-SERIAL", verified), ("OTHER-SERIAL", incomplete)]
    )
    assert answer == "Floor: North\nArea: Lobby"
    assert "SENSITIVE-SERIAL" not in answer
    assert "Sensitive Device" not in answer
    fallback_answer = format_serial_location_answers([("OTHER-SERIAL", incomplete)])
    assert fallback_answer == (
        "Last recorded floor: North\n"
        "Last recorded area: Lobby\n"
        "This is last-recorded database information, not a live-verified location."
    )
    assert "OTHER-SERIAL" not in fallback_answer


def test_serial_location_answer_uses_authorized_last_recorded_location_if_live_scan_fails():
    fallback = SerialLookupResult(
        matches=[
            {
                "serial": "SENSITIVE-SERIAL",
                "device_name": "Sensitive Device",
                "floor_names": ["North"],
                "area_name": "Lobby",
            }
        ],
        complete=False,
        fallback_used=True,
    )

    answer = format_serial_location_answers([("SENSITIVE-SERIAL", fallback)])

    assert answer == (
        "Last recorded floor: North\n"
        "Last recorded area: Lobby\n"
        "This is last-recorded database information, not a live-verified location."
    )
    assert "SENSITIVE-SERIAL" not in answer
    assert "Sensitive Device" not in answer


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("Which device has serial number 0968591D?", "0968591D"),
        ("What device is 0968591D?", "0968591D"),
        ("Where is device 0968591D?", "0968591D"),
        ("Where is the device with serial number 0968591D?", "0968591D"),
        ("What is the status of serial number 0968591D?", "0968591D"),
        ("Show device details for serial 0968591D.", "0968591D"),
        (
            "where is the serial number is where is the serial number is 08FEAB87 located ?",
            "08FEAB87",
        ),
        (
            "WHERE IS THE SERIAL NUMBER IS WHERE IS THE SERIAL NUMBER IS 08feab87 located?",
            "08feab87",
        ),
    ],
)
def test_parse_serial_question_examples(question, expected):
    parsed = parse_serial_question(question)
    assert parsed is not None
    assert parsed.recognized
    assert parsed.serial == expected


def test_authorized_controllers_are_scanned_concurrently(monkeypatch):
    configs = [
        live_serial_lookup.ControllerConfig(
            id=processor_id,
            ipv4=f"192.0.2.{processor_id}",
            mac=f"00:00:00:00:00:{processor_id:02X}",
            system=f"Processor {processor_id}",
            serial=None,
            system_key=f"project-{processor_id}",
            areas={},
            unmapped_area_codes=set(),
        )
        for processor_id in range(1, 7)
    ]
    worker_batch_started = threading.Barrier(
        live_serial_lookup.MAX_CONCURRENT_CONTROLLER_SCANS
    )
    active_scans = 0
    max_active_scans = 0
    active_scans_lock = threading.Lock()

    def scan_controller(config, _cancel_event):
        nonlocal active_scans, max_active_scans
        with active_scans_lock:
            active_scans += 1
            max_active_scans = max(max_active_scans, active_scans)
        if config.id <= live_serial_lookup.MAX_CONCURRENT_CONTROLLER_SCANS:
            worker_batch_started.wait(timeout=2)
        with active_scans_lock:
            active_scans -= 1
        return [], {
            "controller": config.label,
            "status": "complete",
            "devices_checked": 0,
            "retries": 0,
            "error": None,
        }

    monkeypatch.setattr(live_serial_lookup, "_scan_controller", scan_controller)

    result = live_serial_lookup._scan_targets(
        configs,
        "08FB04A5",
        threading.Event(),
    )

    assert result.complete
    assert [status["controller"] for status in result.controller_statuses] == [
        config.label for config in configs
    ]
    assert max_active_scans == live_serial_lookup.MAX_CONCURRENT_CONTROLLER_SCANS


def _patch_live_controller(
    monkeypatch,
    devices_by_processor: dict[int, list[dict]],
    *,
    fail_first_availability: set[int] | None = None,
    fail_availability: set[int] | None = None,
    fail_device_read: set[int] | None = None,
):
    class FakeSocket:
        def __init__(self, processor_id, attempt):
            self.processor_id = processor_id
            self.attempt = attempt
            self.url = None

        def settimeout(self, _timeout):
            pass

        def close(self):
            pass

    attempts: dict[int, int] = {}
    fail_first_availability = fail_first_availability or set()
    fail_availability = fail_availability or set()
    fail_device_read = fail_device_read or set()

    def connect(_ipv4, _mac, _system, *, processor_id, **_kwargs):
        attempts[processor_id] = attempts.get(processor_id, 0) + 1
        return FakeSocket(processor_id, attempts[processor_id])

    def send(sock, payload):
        sock.url = payload["Header"]["Url"]
        return True

    def receive(sock, *, processor_id, raise_on_error=False):
        assert processor_id == sock.processor_id
        if (
            sock.url in fail_device_read
            and sock.processor_id in fail_device_read[sock.url]
        ):
            return None
        if (
            sock.url == live_serial_lookup.AVAILABILITY_URL
            and (
                sock.processor_id in fail_availability
                or (
                    sock.processor_id in fail_first_availability
                    and sock.attempt == 1
                )
            )
        ):
            return None
        devices = devices_by_processor.get(sock.processor_id, [])
        if sock.url == live_serial_lookup.AVAILABILITY_URL:
            return {
                "Body": {
                    "DeviceAvailabilityStatuses": [
                        {
                            "Device": {"href": device["href"]},
                            "Availability": device.get("status", "Available"),
                        }
                        for device in devices
                    ]
                }
            }
        for device in devices:
            if device["href"] == sock.url:
                return {
                    "Body": {
                        "Device": {
                            "SerialNumber": device["serial"],
                            "Name": device.get("name", "Fixture device"),
                            "ModelNumber": device.get("model", "QSN-2DALUNV-D"),
                            "AssociatedArea": {
                                "href": device.get("area_href", "/area/11")
                            },
                        }
                    }
                }
        return None

    monkeypatch.setattr(live_serial_lookup, "connect_to_processor", connect)
    monkeypatch.setattr(live_serial_lookup, "send_json", send)
    monkeypatch.setattr(live_serial_lookup, "recv_json", receive)


def test_live_read_failure_reports_stage_and_safe_reason(monkeypatch):
    monkeypatch.setattr(live_serial_lookup, "send_json", lambda *_args: True)

    def timed_out(*_args, **_kwargs):
        raise JsonReceiveError("read_timeout")

    monkeypatch.setattr(live_serial_lookup, "recv_json", timed_out)

    with pytest.raises(live_serial_lookup._ControllerReadError) as error:
        live_serial_lookup._read_response(
            object(),
            live_serial_lookup.AVAILABILITY_URL,
            processor_id=1,
        )

    assert str(error.value) == (
        "device availability read: timed out waiting for a response"
    )


@pytest.mark.parametrize(
    ("response", "expected_error"),
    [
        (
            {"CommuniqueType": "ReadResponse", "Header": {"StatusCode": "200 OK"}},
            "device availability read: response was missing its expected body",
        ),
        (
            {
                "CommuniqueType": "ErrorResponse",
                "Header": {"StatusCode": "404 Not Found"},
            },
            "device availability read: controller rejected the request (status 404)",
        ),
    ],
)
def test_live_read_reports_incomplete_and_rejected_leap_responses(
    monkeypatch,
    response,
    expected_error,
):
    monkeypatch.setattr(live_serial_lookup, "send_json", lambda *_args: True)
    monkeypatch.setattr(
        live_serial_lookup,
        "recv_json",
        lambda *_args, **_kwargs: response,
    )

    with pytest.raises(live_serial_lookup._ControllerReadError) as error:
        live_serial_lookup._read_response(
            object(),
            live_serial_lookup.AVAILABILITY_URL,
            processor_id=1,
        )

    assert str(error.value) == expected_error


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("Show live status of devices and sensors", True),
        ("Which sensors are offline right now?", True),
        ("Which devices are online currently?", True),
        ("Which devices are offline?", True),
        ("Show the recorded status of sensors", False),
        ("Which device has serial number 0968591D?", False),
    ],
)
def test_live_status_question_detection(question, expected):
    assert live_serial_lookup.is_live_status_question(question) is expected


def test_live_controller_matches_report_formatted_serial_and_preserves_zeroes(
    serial_db, monkeypatch
):
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    _patch_live_controller(
        monkeypatch,
        {
            1: [
                {
                    "href": "/device/device-1",
                    "serial": "0x968591d",
                    "name": "Fixture DPM",
                }
            ]
        },
    )

    result = lookup_serial(serial_db, "0968591D", [1])

    assert serial_for_maintenance_csv("0x968591d") == "0968591D"
    assert serial_for_maintenance_csv(0x968591D) == "0968591D"
    assert len(result.matches) == 1
    assert result.matches[0]["serial"] == "0x968591d"
    assert result.matches[0]["floor_names"] == ["North"]
    assert result.matches[0]["area_name"] == "Lobby"
    assert canonical_serial("0968591D") == canonical_serial("0x968591d")
    assert canonical_serial("001234") == canonical_serial("1234")
    assert canonical_serial("120034") != canonical_serial("1234")
    assert canonical_serial("000Panel-A9") != canonical_serial("Panel-A9")
    assert format_serial("968591D") == "968591D"
    assert serial_for_maintenance_csv("968591D") == "0968591D"


def test_live_lookup_requires_a_complete_identifier_not_a_prefix(serial_db, monkeypatch):
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    _patch_live_controller(
        monkeypatch,
        {
            1: [
                {
                    "href": "/device/device-1",
                    "serial": "0968591D-extra",
                }
            ]
        },
    )

    assert lookup_serial(serial_db, "0968591D", [1]).matches == []


def test_normalization_collision_returns_distinct_live_devices(serial_db, monkeypatch):
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    _patch_live_controller(
        monkeypatch,
        {
            1: [
                {"href": "/device/device-1", "serial": "0968591D", "name": "First"},
                {"href": "/device/device-2", "serial": "968591D", "name": "Second"},
            ]
        },
    )

    result = lookup_serial(serial_db, "0968591D", [1])

    assert {match["name"] for match in result.matches} == {"First", "Second"}
    assert "choose one" in format_serial_answer("0968591D", result).lower()


def test_same_live_device_is_deduplicated_across_processors(serial_db, monkeypatch):
    _insert_processor(
        serial_db,
        serial="controller-1",
        floor_id=1,
        system_key="shared-project",
    )
    _insert_processor(
        serial_db,
        serial="controller-2",
        floor_id=2,
        system_key="shared-project",
    )
    _patch_live_controller(
        monkeypatch,
        {
            1: [{"href": "/device/device-1", "serial": "0968591D", "name": "Same"}],
            2: [
                {
                    "href": "/device/device-1",
                    "serial": "0968591D",
                    "name": "Same",
                    "area_href": "/area/12",
                }
            ],
        },
    )

    result = lookup_serial(serial_db, "0968591D", [1, 2])

    assert len(result.matches) == 1
    assert result.matches[0]["name"] == "Same"


def test_live_lookup_only_scans_authorized_floor_processors(serial_db, monkeypatch):
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    _insert_processor(serial_db, serial="controller-2", floor_id=2)
    _patch_live_controller(
        monkeypatch,
        {
            1: [{"href": "/device/device-1", "serial": "0968591D", "name": "Visible"}],
            2: [{"href": "/device/device-2", "serial": "0968591D", "name": "Restricted"}],
        },
    )

    result = lookup_serial(serial_db, "0968591D", [1])

    assert [match["name"] for match in result.matches] == ["Visible"]
    assert [status["controller"] for status in result.controller_statuses] == [
        "Main processor (processor 1)"
    ]


def test_live_lookup_retries_and_marks_failed_controller_incomplete(
    serial_db, monkeypatch
):
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    _patch_live_controller(
        monkeypatch,
        {1: [{"href": "/device/device-1", "serial": "0968591D"}]},
        fail_first_availability={1},
    )

    result = lookup_serial(serial_db, "0968591D", [1])

    assert result.complete
    assert result.matches[0]["serial"] == "0968591D"
    assert result.controller_statuses[0]["retries"] == 1


def test_unavailable_controller_is_not_reported_as_a_no_match(serial_db, monkeypatch):
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    _patch_live_controller(monkeypatch, {1: []}, fail_availability={1})

    result = lookup_serial(serial_db, "0968591D", [1])

    assert not result.complete
    assert result.matches == []
    assert "couldn't complete the live lookup" in format_serial_answer(
        "0968591D", result
    )


def test_complete_live_miss_uses_authorized_last_recorded_serial_data(
    serial_db, monkeypatch
):
    _insert_sensor(
        serial_db,
        serial="9C7A3F6",
        area_id=11,
        name="Stored only",
        status="Unavailable",
    )
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    _patch_live_controller(monkeypatch, {1: []})

    result = lookup_serial(serial_db, "09C7A3F6", [1])
    answer = format_serial_answer(
        "09C7A3F6",
        result,
        "What is the status of serial number 09C7A3F6?",
    )

    assert result.complete
    assert result.fallback_used
    assert len(result.matches) == 1
    assert result.matches[0]["serial"] == "9C7A3F6"
    assert result.matches[0]["floor_names"] == ["North"]
    assert result.matches[0]["status"] == "Unavailable"
    assert "complete live controller scan did not report this serial" in answer.lower()
    assert "Last recorded status: Unavailable" in answer
    assert "not a live-verified device response" in answer


def test_incomplete_live_scan_uses_authorized_last_recorded_report_data(
    serial_db, monkeypatch
):
    observed_at = datetime(2026, 11, 3, 11, 0)
    _insert_sensor(
        serial_db,
        serial="968591D",
        area_id=11,
        name="Fixture DPM",
        model="QSN-2DALUNV-D",
        status="Unavailable",
        reported_time=observed_at,
    )
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    _patch_live_controller(monkeypatch, {1: []}, fail_availability={1})

    result = lookup_serial(serial_db, "0968591D", [1])
    answer = format_serial_answer(
        "0968591D",
        result,
        "Which device has serial number 0968591D?",
    )

    assert result.fallback_used
    assert not result.complete
    assert len(result.matches) == 1
    assert result.matches[0]["serial"] == "968591D"
    assert result.matches[0]["floor_names"] == ["North"]
    assert result.matches[0]["area_name"] == "Lobby"
    assert "Fixture DPM" in answer
    assert "Type: Device (model QSN-2DALUNV-D)" in answer
    assert "Location: North / Lobby" in answer
    assert "Processor: Main processor" in answer
    assert "not a live-verified" in answer
    assert "couldn't complete the live lookup" not in answer

    status_answer = format_serial_answer(
        "0968591D",
        result,
        "What is the status of serial number 0968591D?",
    )
    assert "Last recorded status: Unavailable" in status_answer
    assert "Status: Unavailable" not in status_answer
    assert "Last recorded observation: 2026-11-03T11:00:00" in status_answer


def test_device_detail_communication_failure_uses_last_recorded_identity(
    serial_db, monkeypatch
):
    _insert_sensor(
        serial_db,
        serial="0968591D",
        area_id=11,
        name="Fixture Device",
        status="Unavailable",
    )
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    href = "/device/device-1"
    _patch_live_controller(
        monkeypatch,
        {1: [{"href": href, "serial": "0968591D"}]},
        fail_device_read={href: {1}},
    )

    result = lookup_serial(serial_db, "0968591D", [1])
    answer = format_serial_answer("0968591D", result)

    assert result.fallback_used
    assert "Fixture Device" in answer
    assert "last-recorded database information" in answer
    assert "unavailable" in answer.lower()


def test_last_recorded_fallback_keeps_multiple_authorized_candidates(
    serial_db, monkeypatch
):
    _insert_sensor(serial_db, serial="0968591D", area_id=11, name="North device")
    _insert_sensor(serial_db, serial="0x968591d", area_id=12, name="South device")
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    _insert_processor(serial_db, serial="controller-2", floor_id=2)
    _patch_live_controller(
        monkeypatch,
        {1: [], 2: []},
        fail_availability={1, 2},
    )

    result = lookup_serial(serial_db, "0968591D", [1, 2])
    answer = format_serial_answer("0968591D", result)

    assert result.fallback_used
    assert {match["name"] for match in result.matches} == {
        "North device",
        "South device",
    }
    assert "2 distinct devices" in answer
    assert "please choose one" in answer


def test_last_recorded_fallback_excludes_unauthorized_and_unmapped_rows(
    serial_db, monkeypatch
):
    _insert_sensor(serial_db, serial="0968591D", area_id=12, name="Other floor")
    _insert_sensor(serial_db, serial="0968591D", area_id=13, name="Unmapped")
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    _patch_live_controller(monkeypatch, {1: []}, fail_availability={1})

    result = lookup_serial(serial_db, "0968591D", [1])

    assert not result.fallback_used
    assert result.matches == []
    assert result.unmapped_match
    answer = format_serial_answer("0968591D", result)
    assert "without an authoritative floor assignment" in answer
    assert "Other floor" not in answer and "Unmapped" not in answer


def test_unauthorized_floor_row_is_not_reported_as_unmapped(serial_db, monkeypatch):
    _insert_sensor(serial_db, serial="0968591D", area_id=12, name="Other floor")
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    _patch_live_controller(monkeypatch, {1: []}, fail_availability={1})

    result = lookup_serial(serial_db, "0968591D", [1])

    assert result.matches == []
    assert not result.unmapped_match


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("Which device has serial number 08FB04A5? 0A22C07F?", ("08FB04A5", "0A22C07F")),
        ("serial number 08FB04A5, 0A22C07F and 0968591D", ("08FB04A5", "0A22C07F", "0968591D")),
        ("serial number 08FB04A5 or 0A22C07F", ("08FB04A5", "0A22C07F")),
        ("serial number 0968591D in 1st floor", ("0968591D",)),
        ("serial number 0968591D 0968591D", ("0968591D",)),
    ],
)
def test_parse_multiple_serials(question, expected):
    parsed = parse_serial_question(question)
    assert parsed is not None
    assert parsed.serials == expected
    assert parsed.serial == expected[0]


def test_parse_multiple_serials_rejects_unsafe_suffix():
    parsed = parse_serial_question("serial number 0968591D or 1=1")
    assert parsed is not None
    assert parsed.serial is None


def test_multiple_serial_answers_are_reported_separately(serial_db, monkeypatch):
    _insert_sensor(serial_db, serial="08FB04A5", area_id=11, name="Found device")
    _insert_sensor(serial_db, serial="0A22C07F", area_id=13, name="Hidden unmapped")
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    _patch_live_controller(monkeypatch, {1: []}, fail_availability={1})

    results = [
        (serial, lookup_serial(serial_db, serial, [1]))
        for serial in ("08FB04A5", "0A22C07F")
    ]
    answer = format_serial_answers(results, "Which device has serial number 08FB04A5? 0A22C07F?")

    assert "Serial 08FB04A5:" in answer and "Found device" in answer
    assert "Serial 0A22C07F:" in answer
    assert "without an authoritative floor assignment" in answer
    assert "Hidden unmapped" not in answer
    class BrokenSession:
        def query(self, *_args, **_kwargs):
            raise OperationalError("SELECT ...", {}, RuntimeError("offline"))

    with pytest.raises(OperationalError):
        lookup_serial(BrokenSession(), "0968591D", [1])


def test_maintenance_report_includes_driver_processor_without_relationship_error(
    monkeypatch,
):
    class ReportQuery:
        def __init__(self, model):
            self.model = model

        def options(self, *_args):
            return self

        def all(self):
            if self.model is SensorAndModule:
                return []
            if self.model is Driver:
                return [
                    SimpleNamespace(
                        id=1,
                        area_id=None,
                        device_name="Driver with processor",
                        alert_status="ok",
                        error_code=None,
                        description=None,
                        reported_time=None,
                        processor=SimpleNamespace(ipv4="192.0.2.10"),
                    )
                ]
            raise AssertionError(f"Unexpected maintenance report model: {self.model}")

    class ReportSession:
        def query(self, model):
            return ReportQuery(model)

    async def no_model_summary(*_args):
        return {"status": "unavailable", "explanation": None}

    monkeypatch.setattr(maintenance_report, "explain_evidence", no_model_summary)
    result = asyncio.run(
        maintenance_report.generate_maintenance_report(
            ReportSession(),
            ["drivers"],
            SimpleNamespace(role="Superadmin"),
        )
    )

    assert result["status"] == "success"
    assert "Driver with processor" in result["csv"]
    assert "192.0.2.10" in result["csv"]


def test_no_match_is_distinct_and_answer_does_not_claim_zero(serial_db, monkeypatch):
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    _patch_live_controller(monkeypatch, {1: []})
    result = lookup_serial(serial_db, "0968591D", [1])

    assert result.matches == []
    assert format_serial_answer("0968591D", result) == (
        "I couldn't find a matching device in your accessible data.\n"
        "Controller status: Main processor (processor 1): complete (0 devices checked)."
    )


def test_serial_answers_show_only_question_relevant_fields():
    result = SerialLookupResult(
        matches=[
            {
                "source": "Live Lutron controller",
                "controller": "Fixture controller",
                "serial": "0968591D",
                "name": "Wall sensor",
                "type": "Sensor",
                "model": "LRF2",
                "floor_names": ["North"],
                "area_name": "Lobby",
                "status": "Available",
                "last_observation": "2026-11-04T08:00:00+00:00",
            }
        ],
        has_more=False,
    )

    location_answer = format_serial_answer(
        "0968591D",
        result,
        "Where is device 0968591D?",
    )
    status_answer = format_serial_answer(
        "0968591D",
        result,
        "What is the status of serial number 0968591D?",
    )
    identity_answer = format_serial_answer(
        "0968591D",
        result,
        "Which device has serial number 0968591D?",
    )

    assert "Floor: North" in location_answer
    assert "Area: Lobby" in location_answer
    assert "Status:" not in location_answer
    assert "Status: Available" in status_answer
    assert "Last observation:" in status_answer
    assert "Floor:" not in status_answer
    assert "Type: Sensor (model LRF2)" in identity_answer
    assert "Location: North / Lobby" in identity_answer
    assert "Status:" not in identity_answer
    assert "Processor: Fixture controller" in identity_answer
    assert "Controller status:" not in identity_answer


def test_identity_answer_only_shows_device_type_location_and_processor():
    result = SerialLookupResult(
        matches=[
            {
                "serial": "09A053F5",
                "name": "WirelessOnlyQSM",
                "type": "Device",
                "model": "QSM5-XW-C",
                "floor_names": ["ground Floor"],
                "area_name": "CENTRAL PASSAGE",
                "controller": "AthenaProcessor (processor 8)",
                "status": "Available",
                "last_observation": "not available",
            }
        ],
        controller_statuses=[
            {
                "controller": "AthenaProcessor (processor 8)",
                "status": "complete",
                "devices_checked": 300,
            }
        ],
        unmapped_match=True,
    )

    answer = format_serial_answer(
        "09A053F5",
        result,
        "Which device has serial 09A053F5?",
    )

    assert "Type: Device (model QSM5-XW-C)" in answer
    assert "Location: ground Floor / CENTRAL PASSAGE" in answer
    assert "Processor: AthenaProcessor (processor 8)" in answer
    assert "Status:" not in answer
    assert "Controller status:" not in answer
    assert "authoritative floor assignment" not in answer


def test_unmapped_live_match_is_described_without_device_details(
    serial_db, monkeypatch
):
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    _patch_live_controller(
        monkeypatch,
        {
            1: [
                {
                    "href": "/device/device-unmapped",
                    "serial": "0968591D",
                    "area_href": "/area/13",
                    "name": "Must not be exposed",
                }
            ]
        },
    )

    result = lookup_serial(serial_db, "0968591D", [1])

    assert result.matches == []
    assert result.unmapped_match
    answer = format_serial_answer("0968591D", result)
    assert "authoritative floor assignment" in answer
    assert "Must not be exposed" not in answer


def test_injection_like_serial_is_bound_as_a_value(serial_db):
    _insert_sensor(serial_db, serial="0968591D", area_id=11)

    result = lookup_serial(serial_db, "0968591D' OR 1=1 --", [1])

    assert result.matches == []


def test_injection_like_question_is_rejected_before_lookup():
    parsed = parse_serial_question(
        "Which device has serial number 0968591D' OR 1=1 --"
    )

    assert parsed is not None
    assert parsed.recognized
    assert parsed.serial is None


def _client_for_chat(monkeypatch, db):
    monkeypatch.setattr(
        intelligence_routes,
        "enforce_mutation_rate_limit",
        lambda _request: None,
    )
    monkeypatch.setattr(
        intelligence_routes,
        "resolve_chat_floor_id",
        lambda *_args: None,
    )
    monkeypatch.setattr(
        intelligence_routes,
        "visible_floors",
        lambda *_args: [{"id": 1, "name": "North"}],
    )
    app = FastAPI()
    app.include_router(router, prefix="/intelligence")
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(
        id=42,
        role="Operator",
    )
    app.dependency_overrides[get_intelligence_db] = lambda: db
    return TestClient(app)


def test_chat_serial_route_uses_authorized_scope_without_overview(
    serial_db, monkeypatch
):
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    _patch_live_controller(
        monkeypatch,
        {
            1: [
                {
                    "href": "/device/device-1",
                    "serial": "0968591D",
                    "name": "Wall sensor",
                }
            ]
        },
    )
    monkeypatch.setattr(
        intelligence_routes,
        "build_overview",
        lambda *_args: pytest.fail("serial lookup must not build the broad overview"),
    )

    response = _client_for_chat(monkeypatch, serial_db).post(
        "/intelligence/chat",
        json={"question": "Which device has serial number 0968591D?"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["intent"] == "device_serial_lookup"
    assert body["scope"]["floors"] == [{"id": 1, "name": "North"}]
    assert "0968591D" in body["answer"]
    assert "Wall sensor" in body["answer"]
    assert "Location: North / Lobby" in body["answer"]
    assert "Processor: Main processor (processor 1)" in body["answer"]
    assert "Restricted" not in body["answer"]
    assert len(body["evidence"]) == 1
    assert body["evidence"][0]["device"] == "Wall sensor"
    assert body["evidence"][0]["floors"] == ["North"]
    assert body["evidence"][0]["area"] == "Lobby"


@pytest.mark.parametrize(
    ("question", "expected_answer"),
    [
        (
            "Look up serial number ABC-12345.",
            "I couldn't find a matching device in your accessible data.",
        ),
        (
            "Which device has serial ABC-12345?",
            "I couldn't find a matching device in your accessible data.",
        ),
        (
            "Where is device with serial 09C7A3F6?",
            "Floor: North\nArea: Lobby",
        ),
        (
            "What is the status of serial number 09C7A3F6?",
            "Status: Unavailable",
        ),
        (
            "Show details for serial 09C7A3F6?",
            "Device: Wall sensor",
        ),
    ],
)
def test_serial_question_variants_return_requested_information(
    serial_db,
    monkeypatch,
    question,
    expected_answer,
):
    async def lookup(_db, serial, floor_ids, _request):
        assert floor_ids == [1]
        if serial == "ABC-12345":
            return SerialLookupResult(
                matches=[],
                controller_statuses=[
                    {
                        "controller": "Main processor",
                        "status": "complete",
                        "devices_checked": 1,
                    }
                ],
            )
        return SerialLookupResult(
            matches=[
                {
                    "serial": serial,
                    "controller": "Main processor",
                    "name": "Wall sensor",
                    "type": "Sensor",
                    "model": "LRF2",
                    "floor_names": ["North"],
                    "area_name": "Lobby",
                    "status": "Unavailable",
                    "last_observation": "2026-11-17T10:00:00",
                }
            ],
        )

    monkeypatch.setattr(intelligence_routes, "lookup_serial_for_request", lookup)
    monkeypatch.setattr(
        intelligence_routes, "_record_intelligence_interaction", lambda *_args: None
    )
    response = _client_for_chat(monkeypatch, serial_db).post(
        "/intelligence/chat",
        json={"question": question},
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert expected_answer in body["answer"]
    if "status of serial" in question.casefold():
        assert body["evidence"][0]["status"] == "Unavailable"


def test_chat_serial_route_accepts_repeated_serial_question_prefix(
    serial_db, monkeypatch
):
    async def lookup(_db, serial, floor_ids, _request):
        assert serial == "08FEAB87"
        assert floor_ids == [1]
        return SerialLookupResult(
            matches=[
                {
                    "serial": serial,
                    "device_name": "Private device details",
                    "floor_names": ["North"],
                    "area_name": "Washroom",
                }
            ]
        )

    monkeypatch.setattr(intelligence_routes, "lookup_serial_for_request", lookup)
    response = _client_for_chat(monkeypatch, serial_db).post(
        "/intelligence/chat",
        json={
            "question": (
                "where is the serial number is where is the serial number is "
                "08FEAB87 located ?"
            )
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert body["answer"] == "Floor: North\nArea: Washroom"
    assert body["evidence"] == [{"floor": "North", "area": "Washroom"}]
    assert "08FEAB87" not in body["answer"]
    assert "Private device details" not in body["answer"]


def test_chat_serial_route_returns_authorized_recorded_location_when_live_scan_fails(
    serial_db, monkeypatch
):
    async def lookup_fallback(_db, _serial, floor_ids, _request):
        assert floor_ids == [1]
        return SerialLookupResult(
            matches=[
                {
                    "serial": "0968591D",
                    "device_name": "Wall sensor",
                    "floor_names": ["North"],
                    "area_name": "Lobby",
                }
            ],
            complete=False,
            fallback_used=True,
        )

    monkeypatch.setattr(
        intelligence_routes,
        "lookup_serial_for_request",
        lookup_fallback,
    )
    response = _client_for_chat(monkeypatch, serial_db).post(
        "/intelligence/chat",
        json={"question": "Where is serial number 0968591D?"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["answer"] == (
        "Last recorded floor: North\n"
        "Last recorded area: Lobby\n"
        "This is last-recorded database information, not a live-verified location."
    )
    assert body["evidence"] == [
        {
            "floor": "North",
            "area": "Lobby",
            "source": "last_recorded_authorized_device_data",
        }
    ]
    assert "0968591D" not in body["answer"]
    assert "Wall sensor" not in body["answer"]


def test_chat_serial_route_uses_saved_match_after_complete_live_miss(
    serial_db,
    monkeypatch,
):
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    _insert_sensor(
        serial_db,
        serial="9C7A3F6",
        area_id=11,
        name="Stored downlight",
        status="Unavailable",
    )
    _patch_live_controller(monkeypatch, {1: []})
    monkeypatch.setattr(
        intelligence_routes, "_record_intelligence_interaction", lambda *_args: None
    )

    response = _client_for_chat(monkeypatch, serial_db).post(
        "/intelligence/chat",
        json={"question": "Which device has serial 09C7A3F6?"},
    )

    assert response.status_code == 200
    body = response.json()
    assert "complete live controller scan did not report this serial" in body[
        "answer"
    ].lower()
    assert "Stored downlight" in body["answer"]
    assert "Type: Sensor" in body["answer"]
    assert "Location: North / Lobby" in body["answer"]
    assert "Processor: Main processor" in body["answer"]
    assert "not a live-verified device response" in body["answer"]
    assert body["evidence"][0]["status"] == "Unavailable"


def test_chat_live_status_scans_only_authorized_floors(serial_db, monkeypatch):
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    _insert_processor(serial_db, serial="controller-2", floor_id=2)
    _patch_live_controller(
        monkeypatch,
        {
            1: [
                {
                    "href": "/device/sensor-1",
                    "serial": "08FB04A5",
                    "name": "North sensor",
                    "model": "LRF2",
                    "status": "Unavailable",
                }
            ],
            2: [
                {
                    "href": "/device/sensor-2",
                    "serial": "0A22C07F",
                    "name": "Restricted sensor",
                    "model": "LRF2",
                    "status": "Available",
                }
            ],
        },
    )
    monkeypatch.setattr(
        intelligence_routes,
        "build_overview",
        lambda *_args: pytest.fail("live status must not use stored overview data"),
    )

    response = _client_for_chat(monkeypatch, serial_db).post(
        "/intelligence/chat",
        json={"question": "Which devices are offline?"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["intent"] == "live_device_status"
    assert body["scope"]["floors"] == [{"id": 1, "name": "North"}]
    assert "North sensor" in body["answer"]
    assert "Unavailable" in body["answer"]
    assert "Restricted sensor" not in body["answer"]
    assert all(
        item["controller"] == "Main processor (processor 1)"
        for item in body["evidence"]
    )
    assert body["evidence"][0]["captured_at"] == body["captured_at"]


def test_chat_live_status_incomplete_scan_does_not_use_database_status(
    serial_db,
    monkeypatch,
):
    _insert_sensor(
        serial_db,
        serial="0968591D",
        area_id=11,
        name="Stored sensor",
        status="Available",
    )
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    _patch_live_controller(
        monkeypatch,
        {1: []},
        fail_availability={1},
    )

    response = _client_for_chat(monkeypatch, serial_db).post(
        "/intelligence/chat",
        json={"question": "Show live status of devices and sensors"},
    )

    assert response.status_code == 200
    answer = response.json()["answer"]
    assert "live scan was incomplete" in answer.lower()
    assert "Stored sensor" not in answer
    assert "Available" not in answer
    assert "not assumed online or offline" in answer


def test_chat_serial_route_reports_database_failure_as_unavailable(
    serial_db, monkeypatch
):
    client = _client_for_chat(monkeypatch, serial_db)

    async def fail_lookup(*_args):
        raise OperationalError("SELECT ...", {}, RuntimeError("offline"))

    monkeypatch.setattr(
        intelligence_routes,
        "lookup_serial_for_request",
        fail_lookup,
    )
    response = client.post(
        "/intelligence/chat",
        json={"question": "Which device has serial number 0968591D?"},
    )

    assert response.status_code == 503
    assert response.json()["detail"] == "Serial lookup is currently unavailable."


def test_database_connection_setup_failure_is_reported_as_unavailable(monkeypatch):
    class BrokenSession:
        closed = False

        def execute(self, *_args, **_kwargs):
            raise OperationalError("SET TRANSACTION READ ONLY", {}, RuntimeError("offline"))

        def close(self):
            self.closed = True

    session = BrokenSession()
    monkeypatch.setenv(
        "INTELLIGENCE_DATABASE_URL",
        "postgresql://lumyn_intelligence_ro:local@127.0.0.1/lutron",
    )
    monkeypatch.setattr(
        intelligence_database,
        "_session_factory",
        lambda *_args: lambda: session,
    )

    with pytest.raises(HTTPException) as error:
        next(get_intelligence_db())

    assert error.value.status_code == 503
    assert error.value.detail == "Intelligence read-only database is unavailable."
    assert session.closed


@pytest.mark.parametrize(
    ("question", "expected_kind", "expected_category"),
    [
        ("How many keypads are on the 2nd floor?", "count", "keypad"),
        ("Which sensors are stale on the 1st Floor?", "stale", "sensors"),
        ("Show devices with reported faults.", "faults", None),
        ("Which drivers have errors?", "faults", "drivers"),
        ("Show AWN RF devices by floor.", "list", "awn_rf"),
        ("Show AWN OCC devices on the 1st Floor.", "list", "awn_occ"),
        ("Which areas have no occupancy observation?", "occupancy_missing", None),
        ("Summarize maintenance issues on the 1st Floor.", "summary", None),
        ("What maintenance is due?", "schedule_due", None),
        ("Show the upcoming PPM schedule.", "schedule_due", None),
    ],
)
def test_maintenance_question_intents(question, expected_kind, expected_category):
    assert maintenance_question_kind(question) == {
        "kind": expected_kind,
        "category": expected_category,
    }


def test_generic_intelligence_sensor_count_is_not_overridden():
    assert maintenance_question_kind("How many sensors are available?") is None


def test_keypad_count_uses_report_classifier_and_selected_floor(serial_db):
    _insert_sensor(
        serial_db,
        serial="A1",
        area_id=11,
        name="North keypad",
        model="PNT-KEYPAD",
    )
    _insert_sensor(
        serial_db,
        serial="A2",
        area_id=12,
        name="South keypad",
        model="PNT-KEYPAD",
    )
    _insert_sensor(
        serial_db,
        serial="A3",
        area_id=11,
        name="North sensor",
        model="LRF2-SENSOR",
    )

    result = answer_maintenance_question(
        serial_db,
        SimpleNamespace(role="Operator"),
        "How many keypads are on the 2nd floor?",
        [{"id": 2, "name": "South"}],
        2,
    )

    assert result is not None
    assert result["answer"] == "1 keypad record(s) were found in South."
    assert result["records"][0]["name"] == "South keypad"
    assert result["scope"]["floors"] == [{"id": 2, "name": "South"}]


def test_null_model_is_in_maintenance_others_category(serial_db):
    _insert_sensor(
        serial_db,
        serial="OTHER",
        area_id=11,
        name="Unclassified model",
        model=None,
    )

    result = answer_maintenance_question(
        serial_db,
        SimpleNamespace(role="Admin"),
        "Show other devices.",
        [{"id": 1, "name": "North"}],
        1,
    )

    assert result is not None
    assert result["evidence"][0]["reported_count"] == 1
    assert result["records"][0]["name"] == "Unclassified model"


def test_maintenance_sql_classifier_preserves_report_category_priority(serial_db):
    _insert_sensor(
        serial_db,
        serial="OVERLAP-RF",
        area_id=11,
        name="RF takes precedence",
        model="AWN-RF-OCC",
    )
    _insert_sensor(
        serial_db,
        serial="OVERLAP-PN",
        area_id=11,
        name="Keypad takes precedence",
        model="PN-QS",
    )

    rf = answer_maintenance_question(
        serial_db,
        SimpleNamespace(role="Admin"),
        "Show AWN RF devices.",
        [{"id": 1, "name": "North"}],
        1,
    )
    awn_occ = answer_maintenance_question(
        serial_db,
        SimpleNamespace(role="Admin"),
        "Show AWN OCC devices.",
        [{"id": 1, "name": "North"}],
        1,
    )
    keypads = answer_maintenance_question(
        serial_db,
        SimpleNamespace(role="Admin"),
        "Show keypads.",
        [{"id": 1, "name": "North"}],
        1,
    )
    devices = answer_maintenance_question(
        serial_db,
        SimpleNamespace(role="Admin"),
        "Show maintenance devices.",
        [{"id": 1, "name": "North"}],
        1,
    )

    assert [record["name"] for record in rf["records"]] == ["RF takes precedence"]
    assert awn_occ["records"] == []
    assert [record["name"] for record in keypads["records"]] == [
        "Keypad takes precedence"
    ]
    assert devices["records"] == []


def test_stale_sensor_uses_maintenance_report_24_hour_threshold_and_keeps_unknown(
    serial_db,
):
    now = datetime.now(timezone.utc)
    _insert_sensor(
        serial_db,
        serial="OLD",
        area_id=11,
        name="Old sensor",
        reported_time=now - timedelta(hours=25),
    )
    _insert_sensor(
        serial_db,
        serial="FRESH",
        area_id=11,
        name="Fresh sensor",
        reported_time=now - timedelta(hours=1),
    )
    _insert_sensor(serial_db, serial="NO-OBS", area_id=11, name="No observation")

    result = answer_maintenance_question(
        serial_db,
        SimpleNamespace(role="Operator"),
        "Which sensors are stale?",
        [{"id": 1, "name": "North"}],
        1,
    )

    assert result is not None
    assert "1 sensors record(s) have stale observations" in result["answer"]
    assert [record["name"] for record in result["records"]] == ["Old sensor"]
    assert result["records"][0]["telemetry"] == "stale"
    assert "24-hour threshold" in result["answer"]


def test_stale_driver_category_includes_both_report_driver_sources(serial_db):
    old = datetime.now(timezone.utc) - timedelta(hours=25)
    _insert_sensor(
        serial_db,
        serial="DALI",
        area_id=11,
        name="DALI module",
        model="DALI-BALLAST",
        reported_time=old,
    )
    _insert_driver(
        serial_db,
        area_id=11,
        name="Standalone driver",
        reported_time=old,
    )

    result = answer_maintenance_question(
        serial_db,
        SimpleNamespace(role="Admin"),
        "Which drivers are stale?",
        [{"id": 1, "name": "North"}],
        1,
    )

    assert result is not None
    assert result["evidence"][0]["reported_count"] == 2
    assert {record["name"] for record in result["records"]} == {
        "DALI module",
        "Standalone driver",
    }


def test_fault_questions_use_verified_sensor_fault_and_driver_error_fields(serial_db):
    _insert_sensor(
        serial_db,
        serial="FAULT-1",
        area_id=11,
        name="Faulted module",
        model="QS-MODULE",
    )
    serial_db.execute(
        text("UPDATE sensors_and_modules SET alert_status='not_ok' WHERE device_name='Faulted module'")
    )
    serial_db.commit()
    _insert_driver(
        serial_db,
        area_id=11,
        name="Error driver",
        alert_status="ok",
        error_code="E2",
        description="Reported ballast error",
    )

    all_faults = answer_maintenance_question(
        serial_db,
        SimpleNamespace(role="Admin"),
        "Show devices with reported faults.",
        [{"id": 1, "name": "North"}],
        1,
    )
    driver_faults = answer_maintenance_question(
        serial_db,
        SimpleNamespace(role="Admin"),
        "Which drivers have errors?",
        [{"id": 1, "name": "North"}],
        1,
    )

    assert all_faults is not None
    assert all_faults["evidence"][0]["reported_count"] == 2
    assert {record["name"] for record in all_faults["records"]} == {
        "Faulted module",
        "Error driver",
    }
    assert driver_faults is not None
    assert driver_faults["evidence"][0]["reported_count"] == 1
    assert [record["name"] for record in driver_faults["records"]] == ["Error driver"]
    assert driver_faults["records"][0]["fault"] == "E2"


def test_driver_missing_status_is_reported_as_unknown(serial_db):
    _insert_driver(serial_db, area_id=11, name="Unknown state", alert_status=None)
    _insert_driver(serial_db, area_id=11, name="Explicit unknown", alert_status="unknown")

    result = answer_maintenance_question(
        serial_db,
        SimpleNamespace(role="Admin"),
        "Show maintenance drivers.",
        [{"id": 1, "name": "North"}],
        1,
    )

    assert result is not None
    assert [record["status"] for record in result["records"]] == ["Unknown", "Unknown"]


@pytest.mark.parametrize(
    ("model", "question", "expected_name", "expected_category"),
    [
        ("AWN-RF-01", "Show AWN RF devices by floor.", "AWN RF unit", "awn_rf"),
        ("AWN-OCC-01", "Show AWN OCC devices by floor.", "AWN OCC unit", "awn_occ"),
    ],
)
def test_awn_categories_use_maintenance_report_model_mapping(
    serial_db,
    model,
    question,
    expected_name,
    expected_category,
):
    _insert_sensor(
        serial_db,
        serial="AWN",
        area_id=11,
        name=expected_name,
        model=model,
    )

    result = answer_maintenance_question(
        serial_db,
        SimpleNamespace(role="Admin"),
        question,
        [{"id": 1, "name": "North"}],
        1,
    )

    assert result is not None
    assert len(result["records"]) == 1
    assert result["records"][0]["name"] == expected_name
    assert result["records"][0]["category"] == expected_category


def test_occupancy_missing_uses_existing_intelligence_source_without_unoccupied_claim(
    serial_db, monkeypatch
):
    monkeypatch.setattr(
        maintenance_queries,
        "build_overview",
        lambda *_args: {
            "captured_at": "2026-11-04T10:00:00+00:00",
            "scope": {"floors": [{"id": 1, "name": "North"}]},
            "occupancy": {
                "source": "area_occupancy_stats",
                "freshness_seconds": 1800,
                "areas": [
                    {
                        "area_name": "No samples",
                        "floor_name": "North",
                        "status": "no_reading",
                        "observed_at": None,
                    },
                    {
                        "area_name": "Stale sample",
                        "floor_name": "North",
                        "status": "stale",
                        "observed_at": "2026-11-03T00:00:00+00:00",
                    },
                ],
            },
        },
    )

    result = answer_maintenance_question(
        serial_db,
        SimpleNamespace(role="Admin"),
        "Which areas have no occupancy observation?",
        [{"id": 1, "name": "North"}],
        None,
    )

    assert result is not None
    assert result["records"] == [
        {
            "area": "No samples",
            "floor": "North",
            "status": "no observation",
            "observed_at": None,
        }
    ]
    assert "1 area(s) have no occupancy observation" in result["answer"]
    assert "unoccupied" not in result["answer"].lower()
    assert result["evidence"][0]["source"] == "area_occupancy_stats"


def test_maintenance_summary_includes_fault_stale_and_missing_observation_data(
    serial_db,
    monkeypatch,
):
    now = datetime.now(timezone.utc)
    _insert_sensor(
        serial_db,
        serial="OLD",
        area_id=11,
        name="Old sensor",
        model="LRF2",
        reported_time=now - timedelta(hours=25),
    )
    _insert_driver(
        serial_db,
        area_id=11,
        name="Fault driver",
        alert_status="not_ok",
        error_code="E2",
    )
    monkeypatch.setattr(
        maintenance_queries,
        "build_overview",
        lambda *_args: {
            "captured_at": "2026-11-04T10:00:00+00:00",
            "scope": {"floors": [{"id": 1, "name": "North"}]},
            "occupancy": {
                "source": "area_occupancy_stats",
                "areas": [
                    {
                        "area_name": "No occupancy",
                        "floor_name": "North",
                        "status": "no_reading",
                        "observed_at": None,
                    }
                ],
            },
        },
    )

    result = answer_maintenance_question(
        serial_db,
        SimpleNamespace(role="Admin"),
        "Summarize maintenance issues on the North floor.",
        [{"id": 1, "name": "North"}],
        1,
    )

    assert result is not None
    assert "1 device record(s) have reported faults" in result["answer"]
    assert "1 have observations older than 24 hours" in result["answer"]
    assert "1 areas have no occupancy observation" in result["answer"]
    assert result["evidence"][0]["summary"] == {
        "reported_faults": 1,
        "stale_observations": 1,
        "areas_without_occupancy_observation": 1,
    }


def test_category_empty_and_result_limit_are_reported_truthfully(serial_db, monkeypatch):
    empty = answer_maintenance_question(
        serial_db,
        SimpleNamespace(role="Admin"),
        "Show AWN RF devices.",
        [{"id": 1, "name": "North"}],
        1,
    )
    assert empty is not None
    assert empty["evidence"][0]["reported_count"] == 0
    assert empty["records"] == []

    monkeypatch.setattr(
        maintenance_queries,
        "MAX_MAINTENANCE_ROWS",
        1,
    )
    _insert_sensor(serial_db, serial="A1", area_id=11, name="Keypad 1", model="PN-1")
    _insert_sensor(serial_db, serial="A2", area_id=11, name="Keypad 2", model="PN-2")
    result = answer_maintenance_question(
        serial_db,
        SimpleNamespace(role="Admin"),
        "Show keypads.",
        [{"id": 1, "name": "North"}],
        1,
    )

    assert result is not None
    assert result["evidence"][0]["reported_count"] == 2
    assert result["evidence"][0]["truncated"] is True
    assert "limited to the first 1" in result["answer"]
    assert len(result["records"]) == 1
    count_result = answer_maintenance_question(
        serial_db,
        SimpleNamespace(role="Admin"),
        "How many keypads are in North?",
        [{"id": 1, "name": "North"}],
        1,
    )
    assert count_result is not None
    assert count_result["evidence"][0]["reported_count"] == 2
    assert "2 keypad record(s)" in count_result["answer"]
    assert "limited to the first 1" in count_result["answer"]


def test_intelligence_chat_routes_maintenance_questions_through_scoped_query(
    serial_db,
    monkeypatch,
):
    _insert_sensor(
        serial_db,
        serial="A1",
        area_id=12,
        name="South keypad",
        model="PNT-KEYPAD",
    )
    monkeypatch.setattr(
        intelligence_routes,
        "build_overview",
        lambda *_args: pytest.fail("maintenance query must not load a broad overview"),
    )
    client = _client_for_chat(monkeypatch, serial_db)
    monkeypatch.setattr(
        intelligence_routes,
        "resolve_chat_floor_id",
        lambda *_args: 2,
    )
    monkeypatch.setattr(
        intelligence_routes,
        "visible_floors",
        lambda *_args: [
            {"id": 1, "name": "North"},
            {"id": 2, "name": "South"},
        ],
    )

    response = client.post(
        "/intelligence/chat",
        json={"question": "How many keypads are on the South floor?"},
    )

    assert response.status_code == 200
    assert response.json()["intent"] == "maintenance_count"
    assert response.json()["scope"]["floors"] == [{"id": 2, "name": "South"}]
    assert response.json()["answer"] == "1 keypad record(s) were found in South."


def test_intelligence_chat_maintenance_database_failure_is_not_empty_results(
    serial_db,
    monkeypatch,
):
    client = _client_for_chat(monkeypatch, serial_db)

    def fail_query(*_args, **_kwargs):
        raise OperationalError("SELECT ...", {}, RuntimeError("offline"))

    monkeypatch.setattr(
        intelligence_routes,
        "answer_maintenance_question",
        fail_query,
    )
    response = client.post(
        "/intelligence/chat",
        json={"question": "How many keypads are available?"},
    )

    assert response.status_code == 503
    assert response.json()["detail"] == "Maintenance lookup is currently unavailable."


def _client_for_settings(monkeypatch, db):
    monkeypatch.setattr(
        settings_routes,
        "visible_floors",
        lambda _db, _user, floor_id=None: (
            [{"id": floor_id, "name": "North"}]
            if floor_id is not None
            else [{"id": 1, "name": "North"}]
        ),
    )
    app = FastAPI()
    app.include_router(settings_router, prefix="/settings")
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(
        id=42,
        role="Operator",
    )
    app.dependency_overrides[get_intelligence_db] = lambda: db
    return TestClient(app)


def test_maintenance_serial_api_uses_authenticated_scoped_read_only_lookup(
    serial_db, monkeypatch
):
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    _patch_live_controller(
        monkeypatch,
        {
            1: [
                {
                    "href": "/device/device-1",
                    "serial": "0x968591d",
                    "name": "Wall sensor",
                }
            ]
        },
    )
    client = _client_for_settings(monkeypatch, serial_db)

    response = client.get(
        "/settings/maintenance/serial-lookup",
        params={"serial_number": "0968591D", "floor_id": 1},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "success"
    assert body["matches"][0]["serial"] == "0x968591d"
    assert body["scope"]["floors"] == [{"id": 1, "name": "North"}]


def test_maintenance_serial_api_returns_saved_match_after_complete_live_miss(
    serial_db,
    monkeypatch,
):
    _insert_processor(serial_db, serial="controller-1", floor_id=1)
    _insert_sensor(
        serial_db,
        serial="9C7A3F6",
        area_id=11,
        name="Stored downlight",
        status="Unavailable",
    )
    _patch_live_controller(monkeypatch, {1: []})

    response = _client_for_settings(monkeypatch, serial_db).get(
        "/settings/maintenance/serial-lookup",
        params={"serial_number": "09C7A3F6", "floor_id": 1},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["complete"] is True
    assert body["matches"][0]["serial"] == "9C7A3F6"
    assert body["matches"][0]["status"] == "Unavailable"
    assert "not a live-verified device response" in body["answer"]


def test_maintenance_serial_api_rejects_malformed_identifier(serial_db, monkeypatch):
    response = _client_for_settings(monkeypatch, serial_db).get(
        "/settings/maintenance/serial-lookup",
        params={"serial_number": "0968591D' OR 1=1 --"},
    )

    assert response.status_code == 422
    assert "unsupported characters" in response.json()["detail"]


def test_maintenance_serial_api_surfaces_query_failure(serial_db, monkeypatch):
    client = _client_for_settings(monkeypatch, serial_db)

    async def fail_lookup(*_args):
        raise OperationalError("SELECT ...", {}, RuntimeError("offline"))

    monkeypatch.setattr(
        settings_routes,
        "lookup_serial_for_request",
        fail_lookup,
    )
    response = client.get(
        "/settings/maintenance/serial-lookup",
        params={"serial_number": "0968591D"},
    )

    assert response.status_code == 503
    assert response.json()["detail"] == "Serial lookup is currently unavailable."


def test_maintenance_serial_api_does_not_query_unauthorized_floor(
    serial_db,
    monkeypatch,
):
    client = _client_for_settings(monkeypatch, serial_db)

    def deny_floor(_db, _user, floor_id=None):
        from fastapi import HTTPException

        assert floor_id == 2
        raise HTTPException(status_code=403, detail="Floor access denied.")

    monkeypatch.setattr(settings_routes, "visible_floors", deny_floor)
    monkeypatch.setattr(
        settings_routes,
        "lookup_serial_for_request",
        lambda *_args: pytest.fail("unauthorized floor must not be queried"),
    )
    response = client.get(
        "/settings/maintenance/serial-lookup",
        params={"serial_number": "0968591D", "floor_id": 2},
    )

    assert response.status_code == 403
    assert response.json()["detail"] == "Floor access denied."
