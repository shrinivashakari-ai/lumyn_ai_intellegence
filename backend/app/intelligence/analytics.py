from __future__ import annotations

import re
from datetime import date, datetime, timedelta
from typing import Any, Optional
from zoneinfo import ZoneInfo

from sqlalchemy import func
from sqlalchemy.exc import SQLAlchemyError

from app.crud.energy_stats_optimized import compute_area_occupancy_timespans_from_logs
from app.models.space_utilization_daily_fact import SpaceUtilizationDailyFact
from app.intelligence.time_range import (
    json_safe_period,
    parse_reporting_period,
    period_to_datetimes,
)
from app.models.area import Area
from app.models.floor import Floor
from app.models.occupancy_logs import OccupancyLog
from app.models.user_model import User
from app.intelligence.scope import has_unresolved_explicit_area
from sqlalchemy.orm import Session

MAX_VISIBLE_AREAS = 2500


def _normalized_scope_name(value: Optional[str]) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (value or "").casefold()).strip()


def _authorized_area_rows(
    db: Session,
    current_user: User,
    scoped_floor_ids: list[int],
    floor_id: Optional[int],
) -> list[tuple]:
    area_query = (
        db.query(Area.id, Area.name, Area.code, Area.floor_id, Floor.name)
        .outerjoin(Floor, Floor.id == Area.floor_id)
    )
    if current_user.role == "Operator":
        area_query = area_query.filter(Area.floor_id.in_(scoped_floor_ids))
    elif floor_id is not None:
        area_query = area_query.filter(Area.floor_id == floor_id)
    elif scoped_floor_ids:
        area_query = area_query.filter(Area.floor_id.in_(scoped_floor_ids))
    else:
        area_query = area_query.filter(Area.floor_id.in_([]))
    return area_query.order_by(Area.floor_id, Area.id).limit(MAX_VISIBLE_AREAS + 1).all()


def build_occupancy_history_report(
    db: Session,
    current_user: User,
    overview: dict[str, Any],
    question: str,
    floor_id: Optional[int] = None,
    area_ids: Optional[set[int]] = None,
    *,
    timezone_name: str = "UTC",
) -> dict[str, Any]:
    site_now = datetime.now(ZoneInfo(timezone_name))
    period = parse_reporting_period(question, today=site_now.date())

    def period_filters() -> dict[str, Any]:
        return {
            "reporting_period": json_safe_period(period),
            "timezone": timezone_name,
        }

    if not period.get("supported"):
        return {
            "source": "occupancy_logs",
            "filters": period_filters(),
            "records": [],
            "summary": {},
            "availability": "unavailable",
        }

    scoped_floors = overview["scope"]["floors"]
    scoped_floor_ids = [item["id"] for item in scoped_floors]
    area_rows = _authorized_area_rows(db, current_user, scoped_floor_ids, floor_id)
    if len(area_rows) > MAX_VISIBLE_AREAS:
        return {
            "source": "occupancy_logs",
            "filters": period_filters(),
            "records": [],
            "summary": {},
            "availability": "unavailable",
            "reason": "Select a floor to limit the Intelligence query.",
        }

    if area_ids is not None:
        area_rows = [row for row in area_rows if row[0] in area_ids]
    else:
        normalized_question = _normalized_scope_name(question)
        named_area_rows = [
            row
            for row in area_rows
            if any(
                re.search(
                    rf"\b{re.escape(_normalized_scope_name(candidate))}\b",
                    normalized_question,
                )
                for candidate in (row[1], row[2])
                if _normalized_scope_name(candidate)
            )
        ]
        if named_area_rows:
            area_rows = named_area_rows
        elif has_unresolved_explicit_area(
            question,
            [str(value or "") for row in area_rows for value in row[1:3]],
            [str(row[4] or "") for row in area_rows],
        ):
            return {
                "source": "occupancy_logs",
                "filters": period_filters(),
                "records": [],
                "summary": {},
                "availability": "unavailable",
                "reason": (
                    "The explicitly requested area was not found in your authorized scope."
                ),
            }

    area_ids = [row[0] for row in area_rows]
    if not area_ids:
        return {
            "source": "occupancy_logs",
            "filters": period_filters(),
            "records": [],
            "summary": {},
            "availability": "unavailable",
        }

    start_dt, end_dt = period_to_datetimes(
        period,
        now=site_now,
        timezone_name=timezone_name,
    )
    site_start, site_end = period_to_datetimes(
        period,
        now=site_now,
        timezone_name=timezone_name,
        database_timezone=ZoneInfo(timezone_name),
    )
    start_day = site_start.date()
    end_day = (site_end - timedelta(microseconds=1)).date()
    database_now = datetime.now().astimezone().replace(tzinfo=None)
    query_time_bounds = {
        "timezone": "host-local",
        "start_inclusive": start_dt.isoformat(),
        "end_exclusive": end_dt.isoformat(),
    }
    single_day = start_day == end_day

    fact_records = _occupancy_from_daily_facts(
        db,
        area_rows,
        start_day,
        end_day,
    )
    if fact_records is not None:
        fact_records["filters"].update(period_filters())
        fact_records["filters"]["database_time_bounds"] = query_time_bounds
        return fact_records

    try:
        timespans = compute_area_occupancy_timespans_from_logs(
            db,
            area_ids,
            start_dt,
            end_dt,
            database_now,
            date_bounded=bool(single_day),
            end_date_exclusive=True,
        )
    except SQLAlchemyError:
        db.rollback()
        return {
            "source": "occupancy_logs",
            "filters": {
                **period_filters(),
                "database_time_bounds": query_time_bounds,
            },
            "records": [],
            "summary": {},
            "availability": "unavailable",
            "reason": (
                "Occupancy history is unavailable for the intelligence read-only account. "
                "Ensure occupancy_logs is granted to lumyn_intelligence_ro."
            ),
        }

    records: list[dict[str, Any]] = []
    occupied_areas = 0
    unoccupied_areas = 0
    no_data_areas = 0
    peak_occupied = 0
    for area_id, name, code, area_floor_id, floor_name in area_rows:
        stats = timespans.get(area_id) or {}
        occupied_ts = int(stats.get("occupied_timespan") or 0)
        total_ts = int(stats.get("total_timespan") or 0)
        if total_ts <= 0:
            no_data_areas += 1
            status = "no_data"
        elif occupied_ts > 0:
            occupied_areas += 1
            status = "occupied_in_period"
        else:
            unoccupied_areas += 1
            status = "unoccupied_in_period"
        peak_occupied = max(peak_occupied, occupied_ts)
        records.append(
            {
                "area_id": area_id,
                "area_name": name or code or f"Area {area_id}",
                "floor_id": area_floor_id,
                "floor_name": floor_name,
                "occupied_seconds": occupied_ts,
                "total_seconds": total_ts,
                "status": status,
            }
        )

    point_in_time = _snapshot_occupancy_at(
        db,
        area_ids,
        end_dt,
        end_exclusive=True,
    )
    for record in records:
        snapshot = point_in_time.get(record["area_id"])
        if snapshot:
            record["status_at_period_end"] = snapshot["occupation_status"]
            record["observed_at"] = snapshot["event_time"].isoformat() if snapshot.get("event_time") else None

    summary = {
        "period_label": period.get("label"),
        "period_start": start_dt.isoformat(),
        "period_end": end_dt.isoformat(),
        "areas_with_logs": len(area_ids) - no_data_areas,
        "areas_without_logs": no_data_areas,
        "areas_occupied_in_period": occupied_areas,
        "areas_unoccupied_in_period": unoccupied_areas,
        "peak_occupied_seconds": peak_occupied,
        "point_in_time_at_end": _summarize_point_in_time(point_in_time),
    }

    return {
        "source": "occupancy_logs.event_time and timespan",
        "filters": {
            **period_filters(),
            "database_time_bounds": query_time_bounds,
        },
        "records": records,
        "summary": summary,
        "availability": "available" if any(r["total_seconds"] > 0 for r in records) else "empty",
    }


def _snapshot_occupancy_at(
    db: Session,
    area_ids: list[int],
    instant: datetime,
    *,
    end_exclusive: bool = False,
) -> dict[int, dict[str, Any]]:
    if not area_ids:
        return {}
    time_filter = (
        OccupancyLog.event_time < instant
        if end_exclusive
        else OccupancyLog.event_time <= instant
    )
    rows = (
        db.query(
            OccupancyLog.area_id,
            OccupancyLog.occupation_status,
            OccupancyLog.event_time,
        )
        .filter(OccupancyLog.area_id.in_(area_ids))
        .filter(time_filter)
        .filter(OccupancyLog.occupation_status.in_(["Occupied", "Unoccupied"]))
        .order_by(OccupancyLog.area_id, OccupancyLog.event_time.desc(), OccupancyLog.id.desc())
        .distinct(OccupancyLog.area_id)
        .all()
    )
    return {
        row.area_id: {
            "occupation_status": row.occupation_status,
            "event_time": row.event_time,
        }
        for row in rows
        if row.area_id is not None
    }


def _summarize_point_in_time(snapshot: dict[int, dict[str, Any]]) -> dict[str, int]:
    occupied = sum(1 for item in snapshot.values() if item.get("occupation_status") == "Occupied")
    unoccupied = sum(
        1 for item in snapshot.values() if item.get("occupation_status") == "Unoccupied"
    )
    return {
        "occupied": occupied,
        "unoccupied": unoccupied,
        "areas_with_snapshot": len(snapshot),
    }


def _occupancy_from_daily_facts(
    db: Session,
    area_rows: list[tuple],
    start_day: date,
    end_day: date,
) -> dict[str, Any] | None:
    """Use rollup facts when available (multi-day ranges). Returns None if no fact rows."""
    area_ids = [row[0] for row in area_rows]
    if not area_ids or (end_day - start_day).days > 366:
        return None
    try:
        aggregated = (
            db.query(
                SpaceUtilizationDailyFact.area_id,
                func.sum(SpaceUtilizationDailyFact.occupied_seconds).label("occupied_seconds"),
                func.sum(SpaceUtilizationDailyFact.available_seconds).label("available_seconds"),
                func.sum(SpaceUtilizationDailyFact.event_count).label("event_count"),
            )
            .filter(SpaceUtilizationDailyFact.area_id.in_(area_ids))
            .filter(SpaceUtilizationDailyFact.date >= start_day)
            .filter(SpaceUtilizationDailyFact.date <= end_day)
            .group_by(SpaceUtilizationDailyFact.area_id)
            .all()
        )
    except SQLAlchemyError:
        db.rollback()
        return None
    if not aggregated:
        return None
    by_area = {row.area_id: row for row in aggregated}
    records: list[dict[str, Any]] = []
    occupied_areas = 0
    unoccupied_areas = 0
    no_data_areas = 0
    for area_id, name, code, area_floor_id, floor_name in area_rows:
        row = by_area.get(area_id)
        occupied_ts = int(row.occupied_seconds or 0) if row else 0
        available_ts = int(row.available_seconds or 0) if row else 0
        total_ts = occupied_ts + available_ts
        if total_ts <= 0:
            no_data_areas += 1
            status = "no_data"
        elif occupied_ts > 0:
            occupied_areas += 1
            status = "occupied_in_period"
        else:
            unoccupied_areas += 1
            status = "unoccupied_in_period"
        records.append(
            {
                "area_id": area_id,
                "area_name": name or code or f"Area {area_id}",
                "floor_id": area_floor_id,
                "floor_name": floor_name,
                "occupied_seconds": occupied_ts,
                "total_seconds": total_ts,
                "status": status,
            }
        )
    period_label = f"{start_day.isoformat()} through {end_day.isoformat()}"
    summary = {
        "period_label": period_label,
        "period_start": datetime.combine(start_day, datetime.min.time()).isoformat(),
        "period_end": datetime.combine(end_day, datetime.max.time()).isoformat(),
        "areas_with_logs": len(area_ids) - no_data_areas,
        "areas_without_logs": no_data_areas,
        "areas_occupied_in_period": occupied_areas,
        "areas_unoccupied_in_period": unoccupied_areas,
    }
    return {
        "source": "space_utilization_daily_fact (occupied_seconds, available_seconds)",
        "filters": {
            "reporting_period": {
                "supported": True,
                "time_range": "custom",
                "start_date": start_day,
                "end_date": end_day,
                "label": period_label,
            }
        },
        "records": records,
        "summary": summary,
        "availability": "available" if any(r["total_seconds"] > 0 for r in records) else "empty",
    }


def format_occupancy_history_answer(report: dict[str, Any]) -> str:
    summary = report.get("summary") or {}
    period_label = summary.get("period_label") or "the selected period"
    if report.get("availability") == "unavailable":
        reason = report.get("reason") or "The requested scope or period is not supported."
        return f"No verified occupancy history is available: {reason}"
    if report.get("availability") == "empty":
        return (
            f"No historical occupancy records were found for {period_label}. "
            "I cannot provide a verified occupancy value."
        )
    point = summary.get("point_in_time_at_end") or {}
    occupied_period = summary.get("areas_occupied_in_period", 0)
    unoccupied_period = summary.get("areas_unoccupied_in_period", 0)
    no_logs = summary.get("areas_without_logs", 0)
    answer = (
        f"Occupancy history for {period_label}: "
        f"{occupied_period} area(s) had occupied time in the period, "
        f"{unoccupied_period} had no occupied time, "
        f"{no_logs} had no occupancy log coverage."
    )
    if point.get("areas_with_snapshot"):
        answer += (
            f" At the end of the period, {point.get('occupied', 0)} area(s) were Occupied "
            f"and {point.get('unoccupied', 0)} were Unoccupied according to the latest log "
            f"at or before the period end."
        )
    answer += f" Source: {report.get('source')}."
    return answer
