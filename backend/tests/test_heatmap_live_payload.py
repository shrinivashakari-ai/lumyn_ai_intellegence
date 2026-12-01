"""WebSocket live payload contract: nested payload + freshness envelope."""

from app.heatmap import live_payload


def _patch_floor_light(monkeypatch, result):
    monkeypatch.setattr(
        live_payload, "get_area_light_status_by_floor", lambda db, floor_id, live=False: result
    )


def test_floor_light_keeps_nested_payload_and_adds_metadata(monkeypatch):
    areas = [
        {"id": 1, "light_status": True, "light_level": 80, "processor_reachable": True},
        {"id": 2, "light_status": None, "light_level": None, "processor_reachable": False},
    ]
    _patch_floor_light(monkeypatch, {"status": "success", "floor_id": 3, "areas": areas})

    message = live_payload.build_floor_light_message(None, 3)

    assert message["type"] == "floor_light"
    assert message["payload"]["areas"] == areas
    assert message["source"] == "live"
    assert message["live"] is True
    assert message["processor_reachable"] is True
    assert isinstance(message["captured_at"], str) and message["captured_at"]
    # Unavailable readings are preserved as null, never coerced.
    assert message["payload"]["areas"][1]["light_level"] is None


def test_processor_unreachable_when_every_area_failed(monkeypatch):
    areas = [{"id": 1, "light_status": None, "processor_reachable": False}]
    _patch_floor_light(monkeypatch, {"status": "success", "floor_id": 3, "areas": areas})

    assert live_payload.build_floor_light_message(None, 3)["processor_reachable"] is False


def test_processor_reachable_unknown_without_flags(monkeypatch):
    _patch_floor_light(monkeypatch, {"status": "success", "floor_id": 3, "areas": [{"id": 1}]})

    assert live_payload.build_floor_light_message(None, 3)["processor_reachable"] is None


def test_sequence_increases_for_ordering(monkeypatch):
    _patch_floor_light(monkeypatch, {"status": "success", "floor_id": 3, "areas": []})

    first = live_payload.build_floor_light_message(None, 3)["seq"]
    second = live_payload.build_floor_light_message(None, 3)["seq"]

    assert second > first


def test_failed_read_sends_nothing(monkeypatch):
    _patch_floor_light(monkeypatch, {"status": "error"})

    assert live_payload.build_floor_light_message(None, 3) is None
