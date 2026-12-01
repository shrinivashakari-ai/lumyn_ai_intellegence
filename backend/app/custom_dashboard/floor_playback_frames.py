"""Floor Plan Playback frames service (Phase 7).

Builds timestamped area value frames from area_energy_stats / area_occupancy_stats.

Each frame is densified with last-known carry-forward so scrubbing matches
Floorplan-style full-floor coloring (not sparse single-area snapshots).
"""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from app.models.area import Area
from app.models.area_energy_stats import AreaEnergyStat
from app.models.area_occupancy_stats import AreaOccupancyStat
from app.models.floor import Floor


INTERVAL_15MIN = "15min"
INTERVAL_HOUR = "hour"
INTERVAL_DAY = "day"

PLAYBACK_ENERGY = "energy"
PLAYBACK_OCCUPANCY = "occupancy"

MAX_FRAMES = 2000


def _parse_dt(value: str | datetime | None) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        dt = value
    else:
        text = str(value).strip()
        if not text:
            return None
        if text.endswith("Z"):
            text = text[:-1] + "+00:00"
        try:
            dt = datetime.fromisoformat(text)
        except ValueError:
            try:
                dt = datetime.strptime(text[:19], "%Y-%m-%dT%H:%M:%S")
            except ValueError:
                try:
                    dt = datetime.strptime(text[:10], "%Y-%m-%d")
                except ValueError:
                    return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def _bucket_key(dt: datetime, interval: str) -> datetime:
    dt = dt.astimezone(timezone.utc)
    if interval == INTERVAL_DAY:
        return dt.replace(hour=0, minute=0, second=0, microsecond=0)
    if interval == INTERVAL_HOUR:
        return dt.replace(minute=0, second=0, microsecond=0)
    # 15 minutes
    minute = (dt.minute // 15) * 15
    return dt.replace(minute=minute, second=0, microsecond=0)


def _energy_value(row: AreaEnergyStat, metric: str) -> float | None:
    if metric == "energy_consumed":
        val = row.energy_consumed_in_Wh
        return float(val) if val is not None else None

    # Default: energy_savings percent
    current = row.instantaneous_power
    maximum = row.instantaneous_max_power
    if current is not None and maximum is not None and float(maximum) > 0:
        return round(((float(maximum) - float(current)) / float(maximum)) * 100.0, 2)

    saved = row.energy_saved_in_Wh
    consumed = row.energy_consumed_in_Wh
    if saved is not None and consumed is not None:
        total = float(saved) + float(consumed)
        if total > 0:
            return round((float(saved) / total) * 100.0, 2)
    return None


def densify_frames_with_carry_forward(
    ordered_keys: list[datetime],
    buckets: dict[datetime, dict[int, Any]],
    area_ids: list[int],
    initial_state: dict[int, Any] | None = None,
) -> list[dict[str, Any]]:
    """Emit one dense frame per bucket: last-known value carried for every area.

    Areas with no known value yet are omitted (frontend uses baseline/transparent).
    Once an area has a sample, later frames keep that value until updated.
    """
    last: dict[int, Any] = dict(initial_state or {})
    frames: list[dict[str, Any]] = []
    for key in ordered_keys:
        last.update(buckets.get(key) or {})
        frames.append(
            {
                "timestamp": key.isoformat(),
                "areas": [
                    {"area_id": aid, "value": last[aid]}
                    for aid in sorted(area_ids)
                    if aid in last and last[aid] is not None and last[aid] != ""
                ],
            }
        )
    return frames


def _seed_occupancy_before(
    db: Session, area_ids: list[int], start_dt: datetime
) -> dict[int, Any]:
    """Latest occupancy status per area strictly before the playback window."""
    if not area_ids:
        return {}
    rows = (
        db.query(AreaOccupancyStat)
        .filter(
            AreaOccupancyStat.area_id.in_(area_ids),
            AreaOccupancyStat.created_at < start_dt,
            AreaOccupancyStat.occupancy_status.isnot(None),
        )
        .order_by(AreaOccupancyStat.created_at.asc())
        .all()
    )
    seeded: dict[int, Any] = {}
    for row in rows:
        if row.area_id is None:
            continue
        seeded[int(row.area_id)] = row.occupancy_status
    return seeded


def _seed_energy_before(
    db: Session, area_ids: list[int], start_dt: datetime, metric_key: str
) -> dict[int, Any]:
    """Latest energy metric per area strictly before the playback window."""
    if not area_ids:
        return {}
    rows = (
        db.query(AreaEnergyStat)
        .filter(
            AreaEnergyStat.area_id.in_(area_ids),
            AreaEnergyStat.created_at < start_dt,
        )
        .order_by(AreaEnergyStat.created_at.asc())
        .all()
    )
    seeded: dict[int, Any] = {}
    for row in rows:
        if row.area_id is None:
            continue
        val = _energy_value(row, metric_key)
        if val is None:
            continue
        seeded[int(row.area_id)] = val
    return seeded


def build_floor_playback_frames(
    db: Session,
    *,
    floor_id: int,
    playback_type: str,
    metric: str,
    interval: str,
    start: str | datetime,
    end: str | datetime,
) -> dict[str, Any]:
    floor = db.query(Floor).filter(Floor.id == floor_id).one_or_none()
    if floor is None:
        raise LookupError("Floor not found")

    start_dt = _parse_dt(start)
    end_dt = _parse_dt(end)
    if start_dt is None or end_dt is None:
        raise ValueError("Valid start and end are required")

    interval_key = str(interval or INTERVAL_15MIN).lower()
    if interval_key not in {INTERVAL_15MIN, INTERVAL_HOUR, INTERVAL_DAY}:
        interval_key = INTERVAL_15MIN

    playback = str(playback_type or PLAYBACK_ENERGY).lower()
    if playback not in {PLAYBACK_ENERGY, PLAYBACK_OCCUPANCY}:
        playback = PLAYBACK_ENERGY

    areas = db.query(Area).filter(Area.floor_id == floor_id).all()
    area_ids = [a.id for a in areas]
    if not area_ids:
        return {
            "frames": [],
            "meta": {
                "count": 0,
                "interval": interval_key,
                "floor_id": floor_id,
                "playback_type": playback,
                "metric": metric,
                "empty": True,
                "densified": True,
            },
        }

    # bucket -> area_id -> aggregated value
    buckets: dict[datetime, dict[int, Any]] = defaultdict(dict)
    counts: dict[datetime, dict[int, int]] = defaultdict(lambda: defaultdict(int))
    sums: dict[datetime, dict[int, float]] = defaultdict(lambda: defaultdict(float))

    metric_key = metric or "energy_savings"
    if playback == PLAYBACK_OCCUPANCY:
        rows = (
            db.query(AreaOccupancyStat)
            .filter(
                AreaOccupancyStat.area_id.in_(area_ids),
                AreaOccupancyStat.created_at >= start_dt,
                AreaOccupancyStat.created_at <= end_dt,
            )
            .order_by(AreaOccupancyStat.created_at.asc())
            .all()
        )
        for row in rows:
            if row.created_at is None:
                continue
            key = _bucket_key(row.created_at, interval_key)
            # last status in bucket wins
            buckets[key][int(row.area_id)] = row.occupancy_status
        initial_state = _seed_occupancy_before(db, area_ids, start_dt)
    else:
        rows = (
            db.query(AreaEnergyStat)
            .filter(
                AreaEnergyStat.area_id.in_(area_ids),
                AreaEnergyStat.created_at >= start_dt,
                AreaEnergyStat.created_at <= end_dt,
            )
            .order_by(AreaEnergyStat.created_at.asc())
            .all()
        )
        for row in rows:
            if row.created_at is None or row.area_id is None:
                continue
            key = _bucket_key(row.created_at, interval_key)
            val = _energy_value(row, metric_key)
            if val is None:
                continue
            aid = int(row.area_id)
            sums[key][aid] += float(val)
            counts[key][aid] += 1

        for key, area_map in sums.items():
            for aid, total in area_map.items():
                n = counts[key][aid] or 1
                buckets[key][aid] = round(total / n, 2)
        initial_state = _seed_energy_before(db, area_ids, start_dt, metric_key)

    # Sparse timeline (only buckets with samples), dense area list per frame.
    ordered_keys = sorted(buckets.keys())
    if len(ordered_keys) > MAX_FRAMES:
        ordered_keys = ordered_keys[:MAX_FRAMES]

    frames = densify_frames_with_carry_forward(
        ordered_keys, buckets, area_ids, initial_state=initial_state
    )

    # Window empty but prior state exists — one opening frame so floor is not blank.
    if not frames and initial_state:
        frames = [
            {
                "timestamp": start_dt.isoformat(),
                "areas": [
                    {"area_id": aid, "value": initial_state[aid]}
                    for aid in sorted(area_ids)
                    if aid in initial_state
                    and initial_state[aid] is not None
                    and initial_state[aid] != ""
                ],
            }
        ]

    return {
        "frames": frames,
        "meta": {
            "count": len(frames),
            "interval": interval_key,
            "floor_id": floor_id,
            "playback_type": playback,
            "metric": metric
            or (
                "occupancy_status"
                if playback == PLAYBACK_OCCUPANCY
                else "energy_savings"
            ),
            "empty": len(frames) == 0,
            "densified": True,
            "carry_forward": True,
            "start": start_dt.isoformat(),
            "end": end_dt.isoformat(),
        },
    }
