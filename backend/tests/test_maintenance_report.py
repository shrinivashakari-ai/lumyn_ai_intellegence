import asyncio

import pytest
from sqlalchemy.orm import Session
from sqlalchemy import create_engine
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import sessionmaker

from app.database.session import Base
import app.models
from app.crud import maintenance_report
from app.models.user_model import User
from app.crud.maintenance_report import generate_maintenance_report
from app.models.processor import Processor
from app.models.sensors_and_modules import SensorAndModule
from app.models.area import Area
from app.models.floor import Floor


@compiles(JSONB, "sqlite")
def _compile_jsonb_for_sqlite(_type, _compiler, **_kw):
    return "JSON"


@pytest.fixture(autouse=True)
def use_deterministic_summary(monkeypatch):
    async def no_model_summary(*_args, **_kwargs):
        return {"status": "unavailable", "explanation": None}

    monkeypatch.setattr(maintenance_report, "explain_evidence", no_model_summary)


@pytest.fixture
def db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def test_generate_maintenance_report_empty(db: Session):
    # Test with no data
    user = User(
        name="Test User",
        role="Superadmin",
        email="test@example.com",
        hashed_password="test-hash",
    )
    result = asyncio.run(generate_maintenance_report(db, ["devices"], user))
    assert result["status"] == "success"
    assert "--- REPORT SUMMARY ---" in result["csv"]
    assert "--- DEVICE MAINTENANCE DETAILS ---" in result["csv"]
    assert "DeviceName,Model,Serial" in result["csv"]
    assert "Test Sensor" not in result["csv"]


def test_generate_maintenance_report_with_data(db: Session):
    # Setup mock data
    proc = Processor(ipv4="192.168.1.10", mac="00:11:22:33:44:55", system="TestSystem", handshake_status=True)
    db.add(proc)
    db.commit()
    
    floor = Floor(name="Floor 1", image_path="path/to/image")
    db.add(floor)
    db.commit()
    
    area = Area(name="Area 1", code="A1", processor_id=proc.id, floor_id=floor.id)
    db.add(area)
    db.commit()
    
    dev = SensorAndModule(
        device_code=1,
        device_name="Test Sensor",
        device_model="LRF2-OCR2B-P-WH", # Should be classified as 'sensors'
        processor_id=proc.id,
        area_id=area.id,
        availability="Available",
        alert_status="ok",
        device_kind="sensor"
    )
    db.add(dev)
    db.commit()
    
    user = User(
        name="Test User",
        role="Superadmin",
        email="test@example.com",
        hashed_password="test-hash",
    )
    
    # Test Device Report
    result = asyncio.run(generate_maintenance_report(db, ["sensors"], user))
    assert result["status"] == "success"
    assert "Test Sensor" in result["csv"]
    assert "Floor 1" in result["csv"]
    assert "Area 1" in result["csv"]
    
    # Test Occupancy Report
    result = asyncio.run(generate_maintenance_report(db, ["occupancy_mode"], user))
    assert result["status"] == "success"
    assert "Area 1" in result["csv"]
    assert "1 Sensors" in result["csv"]

def test_operator_permissions(db: Session):
    # Setup data
    floor1 = Floor(name="Floor 1", image_path="p1")
    floor2 = Floor(name="Floor 2", image_path="p2")
    db.add_all([floor1, floor2])
    db.commit()
    
    area1 = Area(name="Area 1", code="A1", processor_id=1, floor_id=floor1.id)
    area2 = Area(name="Area 2", code="A2", processor_id=1, floor_id=floor2.id)
    db.add_all([area1, area2])
    db.commit()
    
    user = User(
        name="Operator User",
        role="Operator",
        email="op@example.com",
        hashed_password="test-hash",
    )
    db.add(user)
    db.commit()
    
    # Test with no permissions
    result = asyncio.run(generate_maintenance_report(db, ["occupancy_mode"], user))
    assert "No authorized floors found" in result["csv"]
