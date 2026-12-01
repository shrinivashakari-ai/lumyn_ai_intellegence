"""
Build WebSocket payloads from live processor reads (live=True CRUD paths).

Values the processor does not answer are null; the listener cache is never used.
These calls do blocking LEAP I/O — run them off the event loop.
"""

from __future__ import annotations

import itertools
import threading
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from sqlalchemy.orm import Session

from app.crud.area import assemble_full_area_status
from app.crud.floor import (
    get_area_light_status_by_floor,
    get_area_occupancy_status_by_floor,
)


_seq_lock = threading.Lock()
_seq_counter = itertools.count(1)


def _next_seq() -> int:
    with _seq_lock:
        return next(_seq_counter)


def _processor_reachable(result: Dict[str, Any]) -> Optional[bool]:
    """True if any area reached its processor, False if all failed, None if unknown."""
    areas = result.get("areas")
    flags = (
        [a.get("processor_reachable") for a in areas if isinstance(a, dict)]
        if isinstance(areas, list)
        else [result.get("processor_reachable")]
    )
    if any(flag is True for flag in flags):
        return True
    if flags and all(flag is False for flag in flags):
        return False
    return None


def _envelope(message_type: str, result: Dict[str, Any]) -> Dict[str, Any]:
    """
    WebSocket contract (all variants): the data stays nested under "payload"
    (shared clients read message.payload); freshness metadata is added at the top
    level. "source" is always "live" because these are processor reads, never cache.
    "seq" is a process-wide increasing counter clients use to drop older messages.
    """
    return {
        "type": message_type,
        "payload": result,
        "source": "live",
        "live": True,
        "captured_at": datetime.now(timezone.utc).isoformat(),
        "seq": _next_seq(),
        "processor_reachable": _processor_reachable(result),
    }


def build_floor_light_message(db: Session, floor_id: int) -> Optional[Dict[str, Any]]:
    result = get_area_light_status_by_floor(db, floor_id, live=True)
    if result.get("status") != "success":
        return None
    return _envelope("floor_light", result)


def build_floor_occupancy_message(db: Session, floor_id: int) -> Optional[Dict[str, Any]]:
    result = get_area_occupancy_status_by_floor(db, floor_id, live=True)
    if result.get("status") != "success":
        return None
    return _envelope("floor_occupancy", result)


def build_area_status_message(db: Session, area_id: int) -> Optional[Dict[str, Any]]:
    result = assemble_full_area_status(db, area_id, live=True)
    if result.get("status") != "success":
        return None
    return _envelope("area_status", result)
