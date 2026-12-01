from types import SimpleNamespace

from app.crud import area as area_crud


class FakeQuery:
    def __init__(self, value):
        self.value = value

    def filter(self, _condition):
        return self

    def first(self):
        return self.value


class FakeDb:
    def __init__(self, area, processor):
        self.area = area
        self.processor = processor

    def query(self, model):
        return FakeQuery(self.area if model is area_crud.Area else self.processor)


class FakeSocket:
    def __init__(self):
        self.closed = False

    def close(self):
        self.closed = True


def _db():
    area = SimpleNamespace(id=12, processor_id=3, code="12", name="Conference")
    processor = SimpleNamespace(
        id=3,
        ipv4="127.0.0.1",
        mac="00:00:00:00:00:03",
        system="test",
    )
    return FakeDb(area, processor)


def _ok(body=None):
    return {"Header": {"StatusCode": "200 OK"}, "Body": body or {}}


def test_leap_response_requires_explicit_2xx_acknowledgement():
    assert area_crud._leap_response_error(_ok()) is None
    assert area_crud._leap_response_error({"Header": {"StatusCode": "204 No Content"}}) is None
    assert "403" in area_crud._leap_response_error(
        {"Header": {"StatusCode": "403 Forbidden"}}
    )
    assert area_crud._leap_response_error(None)
    assert area_crud._leap_response_error({"Body": {}})


def test_scene_command_does_not_report_success_without_processor_ack(monkeypatch):
    sock = FakeSocket()
    monkeypatch.setattr(area_crud, "_open_control_connection", lambda _processor: sock)
    monkeypatch.setattr(area_crud, "send_json", lambda _sock, _request: True)
    monkeypatch.setattr(area_crud, "recv_json", lambda _sock: None)

    result = area_crud.activate_scene_for_area(12, 45, _db())

    assert result["status"] == "error"
    assert "acknowledgement" in result["message"]
    assert sock.closed


def test_scene_command_reports_success_after_processor_ack(monkeypatch):
    sock = FakeSocket()
    sent = []
    monkeypatch.setattr(area_crud, "_open_control_connection", lambda _processor: sock)
    monkeypatch.setattr(area_crud, "send_json", lambda _sock, request: sent.append(request) or True)
    monkeypatch.setattr(area_crud, "recv_json", lambda _sock: {"Header": {"StatusCode": "204 No Content"}})

    result = area_crud.activate_scene_for_area(12, 45, _db())

    assert result["status"] == "success"
    assert sent[0]["Body"]["Command"]["GoToSceneParameters"]["CurrentScene"]["href"] == "/areascene/45"
    assert sock.closed


def test_area_on_command_checks_each_zone_acknowledgement(monkeypatch):
    sock = FakeSocket()
    sent = []
    responses = iter(
        [
            _ok({"Zones": [{"href": "/zone/8", "ControlType": "Dimmed"}]}),
            {"Header": {"StatusCode": "500 Command Failed"}},
        ]
    )
    monkeypatch.setattr(area_crud, "_open_control_connection", lambda _processor: sock)
    monkeypatch.setattr(area_crud, "send_json", lambda _sock, request: sent.append(request) or True)
    monkeypatch.setattr(area_crud, "recv_json", lambda _sock: next(responses))

    result = area_crud.set_all_zones_on_off(_db(), 12, "On")

    assert result["status"] == "error"
    assert "zone 8" in result["message"].lower()
    assert result["commanded_zones"] == 0
    assert sent[1]["Body"]["Command"]["DimmedLevelParameters"]["Level"] == 100
    assert sock.closed


def test_area_on_command_succeeds_only_when_every_controllable_zone_is_acknowledged(monkeypatch):
    sock = FakeSocket()
    sent = []
    responses = iter(
        [
            _ok({"Zones": [{"href": "/zone/8", "ControlType": "Dimmed"}]}),
            _ok(),
        ]
    )
    monkeypatch.setattr(area_crud, "_open_control_connection", lambda _processor: sock)
    monkeypatch.setattr(area_crud, "send_json", lambda _sock, request: sent.append(request) or True)
    monkeypatch.setattr(area_crud, "recv_json", lambda _sock: next(responses))

    result = area_crud.set_all_zones_on_off(_db(), 12, "On")

    assert result["status"] == "success"
    assert sent[1]["Body"]["Command"]["DimmedLevelParameters"]["Level"] == 100
    assert sock.closed


def test_area_on_command_fails_when_area_has_no_controllable_lights(monkeypatch):
    sock = FakeSocket()
    monkeypatch.setattr(area_crud, "_open_control_connection", lambda _processor: sock)
    monkeypatch.setattr(area_crud, "send_json", lambda _sock, _request: True)
    monkeypatch.setattr(
        area_crud,
        "recv_json",
        lambda _sock: _ok({"Zones": [{"href": "/zone/8", "ControlType": "Shade"}]}),
    )

    result = area_crud.set_all_zones_on_off(_db(), 12, "On")

    assert result["status"] == "error"
    assert "no controllable" in result["message"].lower()
    assert sock.closed


def test_unreachable_area_status_never_substitutes_cached_occupancy(monkeypatch):
    monkeypatch.setattr(area_crud, "is_processor_reachable", lambda _ip: False)
    monkeypatch.setattr(
        area_crud,
        "_area_occupancy_from_cache",
        lambda *_args: (_ for _ in ()).throw(AssertionError("cache used")),
    )

    result = area_crud.get_area_occupancy_status(_db(), 12)

    assert result["status"] == "error"
    assert "not reachable" in result["message"].lower()


def test_missing_live_light_level_is_unknown_not_off(monkeypatch):
    sock = FakeSocket()
    monkeypatch.setattr(area_crud, "is_processor_reachable", lambda _ip: True)
    monkeypatch.setattr(area_crud, "connect_to_processor", lambda *_args, **_kwargs: sock)
    monkeypatch.setattr(area_crud, "send_json", lambda *_args, **_kwargs: True)
    monkeypatch.setattr(
        area_crud,
        "recv_json",
        lambda _sock: {"Body": {"AreaStatus": {}}},
    )
    monkeypatch.setattr(
        area_crud,
        "_area_light_from_cache",
        lambda *_args: (_ for _ in ()).throw(AssertionError("cache used")),
    )

    result = area_crud.get_area_light_status(_db(), 12)

    assert result["status"] == "success"
    assert result["light_status"] is None
    assert result["light_level"] is None
    assert sock.closed
