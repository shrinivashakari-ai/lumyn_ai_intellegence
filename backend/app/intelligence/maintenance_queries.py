from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.crud.maintenance_report import (
    AWN_OCC_TYPE,
    AWN_RF_TYPE,
    DEVICES_TYPE,
    DRIVERS_TYPE,
    KEYPAD_TYPE,
    OTHERS_TYPE,
    SENSORS_TYPE,
    classify_device_type,
)
from app.intelligence.service import build_overview
from app.models.area import Area
from app.models.drivers import Driver
from app.models.floor import Floor
from app.models.maintenance_ppm import MaintenanceSchedule
from app.models.sensors_and_modules import SensorAndModule
from app.models.user_model import User

MAX_MAINTENANCE_ROWS = 100
MAINTENANCE_STALE_HOURS = 24

_CATEGORY_TERMS = (
    (AWN_RF_TYPE, ("awn rf", "awn-rf", "awn_rf")),
    (AWN_OCC_TYPE, ("awn occ", "awn-occ", "awn_occ")),
    (KEYPAD_TYPE, ("keypad", "keypads")),
    (SENSORS_TYPE, ("sensor", "sensors")),
    (DRIVERS_TYPE, ("driver", "drivers", "ballast")),
    (OTHERS_TYPE, ("other device", "other devices")),
    (DEVICES_TYPE, ("device", "devices")),
)
_MAINTENANCE_ONLY_CATEGORIES = {
    AWN_RF_TYPE,
    AWN_OCC_TYPE,
    KEYPAD_TYPE,
    OTHERS_TYPE,
}


def maintenance_question_kind(question: str) -> Optional[dict[str, Optional[str]]]:
    normalized = re.sub(r"\s+", " ", question.casefold())
    if re.search(
        r"\b(?:maintenance|ppm|preventive maintenance)\b",
        normalized,
    ) and any(
        word in normalized
        for word in ("due", "upcoming", "schedule", "scheduled", "next")
    ):
        return {"kind": "schedule_due", "category": None}
    if "occup" in normalized and any(
        word in normalized
        for word in (
            "no observation",
            "no occupancy observation",
            "no reading",
            "missing",
            "without observation",
        )
    ):
        return {"kind": "occupancy_missing", "category": None}
    if any(word in normalized for word in ("summarize", "summary")) and any(
        word in normalized for word in ("maintenance", "issue", "fault", "device")
    ):
        return {"kind": "summary", "category": None}
    if any(word in normalized for word in ("fault", "error", "not ok", "not okay")):
        category = _requested_category(normalized)
        if category == DEVICES_TYPE:
            category = None
        return {"kind": "faults", "category": category}
    if "stale" in normalized:
        category = _requested_category(normalized)
        return {"kind": "stale", "category": category}
    if re.search(r"\b(?:how many|count|number of)\b", normalized):
        category = _requested_category(normalized)
        if category in _MAINTENANCE_ONLY_CATEGORIES or (
            category and "maintenance" in normalized
        ):
            return {"kind": "count", "category": category}
    if any(word in normalized for word in ("show", "which", "list")):
        category = _requested_category(normalized)
        if category in _MAINTENANCE_ONLY_CATEGORIES or (
            category and "maintenance" in normalized
        ):
            return {"kind": "list", "category": category}
    return None


def _requested_category(normalized: str) -> Optional[str]:
    for category, terms in _CATEGORY_TERMS:
        if any(re.search(rf"\b{re.escape(term)}\b", normalized) for term in terms):
            return category
    return None


def _category_conditions() -> dict[str, Any]:
    model = func.lower(func.coalesce(SensorAndModule.device_model, ""))
    normalized = func.replace(func.replace(model, "-", ""), "_", "")
    awn_rf = normalized.contains("awn") & model.contains("rf")
    awn_occ = normalized.contains("awn") & model.contains("occ") & ~awn_rf
    sensors = model.contains("lrf") & ~awn_rf & ~awn_occ
    drivers = (
        (model.contains("dali") | model.contains("ballast"))
        & ~awn_rf
        & ~awn_occ
        & ~sensors
    )
    keypad = (
        model.contains("pn") | model.contains("pj") | model.contains("pm")
    ) & ~awn_rf & ~awn_occ & ~sensors & ~drivers
    devices = (
        (model.contains("qs") | model.contains("qw"))
        & ~awn_rf
        & ~awn_occ
        & ~sensors
        & ~drivers
        & ~keypad
    )
    return {
        AWN_RF_TYPE: awn_rf,
        AWN_OCC_TYPE: awn_occ,
        SENSORS_TYPE: sensors,
        DRIVERS_TYPE: drivers,
        KEYPAD_TYPE: keypad,
        DEVICES_TYPE: devices,
        OTHERS_TYPE: ~or_(
            awn_rf,
            awn_occ,
            sensors,
            drivers,
            keypad,
            devices,
        ),
    }


def _category_filter(category: Optional[str]):
    if category is None:
        return None
    return _category_conditions().get(category)


def _normalized_state(value: Optional[str]) -> str:
    return (value or "").strip().casefold()


def _is_report_stale(observed_at: Optional[datetime], now: datetime) -> bool:
    if observed_at is None:
        return False
    if observed_at.tzinfo is None:
        observed_at = observed_at.replace(tzinfo=timezone.utc)
    else:
        observed_at = observed_at.astimezone(timezone.utc)
    return observed_at < now - timedelta(hours=MAINTENANCE_STALE_HOURS)


def _iso(value: Optional[datetime]) -> Optional[str]:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc).isoformat()
    return value.astimezone(timezone.utc).isoformat()


def _scope_label(floors: list[dict[str, Any]]) -> str:
    if len(floors) == 1:
        return floors[0]["name"]
    return f"{len(floors)} authorized floors"


def _record_summary(record: dict[str, Any]) -> str:
    parts = [
        f'{record["name"]} ({record["category"]})',
        f'{record["floor"]}, {record["area"]}',
    ]
    if record.get("status") and record["status"] != "not available":
        parts.append(f'status: {record["status"]}')
    if record.get("fault"):
        parts.append(f'fault: {record["fault"]}')
    if record.get("fault_detail"):
        parts.append(f'detail: {record["fault_detail"]}')
    if record.get("telemetry") == "stale":
        parts.append(f'observation: {record["observed_at"]}')
    return "; ".join(parts)


def _area_scoped_query(db: Session, floor_ids: list[int]):
    return (
        db.query(
            SensorAndModule.device_name,
            SensorAndModule.device_model,
            SensorAndModule.device_type,
            SensorAndModule.availability,
            SensorAndModule.alert_status,
            SensorAndModule.reported_time,
            Area.name,
            Floor.name,
        )
        .join(Area, Area.id == SensorAndModule.area_id)
        .join(Floor, Floor.id == Area.floor_id)
        .filter(Floor.id.in_(floor_ids))
    )


def _device_record(row, category: str, now: datetime) -> dict[str, Any]:
    name, model, device_type, availability, alert_status, observed_at, area, floor = row
    data_stale = _is_report_stale(observed_at, now)
    return {
        "name": name or "not available",
        "category": category,
        "model": model or "not available",
        "reported_device_type": device_type or "not available",
        "floor": floor,
        "area": area or "not available",
        "status": availability or "unknown",
        "fault": alert_status
        if _normalized_state(alert_status) in {"not_ok", "not_okay"}
        else None,
        "telemetry": (
            "stale" if data_stale else "unknown" if observed_at is None else "current"
        ),
        "observed_at": _iso(observed_at),
    }


def _run_device_category(
    db: Session,
    floor_ids: list[int],
    category: Optional[str],
    now: datetime,
    *,
    faults_only: bool = False,
    stale_only: bool = False,
) -> tuple[list[dict[str, Any]], int, bool]:
    if not floor_ids:
        return [], 0, False
    query = _area_scoped_query(db, floor_ids)
    category_filter = _category_filter(category)
    if category_filter is not None:
        query = query.filter(category_filter)
    if stale_only:
        query = query.filter(
            SensorAndModule.reported_time.is_not(None),
            SensorAndModule.reported_time
            < now - timedelta(hours=MAINTENANCE_STALE_HOURS),
        )
    if faults_only:
        query = query.filter(
            func.lower(func.coalesce(SensorAndModule.alert_status, ""))
            .in_(["not_ok", "not_okay"])
        )
    count = query.count()
    rows = query.order_by(SensorAndModule.id).limit(MAX_MAINTENANCE_ROWS + 1).all()
    records = [
        _device_record(
            row,
            category or classify_device_type(row[1]),
            now,
        )
        for row in rows
    ]
    truncated = len(rows) > MAX_MAINTENANCE_ROWS
    return records[:MAX_MAINTENANCE_ROWS], count, truncated


def _driver_records(
    db: Session,
    floor_ids: list[int],
    now: datetime,
    *,
    faults_only: bool,
    stale_only: bool = False,
) -> tuple[list[dict[str, Any]], int, bool]:
    if not floor_ids:
        return [], 0, False
    query = (
        db.query(
            Driver.device_name,
            Driver.device_type,
            Driver.alert_status,
            Driver.error_code,
            Driver.description,
            Driver.reported_time,
            Area.name,
            Floor.name,
        )
        .join(Area, Area.id == Driver.area_id)
        .join(Floor, Floor.id == Area.floor_id)
        .filter(Floor.id.in_(floor_ids))
    )
    if faults_only:
        query = query.filter(
            or_(
                func.lower(func.coalesce(Driver.alert_status, ""))
                .in_(["not_ok", "not_okay"]),
                func.trim(func.coalesce(Driver.error_code, "")) != "",
            )
        )
    if stale_only:
        query = query.filter(
            Driver.reported_time.is_not(None),
            Driver.reported_time < now - timedelta(hours=MAINTENANCE_STALE_HOURS),
        )
    count = query.count()
    rows = query.order_by(Driver.id).limit(MAX_MAINTENANCE_ROWS + 1).all()
    records = []
    for name, device_type, alert_status, error_code, description, observed_at, area, floor in rows:
        records.append(
            {
                "name": name or "not available",
                "category": "Driver",
                "model": "not available",
                "reported_device_type": device_type or "not available",
                "floor": floor,
                "area": area or "not available",
                "status": (
                    "Available"
                    if alert_status == "ok"
                    else "Error"
                    if error_code
                    or _normalized_state(alert_status)
                    not in {"", "unknown", "none", "null", "n/a", "not available"}
                    else "Unknown"
                ),
                "fault": error_code or (
                    alert_status
                    if _normalized_state(alert_status) in {"not_ok", "not_okay"}
                    else None
                ),
                "fault_detail": description or None,
                "telemetry": (
                    "stale"
                    if _is_report_stale(observed_at, now)
                    else "unknown" if observed_at is None else "current"
                ),
                "observed_at": _iso(observed_at),
            }
        )
    return records[:MAX_MAINTENANCE_ROWS], count, len(rows) > MAX_MAINTENANCE_ROWS


def _occupancy_missing(
    db: Session,
    current_user: User,
    floor_id: Optional[int],
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    overview = build_overview(db, current_user, floor_id)
    missing = [
        {
            "area": area["area_name"],
            "floor": area["floor_name"],
            "status": "no observation",
            "observed_at": None,
        }
        for area in overview["occupancy"]["areas"]
        if area["status"] == "no_reading"
    ]
    return missing[:MAX_MAINTENANCE_ROWS], {
        "source": overview["occupancy"]["source"],
        "captured_at": overview["captured_at"],
        "total_missing": len(missing),
        "truncated": len(missing) > MAX_MAINTENANCE_ROWS,
        "scope": overview["scope"]["floors"],
        "freshness_seconds": overview["occupancy"].get("freshness_seconds"),
    }


def answer_maintenance_question(
    db: Session,
    current_user: User,
    question: str,
    floors: list[dict[str, Any]],
    floor_id: Optional[int],
    schedule_db: Optional[Session] = None,
) -> Optional[dict[str, Any]]:
    request = maintenance_question_kind(question)
    if request is None:
        return None

    floor_ids = [floor["id"] for floor in floors]
    captured_at = datetime.now(timezone.utc)
    scope_label = _scope_label(floors)
    kind = request["kind"]
    category = request["category"]
    extra_evidence: list[dict[str, Any]] = []
    summary_metrics: Optional[dict[str, int]] = None
    if kind == "schedule_due":
        schedule_db = schedule_db or db
        schedules = (
            schedule_db.query(MaintenanceSchedule)
            .filter(MaintenanceSchedule.status.in_(("planned", "overdue")))
            .order_by(MaintenanceSchedule.scheduled_date, MaintenanceSchedule.id)
            .all()
        )
        records = [
            {
                "scheduled_date": schedule.scheduled_date.isoformat(),
                "maintenance_type": schedule.maintenance_type,
                "site_name": schedule.site_name,
                "status": schedule.status,
            }
            for schedule in schedules[:MAX_MAINTENANCE_ROWS]
        ]
        if records:
            descriptions = [
                (
                    f'{record["maintenance_type"]} at {record["site_name"]} '
                    f'on {record["scheduled_date"]} ({record["status"]})'
                )
                for record in records
            ]
            answer = "Upcoming or overdue maintenance: " + "; ".join(descriptions) + "."
        else:
            answer = "No upcoming or overdue maintenance schedules were found."
        if len(schedules) > MAX_MAINTENANCE_ROWS:
            answer += f" Results are limited to the first {MAX_MAINTENANCE_ROWS} records."
        return {
            "intent": "maintenance_schedule_due",
            "answer": answer,
            "evidence": [
                {
                    "source": "maintenance_schedules",
                    "captured_at": captured_at.isoformat(),
                    "reported_count": len(records),
                    "truncated": len(schedules) > MAX_MAINTENANCE_ROWS,
                    "records": records,
                }
            ],
            "records": records,
            "captured_at": captured_at,
            "scope": {"floors": floors},
        }

    if kind == "occupancy_missing":
        records, occupancy_meta = _occupancy_missing(db, current_user, floor_id)
        total = occupancy_meta["total_missing"]
        if total:
            answer = f"{total} area(s) have no occupancy observation in {scope_label}."
        else:
            answer = f"No areas without an occupancy observation were found in {scope_label}."
        if occupancy_meta["truncated"]:
            answer += f" Showing the first {MAX_MAINTENANCE_ROWS}."
        evidence = [
            {
                "source": occupancy_meta["source"],
                "captured_at": occupancy_meta["captured_at"],
                "areas_without_observation": total,
                "freshness_policy": (
                    "Uses the Intelligence occupancy freshness setting. "
                    "Stale and unknown observations are not classified as missing."
                ),
                "records": records,
            }
        ]
        if records:
            answer += " Areas: " + "; ".join(
                f'{record["area"]} ({record["floor"]})'
                for record in records
            ) + "."
        return {
            "intent": "maintenance_occupancy",
            "answer": answer,
            "evidence": evidence,
            "records": records,
            "captured_at": captured_at,
            "scope": {"floors": floors},
        }

    if kind in {"count", "list", "stale", "faults", "summary"}:
        requested_category = category
        records, count, truncated = _run_device_category(
            db,
            floor_ids,
            category if kind != "summary" else None,
            captured_at,
            faults_only=kind == "faults",
            stale_only=kind == "stale",
        )
        driver_records: list[dict[str, Any]] = []
        driver_count = 0
        driver_truncated = False
        include_drivers = (
            category in (None, DRIVERS_TYPE)
            or kind == "summary"
            or (kind == "faults" and category == DRIVERS_TYPE)
        )
        if include_drivers:
            driver_records, driver_count, driver_truncated = _driver_records(
                db,
                floor_ids,
                captured_at,
                faults_only=kind == "faults",
                stale_only=kind in {"stale", "summary"},
            )
        combined = (records + driver_records)[:MAX_MAINTENANCE_ROWS]
        truncated = truncated or driver_truncated or len(records) + len(driver_records) > MAX_MAINTENANCE_ROWS

        if kind == "count":
            # Category counts use the same maintenance classifier as CSV. Driver rows
            # are added for the report's "drivers" category where a driver model row exists.
            if include_drivers and category == DRIVERS_TYPE:
                count += driver_count
            answer = f"{count} {category or 'device'} record(s) were found in {scope_label}."
            evidence_records = records + (
                driver_records if category == DRIVERS_TYPE else []
            )
        elif kind == "stale":
            if category == DRIVERS_TYPE:
                count += driver_count
            elif category is None:
                count += driver_count
            answer = (
                f"{count} {category or 'device'} record(s) have stale observations "
                f"in {scope_label}; maintenance reports use a 24-hour threshold. "
                "Records without an observation timestamp are unknown, not stale."
            )
            evidence_records = combined
        elif kind == "faults":
            if category == DRIVERS_TYPE:
                count += driver_count
            elif category is None:
                count += driver_count
            answer = f"{count} device record(s) have reported faults in {scope_label}."
            evidence_records = combined
        elif kind == "summary":
            stale_records, stale_count, stale_truncated = _run_device_category(
                db,
                floor_ids,
                None,
                captured_at,
                stale_only=True,
            )
            driver_stale, driver_stale_count, driver_stale_truncated = _driver_records(
                db,
                floor_ids,
                captured_at,
                faults_only=False,
                stale_only=True,
            )
            fault_records, fault_count, fault_truncated = _run_device_category(
                db,
                floor_ids,
                None,
                captured_at,
                faults_only=True,
            )
            driver_faults, driver_fault_count, driver_fault_truncated = _driver_records(
                db,
                floor_ids,
                captured_at,
                faults_only=True,
            )
            stale_count += driver_stale_count
            fault_count += driver_fault_count
            missing_areas, occupancy_meta = _occupancy_missing(
                db,
                current_user,
                floor_id,
            )
            missing_count = occupancy_meta["total_missing"]
            evidence_records = (
                stale_records + driver_stale + fault_records + driver_faults
            )[:MAX_MAINTENANCE_ROWS]
            truncated = truncated or stale_truncated or driver_stale_truncated or fault_truncated or driver_fault_truncated
            answer = (
                f"Maintenance summary for {scope_label}: {fault_count} device "
                f"record(s) have reported faults and {stale_count} have observations "
                f"older than 24 hours; {missing_count} areas have no occupancy "
                "observation. Missing observations are unknown, not unoccupied or stale."
            )
            summary_metrics = {
                "reported_faults": fault_count,
                "stale_observations": stale_count,
                "areas_without_occupancy_observation": missing_count,
            }
            extra_evidence.append(
                {
                    "source": occupancy_meta["source"],
                    "captured_at": occupancy_meta["captured_at"],
                    "areas_without_observation": missing_count,
                    "records": missing_areas,
                }
            )
            evidence_records = (evidence_records + missing_areas)[:MAX_MAINTENANCE_ROWS]
        else:
            category_label = (
                "device" if requested_category is None else requested_category.replace("_", " ")
            )
            if category == DRIVERS_TYPE:
                count += driver_count
            answer = f"{count} {category_label} record(s) were found in {scope_label}."
            evidence_records = combined
        if kind in {"list", "stale", "faults"} and evidence_records:
            answer += " " + "; ".join(
                _record_summary(record) for record in evidence_records
            ) + "."

        if truncated:
            answer += f" Results are limited to the first {MAX_MAINTENANCE_ROWS} records."
        return {
            "intent": f"maintenance_{kind}",
            "answer": answer,
            "evidence": [
                {
                    "source": (
                        "sensors_and_modules and areas"
                        if category not in {None, DRIVERS_TYPE} and kind not in {"faults", "summary"}
                        else "sensors_and_modules, drivers, areas, and floors"
                    ),
                    "captured_at": captured_at.isoformat(),
                    "maintenance_stale_threshold_hours": MAINTENANCE_STALE_HOURS,
                    "reported_count": count if kind != "summary" else None,
                    "summary": summary_metrics,
                    "truncated": truncated,
                    "records": evidence_records,
                },
                *extra_evidence,
            ],
            "records": evidence_records,
            "captured_at": captured_at,
            "scope": {"floors": floors},
        }
    return None
