"""
In-memory WebSocket fan-out for heatmap live updates.

A background Postgres LISTEN thread receives NOTIFY from listener.py. A NOTIFY
only signals that a floor changed: the hub then reads the processor live
(debounced per floor, off the event loop) and pushes that result. A periodic
resync re-reads subscribed floors so the map recovers even without NOTIFYs
(e.g. a processor coming back online). Cached values are never pushed.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import select
import threading
from dataclasses import dataclass
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

import psycopg2
from psycopg2.extensions import ISOLATION_LEVEL_AUTOCOMMIT
from fastapi import WebSocket

from app.database.session import SessionLocal
from app.heatmap.live_constants import HEATMAP_LIVE_NOTIFY_CHANNEL
from app.heatmap.live_payload import (
    build_area_status_message,
    build_floor_light_message,
    build_floor_occupancy_message,
)

logger = logging.getLogger(__name__)

# Coalesce listener NOTIFY bursts into one processor read per floor.
HEATMAP_LIVE_DEBOUNCE_SECONDS = 1.0
HEATMAP_LIVE_RESYNC_SECONDS = 30.0

_LIVE_DISPLAY_MODES = ("Light", "Occupancy")


@dataclass
class HeatmapLiveSubscription:
    floor_id: Optional[int] = None
    area_id: Optional[int] = None
    display_mode: str = "Light"


def _norm_display_mode(mode: Optional[str]) -> str:
    return (mode or "Light").strip()


def _is_new_connection(previous: Optional[HeatmapLiveSubscription]) -> bool:
    """First subscribe on a socket (or after an auth reset) has no floor yet."""
    return previous is None or previous.floor_id is None


def _build_live_messages(
    floor_id: int, modes: Iterable[str], area_ids: Iterable[int]
) -> Tuple[Dict[str, Optional[Dict[str, Any]]], Dict[int, Optional[Dict[str, Any]]]]:
    """Blocking LEAP reads for one floor; returns (floor msg by mode, area msg by id)."""
    floor_msgs: Dict[str, Optional[Dict[str, Any]]] = {}
    area_msgs: Dict[int, Optional[Dict[str, Any]]] = {}
    db = SessionLocal()
    try:
        for mode in modes:
            try:
                if mode == "Light":
                    floor_msgs[mode] = build_floor_light_message(db, floor_id)
                elif mode == "Occupancy":
                    floor_msgs[mode] = build_floor_occupancy_message(db, floor_id)
            except Exception as exc:
                logger.warning("[HeatmapLive] %s read failed floor=%s: %s", mode, floor_id, exc)
                db.rollback()
        for area_id in area_ids:
            try:
                area_msgs[area_id] = build_area_status_message(db, area_id)
            except Exception as exc:
                logger.warning("[HeatmapLive] area read failed area=%s: %s", area_id, exc)
                db.rollback()
    finally:
        db.close()
    return floor_msgs, area_msgs


class HeatmapLiveHub:
    def __init__(self) -> None:
        self._clients: Dict[WebSocket, HeatmapLiveSubscription] = {}
        self._prev_snapshot_sub: Dict[WebSocket, HeatmapLiveSubscription] = {}
        self._lock = asyncio.Lock()
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._listen_thread: Optional[threading.Thread] = None
        self._stop_event = threading.Event()
        # floor_id -> notified area ids (None = refresh every subscribed area).
        self._pending: Dict[int, Set[Optional[int]]] = {}
        self._refresh_tasks: Dict[int, asyncio.Task] = {}
        self._resync_task: Optional[asyncio.Task] = None

    async def register(self, websocket: WebSocket, subscription: HeatmapLiveSubscription) -> None:
        async with self._lock:
            self._clients[websocket] = subscription

    async def unregister(self, websocket: WebSocket) -> None:
        async with self._lock:
            self._clients.pop(websocket, None)
            self._prev_snapshot_sub.pop(websocket, None)

    async def update_subscription(
        self, websocket: WebSocket, subscription: HeatmapLiveSubscription
    ) -> None:
        async with self._lock:
            if websocket in self._clients:
                self._prev_snapshot_sub[websocket] = self._clients[websocket]
                self._clients[websocket] = subscription
            else:
                self._clients[websocket] = subscription

    async def send_snapshot(
        self, websocket: WebSocket, subscription: HeatmapLiveSubscription
    ) -> None:
        """Push the live snapshot needed by a new or changed subscription."""
        if subscription.floor_id is None:
            return

        async with self._lock:
            previous = self._prev_snapshot_sub.pop(websocket, None)
            current = self._clients.get(websocket)
        if current != subscription:
            return
        mode = _norm_display_mode(subscription.display_mode)
        if mode not in _LIVE_DISPLAY_MODES:
            return

        floor_changed = _is_new_connection(previous) or previous.floor_id != subscription.floor_id
        mode_changed = previous is None or _norm_display_mode(previous.display_mode) != mode
        area_changed = previous is None or previous.area_id != subscription.area_id
        if not (floor_changed or mode_changed or area_changed):
            return

        modes = [mode] if floor_changed or mode_changed else []
        area_ids = (
            [subscription.area_id]
            if subscription.area_id is not None and (floor_changed or mode_changed or area_changed)
            else []
        )
        floor_msgs, area_msgs = await asyncio.to_thread(
            _build_live_messages, subscription.floor_id, modes, area_ids
        )

        # A newer subscription may have arrived while the synchronous LEAP read ran.
        async with self._lock:
            if self._clients.get(websocket) != subscription:
                return

        floor_msg = floor_msgs.get(mode)
        if floor_msg:
            await self.send_json(websocket, floor_msg)
        for area_id in area_ids:
            area_msg = area_msgs.get(area_id)
            if area_msg:
                await self.send_json(websocket, area_msg)

    async def _snapshot_clients(self) -> list[tuple[WebSocket, HeatmapLiveSubscription]]:
        async with self._lock:
            return list(self._clients.items())

    async def _clients_on_floor(
        self, floor_id: int
    ) -> List[Tuple[WebSocket, HeatmapLiveSubscription]]:
        return [
            (websocket, sub)
            for websocket, sub in await self._snapshot_clients()
            if sub.floor_id is not None
            and int(sub.floor_id) == int(floor_id)
            and _norm_display_mode(sub.display_mode) in _LIVE_DISPLAY_MODES
        ]

    async def send_json(self, websocket: WebSocket, message: Dict[str, Any]) -> None:
        try:
            await websocket.send_json(message)
        except Exception:
            await self.unregister(websocket)

    async def broadcast_floor(self, floor_id: int, area_ids: Set[Optional[int]]) -> None:
        """Live-read one floor and push it to every tab subscribed to that floor."""
        clients = await self._clients_on_floor(floor_id)
        if not clients:
            return

        refresh_all_areas = None in area_ids
        modes = sorted({_norm_display_mode(sub.display_mode) for _, sub in clients})
        wanted_areas = sorted({
            int(sub.area_id)
            for _, sub in clients
            if sub.area_id is not None
            and (refresh_all_areas or int(sub.area_id) in area_ids)
        })
        floor_msgs, area_msgs = await asyncio.to_thread(
            _build_live_messages, floor_id, modes, wanted_areas
        )

        # Subscriptions may have moved during the read; send only to current ones.
        for websocket, sub in await self._clients_on_floor(floor_id):
            floor_msg = floor_msgs.get(_norm_display_mode(sub.display_mode))
            if floor_msg:
                await self.send_json(websocket, floor_msg)
            if sub.area_id is not None:
                area_msg = area_msgs.get(int(sub.area_id))
                if area_msg:
                    await self.send_json(websocket, area_msg)

    def _queue_refresh(self, floor_id: int, area_id: Optional[int]) -> None:
        """Event-loop only. Debounce refreshes per floor; one read in flight per floor."""
        self._pending.setdefault(int(floor_id), set()).add(
            int(area_id) if area_id is not None else None
        )
        if floor_id not in self._refresh_tasks and self._loop is not None:
            self._refresh_tasks[floor_id] = self._loop.create_task(
                self._refresh_floor(floor_id)
            )

    async def _refresh_floor(self, floor_id: int) -> None:
        try:
            while floor_id in self._pending:
                await asyncio.sleep(HEATMAP_LIVE_DEBOUNCE_SECONDS)
                area_ids = self._pending.pop(floor_id, set())
                try:
                    await self.broadcast_floor(floor_id, area_ids)
                except Exception as exc:
                    logger.warning("[HeatmapLive] Refresh failed floor=%s: %s", floor_id, exc)
        finally:
            self._refresh_tasks.pop(floor_id, None)

    async def _resync_loop(self) -> None:
        while True:
            await asyncio.sleep(HEATMAP_LIVE_RESYNC_SECONDS)
            floor_ids = {
                int(sub.floor_id)
                for _, sub in await self._snapshot_clients()
                if sub.floor_id is not None
            }
            for floor_id in floor_ids:
                self._queue_refresh(floor_id, None)

    def _schedule_notify(self, floor_id: int, area_id: Optional[int]) -> None:
        if self._loop is None:
            return
        self._loop.call_soon_threadsafe(self._queue_refresh, int(floor_id), area_id)

    def _listen_worker(self) -> None:
        database_url = os.getenv("DATABASE_HOST_URL")
        if not database_url:
            logger.error("[HeatmapLive] DATABASE_HOST_URL missing; LISTEN thread exiting")
            return

        conn = None
        while not self._stop_event.is_set():
            try:
                if conn is None:
                    conn = psycopg2.connect(database_url)
                    conn.set_isolation_level(ISOLATION_LEVEL_AUTOCOMMIT)
                    cur = conn.cursor()
                    cur.execute(f"LISTEN {HEATMAP_LIVE_NOTIFY_CHANNEL}")
                    cur.close()
                    logger.info("[HeatmapLive] Postgres LISTEN on %s", HEATMAP_LIVE_NOTIFY_CHANNEL)

                if select.select([conn], [], [], 0.25) == ([], [], []):
                    continue

                conn.poll()
                while conn.notifies:
                    notify = conn.notifies.pop(0)
                    try:
                        data = json.loads(notify.payload)
                        floor_id = data.get("floor_id")
                        area_id = data.get("area_id")
                        if floor_id is not None:
                            self._schedule_notify(int(floor_id), area_id)
                    except Exception as exc:
                        logger.warning("[HeatmapLive] Bad NOTIFY payload: %s", exc)
            except Exception as exc:
                logger.warning("[HeatmapLive] LISTEN error: %s", exc)
                if conn is not None:
                    try:
                        conn.close()
                    except Exception:
                        pass
                    conn = None
                self._stop_event.wait(1.0)

        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass

    def start(self, loop: asyncio.AbstractEventLoop) -> None:
        if self._listen_thread and self._listen_thread.is_alive():
            return
        self._loop = loop
        self._stop_event.clear()
        self._listen_thread = threading.Thread(
            target=self._listen_worker,
            name="heatmap-live-listen",
            daemon=True,
        )
        self._listen_thread.start()
        if self._resync_task is None or self._resync_task.done():
            self._resync_task = loop.create_task(self._resync_loop())

    def stop(self) -> None:
        if self._resync_task is not None:
            self._resync_task.cancel()
            self._resync_task = None
        for task in list(self._refresh_tasks.values()):
            task.cancel()
        self._refresh_tasks.clear()
        self._pending.clear()
        self._stop_event.set()
        if self._listen_thread:
            self._listen_thread.join(timeout=2.0)
            self._listen_thread = None


heatmap_live_hub = HeatmapLiveHub()
