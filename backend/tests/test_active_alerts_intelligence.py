from datetime import datetime
from types import SimpleNamespace

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.crud.active_alerts as active_alerts
import app.api.routes.alert as alert_routes
import app.api.routes.intelligence as intelligence_routes
import app.intelligence.service as intelligence_service
from app.api.routes.intelligence import router as intelligence_router
from app.dependencies.auth import get_current_user
from app.database.session import get_db
from app.intelligence.database import get_intelligence_db
from app.models.alert_type_display_settings import AlertTypeDisplaySetting
from app.models.alert_workflow import AlertAcknowledgement, AlertUserAction
from app.models.area import Area
from app.models.drivers import Driver
from app.models.floor_proc_mapping import FloorProcMapping
from app.models.processor import Processor
from app.models.sensors_and_modules import SensorAndModule
from app.utils.alert_identity import alert_reference
from fastapi import FastAPI
from fastapi.testclient import TestClient


def test_active_alerts_use_canonical_types_floor_scope_and_workflow(monkeypatch):
    class TestPathResolver:
        def __init__(self, db):
            self.db = db

        def get_area(self, area_id):
            return self.db.query(Area).filter(Area.id == area_id).first()

        def get_area_by_code(self, area_code, processor_id=None):
            return (
                self.db.query(Area)
                .filter(Area.code == str(area_code), Area.processor_id == processor_id)
                .first()
            )

        def resolve(self, area, _stored_path=None, area_code=None):
            return area.name if area is not None else None

    monkeypatch.setattr(active_alerts, "AreaPathResolver", TestPathResolver)
    monkeypatch.setattr(active_alerts, "heal_unmapped_active_device_areas", lambda _db: 0)
    monkeypatch.setattr(active_alerts, "heal_active_driver_alerts_for_read", lambda _db: 0)
    monkeypatch.setattr(
        active_alerts,
        "partition_active_device_alert_duplicates",
        lambda rows, _keys: (list(rows), []),
    )
    monkeypatch.setattr(
        active_alerts,
        "partition_active_driver_alert_duplicates",
        lambda rows, _keys: (list(rows), []),
    )

    engine = create_engine("sqlite:///:memory:")
    models = (
        AlertTypeDisplaySetting,
        Processor,
        FloorProcMapping,
        Area,
        SensorAndModule,
        Driver,
        AlertAcknowledgement,
        AlertUserAction,
    )
    for model in models:
        model.__table__.create(engine)
    db = sessionmaker(bind=engine)()
    now = datetime(2026, 11, 6, 10, 0)
    processor = Processor(
        id=1,
        system="North Processor",
        ping_status="not_ok",
        display=True,
        reported_time=now,
        created_at=now,
    )
    area = Area(
        id=1,
        code="101",
        name="Conference Room",
        processor_id=1,
        floor_id=7,
        is_leaf=True,
    )
    device = SensorAndModule(
        id=10,
        processor_id=1,
        device_code=10,
        device_name="Occupancy Sensor",
        device_type="AthenaWirelessNode",
        serial_number="SN-10",
        area_id=1,
        alert_status="not_ok",
        display=True,
        reported_time=now,
        created_at=now,
    )
    ballast = Driver(
        id=20,
        processor_id=1,
        area_id=1,
        device_name="North Ballast",
        error_code="E2",
        description="Ballast failure",
        alert_status="not_ok",
        display=True,
        reported_time=now,
        created_at=now,
    )
    lamp = Driver(
        id=21,
        processor_id=1,
        area_id=1,
        device_name="North Lamp",
        error_code="FC",
        description="Lamp failure",
        alert_status="not_ok",
        display=True,
        reported_time=now,
        created_at=now,
    )
    db.add_all(
        [
            processor,
            FloorProcMapping(id=1, processor_id=1, floor_id=7),
            area,
            device,
            ballast,
            lamp,
            AlertTypeDisplaySetting(alert_type="Lamp Failure", display=False),
            AlertAcknowledgement(
                alert_ref=alert_reference("driver", ballast.id, now),
                acknowledged_at=now,
            ),
            AlertUserAction(
                alert_ref=alert_reference("device", device.id, now),
                user_id=5,
                action="hide",
            ),
        ]
    )
    db.commit()
    current_user = SimpleNamespace(
        id=5,
        role="Operator",
        user_permissions=[SimpleNamespace(floor_id=7)],
    )

    records = active_alerts.get_active_alerts_for_user(
        db, current_user, include_workflow=True
    )
    by_type = {record["alert_type"]: record for record in records}

    assert set(by_type) == {
        "Processor Not Responding",
        "Device Not Responding",
        "Ballast Failure",
    }
    assert by_type["Processor Not Responding"]["severity"] == "Critical"
    assert by_type["Device Not Responding"]["severity"] == "High"
    assert by_type["Ballast Failure"]["severity"] == "Low"
    assert by_type["Device Not Responding"]["hidden_for_current_user"] is True
    assert by_type["Ballast Failure"]["acknowledged"] is True
    assert by_type["Ballast Failure"]["location"] == "Conference Room"
    assert active_alerts.get_active_alerts_for_user(
        db,
        current_user,
        types=["Ballast Failure"],
        floor_ids=[7],
    )[0]["alert_type"] == "Ballast Failure"
    assert active_alerts.get_active_alerts_for_user(
        db,
        current_user,
        floor_ids=[8],
    ) == []
    monkeypatch.setattr(
        alert_routes,
        "require_operator_permission_for_scope",
        lambda **_kwargs: None,
    )
    legacy_response = alert_routes.get_active_alerts(
        types=None,
        db=db,
        current_user=current_user,
    )
    assert legacy_response["status"] == "success"
    assert legacy_response["count"] == 3
    assert len(legacy_response["alerts"]) == 3
    lamp_setting = (
        db.query(AlertTypeDisplaySetting)
        .filter(AlertTypeDisplaySetting.alert_type == "Lamp Failure")
        .first()
    )
    lamp_setting.display = True
    db.commit()
    lamp_alert = active_alerts.get_active_alerts_for_user(
        db,
        current_user,
        types=["Lamp Failure"],
    )
    assert len(lamp_alert) == 1
    assert lamp_alert[0]["alert_type"] == "Lamp Failure"
    assert lamp_alert[0]["source"] == "driver"

    db.close()
    engine.dispose()


def test_intelligence_chat_end_to_end_returns_canonical_typed_alert_records(monkeypatch):
    class TestPathResolver:
        def __init__(self, db):
            self.db = db

        def get_area(self, area_id):
            return self.db.query(Area).filter(Area.id == area_id).first()

        def get_area_by_code(self, area_code, processor_id=None):
            return (
                self.db.query(Area)
                .filter(Area.code == str(area_code), Area.processor_id == processor_id)
                .first()
            )

        def resolve(self, area, _stored_path=None, area_code=None):
            return area.name if area is not None else None

    monkeypatch.setattr(active_alerts, "AreaPathResolver", TestPathResolver)
    monkeypatch.setattr(active_alerts, "heal_unmapped_active_device_areas", lambda _db: 0)
    monkeypatch.setattr(active_alerts, "heal_active_driver_alerts_for_read", lambda _db: 0)
    monkeypatch.setattr(
        active_alerts,
        "partition_active_device_alert_duplicates",
        lambda rows, _keys: (list(rows), []),
    )
    monkeypatch.setattr(
        active_alerts,
        "partition_active_driver_alert_duplicates",
        lambda rows, _keys: (list(rows), []),
    )
    monkeypatch.setattr(
        intelligence_service,
        "visible_floors",
        lambda _db, _user, _floor_id=None: [{"id": 7, "name": "North"}],
    )
    monkeypatch.setattr(
        intelligence_service,
        "_month_to_date_energy",
        lambda *_args: {"source": "area_energy_stats", "data_available": False},
    )
    monkeypatch.setattr(
        intelligence_service,
        "_latest_per_area",
        lambda *_args: [],
    )
    monkeypatch.setattr(
        intelligence_service,
        "_latest_current_area_power",
        lambda *_args: {},
    )
    monkeypatch.setattr(
        intelligence_service,
        "_unassigned_area_summary",
        lambda *_args: {"visible": False},
    )
    monkeypatch.setattr(
        intelligence_service,
        "_schedule_overview",
        lambda *_args: {"source": "schedules", "records": []},
    )
    monkeypatch.setattr(
        intelligence_routes,
        "resolve_chat_floor_id",
        lambda _db, _user, _question, floor_id: floor_id,
    )

    async def no_explanation(*_args):
        return None

    monkeypatch.setattr(intelligence_routes, "explain_evidence", no_explanation)

    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    models = (
        AlertTypeDisplaySetting,
        Processor,
        FloorProcMapping,
        Area,
        SensorAndModule,
        Driver,
        AlertAcknowledgement,
        AlertUserAction,
    )
    for model in models:
        model.__table__.create(engine)
    db = sessionmaker(bind=engine)()
    now = datetime.now()
    db.add_all(
        [
            Processor(
                id=1,
                system="North Processor",
                ping_status="not_ok",
                display=True,
                reported_time=now,
                created_at=now,
            ),
            FloorProcMapping(id=1, processor_id=1, floor_id=7),
            Area(
                id=1,
                code="101",
                name="Conference Room",
                processor_id=1,
                floor_id=7,
                is_leaf=True,
            ),
            SensorAndModule(
                id=10,
                processor_id=1,
                device_code=10,
                device_name="Hidden Sensor",
                serial_number="SN-10",
                area_id=1,
                availability="Available",
                alert_status="not_ok",
                display=True,
                reported_time=now,
                created_at=now,
            ),
            SensorAndModule(
                id=11,
                processor_id=1,
                device_code=11,
                device_name="Visible Sensor",
                serial_number="SN-11",
                area_id=1,
                alert_status="not_ok",
                display=True,
                reported_time=now,
                created_at=now,
            ),
            SensorAndModule(
                id=12,
                processor_id=1,
                device_code=12,
                device_name="Unassigned Sensor",
                serial_number="SN-12",
                area_id=None,
                alert_status="not_ok",
                display=True,
                reported_time=now,
                created_at=now,
            ),
            Driver(
                id=20,
                processor_id=1,
                area_id=1,
                device_name="North Ballast",
                error_code="E2",
                description="Ballast failure",
                alert_status="not_ok",
                display=True,
                reported_time=now,
                created_at=now,
            ),
            AlertUserAction(
                alert_ref=alert_reference("device", 10, now),
                user_id=5,
                action="hide",
            ),
            AlertUserAction(
                alert_ref=alert_reference("device", 12, now),
                user_id=5,
                action="hide",
            ),
        ]
    )
    db.commit()
    current_user = SimpleNamespace(id=5, role="Superadmin", user_permissions=[])
    app = FastAPI()
    app.include_router(intelligence_router, prefix="/intelligence")
    app.include_router(alert_routes.router, prefix="/alert")
    app.dependency_overrides[get_current_user] = lambda: current_user
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_intelligence_db] = lambda: db

    monkeypatch.setattr(
        alert_routes,
        "require_operator_permission_for_scope",
        lambda **_kwargs: None,
    )
    client = TestClient(app)
    dashboard_response = client.get(
        "/alert/active_alerts",
        params={"types": "Device Not Responding"},
    )
    assert dashboard_response.status_code == 200, dashboard_response.text
    dashboard_alerts = dashboard_response.json()
    assert dashboard_alerts["count"] == 3

    response = client.post(
        "/intelligence/chat",
        json={"question": "How many device not responding alerts present?"},
    )

    assert response.status_code == 200, response.text
    result = response.json()
    assert result["intent"] == "alarms"
    assert "3 active alerts of type Device Not Responding" in result["answer"]
    assert result["report"]["filters"]["alert_type"] == "Device Not Responding"
    assert result["report"]["summary"]["active_alarms"] == dashboard_alerts["count"]
    assert len(result["report"]["records"]) == dashboard_alerts["count"]
    assert {
        record["device_name"] for record in result["report"]["records"]
    } == {"Hidden Sensor", "Visible Sensor", "Unassigned Sensor"}
    assert {
        record["device_name"]: record["hidden_for_current_user"]
        for record in result["report"]["records"]
    } == {
        "Hidden Sensor": True,
        "Visible Sensor": False,
        "Unassigned Sensor": True,
    }

    floor_response = client.post(
        "/intelligence/chat",
        json={
            "question": "How many device not responding alerts present?",
            "floor_id": 7,
        },
    )
    assert floor_response.status_code == 200, floor_response.text
    floor_report = floor_response.json()["report"]
    assert floor_report["summary"]["active_alarms"] == 2
    assert {
        record["device_name"] for record in floor_report["records"]
    } == {"Hidden Sensor", "Visible Sensor"}

    all_alerts_response = client.post(
        "/intelligence/chat",
        json={"question": "How many active alerts?"},
    )
    assert all_alerts_response.status_code == 200, all_alerts_response.text
    all_alerts = all_alerts_response.json()
    assert "5 active alerts are currently recorded" in all_alerts["answer"]
    assert all_alerts["report"]["summary"]["active_alarms"] == 5
    assert any(
        record["name"] == "Hidden Sensor"
        for record in all_alerts["report"]["records"]
    )

    db.close()
    engine.dispose()
