"""
Populate space_utilization_daily_fact using the same duration logic as the
existing dashboard API (get_space_utilization_by_area_from_logs_optimized).
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta
from typing import Iterable, List, Optional, Sequence

from sqlalchemy import func
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.crud.energy_stats_optimized import (
    compute_area_occupancy_timespans_from_logs,
    get_space_utilization_by_area_from_logs_optimized,
)
from app.models.area import Area
from app.models.occupancy_logs import OccupancyLog
from app.models.space_utilization_daily_fact import SpaceUtilizationDailyFact
from app.models.space_utilization_hourly_fact import SpaceUtilizationHourlyFact


def _day_bounds(day: date) -> tuple[datetime, datetime]:
    start = datetime.combine(day, time.min)
    end = datetime.combine(day, time.max).replace(microsecond=999999)
    return start, end


def _event_count_for_area_day(
    db: Session, area: Area, day: date, start: datetime, end: datetime
) -> int:
    query = db.query(func.count(OccupancyLog.id)).filter(
        OccupancyLog.event_time >= start,
        OccupancyLog.event_time <= end,
        OccupancyLog.occupation_status.in_(["Occupied", "Unoccupied"]),
    )
    if area.id:
        query = query.filter(OccupancyLog.area_id == area.id)
    else:
        query = query.filter(
            OccupancyLog.area_code == str(area.code),
            OccupancyLog.processor_id == area.processor_id,
        )
    return int(query.scalar() or 0)


def compute_utilization_for_area_day(
    db: Session, area: Area, day: date
) -> dict:
    """
    Returns occupied_seconds, available_seconds, utilization_pct for one area/day.
    Uses get_space_utilization_by_area_from_logs_optimized for parity with dashboards.
    """
    start, end = _day_bounds(day)
    result = get_space_utilization_by_area_from_logs_optimized(
        db,
        area_ids=[area.id],
        floor_ids=None,
        time_range="custom",
        start_date=start,
        end_date=end,
    )
    rows = result.get("utilized_area") or []
    if not rows:
        occupied_seconds = 0
        available_seconds = 0
        utilization_pct = 0.0
    else:
        row = rows[0]
        occupied_seconds = int(row.get("total_occupied_timespan") or 0)
        available_seconds = int(row.get("total_timespan") or 0)
        utilization_pct = float(row.get("occupied") or 0.0)

    event_count = _event_count_for_area_day(db, area, day, start, end)
    return {
        "occupied_seconds": occupied_seconds,
        "available_seconds": available_seconds,
        "utilization_pct": utilization_pct,
        "event_count": event_count,
    }


def upsert_space_utilization_daily_fact(
    db: Session,
    *,
    day: date,
    area: Area,
    occupied_seconds: int,
    available_seconds: int,
    event_count: int,
) -> None:
    now = datetime.utcnow()
    stmt = insert(SpaceUtilizationDailyFact).values(
        date=day,
        area_id=area.id,
        floor_id=area.floor_id,
        processor_id=area.processor_id,
        occupied_seconds=occupied_seconds,
        available_seconds=available_seconds,
        event_count=event_count,
        created_at=now,
        updated_at=now,
    )
    stmt = stmt.on_conflict_do_update(
        constraint="uq_space_utilization_daily_fact_date_area",
        set_={
            "floor_id": area.floor_id,
            "processor_id": area.processor_id,
            "occupied_seconds": occupied_seconds,
            "available_seconds": available_seconds,
            "event_count": event_count,
            "updated_at": now,
        },
    )
    db.execute(stmt)


def rollup_space_utilization_for_area_day(
    db: Session, area: Area, day: date, *, commit: bool = False
) -> None:
    metrics = compute_utilization_for_area_day(db, area, day)
    if metrics["available_seconds"] > 0:
        upsert_space_utilization_daily_fact(
            db,
            day=day,
            area=area,
            occupied_seconds=metrics["occupied_seconds"],
            available_seconds=metrics["available_seconds"],
            event_count=metrics["event_count"],
        )
    else:
        db.query(SpaceUtilizationDailyFact).filter(
            SpaceUtilizationDailyFact.date == day,
            SpaceUtilizationDailyFact.area_id == area.id,
        ).delete(synchronize_session=False)
    if commit:
        db.commit()


def _iter_days(start: date, end: date) -> Iterable[date]:
    current = start
    while current <= end:
        yield current
        current += timedelta(days=1)


def _resolve_areas(
    db: Session, area_ids: Optional[Sequence[int]] = None
) -> List[Area]:
    query = db.query(Area)
    if area_ids:
        query = query.filter(Area.id.in_(list(area_ids)))
    return query.all()


def _hourly_facts_for_area_events(
    events: Sequence[OccupancyLog],
    start: datetime,
    end: datetime,
    now: datetime,
) -> dict[datetime, list[int]]:
    facts: dict[datetime, list[int]] = {}
    ordered_events = sorted(
        (event for event in events if event.event_time is not None),
        key=lambda event: (event.event_time, event.id or 0),
    )
    for index, event in enumerate(ordered_events):
        if event.event_time is None:
            continue
        next_time = (
            ordered_events[index + 1].event_time
            if index + 1 < len(ordered_events)
            else now
        )
        if event.timespan is None:
            interval_end = next_time
        else:
            interval_end = event.event_time + timedelta(seconds=event.timespan)
            if next_time is not None:
                interval_end = min(interval_end, next_time)
        interval_end = min(interval_end, end, now)
        interval_start = max(event.event_time, start)
        if interval_end <= interval_start:
            continue

        bucket = interval_start.replace(minute=0, second=0, microsecond=0)
        while bucket <= interval_end:
            bucket_end = bucket + timedelta(hours=1)
            overlap_start = max(interval_start, bucket)
            overlap_end = min(interval_end, bucket_end)
            seconds = int((overlap_end - overlap_start).total_seconds())
            if seconds > 0:
                values = facts.setdefault(bucket, [0, 0, 0])
                values[1] += seconds
                if event.occupation_status == "Occupied":
                    values[0] += seconds
            if bucket_end >= interval_end:
                break
            bucket = bucket_end

    for event in ordered_events:
        if event.event_time and start <= event.event_time <= end:
            bucket = event.event_time.replace(minute=0, second=0, microsecond=0)
            facts.setdefault(bucket, [0, 0, 0])[2] += 1
    return {bucket: values for bucket, values in facts.items() if values[1] > 0}


def rollup_space_utilization_daily_facts(
    db: Session,
    *,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    days: Optional[int] = None,
    area_ids: Optional[Sequence[int]] = None,
    commit: bool = True,
) -> int:
    """
    Rebuild space_utilization_daily_fact for a date range.
    Returns number of rows upserted.
    """
    if end_date is None:
        end_date = date.today()
    if start_date is None:
        if days is None:
            days = 7
        start_date = end_date - timedelta(days=days - 1)

    if start_date > end_date:
        raise ValueError("start_date must be on or before end_date")

    areas = _resolve_areas(db, area_ids)
    if not areas:
        return 0

    # Remove stale rows before rebuilding so days with no tracked intervals remain
    # unknown instead of retaining a previous zero or obsolete observation.
    db.query(SpaceUtilizationDailyFact).filter(
        SpaceUtilizationDailyFact.date >= start_date,
        SpaceUtilizationDailyFact.date <= end_date,
        SpaceUtilizationDailyFact.area_id.in_([area.id for area in areas]),
    ).delete(synchronize_session=False)

    area_ids_list = [area.id for area in areas if area.id is not None]
    upserted = 0
    for day in _iter_days(start_date, end_date):
        start, end = _day_bounds(day)
        durations = compute_area_occupancy_timespans_from_logs(
            db,
            area_ids_list,
            start,
            end,
            datetime.now(),
            date_bounded=True,
        )
        event_counts = dict(
            db.query(OccupancyLog.area_id, func.count(OccupancyLog.id))
            .filter(
                OccupancyLog.area_id.in_(area_ids_list),
                OccupancyLog.event_time >= start,
                OccupancyLog.event_time <= end,
                OccupancyLog.occupation_status.in_(["Occupied", "Unoccupied"]),
            )
            .group_by(OccupancyLog.area_id)
            .all()
        )
        for area in areas:
            duration = durations.get(area.id, {})
            available_seconds = int(duration.get("total_timespan") or 0)
            if available_seconds <= 0:
                continue
            upsert_space_utilization_daily_fact(
                db,
                day=day,
                area=area,
                occupied_seconds=int(duration.get("occupied_timespan") or 0),
                available_seconds=available_seconds,
                event_count=int(event_counts.get(area.id, 0)),
            )
            upserted += 1

    if commit:
        db.commit()
    return upserted


def rollup_space_utilization_hourly_facts(
    db: Session,
    *,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    days: Optional[int] = None,
    area_ids: Optional[Sequence[int]] = None,
    commit: bool = True,
) -> int:
    """Rebuild hourly duration facts, clipping observed intervals to each hour."""
    now = datetime.now()
    if end_date is None:
        end_date = now.date()
    if start_date is None:
        if days is None:
            days = 7
        start_date = end_date - timedelta(days=days - 1)
    if start_date > end_date:
        raise ValueError("start_date must be on or before end_date")

    areas = _resolve_areas(db, area_ids)
    if not areas:
        return 0
    ids = [area.id for area in areas if area.id is not None]
    start = datetime.combine(start_date, time.min)
    end = min(datetime.combine(end_date, time.max), now)
    first_bucket = start.replace(minute=0, second=0, microsecond=0)
    last_bucket = end.replace(minute=0, second=0, microsecond=0)

    db.query(SpaceUtilizationHourlyFact).filter(
        SpaceUtilizationHourlyFact.bucket >= first_bucket,
        SpaceUtilizationHourlyFact.bucket <= last_bucket,
        SpaceUtilizationHourlyFact.area_id.in_(ids),
    ).delete(synchronize_session=False)

    # A prior event can define the start state or an interval crossing the
    # requested boundary. Fetch it separately, then all events in the range.
    prior_events = (
        db.query(OccupancyLog)
        .filter(
            OccupancyLog.area_id.in_(ids),
            OccupancyLog.event_time < start,
            OccupancyLog.occupation_status.in_(["Occupied", "Unoccupied"]),
        )
        .distinct(OccupancyLog.area_id)
        .order_by(OccupancyLog.area_id, OccupancyLog.event_time.desc(), OccupancyLog.id.desc())
        .all()
    )
    in_range_events = (
        db.query(OccupancyLog)
        .filter(
            OccupancyLog.area_id.in_(ids),
            OccupancyLog.event_time >= start,
            OccupancyLog.event_time <= end,
            OccupancyLog.occupation_status.in_(["Occupied", "Unoccupied"]),
        )
        .order_by(OccupancyLog.area_id, OccupancyLog.event_time, OccupancyLog.id)
        .all()
    )
    events_by_area: dict[int, list[OccupancyLog]] = {area_id: [] for area_id in ids}
    for event in prior_events + in_range_events:
        if event.area_id in events_by_area:
            events_by_area[event.area_id].append(event)

    area_by_id = {area.id: area for area in areas}
    facts: dict[tuple[datetime, int], list[int]] = {}
    for area_id, events in events_by_area.items():
        area_facts = _hourly_facts_for_area_events(
            events, start, end, now
        )
        for bucket, values in area_facts.items():
            facts[(bucket, area_id)] = values

    timestamp = datetime.utcnow()
    upserted = 0
    for (bucket, area_id), (occupied, observed, event_count) in facts.items():
        if observed <= 0:
            continue
        area = area_by_id[area_id]
        db.add(
            SpaceUtilizationHourlyFact(
                bucket=bucket,
                area_id=area_id,
                floor_id=area.floor_id,
                processor_id=area.processor_id,
                occupied_seconds=occupied,
                available_seconds=observed,
                event_count=event_count,
                created_at=timestamp,
                updated_at=timestamp,
            )
        )
        upserted += 1

    if commit:
        db.commit()
    return upserted


def rollup_space_utilization_single_day(
    db: Session,
    day: date,
    area_ids: Optional[Sequence[int]] = None,
    *,
    commit: bool = True,
) -> int:
    return rollup_space_utilization_daily_facts(
        db,
        start_date=day,
        end_date=day,
        area_ids=area_ids,
        commit=commit,
    )
