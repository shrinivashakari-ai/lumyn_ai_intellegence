import asyncio
import threading

from app.heatmap import live_hub
from app.heatmap.live_hub import HeatmapLiveHub, HeatmapLiveSubscription


class FakeWebSocket:
    def __init__(self):
        self.messages = []

    async def send_json(self, message):
        self.messages.append(message)


def test_snapshot_refreshes_changed_area_and_floor_subscriptions(monkeypatch):
    calls = []

    def build_live_messages(floor_id, modes, area_ids):
        calls.append((floor_id, list(modes), list(area_ids)))
        floor_messages = {
            mode: {"type": "floor_light", "floor_id": floor_id, "source": "live"}
            for mode in modes
        }
        area_messages = {
            area_id: {
                "type": "area_status",
                "floor_id": floor_id,
                "area_id": area_id,
                "source": "live",
            }
            for area_id in area_ids
        }
        return floor_messages, area_messages

    monkeypatch.setattr(live_hub, "_build_live_messages", build_live_messages)

    async def run():
        hub = HeatmapLiveHub()
        websocket = FakeWebSocket()
        await hub.register(websocket, HeatmapLiveSubscription())

        floor_one_area_one = HeatmapLiveSubscription(1, 11, "Light")
        await hub.update_subscription(websocket, floor_one_area_one)
        await hub.send_snapshot(websocket, floor_one_area_one)
        assert [message["type"] for message in websocket.messages] == [
            "floor_light",
            "area_status",
        ]

        websocket.messages.clear()
        floor_one_area_two = HeatmapLiveSubscription(1, 12, "Light")
        await hub.update_subscription(websocket, floor_one_area_two)
        await hub.send_snapshot(websocket, floor_one_area_two)
        assert websocket.messages == [
            {
                "type": "area_status",
                "floor_id": 1,
                "area_id": 12,
                "source": "live",
            }
        ]

        websocket.messages.clear()
        floor_two_area = HeatmapLiveSubscription(2, 22, "Light")
        await hub.update_subscription(websocket, floor_two_area)
        await hub.send_snapshot(websocket, floor_two_area)
        assert [message["floor_id"] for message in websocket.messages] == [2, 2]

    asyncio.run(run())
    assert calls == [
        (1, ["Light"], [11]),
        (1, [], [12]),
        (2, ["Light"], [22]),
    ]


def test_outdated_snapshot_is_discarded_after_subscription_changes(monkeypatch):
    read_started = threading.Event()
    release_read = threading.Event()

    def build_live_messages(floor_id, modes, area_ids):
        read_started.set()
        assert release_read.wait(timeout=5)
        return (
            {mode: {"type": "floor_light", "floor_id": floor_id} for mode in modes},
            {},
        )

    monkeypatch.setattr(live_hub, "_build_live_messages", build_live_messages)

    async def run():
        hub = HeatmapLiveHub()
        websocket = FakeWebSocket()
        await hub.register(websocket, HeatmapLiveSubscription())
        first = HeatmapLiveSubscription(1, None, "Light")
        await hub.update_subscription(websocket, first)

        old_snapshot = asyncio.create_task(hub.send_snapshot(websocket, first))
        assert await asyncio.to_thread(read_started.wait, 2)
        current = HeatmapLiveSubscription(2, None, "Light")
        await hub.update_subscription(websocket, current)
        release_read.set()
        await old_snapshot
        assert websocket.messages == []

        await hub.send_snapshot(websocket, current)
        assert websocket.messages == [
            {"type": "floor_light", "floor_id": 2}
        ]

    asyncio.run(run())
