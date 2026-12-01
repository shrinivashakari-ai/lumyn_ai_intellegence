from types import SimpleNamespace

import pytest

from app.crud import area as area_crud
from app.crud.floor import (
    _fofp_zone_status_from_live,
    _level_to_light_fields,
    _mark_areas_processor_unreachable,
)
from app.crud.area import (
    _overlay_live_zone_levels_on_zones,
    _parse_live_zone_levels_from_status_resp,
    _zone_without_level,
)


@pytest.mark.parametrize(
    ("raw_level", "expected"),
    [
        (None, (None, None)),
        ("invalid", (None, None)),
        (float("nan"), (None, None)),
        (float("inf"), (None, None)),
        (0, ("off", 0)),
        (-4, ("off", 0)),
        (46.6, ("on", 47)),
        (110, ("on", 100)),
    ],
)
def test_live_level_conversion_preserves_unavailable_and_clamps(raw_level, expected):
    assert _level_to_light_fields(raw_level) == expected


def test_unreachable_processor_clears_map_readings():
    area = SimpleNamespace(id=12)
    results = {
        12: {
            "light_status": "on",
            "light_level": 82,
            "occupancy_status": "Occupied",
            "processor_reachable": True,
        }
    }

    _mark_areas_processor_unreachable(results, [area], light=True)

    assert results[12] == {
        "light_status": None,
        "light_level": None,
        "occupancy_status": "Occupied",
        "processor_reachable": False,
    }


def test_fofp_live_levels_map_by_processor_area_and_leave_missing_null():
    marker_zones = {
        101: (5, "2", 20),
        102: (5, "2", 21),
        103: (6, "9", 4),
    }
    live_zone_levels = {
        5: {
            "2": {
                20: {"level": 64},
                21: {"level": 0},
            }
        }
    }

    assert _fofp_zone_status_from_live(marker_zones, live_zone_levels) == {
        101: {"light_level": 64, "light_status": True},
        102: {"light_level": 0, "light_status": False},
        103: {"light_level": None, "light_status": None},
    }


def test_area_status_parser_and_zone_overlay_keep_missing_live_data_null():
    zones = [
        {"id": 20, "name": "Kitchen", "type": "dimmed", "brightness": "80%"},
        {"id": 21, "name": "Hall", "type": "switched", "level": 100, "status": "On"},
    ]
    response = {
        "Body": {
            "ZoneStatuses": [
                {"Zone": {"href": "/zone/20/status"}, "Level": 38},
                {"Zone": {"href": "/zone/21/status"}, "Level": None},
                {"Zone": {"href": "/zone/not-a-code/status"}, "Level": 60},
            ]
        }
    }
    live_levels = _parse_live_zone_levels_from_status_resp(response)

    assert live_levels == {
        20: {"level": 38, "kelvin": None},
        21: {"level": None, "kelvin": None},
    }
    assert _overlay_live_zone_levels_on_zones(zones, live_levels) == [
        {
            "id": 20,
            "name": "Kitchen",
            "type": "dimmed",
            "brightness": "38%",
        },
        {
            "id": 21,
            "name": "Hall",
            "type": "switched",
            "level": None,
            "status": None,
        },
    ]
    assert _zone_without_level(zones[0]) == {
        "id": 20,
        "name": "Kitchen",
        "type": "dimmed",
        "brightness": None,
    }


def test_live_area_payload_does_not_reuse_cached_readings(monkeypatch):
    area = SimpleNamespace(
        id=12,
        processor_id=3,
        floor_id=2,
        name="Kitchen",
        code="8",
    )
    processor = SimpleNamespace(ipv4="192.0.2.1", mac="00:00:00:00:00:01", system="test")

    class FakeQuery:
        def __init__(self, result):
            self.result = result

        def filter(self, *_args):
            return self

        def first(self):
            return self.result

    class FakeDB:
        def query(self, model):
            return FakeQuery(
                area if model is area_crud.Area else processor
            )

    responses = iter(
        [
            {"Body": {"AreaStatus": {"Level": None, "OccupancyStatus": "Unknown"}}},
            {"Body": {"ZoneStatuses": []}},
        ]
    )
    monkeypatch.setattr(
        area_crud,
        "get_area_energy_status",
        lambda *_args: {"status": "success", "consumption": 0, "savings": 0},
    )
    monkeypatch.setattr(area_crud, "_scenes_from_db_cache", lambda *_args: [{"id": 1}])
    monkeypatch.setattr(
        area_crud,
        "_zones_from_db_cache",
        lambda *_args: [
            {
                "id": 20,
                "name": "Kitchen lights",
                "type": "dimmed",
                "brightness": "82%",
            }
        ],
    )
    monkeypatch.setattr(area_crud, "is_processor_reachable", lambda *_args: True)
    monkeypatch.setattr(area_crud, "connect_to_processor", lambda *_args, **_kwargs: object())
    monkeypatch.setattr(area_crud, "send_json", lambda *_args: None)
    monkeypatch.setattr(area_crud, "recv_json", lambda *_args: next(responses))

    result = area_crud.assemble_full_area_status(FakeDB(), area.id, live=True)

    assert result["light_status"] is None
    assert result["light_level"] is None
    assert result["occupancy_status"] is None
    assert result["processor_reachable"] is True
    assert result["zones"] == [
        {
            "id": 20,
            "name": "Kitchen lights",
            "type": "dimmed",
            "brightness": None,
        }
    ]
