from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import app.api.routes.intelligence as intelligence_routes
from app.models.intelligence_interaction_log import IntelligenceInteractionLog

_record_interaction = intelligence_routes._record_intelligence_interaction


def test_interaction_log_redacts_serial_and_expires_old_rows(monkeypatch):
    engine = create_engine("sqlite:///:memory:")
    with engine.begin() as connection:
        connection.exec_driver_sql("CREATE TABLE users (id INTEGER PRIMARY KEY)")
    IntelligenceInteractionLog.__table__.create(engine)
    session = sessionmaker(bind=engine)()
    monkeypatch.setattr(
        intelligence_routes,
        "_record_intelligence_interaction",
        _record_interaction,
    )
    monkeypatch.setenv("INTELLIGENCE_DIAGNOSTICS_RETENTION_DAYS", "90")
    now = datetime.now(timezone.utc)
    session.add(
        IntelligenceInteractionLog(
            user_id=2,
            question="old",
            answer="old",
            intent="old",
            floor_ids=[],
            query_history={},
            created_at=now - timedelta(days=100),
        )
    )
    session.commit()

    _record_interaction(
        session,
        SimpleNamespace(id=1),
        "Where is the device with serial number ABC-123?",
        {
            "answer": "Floor: North\nArea: Lobby",
            "intent": "device_serial_lookup",
            "scope": {"floors": [{"id": 3, "name": "North"}]},
            "captured_at": now,
            "evidence": [{"floor": "North", "area": "Lobby"}],
            "report": None,
            "reports": None,
        },
    )

    rows = session.query(IntelligenceInteractionLog).all()
    assert len(rows) == 1
    assert "[serial]" in rows[0].question
    assert "ABC-123" not in rows[0].question
    assert rows[0].floor_ids == [3]
    assert rows[0].query_history["evidence"] == [{"floor": "North", "area": "Lobby"}]
    session.close()
    engine.dispose()
