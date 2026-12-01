from __future__ import annotations

import re
from datetime import date, datetime, time, timedelta, timezone
from math import isfinite
from typing import Any, cast
from zoneinfo import ZoneInfo

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.intelligence.service import MAX_VISIBLE_AREAS, _is_meeting_room_label
from app.intelligence.time_range import (
    json_safe_period,
    parse_after_hours_reporting_period,
    period_to_datetimes,
)
from app.models.area import Area
from app.models.area_group import AreaGroup, AreaGroupMapping
from app.models.occupancy_logs import OccupancyLog

_VALID_OCCUPANCY = {"occupied", "unoccupied"}
_GENERIC_ROOM_LABELS = {
    "meeting room",
    "meeting rooms",
    "conference room",
    "conference rooms",
    "boardroom",
    "boardrooms",
    "board room",
    "board rooms",
    "huddle room",
    "huddle rooms",
}


def _utc(value: datetime) -> datetime:
    return value.astimezone(timezone.utc)


def _period_dates(
    period: dict[str, Any],
    now: datetime,
    timezone_name: str,
) -> tuple[date, date, datetime, datetime, datetime, datetime]:
    database_start, database_end = period_to_datetimes(
        period,
        now=now,
        timezone_name=timezone_name,
    )
    zone = ZoneInfo(timezone_name)
    fallback_start = _utc(database_start).astimezone(zone).date()
    fallback_end = (_utc(database_end) - timedelta(microseconds=1)).astimezone(zone).date()
    raw_start = period.get("start_date")
    raw_end = period.get("end_date")
    start_day = (
        raw_start
        if isinstance(raw_start, date)
        else date.fromisoformat(str(raw_start))
        if raw_start
        else fallback_start
    )
    end_day = (
        raw_end
        if isinstance(raw_end, date)
        else date.fromisoformat(str(raw_end))
        if raw_end
        else fallback_end
    )
    start_utc = datetime.combine(start_day, time.min, tzinfo=zone).astimezone(timezone.utc)
    end_utc = datetime.combine(
        end_day + timedelta(days=1),
        time.min,
        tzinfo=zone,
    ).astimezone(timezone.utc)
    return start_day, end_day, database_start, database_end, start_utc, end_utc


def _local_boundary(
    local_day: date,
    local_time: time,
    zone: ZoneInfo,
    *,
    fold: int,
) -> datetime | None:
    naive = datetime.combine(local_day, local_time)
    local = naive.replace(tzinfo=zone, fold=fold)
    round_trip = local.astimezone(timezone.utc).astimezone(zone)
    if round_trip.replace(tzinfo=None) != naive:
        return None
    return local.astimezone(timezone.utc)


def _merge_intervals(
    intervals: list[tuple[datetime, datetime]],
) -> list[tuple[datetime, datetime]]:
    merged: list[tuple[datetime, datetime]] = []
    for start, end in sorted(intervals):
        if start >= end:
            continue
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged


def _working_windows(
    start_day: date,
    end_day: date,
    start_utc: datetime,
    end_utc: datetime,
    schedule: dict[str, Any],
    timezone_name: str,
) -> tuple[list[tuple[datetime, datetime]], int]:
    zone = ZoneInfo(timezone_name)
    start_time = time.fromisoformat(schedule["start"])
    end_time = time.fromisoformat(schedule["end"])
    days = set(schedule["days"])
    windows: list[tuple[datetime, datetime]] = []
    invalid_windows = 0

    shift_day = start_day - timedelta(days=1)
    while shift_day <= end_day:
        if shift_day.strftime("%A").casefold() in days:
            next_day = shift_day + timedelta(days=1)
            end_day_for_shift = shift_day if start_time < end_time else next_day
            start_fold = 0
            end_fold = 1
            start = _local_boundary(
                shift_day,
                start_time,
                zone,
                fold=start_fold,
            )
            end = _local_boundary(
                end_day_for_shift,
                end_time,
                zone,
                fold=end_fold,
            )
            if start is None or end is None or start >= end:
                invalid_windows += 1
            else:
                clipped_start = max(start, start_utc)
                clipped_end = min(end, end_utc)
                if clipped_start < clipped_end:
                    windows.append((clipped_start, clipped_end))
        shift_day += timedelta(days=1)
    return _merge_intervals(windows), invalid_windows


def _after_hours_segments(
    start: datetime,
    end: datetime,
    working_windows: list[tuple[datetime, datetime]],
) -> list[tuple[datetime, datetime]]:
    segments: list[tuple[datetime, datetime]] = []
    cursor = start
    for work_start, work_end in working_windows:
        if work_end <= cursor:
            continue
        if work_start >= end:
            break
        if cursor < work_start:
            segments.append((cursor, min(work_start, end)))
        cursor = max(cursor, work_end)
        if cursor >= end:
            break
    if cursor < end:
        segments.append((cursor, end))
    return segments


def _edge_rows(
    db: Session,
    area_ids: list[int],
    boundary: datetime,
    *,
    before: bool,
) -> list[OccupancyLog]:
    ordering = (
        (OccupancyLog.event_time.desc(), OccupancyLog.id.desc())
        if before
        else (OccupancyLog.event_time.asc(), OccupancyLog.id.asc())
    )
    ranked = (
        db.query(
            OccupancyLog.id.label("id"),
            func.row_number()
            .over(partition_by=OccupancyLog.area_id, order_by=ordering)
            .label("row_number"),
        )
        .filter(OccupancyLog.area_id.in_(area_ids))
        .filter(OccupancyLog.event_time.is_not(None))
        .filter(
            OccupancyLog.event_time < boundary
            if before
            else OccupancyLog.event_time >= boundary
        )
        .subquery()
    )
    return (
        db.query(OccupancyLog)
        .join(ranked, ranked.c.id == OccupancyLog.id)
        .filter(ranked.c.row_number == 1)
        .all()
    )


def _occupancy_rows(
    db: Session,
    area_ids: list[int],
    start: datetime,
    end: datetime,
) -> dict[int, list[OccupancyLog]]:
    if not area_ids:
        return {}
    rows = (
        _edge_rows(db, area_ids, start, before=True)
        + db.query(OccupancyLog)
        .filter(OccupancyLog.area_id.in_(area_ids))
        .filter(OccupancyLog.event_time >= start)
        .filter(OccupancyLog.event_time < end)
        .all()
        + _edge_rows(db, area_ids, end, before=False)
    )
    unique_rows = {row.id: row for row in rows if row.id is not None}
    grouped: dict[int, list[OccupancyLog]] = {}
    for row in unique_rows.values():
        if row.area_id is not None:
            grouped.setdefault(cast(int, row.area_id), []).append(row)
    for events in grouped.values():
        events.sort(key=lambda row: (row.event_time, row.id or 0))
    return grouped


def _segments_for_area(
    events: list[OccupancyLog],
    period_start: datetime,
    period_end: datetime,
) -> tuple[list[tuple[str, datetime, datetime]], int]:
    segments: list[tuple[str, datetime, datetime]] = []
    incomplete = 0
    for index, event in enumerate(events):
        if event.event_time is None:
            incomplete += 1
            continue
        start = _utc(cast(datetime, event.event_time))
        if start >= period_end:
            continue
        status = (event.occupation_status or "").strip().casefold()
        if status not in _VALID_OCCUPANCY:
            next_event = events[index + 1] if index + 1 < len(events) else None
            next_time = (
                _utc(cast(datetime, next_event.event_time))
                if next_event is not None and next_event.event_time is not None
                else None
            )
            if next_time is None or next_time > period_start:
                incomplete += 1
            continue
        next_event = events[index + 1] if index + 1 < len(events) else None
        next_time = (
            _utc(cast(datetime, next_event.event_time))
            if next_event is not None and next_event.event_time is not None
            else None
        )

        if event.timespan is not None:
            try:
                seconds = float(cast(int, event.timespan))
            except (TypeError, ValueError):
                if next_time is None or next_time > period_start:
                    incomplete += 1
                continue
            if not isfinite(seconds) or seconds <= 0:
                if next_time is None or next_time > period_start:
                    incomplete += 1
                continue
            end = start + timedelta(seconds=seconds)
            if next_time is not None and start < next_time < end:
                end = next_time
        elif (
            next_event is not None
            and next_time is not None
            and next_time > start
            and (next_event.occupation_status or "").strip().casefold()
            in _VALID_OCCUPANCY
            and (next_event.occupation_status or "").strip().casefold() != status
        ):
            end = next_time
        else:
            if next_time is None or next_time > period_start:
                incomplete += 1
            continue

        if start < end:
            segments.append((status, start, end))
        else:
            if end > period_start:
                incomplete += 1
    return segments, incomplete


def _covered_seconds(
    segments: list[tuple[str, datetime, datetime]],
    start: datetime,
    end: datetime,
) -> int:
    clipped = [
        (max(interval_start, start), min(interval_end, end))
        for _, interval_start, interval_end in segments
        if interval_start < end and interval_end > start
    ]
    return int(
        sum(
            (interval_end - interval_start).total_seconds()
            for interval_start, interval_end in _merge_intervals(clipped)
        )
    )


def _normalize_room_label(value: str) -> str:
    return re.sub(r"\s+", " ", value.casefold().replace("_", " ").replace("-", " ")).strip()


def _historical_rooms(
    db: Session,
    floor_ids: list[int],
) -> tuple[dict[tuple[int, str, str], dict[str, Any]], int]:
    if not floor_ids:
        return {}, 0
    area_rows = (
        db.query(Area.id, Area.floor_id, Area.name)
        .filter(Area.floor_id.in_(floor_ids))
        .order_by(Area.floor_id, Area.id)
        .limit(MAX_VISIBLE_AREAS + 1)
        .all()
    )
    if len(area_rows) > MAX_VISIBLE_AREAS:
        raise ValueError("Historical after-hours report exceeds the authorized area limit.")
    area_ids = [row.id for row in area_rows]
    group_rows = (
        db.query(AreaGroup.name, AreaGroupMapping.area_id)
        .join(AreaGroupMapping, AreaGroupMapping.group_id == AreaGroup.id)
        .join(Area, Area.id == AreaGroupMapping.area_id)
        .filter(AreaGroupMapping.area_id.in_(area_ids))
        .filter(Area.floor_id.in_(floor_ids))
        .all()
        if area_ids
        else []
    )
    labels_by_area: dict[int, set[str]] = {}
    for group_name, area_id in group_rows:
        if area_id is not None and isinstance(group_name, str):
            labels_by_area.setdefault(area_id, set()).add(group_name)

    rooms: dict[tuple[int, str, str], dict[str, Any]] = {}
    missing_names = 0
    for row in area_rows:
        labels = [
            label
            for label in labels_by_area.get(row.id, set())
            if _is_meeting_room_label(label)
        ]
        area_name = (row.name or "").strip()
        area_is_room = _is_meeting_room_label(area_name)
        if not area_is_room and not labels:
            continue
        if row.floor_id is None:
            missing_names += 1
            continue

        specific_group = next(
            (
                label
                for label in sorted(labels, key=str.casefold)
                if _normalize_room_label(label) not in _GENERIC_ROOM_LABELS
            ),
            None,
        )
        if area_is_room:
            key = (row.floor_id, "area", str(row.id))
            room_name = area_name
            area_label = "—"
        elif specific_group:
            key = (
                row.floor_id,
                "group",
                _normalize_room_label(specific_group),
            )
            room_name = specific_group.strip()
            area_label = area_name or "Not available"
        elif area_name:
            key = (row.floor_id, "area", str(row.id))
            room_name = area_name
            area_label = "—"
        else:
            missing_names += 1
            continue

        room = rooms.setdefault(
            key,
            {
                "floor_id": row.floor_id,
                "meeting_room": room_name,
                "area_names": set(),
                "area_ids": set(),
            },
        )
        room["area_ids"].add(row.id)
        if area_label != "—":
            room["area_names"].add(area_label)

    for room in rooms.values():
        room["area"] = ", ".join(sorted(room.pop("area_names"))) or "—"
        room["area_ids"] = sorted(room["area_ids"])
    return rooms, missing_names


def build_historical_after_hours_meeting_rooms_report(
    db: Session,
    overview: dict[str, Any],
    employee_working_hours: dict[str, Any] | None,
    timezone_name: str,
    question: str,
    parsed_period: dict[str, Any] | None = None,
    now: datetime | None = None,
    employee_working_hours_by_floor: dict[int, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    captured_at = now or datetime.now(timezone.utc)
    floors = (overview.get("scope") or {}).get("floors") or []
    floor_by_id = {floor["id"]: floor for floor in floors if floor.get("id") is not None}
    floor_schedules = employee_working_hours_by_floor or {}
    schedules: dict[int, dict[str, Any]] = {}
    periods: dict[int, dict[str, Any]] = {}
    bounds: dict[int, tuple[datetime, datetime, datetime, datetime]] = {}
    unconfigured_floor_ids: set[int] = set()

    for floor_id, floor in floor_by_id.items():
        schedule = floor_schedules.get(floor_id) or employee_working_hours
        if schedule is None:
            unconfigured_floor_ids.add(floor_id)
            continue
        floor_timezone = schedule.get("timezone") or timezone_name
        period = parse_after_hours_reporting_period(
            question,
            today=captured_at.astimezone(ZoneInfo(floor_timezone)).date(),
            parsed_period=parsed_period,
        )
        if not period.get("supported"):
            continue
        try:
            start_day, end_day, db_start, db_end, start_utc, end_utc = _period_dates(
                period,
                captured_at,
                floor_timezone,
            )
        except ValueError:
            continue
        schedules[floor_id] = schedule
        periods[floor_id] = {
            **period,
            "start_date": start_day,
            "end_date": end_day,
            "timezone": floor_timezone,
        }
        bounds[floor_id] = (db_start, db_end, start_utc, end_utc)

    period_probe = parse_after_hours_reporting_period(
        question,
        today=captured_at.astimezone(ZoneInfo(timezone_name)).date(),
        parsed_period=parsed_period,
    )
    summary: dict[str, Any] = {
        "mode": "historical",
        "period_label": period_probe.get("label"),
        "period": json_safe_period(period_probe),
        "period_by_floor": [],
        "timezone": timezone_name,
        "employee_hours_configured": bool(schedules),
        "working_hours": employee_working_hours,
        "working_hours_by_floor": [],
        "last_updated": captured_at.isoformat(),
        "verified_meeting_rooms": None,
        "verified_meeting_rooms_lower_bound": 0,
        "floors_covered": 0,
        "total_verified_after_hours_seconds": None,
        "coverage_status": "unavailable",
        "unconfigured_floors": len(unconfigured_floor_ids),
        "rooms_without_history": 0,
        "rooms_with_incomplete_history": 0,
        "rooms_without_room_mapping": 0,
        "invalid_schedule_windows": 0,
    }

    if not floor_by_id:
        return {
            "summary": summary,
            "records": [],
            "availability": "unavailable",
            "data_quality": {
                "status": "unavailable",
                "note": "No authorized floors are available for this report.",
            },
            "source": "authorized occupancy transition history",
        }

    if not schedules:
        return {
            "summary": summary,
            "records": [],
            "availability": "unavailable",
            "data_quality": {
                "status": "unavailable",
                "note": (
                    "Employee working hours are not configured for the authorized "
                    "floors, so historical after-hours occupancy cannot be classified."
                ),
                "floors_without_schedule": [
                    floor_by_id[floor_id].get("name") or "Unknown floor"
                    for floor_id in sorted(unconfigured_floor_ids)
                ],
            },
            "source": "authorized occupancy transition history",
        }

    rooms, missing_room_names = _historical_rooms(db, list(floor_by_id))
    candidate_floor_ids = {
        room["floor_id"] for room in rooms.values()
    }
    floors_without_room_mapping = set(floor_by_id) - candidate_floor_ids
    summary["rooms_without_room_mapping"] = missing_room_names
    configured_floor_ids = set(schedules)
    relevant_area_ids = sorted(
        {
            area_id
            for room in rooms.values()
            if room["floor_id"] in configured_floor_ids
            for area_id in room["area_ids"]
        }
    )

    if not periods:
        return {
            "summary": summary,
            "records": [],
            "availability": "unavailable",
            "data_quality": {
                "status": "unavailable",
                "note": str(period_probe.get("reason") or "The requested reporting period is unavailable."),
                "needs_clarification": bool(period_probe.get("needs_clarification")),
            },
            "source": "authorized occupancy transition history",
        }

    query_area_ids = relevant_area_ids
    overall_start = min((bounds[floor_id][0] for floor_id in bounds), default=None)
    overall_end = max((bounds[floor_id][1] for floor_id in bounds), default=None)
    events_by_area = (
        _occupancy_rows(db, query_area_ids, overall_start, overall_end)
        if query_area_ids and overall_start is not None and overall_end is not None
        else {}
    )

    room_records: list[dict[str, Any]] = []
    incomplete_rooms = 0
    rooms_without_history = 0
    floors_covered: set[int] = set()
    invalid_schedule_windows = 0
    floor_room_ids: dict[int, list[tuple[int, str, str]]] = {}
    for room_key, room in rooms.items():
        floor_room_ids.setdefault(room["floor_id"], []).append(room_key)

    for floor_id, schedule in schedules.items():
        floor = floor_by_id[floor_id]
        floor_timezone = schedule.get("timezone") or timezone_name
        floor_period = periods[floor_id]
        db_start, db_end, start_utc, end_utc = bounds[floor_id]
        windows, bad_windows = _working_windows(
            floor_period["start_date"],
            floor_period["end_date"],
            start_utc,
            end_utc,
            schedule,
            floor_timezone,
        )
        invalid_schedule_windows += bad_windows
        summary["working_hours_by_floor"].append(
            {
                "floor_id": floor_id,
                "floor": floor.get("name") or "Unknown floor",
                "timezone": floor_timezone,
                "working_hours": schedule,
                "override": floor_id in floor_schedules,
            }
        )
        summary["period_by_floor"].append(
            {
                "floor_id": floor_id,
                "floor": floor.get("name") or "Unknown floor",
                "start_date": floor_period["start_date"].isoformat(),
                "end_date": floor_period["end_date"].isoformat(),
                "timezone": floor_timezone,
            }
        )
        if bad_windows:
            continue

        floor_complete = bool(floor_room_ids.get(floor_id))
        for room_key in floor_room_ids.get(floor_id, []):
            room = rooms[room_key]
            verified_after_hours: list[tuple[datetime, datetime]] = []
            room_coverage_complete = True
            for area_id in room["area_ids"]:
                events = events_by_area.get(area_id, [])
                if not events:
                    rooms_without_history += 1
                    room_coverage_complete = False
                    continue
                segments, incomplete_count = _segments_for_area(
                    events,
                    start_utc,
                    end_utc,
                )
                clipped_coverage = _covered_seconds(segments, start_utc, end_utc)
                coverage_complete = (
                    clipped_coverage
                    >= int((end_utc - start_utc).total_seconds())
                    and incomplete_count == 0
                )
                room_coverage_complete = room_coverage_complete and coverage_complete
                occupied_segments = [
                    (max(start, start_utc), min(end, end_utc))
                    for status, start, end in segments
                    if status == "occupied" and start < end_utc and end > start_utc
                ]
                for occupied_start, occupied_end in occupied_segments:
                    verified_after_hours.extend(
                        _after_hours_segments(occupied_start, occupied_end, windows)
                    )

            if not room_coverage_complete:
                incomplete_rooms += 1
                floor_complete = False
            merged_after_hours = _merge_intervals(verified_after_hours)
            duration_seconds = int(
                sum((end - start).total_seconds() for start, end in merged_after_hours)
            )
            if duration_seconds <= 0:
                continue
            room_records.append(
                {
                    "meeting_room": room["meeting_room"],
                    "floor_id": floor_id,
                    "floor": floor.get("name") or "Unknown floor",
                    "area": room["area"],
                    "after_hours_occupancy": "Verified occupied",
                    "verified_duration_seconds": duration_seconds,
                    "first_verified_at": merged_after_hours[0][0]
                    .astimezone(ZoneInfo(floor_timezone))
                    .isoformat(),
                    "last_verified_at": merged_after_hours[-1][1]
                    .astimezone(ZoneInfo(floor_timezone))
                    .isoformat(),
                    "timezone": floor_timezone,
                    "coverage_status": (
                        "verified" if room_coverage_complete else "partial"
                    ),
                    "area_ids": room["area_ids"],
                }
            )
        if floor_complete and floor_id not in unconfigured_floor_ids:
            floors_covered.add(floor_id)

    room_records.sort(
        key=lambda row: (row["floor"].casefold(), row["meeting_room"].casefold())
    )
    has_room_mapping_gaps = bool(missing_room_names or floors_without_room_mapping)
    partial = bool(
        unconfigured_floor_ids
        or invalid_schedule_windows
        or incomplete_rooms
        or rooms_without_history
        or has_room_mapping_gaps
        or len(candidate_floor_ids - configured_floor_ids) > 0
    )
    availability = "partial" if partial else "available"
    summary.update(
        {
            "verified_meeting_rooms": (
                None if partial else len(room_records)
            ),
            "verified_meeting_rooms_lower_bound": len(room_records),
            "floors_covered": len(floors_covered),
            "total_verified_after_hours_seconds": (
                sum(row["verified_duration_seconds"] for row in room_records)
                if room_records or not partial
                else None
            ),
            "duration_is_lower_bound": partial,
            "coverage_status": availability,
            "unconfigured_floors": len(unconfigured_floor_ids),
            "rooms_without_history": rooms_without_history,
            "rooms_with_incomplete_history": incomplete_rooms,
            "rooms_without_room_mapping": missing_room_names,
            "floors_without_room_mapping": len(floors_without_room_mapping),
            "invalid_schedule_windows": invalid_schedule_windows,
            "floors_affected": len({row["floor_id"] for row in room_records}),
        }
    )
    if partial:
        limitations = []
        if unconfigured_floor_ids:
            limitations.append(
                f"{len(unconfigured_floor_ids)} authorized floor(s) lack working-hour configuration"
            )
        if rooms_without_history or incomplete_rooms:
            limitations.append(
                "some room occupancy logs do not provide complete interval coverage"
            )
        if has_room_mapping_gaps:
            limitations.append(
                "meeting-room labels or mappings are incomplete for "
                f"{len(floors_without_room_mapping)} authorized floor(s)"
            )
        if invalid_schedule_windows:
            limitations.append(
                "one or more local working-hour boundaries could not be resolved"
            )
        note = (
            "Partial historical coverage: "
            + "; ".join(limitations)
            + ". Verified rows are lower bounds; missing intervals are not inferred."
        )
    elif room_records:
        note = (
            "All mapped meeting rooms have complete occupancy-log coverage for the "
            "selected period. Rows include only verified occupied intervals overlapping "
            "configured after-hours windows."
        )
    else:
        note = (
            "Complete occupancy-log coverage found no meeting rooms occupied outside "
            "configured employee working hours during the selected period."
        )
    return {
        "summary": summary,
        "records": room_records,
        "availability": availability,
        "data_quality": {
            "status": availability,
            "note": note,
            "floors_without_schedule": [
                floor_by_id[floor_id].get("name") or "Unknown floor"
                for floor_id in sorted(unconfigured_floor_ids)
            ],
            "floors_without_room_mapping": [
                floor_by_id[floor_id].get("name") or "Unknown floor"
                for floor_id in sorted(floors_without_room_mapping)
            ],
        },
        "source": "authorized occupancy transition history",
    }
