from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.api.routes import alert_workflow
from app.database.session import get_db
from app.dependencies.auth import get_current_user
from app.schemas.alert_workflow import (
    AlertResolveRequest,
    ComplaintCreate,
    ComplaintUpdate,
)
from app.utils.alert_identity import alert_reference
from app.api.routes.alert_workflow import _hidden_until, _ALERT_HIDE_DURATION
from app.models.alert_workflow import AlertUserAction
from app.models.sensors_and_modules import SensorAndModule


def test_alert_reference_identifies_source_record_episode():
    reported_at = datetime(2026, 11, 2, 10, 30, 45, 123456, tzinfo=timezone.utc)
    reference = alert_reference("device", 14, reported_at)
    assert reference == "device:14:20261102T103045123456"
    assert alert_reference("device", 14, reported_at) == reference
    assert alert_reference("device", 14, reported_at.replace(second=46)) != reference


def test_complaint_schema_requires_priority_and_description():
    complaint = ComplaintCreate(
        description="Device communication failed",
        priority="high",
        confirmed=True,
    )
    assert complaint.priority == "high"
    with pytest.raises(ValidationError):
        ComplaintCreate(description="short", priority="medium", confirmed=True)
    with pytest.raises(ValidationError):
        ComplaintCreate(
            description="Device communication failed",
            priority="urgent",
            confirmed=True,
        )
    with pytest.raises(ValidationError):
        ComplaintCreate(description="Device communication failed", priority="high")


def test_complaint_updates_only_accept_supported_lifecycle_values():
    assert ComplaintUpdate(status="in_progress", assigned_technician="Field tech").status == "in_progress"
    with pytest.raises(ValidationError):
        ComplaintUpdate(status="deleted")


def test_hidden_alert_window_expires_after_one_hour_and_normalizes_naive_time():
    created_at = datetime(2026, 11, 5, 12, 0)
    action = AlertUserAction(created_at=created_at)

    hidden_until = _hidden_until(action)

    assert hidden_until == created_at.replace(tzinfo=timezone.utc) + _ALERT_HIDE_DURATION
    assert hidden_until == datetime(2026, 11, 5, 13, 0, tzinfo=timezone.utc)


class _ComplaintQuery:
    def first(self):
        return object()


class _ComplaintDb:
    def __init__(self):
        self.added = []
        self.committed = False

    def query(self, *_):
        return _ComplaintQuery()

    def add(self, item):
        self.added.append(item)

    def commit(self):
        self.committed = True

    def refresh(self, item):
        item.created_at = datetime(2026, 11, 5, 12, tzinfo=timezone.utc)


def test_complaint_delivery_uses_mock_smtp_before_recording(monkeypatch):
    sent = []
    db = _ComplaintDb()
    alert_ref = "device:17:20261105T100000000000"
    monkeypatch.setattr(alert_workflow, "enforce_mutation_rate_limit", lambda _request: None)
    monkeypatch.setattr(
        alert_workflow,
        "_visible_alert",
        lambda *_args: {
            "alert_id": alert_ref,
            "alert_type": "Sensor fault",
            "severity": "Low",
            "location": "Ground Floor / Workstation",
            "area_id": 3,
            "floor_id": 22,
            "floor_name": "Ground Floor",
        },
    )
    monkeypatch.setattr(alert_workflow, "_resolve_floor_id", lambda *_args: 22)
    monkeypatch.setattr(
        alert_workflow,
        "get_setting",
        lambda *_args: SimpleNamespace(setting_value="support@example.invalid"),
    )
    monkeypatch.setattr(alert_workflow, "reject_email_delivery", lambda: None)

    def mock_send_email(**kwargs):
        sent.append(kwargs)
        return True

    monkeypatch.setattr(alert_workflow.email_crud, "send_email", mock_send_email)

    result = alert_workflow.create_alert_complaint(
        ComplaintCreate(
            description="Sensor remains unavailable after checks.",
            priority="high",
            confirmed=True,
        ),
        object(),
        alert_ref,
        db,
        SimpleNamespace(id=9, role="Admin"),
    )

    assert result["email_delivery"] == "sent"
    assert result["alert_id"] == alert_ref
    assert len(sent) == 1
    assert sent[0]["to_email"] == "support@example.invalid"
    assert "Sensor remains unavailable after checks." in sent[0]["body"]
    assert db.committed is True
    assert any(item.__class__.__name__ == "AlertComplaint" for item in db.added)
    assert any(item.__class__.__name__ == "AlertWorkflowEvent" for item in db.added)


def test_unconfirmed_complaint_request_never_attempts_email(monkeypatch):
    sent = []
    monkeypatch.setattr(
        alert_workflow.email_crud,
        "send_email",
        lambda **kwargs: sent.append(kwargs) or True,
    )
    app = FastAPI()
    app.include_router(alert_workflow.router, prefix="/alert")
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(
        id=9, role="Admin"
    )
    app.dependency_overrides[get_db] = lambda: None

    response = TestClient(app).post(
        "/alert/device:17:20261105T100000000000/complaints",
        json={
            "description": "Sensor remains unavailable after checks.",
            "priority": "high",
        },
    )

    assert response.status_code == 422
    assert sent == []


class _RecordQuery:
    def __init__(self, record):
        self.record = record

    def filter(self, *_):
        return self

    def with_for_update(self):
        return self

    def first(self):
        return self.record


class _ResolveDb:
    def __init__(self, record):
        self.record = record
        self.events = []
        self.committed = False

    def query(self, model):
        assert model is SensorAndModule
        return _RecordQuery(self.record)

    def add(self, event):
        self.events.append(event)

    def commit(self):
        self.committed = True


def test_resolve_alert_requires_confirmation_and_updates_canonical_source(monkeypatch):
    reported_time = datetime(2026, 11, 5, 10, tzinfo=timezone.utc)
    record = SimpleNamespace(
        id=17,
        alert_status="not_ok",
        solved_time=None,
        reported_time=reported_time,
        created_at=reported_time,
        area_id=3,
    )
    alert_ref = alert_reference("device", record.id, reported_time)
    monkeypatch.setattr(alert_workflow, "enforce_mutation_rate_limit", lambda _request: None)
    monkeypatch.setattr(
        alert_workflow,
        "_visible_alert",
        lambda *_args: {
            "alert_id": alert_ref,
            "source": "device",
            "area_id": 3,
        },
    )
    db = _ResolveDb(record)

    result = alert_workflow.resolve_alert(
        AlertResolveRequest(confirmed_resolved=True),
        object(),
        alert_ref,
        db,
        SimpleNamespace(id=9, role="Admin"),
    )

    assert result["resolved"] is True
    assert result["confirmed_resolved"] is True
    assert record.alert_status == "ok"
    assert record.solved_time is not None
    assert db.committed is True
    assert len(db.events) == 1
    assert db.events[0].event_type == "resolved"


def test_operator_cannot_resolve_alert_even_with_confirmation():
    app = FastAPI()
    app.include_router(alert_workflow.router, prefix="/alert")
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(
        id=9,
        role="Operator",
    )
    app.dependency_overrides[get_db] = lambda: None

    response = TestClient(app).post(
        "/alert/device%3A17%3A20261105T100000000000/resolve",
        json={"confirmed_resolved": True},
    )

    assert response.status_code == 403
