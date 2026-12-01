from app.crud import floor as floor_crud


class FakeSocket:
    def __init__(self):
        self.closed = False

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        self.closed = True


def test_live_floor_status_retries_after_processor_resets_connection(monkeypatch):
    sockets = [FakeSocket(), FakeSocket()]
    connections = iter(sockets)
    responses = iter([
        None,
        {"Body": {"AreaStatuses": [{"href": "/area/3/status", "OccupancyStatus": "Occupied"}]}},
        {"Body": {"Zones": []}},
    ])
    attempts = []

    monkeypatch.setattr(
        floor_crud,
        "create_ssl_connection",
        lambda *_args, **_kwargs: next(connections),
    )
    monkeypatch.setattr(floor_crud, "send_json", lambda *_args: True)
    monkeypatch.setattr(floor_crud, "recv_json", lambda *_args, **_kwargs: next(responses))
    monkeypatch.setattr(floor_crud.time, "sleep", lambda delay: attempts.append(delay))

    result = floor_crud._read_processor_area_status("192.0.2.1", "mac", "system", ["3"])

    assert result == (
        {"/area/3/status": {"href": "/area/3/status", "OccupancyStatus": "Occupied"}},
        {"3": {}},
    )
    assert sockets[0].closed and sockets[1].closed
    assert attempts == [0.25]


def test_live_floor_status_stays_unavailable_after_bounded_retries(monkeypatch):
    attempts = []
    monkeypatch.setattr(floor_crud, "create_ssl_connection", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(floor_crud.time, "sleep", lambda delay: attempts.append(delay))

    assert floor_crud._read_processor_area_status("192.0.2.1", "mac", "system") is None
    assert attempts == [0.25]
