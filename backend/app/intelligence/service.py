from __future__ import annotations

import logging
import os
import re
from datetime import date, datetime, time as datetime_time, timedelta, timezone, tzinfo
from typing import Any, Optional
from zoneinfo import ZoneInfo

from app.crud.active_alerts import get_active_alerts_for_user
from app.crud.area_tree import get_area_tree_by_floor
from app.models.area import Area
from app.models.area_energy_stats import AreaEnergyStat
from app.models.area_group import AreaGroup, AreaGroupMapping
from app.models.area_occupancy_stats import AreaOccupancyStat
from app.models.events import CurrentAreaEvent
from app.models.floor import Floor
from app.models.floor_proc_mapping import FloorProcMapping
from app.models.occupancy_logs import OccupancyLog
from app.models.processor import Processor
from app.models.sensors_and_modules import SensorAndModule
from app.models.quick_controls import QuickControlArea, QuickControlAreaAction
from app.models.schedule import Schedule
from app.models.user_model import User, UserPermission
from app.intelligence.conversation import conversation_response
from app.schemas.processor import may_see_processor_network_details
from app.intelligence.occupancy_hierarchy import (
    build_live_occupancy_hierarchy_report,
)
from app.intelligence.query_plan import (
    asks_after_hours_meeting_rooms,
    asks_historical_after_hours,
    asks_processor_inventory,
    asks_processor_firmware,
    asks_both_occupancy_states,
    asks_unoccupied,
    plan_question,
    specialized_history_available,
)
from app.intelligence.reports import named_occupancy_records
from app.intelligence.time_range import parse_reporting_period
from fastapi import HTTPException
from sqlalchemy import and_, func, or_
from sqlalchemy.orm import Session

logger = logging.getLogger("lumyn.intelligence.service")
MAX_VISIBLE_FLOORS = 200
MAX_VISIBLE_AREAS = 2500
MAX_VISIBLE_DEVICES = 5000

# Authoritative classification of LEAP-reported device_type values.
# sensors_and_modules.device_kind is always "sensor_or_module", so it cannot
# tell occupancy sensors from daylight sensors, nodes, keypads or shades.
# Types that are not registered here resolve to "unknown" and are never
# assumed to be sensors. Keys are matched case-insensitively.
DEVICE_TYPE_CLASSES: dict[str, str] = {
    "rpsceilingmountedoccupancysensor": "occupancy_sensor",
    "rpsopposedoccupancysensor": "occupancy_sensor",
    "athenawirelessnodewithsensor": "occupancy_sensor",
    "rpsdaylightsensor": "daylight_sensor",
    "athenawirelessnode": "wireless_node",
    "shade": "shade",
    "pico3buttonraiselower": "control_keypad",
    "pico4button": "control_keypad",
    "palladiomkeypad": "control_keypad",
}
SENSOR_CLASSES = frozenset({"occupancy_sensor", "daylight_sensor"})

# processor.ping_status is written with two vocabularies: "reachable"/"unreachable"
# (processor discovery) and "ok"/"not_ok" (alert synchronisation). Both are accepted.
PING_REACHABLE = frozenset({"reachable", "ok"})
PING_UNREACHABLE = frozenset({"unreachable", "not_ok", "not_okay"})


def classify_device_type(device_type: Optional[str]) -> str:
    """Resolve a LEAP device_type value to its authoritative device class."""
    return DEVICE_TYPE_CLASSES.get((device_type or "").strip().lower(), "unknown")


def _stale_after_seconds() -> int:
    raw = os.getenv("INTELLIGENCE_STALE_AFTER_SECONDS", "1800")
    try:
        seconds = int(raw)
    except ValueError:
        raise RuntimeError("INTELLIGENCE_STALE_AFTER_SECONDS must be an integer.") from None
    if not 60 <= seconds <= 86400:
        raise RuntimeError("INTELLIGENCE_STALE_AFTER_SECONDS must be between 60 and 86400.")
    return seconds


# Verified naive-timestamp conventions for the Intelligence read layer.
# The database mixes both conventions, so each source column states its own
# convention instead of the read layer assuming every naive value is UTC.
UTC_NAIVE = "utc"      # writers use datetime.utcnow()          (e.g. processor.pinged_at)
LOCAL_NAIVE = "local"  # writers use datetime.now() -> server wall clock


def _local_timezone() -> tzinfo:
    """Time zone of the host clock used by the naive-local writers."""
    return datetime.now().astimezone().tzinfo or timezone.utc


def _utc_datetime(
    value: Optional[datetime],
    naive_convention: str = UTC_NAIVE,
) -> Optional[datetime]:
    if value is None:
        return None
    if value.tzinfo is None:
        if naive_convention == LOCAL_NAIVE:
            return value.replace(tzinfo=_local_timezone()).astimezone(timezone.utc)
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _iso(
    value: Optional[datetime],
    naive_convention: str = UTC_NAIVE,
) -> Optional[str]:
    normalized = _utc_datetime(value, naive_convention)
    return normalized.isoformat() if normalized else None


def freshness(
    value: Optional[datetime],
    now: Optional[datetime] = None,
    naive_convention: str = UTC_NAIVE,
) -> str:
    if value is None:
        return "unknown"
    observed_at = _utc_datetime(value, naive_convention)
    current_time = _utc_datetime(now or datetime.now(timezone.utc))
    age_seconds = (current_time - observed_at).total_seconds()
    if age_seconds < -300:
        return "unknown"
    if age_seconds > _stale_after_seconds():
        return "stale"
    return "fresh"


def visible_floors(
    db: Session,
    current_user: User,
    floor_id: Optional[int] = None,
    *,
    include_area_tree: bool = False,
) -> list[dict[str, Any]]:
    if current_user.role == "Operator":
        rows = (
            db.query(UserPermission.floor_id)
            .filter(UserPermission.user_id == current_user.id)
            .distinct()
            .order_by(UserPermission.floor_id)
            .limit(MAX_VISIBLE_FLOORS + 1)
            .all()
        )
        permitted_ids = sorted({row[0] for row in rows if row[0] is not None})
        if len(permitted_ids) > MAX_VISIBLE_FLOORS:
            raise HTTPException(
                status_code=422,
                detail="Too many permitted floors; contact an administrator.",
            )
        if not permitted_ids:
            logger.warning(
                "Intelligence scope denied user_id=%s because no floor grants exist",
                current_user.id,
            )
            raise HTTPException(status_code=403, detail="No floor access is assigned.")
        if floor_id is not None and floor_id not in permitted_ids:
            logger.warning(
                "Intelligence scope denied user_id=%s floor_id=%s",
                current_user.id,
                floor_id,
            )
            raise HTTPException(status_code=403, detail="Floor access denied.")
        selected_ids = permitted_ids
    elif current_user.role in {"Admin", "Superadmin"}:
        selected_ids = None
    else:
        raise HTTPException(status_code=403, detail="User role not allowed.")

    columns = [Floor.id, Floor.name]
    if include_area_tree:
        columns.append(Floor.area_tree)
    query = db.query(*columns)
    if selected_ids is not None:
        query = query.filter(Floor.id.in_(selected_ids))
    rows = query.order_by(Floor.sort_order, Floor.id).limit(MAX_VISIBLE_FLOORS + 1).all()
    floors = [{"id": row[0], "name": row[1]} for row in rows]
    if include_area_tree:
        for floor, row in zip(floors, rows):
            floor["area_tree"] = row[2] if row[2] is not None else []
    if floor_id is not None and not any(floor["id"] == floor_id for floor in floors):
        logger.warning(
            "Intelligence scope denied user_id=%s because requested floor is unavailable",
            current_user.id,
        )
        raise HTTPException(status_code=404, detail="Floor not found.")
    if len(floors) > MAX_VISIBLE_FLOORS:
        raise HTTPException(
            status_code=422,
            detail="Select a floor to limit the Intelligence query.",
        )
    return floors


def _latest_per_area(db: Session, model: Any, area_ids: list[int], columns: list[Any]):
    ranked = (
        db.query(
            model.area_id.label("area_id"),
            *[column.label(f"value_{index}") for index, column in enumerate(columns)],
            model.created_at.label("observed_at"),
            func.row_number()
            .over(
                partition_by=model.area_id,
                order_by=(model.created_at.desc(), model.id.desc()),
            )
            .label("row_number"),
        )
        .filter(model.area_id.in_(area_ids))
        .filter(model.approximated_filler.is_not(True))
    )
    latest = ranked.subquery()
    selected_columns = [
        latest.c.area_id,
        *[latest.c[f"value_{index}"] for index in range(len(columns))],
        latest.c.observed_at,
    ]
    return db.query(*selected_columns).filter(latest.c.row_number == 1).all()


def _latest_current_area_power(db: Session, area_ids: list[int]) -> dict[int, tuple]:
    if not area_ids:
        return {}
    rows = (
        db.query(
            CurrentAreaEvent.area_id,
            CurrentAreaEvent.instantaneous_power,
            CurrentAreaEvent.updated_at,
            CurrentAreaEvent.id,
        )
        .filter(CurrentAreaEvent.area_id.in_(area_ids))
        .order_by(CurrentAreaEvent.updated_at.desc(), CurrentAreaEvent.id.desc())
        .all()
    )
    latest_by_area: dict[int, tuple] = {}
    for area_id, power, updated_at, _event_id in rows:
        if area_id is not None:
            latest_by_area.setdefault(area_id, (power, updated_at))
    return latest_by_area


def _month_to_date_energy(
    db: Session,
    area_ids: list[int],
    today: Optional[date] = None,
) -> dict[str, Any]:
    current_day = today or date.today()
    start_date = current_day.replace(day=1)
    end_date = current_day - timedelta(days=1)
    complete_days = max(0, (end_date - start_date).days + 1)

    measured_wh = 0.0
    estimated_wh = 0.0
    measured_rows = 0
    estimated_rows = 0
    recorded_dates: set[date] = set()

    if area_ids and complete_days:
        rows = (
            db.query(
                AreaEnergyStat.created_date,
                AreaEnergyStat.approximated_filler,
                func.sum(AreaEnergyStat.energy_consumed_in_Wh),
                func.count(AreaEnergyStat.id),
            )
            .filter(AreaEnergyStat.area_id.in_(area_ids))
            .filter(AreaEnergyStat.created_date >= start_date)
            .filter(AreaEnergyStat.created_date <= end_date)
            .filter(AreaEnergyStat.energy_consumed_in_Wh.is_not(None))
            .group_by(
                AreaEnergyStat.created_date,
                AreaEnergyStat.approximated_filler,
            )
            .all()
        )
        for row_date, is_estimated, energy_wh, row_count in rows:
            if energy_wh is None:
                continue
            recorded_dates.add(row_date)
            if is_estimated is True:
                estimated_wh += float(energy_wh)
                estimated_rows += row_count
            else:
                measured_wh += float(energy_wh)
                measured_rows += row_count

    total_rows = measured_rows + estimated_rows
    total_wh = round(measured_wh + estimated_wh, 3) if total_rows else None
    return {
        "source": "area_energy_stats.energy_consumed_in_Wh",
        "period_start": start_date.isoformat(),
        "period_end": end_date.isoformat() if complete_days else None,
        "complete_days_in_period": complete_days,
        "recorded_days": len(recorded_dates),
        "measured_rows": measured_rows,
        "estimated_rows": estimated_rows,
        "measured_energy_wh": round(measured_wh, 3),
        "estimated_energy_wh": round(estimated_wh, 3),
        "total_energy_wh": total_wh,
        "total_energy_kwh": round(total_wh / 1000, 3) if total_wh is not None else None,
        "data_available": total_rows > 0,
        "current_day_included": False,
        "coverage_note": "The current incomplete day is excluded; completeness of recorded intervals is not verified.",
    }


def _unassigned_area_summary(db: Session, current_user: User) -> dict[str, Any]:
    """Disclose areas with no floor so floor-scoped views are not read as complete.

    Floor scope is driven exclusively by the authoritative areas.floor_id column.
    Areas with floor_id IS NULL belong to no floor, so they are outside every
    floor grant and are silently absent from floor-scoped answers. The counts are
    therefore only exposed to roles that already cover the whole installation.

    "Active today" uses created_date, a fully populated date mirror of the
    local-wall-clock created_at column, rather than a date() cast on created_at,
    so the existing index can be used (measured 0.8 ms vs 35.9 ms).
    """
    if current_user.role not in {"Admin", "Superadmin"}:
        return {
            "visible": False,
            "note": (
                "Areas that are not assigned to any floor are outside this floor-scoped "
                "view and are not counted here."
            ),
        }
    total = db.query(func.count(Area.id)).filter(Area.floor_id.is_(None)).scalar() or 0
    active_today = (
        db.query(func.count(func.distinct(AreaOccupancyStat.area_id)))
        .join(Area, Area.id == AreaOccupancyStat.area_id)
        .filter(Area.floor_id.is_(None))
        .filter(AreaOccupancyStat.approximated_filler.is_not(True))
        .filter(AreaOccupancyStat.created_date == func.current_date())
        .scalar()
        or 0
    )
    return {
        "visible": True,
        "total": total,
        "active_today": active_today,
        "note": (
            "These areas have no authoritative floor assignment, so they are excluded "
            "from floor-scoped occupancy, energy and device answers."
        ),
    }


def _device_state(device: SensorAndModule, now: datetime) -> tuple[str, str]:
    if (device.alert_status or "").strip().lower() in {"not_ok", "not_okay"}:
        return "offline", "critical"
    data_freshness = freshness(device.reported_time or device.created_at, now)
    if data_freshness == "stale":
        return "stale", "warning"
    if data_freshness == "unknown":
        return "unknown", "unknown"
    availability = (device.availability or "").strip().lower()
    if availability == "available":
        return "online", "healthy"
    if availability == "unavailable":
        return "offline", "critical"
    return "unknown", "unknown"


def _schedule_overview(
    db: Session,
    current_user: User,
    area_ids: list[int],
) -> dict[str, Any]:
    query = (
        db.query(
            Schedule,
            QuickControlArea.area_id,
            Area.name,
            Area.floor_id,
            Floor.name,
            QuickControlAreaAction.type,
        )
        .outerjoin(
            QuickControlArea,
            QuickControlArea.quick_control_id == Schedule.quick_control_id,
        )
        .outerjoin(Area, Area.id == QuickControlArea.area_id)
        .outerjoin(Floor, Floor.id == Area.floor_id)
        .outerjoin(
            QuickControlAreaAction,
            QuickControlAreaAction.quick_control_area_id == QuickControlArea.id,
        )
    )
    if current_user.role == "Operator":
        if not area_ids:
            return {
                "source": "schedules, quick_control_areas, areas, and floors",
                "records": [],
                "note": "Schedules are limited to areas on the user's permitted floors.",
            }
        query = query.filter(Area.id.in_(area_ids))
    elif area_ids:
        query = query.filter(
            (Area.id.in_(area_ids)) | Area.id.is_(None)
        )

    rows = query.order_by(Schedule.id, Area.id, QuickControlAreaAction.id).all()
    records_by_key: dict[tuple[int, Optional[int]], dict[str, Any]] = {}
    for schedule, area_id, area_name, floor_id, floor_name, action_type in rows:
        key = (schedule.id, area_id)
        record = records_by_key.get(key)
        if record is None:
            time_of_day = schedule.time_of_day or {}
            configured_time = None
            if isinstance(time_of_day, dict):
                hour = time_of_day.get("hour", time_of_day.get("Hour"))
                minute = time_of_day.get("minute", time_of_day.get("Minute"))
                second = time_of_day.get("second", time_of_day.get("Second", 0))
                if hour is not None and minute is not None:
                    configured_time = (
                        f"{int(hour):02d}:{int(minute):02d}:{int(second or 0):02d}"
                    )
            schedule_days = [
                day for day, enabled in (schedule.days or {}).items() if enabled
            ] if isinstance(schedule.days, dict) else []
            specific_dates = []
            for date_value in schedule.specific_dates or []:
                if not isinstance(date_value, dict):
                    continue
                year = date_value.get("year", date_value.get("Year"))
                month = date_value.get("month", date_value.get("Month"))
                day = date_value.get("day", date_value.get("Day"))
                if year and month and day:
                    specific_dates.append(
                        f"{int(year):04d}-{int(month):02d}-{int(day):02d}"
                    )
            record = {
                "schedule_id": schedule.id,
                "name": schedule.name,
                "schedule_type": schedule.schedule_type,
                "schedule_span": schedule.schedule_span,
                "schedule_group": schedule.group.name if schedule.group else None,
                "configured_time": configured_time,
                "days": schedule_days,
                "specific_dates": specific_dates,
                "begin_date": schedule.begin_date,
                "end_date": schedule.end_date,
                "status": "active" if schedule.is_active else "inactive",
                "area_id": area_id,
                "area_name": area_name,
                "floor_id": floor_id,
                "floor_name": floor_name or ("Unmapped" if floor_id is None else "Unknown floor"),
                "operation_types": [],
                "next_execution": None,
                "last_updated": None,
            }
            records_by_key[key] = record
        if action_type and action_type not in record["operation_types"]:
            record["operation_types"].append(action_type)

    return {
        "source": "schedules, quick_control_areas, quick_control_area_actions, areas, and floors",
        "records": list(records_by_key.values()),
        "note": (
            "Schedules are grouped through their stable quick-control and area IDs. "
            "Configured times are not execution history; this schema has no schedule "
            "last-updated or next-execution record. PPM due dates are not available "
            "unless represented by an explicit schedule record."
        ),
    }


def _dashboard_energy_period(question: str) -> dict[str, Any]:
    return parse_reporting_period(question)


def _normalized_scope_name(value: Optional[str]) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (value or "").casefold()).strip()


def build_dashboard_energy_report(
    db: Session,
    current_user: User,
    overview: dict[str, Any],
    question: str,
    floor_id: Optional[int] = None,
) -> dict[str, Any]:
    """Build area detail from the same optimized source used by Energy Dashboard charts."""
    from app.crud.energy_stats_optimized import (
        get_energy_consumption_optimized,
        get_energy_savings_optimized,
    )

    period = _dashboard_energy_period(question)
    if not period["supported"]:
        return {
            "source": "dashboard.energy_consumption",
            "savings_source": "dashboard.energy_savings",
            "filters": {"reporting_period": period},
            "records": [],
            "summary": {},
            "availability": "unavailable",
        }

    scoped_floors = overview["scope"]["floors"]
    scoped_floor_ids = [item["id"] for item in scoped_floors]
    area_query = (
        db.query(Area.id, Area.name, Area.code, Area.floor_id, Floor.name)
        .outerjoin(Floor, Floor.id == Area.floor_id)
    )
    if current_user.role == "Operator":
        area_query = area_query.filter(Area.floor_id.in_(scoped_floor_ids))
    elif floor_id is not None:
        area_query = area_query.filter(Area.floor_id == floor_id)
    elif scoped_floor_ids:
        area_query = area_query.filter(
            (Area.floor_id.in_(scoped_floor_ids)) | Area.floor_id.is_(None)
        )
    else:
        area_query = area_query.filter(Area.floor_id.is_(None))
    area_rows = area_query.order_by(Area.floor_id, Area.id).limit(MAX_VISIBLE_AREAS + 1).all()
    if len(area_rows) > MAX_VISIBLE_AREAS:
        raise HTTPException(
            status_code=422,
            detail="Select a floor or area category to limit the Intelligence query.",
        )

    authorized_area_ids = {row[0] for row in area_rows}
    group_rows = (
        db.query(AreaGroup.id, AreaGroup.name, AreaGroupMapping.area_id)
        .join(AreaGroupMapping, AreaGroupMapping.group_id == AreaGroup.id)
        .filter(AreaGroupMapping.area_id.in_(authorized_area_ids))
        .all()
        if authorized_area_ids
        else []
    )
    category_by_area: dict[int, set[str]] = {}
    for group_id, group_name, mapped_area_id in group_rows:
        normalized_group = _normalized_scope_name(group_name)
        if normalized_group:
            category_by_area.setdefault(mapped_area_id, set()).add(group_name)

    normalized_question = _normalized_scope_name(question)
    requested_category = None
    category_aliases = {
        "workstation": {"workstation", "workstations", "ws"},
        "cabin": {"cabin", "cabins"},
    }
    for category, aliases in category_aliases.items():
        if any(re.search(rf"\b{re.escape(alias)}\b", question.casefold()) for alias in aliases):
            requested_category = category
            break
    selected_area_ids = set(authorized_area_ids)
    category_mapping_found = True
    if requested_category:
        matching_group_ids = {
            group_id
            for group_id, group_name, _ in group_rows
            if _normalized_scope_name(group_name) in category_aliases[requested_category]
        }
        matching_area_ids = {
            area_id
            for group_id, _, area_id in group_rows
            if group_id in matching_group_ids
        }
        fallback_area_ids: set[int] = set()
        for alias in category_aliases[requested_category]:
            alias_pattern = re.compile(
                rf"\b{re.escape(alias)}(?:\b|[_0-9])", re.IGNORECASE
            )
            for row in area_rows:
                if alias_pattern.search(row[1] or "") or alias_pattern.search(
                    row[2] or ""
                ):
                    fallback_area_ids.add(row[0])
        if matching_group_ids:
            selected_area_ids &= matching_area_ids | fallback_area_ids
            category_mapping_found = True
        else:
            # No area group is configured for this category. Fall back to
            # matching area names/codes that contain the category keyword so
            # parent-level questions like "Cabins on Ground Floor" still
            # resolve to the individual child areas (e.g. "DEEPAK CABIN").
            selected_area_ids &= fallback_area_ids
            category_mapping_found = bool(fallback_area_ids)
    else:
        mentioned_groups = [
            (group_id, group_name, _normalized_scope_name(group_name))
            for group_id, group_name, _ in group_rows
            if _normalized_scope_name(group_name)
            and re.search(
                rf"\b{re.escape(_normalized_scope_name(group_name))}\b",
                normalized_question,
            )
        ]
        if mentioned_groups:
            longest_name_length = max(len(item[2]) for item in mentioned_groups)
            selected_group_ids = {
                group_id
                for group_id, _, normalized_name in mentioned_groups
                if len(normalized_name) == longest_name_length
            }
            requested_category = next(
                group_name
                for group_id, group_name, normalized_name in mentioned_groups
                if group_id in selected_group_ids
                and len(normalized_name) == longest_name_length
            )
            matching_area_ids = {
                area_id
                for group_id, _, area_id in group_rows
                if group_id in selected_group_ids
            }
            selected_area_ids &= matching_area_ids

    if requested_category is None:
        question_words = f" {normalized_question} "
        generic_name_words = {
            "a", "all", "an", "are", "current", "currently", "floor", "floors",
            "for", "how", "is", "many", "of", "on", "power", "the", "today",
            "what", "which", "with", "w", "room", "area", "areas",
        }
        floor_words = {
            word
            for floor in scoped_floors
            if floor.get("name")
            for word in _normalized_scope_name(floor["name"]).split()
        }

        def named_area_match_score(row: tuple[Any, ...]) -> int:
            best_score = 0
            for candidate in (row[1], row[2]):
                normalized = _normalized_scope_name(candidate)
                if not normalized:
                    continue
                numeric_identifier = re.match(
                    r"\s*([a-z][a-z0-9]*)[_\s-]\d+\b",
                    str(candidate or ""),
                    re.IGNORECASE,
                )
                identifier_prefix = (
                    _normalized_scope_name(numeric_identifier.group(1))
                    if numeric_identifier
                    else None
                )
                words = normalized.split()
                if re.search(
                    rf"\b{re.escape(normalized)}\b", normalized_question
                ):
                    best_score = max(best_score, len(words) + 1)
                without_os_id = re.sub(r"\bos\s+\d+\b", " ", normalized).strip()
                words = [
                    word for word in without_os_id.split()
                    if word not in floor_words
                ]
                normalized_without_id = " ".join(words)
                if normalized_without_id and re.search(
                    rf"\b{re.escape(normalized_without_id)}\b",
                    normalized_question,
                ):
                    best_score = max(best_score, len(words) + 1)
                for end in range(len(words), 0, -1):
                    phrase = " ".join(words[:end])
                    if phrase in generic_name_words or (
                        end == 1 and phrase == identifier_prefix
                    ):
                        continue
                    if re.search(rf"\b{re.escape(phrase)}\b", question_words):
                        best_score = max(best_score, end)
                        break
            return best_score

        scored_named_rows = [
            (row, named_area_match_score(row))
            for row in area_rows
            if row[0] in selected_area_ids
        ]
        best_match_score = max(
            (score for _row, score in scored_named_rows),
            default=0,
        )
        named_area_rows = [
            row for row, score in scored_named_rows
            if score == best_match_score and score > 0
        ]
        if named_area_rows:
            selected_area_ids = {row[0] for row in named_area_rows}
        else:
            generic_scope_words = generic_name_words | {
                "ground", "first", "second", "third", "1st", "2nd", "3rd",
                "consume", "consumes", "consumption", "energy", "instantaneous",
                "use", "uses", "usage", "watt", "watts", "wh", "kwh",
                "highest", "most", "top", "rank", "more", "than", "compare",
                "comparison", "yesterday", "week", "month", "year", "last",
                "this", "period", "previous", "include", "including",
            }
            generic_scope_words.update(floor_words)
            requested_name_words = {
                token
                for token in normalized_question.split()
                if token not in generic_scope_words
                and len(token) > 1
                and not token.isdigit()
            }
            if requested_name_words:
                selected_area_ids.clear()
                category_mapping_found = False

    # Area-group mappings and matching names can identify parent folders. Expand
    # matching category nodes to their authorized terminal LEAP areas.
    if requested_category and selected_area_ids:
        from app.crud.area_tree import get_area_tree_by_floor

        tree_matched_ids: set[int] = set()
        expanded_ids: set[int] = set()

        def leaf_area_ids(node: dict[str, Any]) -> set[int]:
            children = [
                child
                for child in (node.get("children") or [])
                if isinstance(child, dict)
            ]
            if children:
                return set().union(*(leaf_area_ids(child) for child in children))
            try:
                area_id = int(node.get("area_id"))
            except (TypeError, ValueError):
                return set()
            return {area_id} if area_id in authorized_area_ids else set()

        def visit_area_tree(nodes: list[dict[str, Any]]) -> None:
            for node in nodes:
                try:
                    node_area_id = int(node.get("area_id"))
                except (TypeError, ValueError):
                    node_area_id = None
                children = [
                    child
                    for child in (node.get("children") or [])
                    if isinstance(child, dict)
                ]
                is_category_folder = (
                    requested_category is not None
                    and _normalized_scope_name(node.get("name"))
                    in category_aliases[requested_category]
                )
                if node_area_id in selected_area_ids or is_category_folder:
                    if node_area_id in selected_area_ids:
                        tree_matched_ids.add(node_area_id)
                    if children:
                        expanded_ids.update(leaf_area_ids(node))
                    elif node_area_id in authorized_area_ids:
                        expanded_ids.add(node_area_id)
                visit_area_tree(children)

        for floor in scoped_floors:
            tree = get_area_tree_by_floor(db, int(floor["id"]))
            visit_area_tree(tree if isinstance(tree, list) else [])
        selected_area_ids.difference_update(tree_matched_ids)
        selected_area_ids.update(expanded_ids)

    selected_area_rows = [
        row for row in area_rows if row[0] in selected_area_ids
    ]

    def fetch_dashboard_data(selected_period: dict[str, Any]) -> dict[str, Any]:
        if not selected_area_ids:
            return {"x-axis": [], "unit": None, "area_series": []}
        return get_energy_consumption_optimized(
            db=db,
            area_ids=sorted(selected_area_ids),
            floor_ids=None,
            time_range=selected_period["time_range"],
            start_date=(
                datetime.combine(selected_period["start_date"], datetime.min.time())
                if selected_period.get("start_date")
                else None
            ),
            end_date=(
                datetime.combine(selected_period["end_date"], datetime.min.time())
                if selected_period.get("end_date")
                else None
            ),
            include_area_series=True,
        )

    def fetch_dashboard_savings(selected_period: dict[str, Any]) -> dict[str, Any]:
        if not selected_area_ids:
            return {"x-axis": [], "unit": None, "area_series": []}
        return get_energy_savings_optimized(
            db=db,
            area_ids=sorted(selected_area_ids),
            floor_ids=None,
            time_range=selected_period["time_range"],
            start_date=(
                datetime.combine(selected_period["start_date"], datetime.min.time())
                if selected_period.get("start_date")
                else None
            ),
            end_date=(
                datetime.combine(selected_period["end_date"], datetime.min.time())
                if selected_period.get("end_date")
                else None
            ),
            include_area_series=True,
        )

    dashboard_data = fetch_dashboard_data(period)
    dashboard_savings_data = fetch_dashboard_savings(period)
    comparison_period = period.get("comparison")
    comparison_data = (
        fetch_dashboard_data(comparison_period)
        if comparison_period is not None
        else None
    )
    requested_hourly = bool(re.search(r"\bhourly\b", question.casefold()))
    requested_daily = bool(re.search(r"\bdaily\b", question.casefold()))
    selected_days = (
        (period["end_date"] - period["start_date"]).days + 1
        if period.get("start_date") and period.get("end_date")
        else 1
    )
    one_day_period = period["time_range"] == "this_day" or selected_days == 1
    if requested_hourly and one_day_period:
        interval = "hour"
    elif requested_daily and one_day_period:
        interval = "day"
    elif period["time_range"] == "this_day":
        interval = "15_minutes"
    elif period["time_range"] in {"this_week"}:
        interval = "6_hours"
    elif period["time_range"] in {"this_month"}:
        interval = "day"
    elif period["time_range"] == "this_year":
        interval = "week_segment"
    else:
        interval = (
            "15_minutes" if selected_days == 1
            else "6_hours" if selected_days <= 7
            else "day" if selected_days <= 31
            else "week_segment"
        )
    if requested_hourly and interval != "hour":
        interval_note = (
            "The selected Energy Dashboard period does not provide hourly buckets; "
            "the report retains the dashboard's native interval."
        )
    else:
        interval_note = None
    area_series_by_id = {
        item["area_id"]: item for item in dashboard_data.get("area_series", [])
    }
    savings_series_by_id = {
        item["area_id"]: item
        for item in dashboard_savings_data.get("area_series", [])
    }
    comparison_series_by_id = {
        item["area_id"]: item
        for item in (comparison_data or {}).get("area_series", [])
    }
    latest_by_id = {
        item["area_id"]: item for item in overview["energy"].get("areas", [])
    }
    records = []
    for area_id, area_name, area_code, area_floor_id, area_floor_name in selected_area_rows:
        series = area_series_by_id.get(area_id)
        values = series.get("values", []) if series else []
        savings_series = savings_series_by_id.get(area_id)
        savings_values = savings_series.get("values", []) if savings_series else []
        savings_labels = dashboard_savings_data.get("x-axis", [])
        period_savings_values = [
            value
            for index, value in enumerate(savings_values)
            if value is not None
            and not (
                index == len(savings_labels) - 1
                and savings_labels[index] == "23:59"
            )
        ]
        labels = dashboard_data.get("x-axis", [])
        displayed_labels = labels
        displayed_values = values
        if interval == "hour" and dashboard_data.get("unit"):
            hourly_totals: dict[str, float] = {}
            hourly_counts: dict[str, int] = {}
            for label, value in zip(labels, values):
                if value is None or label == "23:59" or not re.fullmatch(r"\d{2}:\d{2}", label):
                    continue
                hour_label = f"{label[:2]}:00"
                hourly_totals[hour_label] = hourly_totals.get(hour_label, 0.0) + value
                hourly_counts[hour_label] = hourly_counts.get(hour_label, 0) + 1
            displayed_labels = [f"{hour:02d}:00" for hour in range(24)]
            displayed_values = [
                round(hourly_totals[label], 2) if hourly_counts.get(label) else None
                for label in displayed_labels
            ]
        period_values = [
            value
            for index, value in enumerate(values)
            if value is not None
            and not (index == len(labels) - 1 and labels[index] == "23:59")
        ]
        if interval == "day" and one_day_period:
            displayed_labels = [period["label"]]
            displayed_values = [round(sum(period_values), 2) if period_values else None]
        latest = latest_by_id.get(area_id)
        comparison_series = comparison_series_by_id.get(area_id)
        comparison_values = (
            comparison_series.get("values", []) if comparison_series else []
        )
        comparison_labels = (comparison_data or {}).get("x-axis", [])
        comparison_wh_factor = {
            "Wh": 1,
            "kWh": 1000,
            "MWh": 1_000_000,
        }.get((comparison_data or {}).get("unit"), 1)
        comparison_period_values = [
            value
            for index, value in enumerate(comparison_values)
            if value is not None
            and not (
                index == len(comparison_labels) - 1
                and comparison_labels[index] == "23:59"
            )
        ]
        records.append({
            "area_id": area_id,
            "area_name": area_name or f"Area {area_id}",
            "area_code": area_code,
            "floor_id": area_floor_id,
            "floor_name": area_floor_name or ("Unmapped" if area_floor_id is None else "Unknown floor"),
            "area_categories": sorted(category_by_area.get(area_id, set())),
            "current_power_w": (
                latest.get("instantaneous_power_w") if latest else None
            ),
            "current_power_source": (
                latest.get("power_source", "unknown") if latest else "unknown"
            ),
            "energy_consumption": (
                round(sum(period_values), 2) if period_values else None
            ),
            "energy_unit": dashboard_data.get("unit"),
            "energy_savings": (
                round(sum(period_savings_values), 2)
                if period_savings_values
                else None
            ),
            "energy_savings_unit": dashboard_savings_data.get("unit"),
            "savings_percentage": None,
            "comparison_energy_consumption_wh": (
                round(sum(comparison_period_values) * comparison_wh_factor, 2)
                if comparison_period_values
                else None
            ),
            "bucket_labels": displayed_labels,
            "bucket_values": displayed_values,
            "bucket_interval": interval,
            "freshness": latest.get("freshness", "unknown") if latest else "unknown",
            "observed_at": latest.get("observed_at") if latest else None,
            "meter_source": None,
            "data_source": overview["energy"]["source"],
        })

    normalized_question = question.casefold()
    asks_for_power = bool(
        re.search(r"\b(power|instantaneous)\b", normalized_question)
    )
    asks_for_savings = bool(
        re.search(r"\bsavings?\b|\bsaved\b", normalized_question)
    )
    asks_for_ranking = any(
        token in normalized_question
        for token in ("most", "highest", "more", "compare", "rank", "top")
    )
    if asks_for_ranking:
        ranking_metric = (
            "current_power_w"
            if asks_for_power
            else "energy_savings"
            if asks_for_savings
            else "energy_consumption"
        )
        records.sort(
            key=lambda item: (
                (
                    item[ranking_metric] is not None
                    and (
                        ranking_metric != "current_power_w"
                        or item["freshness"] == "fresh"
                    )
                ),
                item[ranking_metric]
                if item[ranking_metric] is not None
                and (
                    ranking_metric != "current_power_w"
                    or item["freshness"] == "fresh"
                )
                else float("-inf"),
            ),
            reverse=True,
        )
        for rank, record in enumerate(records, start=1):
            record["rank"] = rank
    known_consumption = [
        item["energy_consumption"]
        for item in records
        if item["energy_consumption"] is not None
    ]
    known_savings = [
        item["energy_savings"]
        for item in records
        if item["energy_savings"] is not None
    ]
    primary_wh_factor = {
        "Wh": 1,
        "kWh": 1000,
        "MWh": 1_000_000,
    }.get(dashboard_data.get("unit"), 1)
    comparison_consumption_wh = (
        round(
            sum(
                item["comparison_energy_consumption_wh"]
                for item in records
                if item["comparison_energy_consumption_wh"] is not None
            ),
            2,
        )
        if comparison_data is not None
        and any(item["comparison_energy_consumption_wh"] is not None for item in records)
        else None
    )
    period_consumption_wh = (
        round(sum(known_consumption) * primary_wh_factor, 2)
        if known_consumption
        else None
    )
    fresh_power = [
        item["current_power_w"]
        for item in records
        if item["freshness"] == "fresh" and item["current_power_w"] is not None
    ]
    stale_power = [
        item["current_power_w"]
        for item in records
        if item["freshness"] == "stale" and item["current_power_w"] is not None
    ]
    unknown_freshness_power = [
        item["current_power_w"]
        for item in records
        if item["freshness"] not in {"fresh", "stale"}
        and item["current_power_w"] is not None
    ]
    known_power = [
        item["current_power_w"]
        for item in records
        if item["current_power_w"] is not None
    ]
    highest_area = max(
        (
            item
            for item in records
            if item["energy_consumption"] is not None
        ),
        key=lambda item: item["energy_consumption"],
        default=None,
    )
    highest_power_area = max(
        (
            item
            for item in records
            if item["freshness"] == "fresh"
            and item["current_power_w"] is not None
        ),
        key=lambda item: item["current_power_w"],
        default=None,
    )
    highest_savings_area = max(
        (
            item
            for item in records
            if item["energy_savings"] is not None
        ),
        key=lambda item: item["energy_savings"],
        default=None,
    )
    if asks_for_power:
        metric_available = bool(known_power)
        metric_partial = len(fresh_power) < len(records)
    elif asks_for_savings:
        metric_available = bool(known_savings)
        metric_partial = len(known_savings) < len(records)
    else:
        metric_available = bool(known_consumption)
        metric_partial = len(known_consumption) < len(records) or any(
            item["freshness"] != "fresh" for item in records
        )
    # "unavailable" only when no matching areas were resolved at all.
    # When areas match but lack fresh readings, report as "partial" so the
    # child areas are still surfaced with their data-status instead of
    # hiding the entire parent-level result.
    if not category_mapping_found or not records:
        report_availability = "unavailable"
    elif not metric_available or metric_partial:
        report_availability = "partial"
    else:
        report_availability = "available"
    return {
        "source": "dashboard.energy_consumption",
        "savings_source": "dashboard.energy_savings",
        "filters": {
            "floor_id": floor_id,
            "area_ids": sorted(selected_area_ids),
            "area_category": requested_category,
            "time_interval": interval,
            "reporting_period": {
                "label": period["label"],
                "time_range": period["time_range"],
                "start_date": period["start_date"].isoformat() if period["start_date"] else None,
                "end_date": period["end_date"].isoformat() if period["end_date"] else None,
                "unit": dashboard_data.get("unit"),
            },
            "comparison_period": (
                {
                    "label": comparison_period["label"],
                    "start_date": comparison_period["start_date"].isoformat(),
                    "end_date": comparison_period["end_date"].isoformat(),
                    "unit": (comparison_data or {}).get("unit"),
                }
                if comparison_period
                else None
            ),
            "category_mapping_found": category_mapping_found,
        },
        "summary": {
            "period_consumption": round(sum(known_consumption), 2) if known_consumption else None,
            "energy_unit": dashboard_data.get("unit"),
            "period_consumption_wh": period_consumption_wh,
            "comparison_period_consumption_wh": comparison_consumption_wh,
            "energy_change_wh": (
                round(period_consumption_wh - comparison_consumption_wh, 2)
                if period_consumption_wh is not None
                and comparison_consumption_wh is not None
                else None
            ),
            "energy_change_percent": (
                round(
                    (period_consumption_wh - comparison_consumption_wh)
                    / comparison_consumption_wh
                    * 100,
                    2,
                )
                if period_consumption_wh is not None
                and comparison_consumption_wh
                else None
            ),
            "current_power_w": round(sum(known_power), 3) if known_power else None,
            "fresh_current_power_w": (
                round(sum(fresh_power), 3) if fresh_power else None
            ),
            "stale_current_power_w": (
                round(sum(stale_power), 3) if stale_power else None
            ),
            "unknown_freshness_current_power_w": (
                round(sum(unknown_freshness_power), 3)
                if unknown_freshness_power
                else None
            ),
            "fresh_area_power_readings": len(fresh_power),
            "stale_area_power_readings": len(stale_power),
            "unknown_freshness_area_power_readings": len(
                unknown_freshness_power
            ),
            "known_area_power_readings": len(known_power),
            "areas_without_power_reading": len(records) - len(known_power),
            "current_power_source": "current_area_status",
            "area_count": len(records),
            "areas_with_energy_readings": len(known_consumption),
            "energy_savings": round(sum(known_savings), 2) if known_savings else None,
            "energy_savings_unit": dashboard_savings_data.get("unit"),
            "energy_savings_available": bool(known_savings),
            "savings_percentage": None,
            "savings_percentage_available": False,
            "meter_id_available": False,
            "unmapped_meter_count": None,
            "highest_consuming_area": (
                {
                    "area_id": highest_area["area_id"],
                    "area_name": highest_area["area_name"],
                    "energy_consumption": highest_area["energy_consumption"],
                    "energy_unit": highest_area["energy_unit"],
                }
                if highest_area
                else None
            ),
            "highest_power_area": (
                {
                    "area_id": highest_power_area["area_id"],
                    "area_name": highest_power_area["area_name"],
                    "current_power_w": highest_power_area["current_power_w"],
                }
                if highest_power_area
                else None
            ),
            "highest_savings_area": (
                {
                    "area_id": highest_savings_area["area_id"],
                    "area_name": highest_savings_area["area_name"],
                    "energy_savings": highest_savings_area["energy_savings"],
                    "energy_savings_unit": highest_savings_area["energy_savings_unit"],
                }
                if highest_savings_area
                else None
            ),
        },
        "records": records,
        "availability": report_availability,
        "note": (
            "Area energy buckets and units come from the same optimized energy_consumption "
            "calculation used by the Energy Dashboard. Current power uses the latest "
            "saved current_area_status value, matching the Heatmap's power source. "
            "The current-power total includes stale last-known values; freshness and "
            "observed_at identify values that are not confirmed live. "
            "The synthetic 23:59 endpoint is excluded from period totals."
            " The chart source does not expose meter identifiers or unmapped-meter counts."
            + (f" {interval_note}" if interval_note else "")
        ),
    }


def _processor_health_records(
    db: Session,
    current_user: User,
    floors: list[dict[str, Any]],
    now: datetime,
    include_area_names: bool = True,
) -> tuple[list[dict[str, Any]], bool]:
    floor_ids = [floor["id"] for floor in floors]
    processor_rows = []
    if floor_ids:
        processor_rows = (
            db.query(Processor)
            .join(FloorProcMapping, FloorProcMapping.processor_id == Processor.id)
            .filter(FloorProcMapping.floor_id.in_(floor_ids))
            .distinct()
            .order_by(Processor.id)
            .limit(MAX_VISIBLE_DEVICES + 1)
            .all()
        )
        if len(processor_rows) > MAX_VISIBLE_DEVICES:
            raise HTTPException(
                status_code=422,
                detail="Select a floor to limit the Intelligence query.",
            )

    details_visible = may_see_processor_network_details(
        getattr(current_user, "role", None)
    )
    if not processor_rows:
        return [], details_visible

    processor_ids = [processor.id for processor in processor_rows]
    mappings = (
        db.query(FloorProcMapping.processor_id, FloorProcMapping.floor_id)
        .filter(
            FloorProcMapping.processor_id.in_(processor_ids),
            FloorProcMapping.floor_id.in_(floor_ids),
        )
        .all()
    )
    floor_ids_by_processor: dict[int, set[int]] = {}
    for processor_id, floor_id in mappings:
        floor_ids_by_processor.setdefault(processor_id, set()).add(floor_id)
    floor_names = {floor["id"]: floor["name"] for floor in floors}

    area_rows = (
        db.query(Area.processor_id, Area.name)
        .filter(
            Area.processor_id.in_(processor_ids),
            Area.floor_id.in_(floor_ids),
        )
        .order_by(Area.processor_id, Area.name, Area.id)
        .all()
    ) if include_area_names else []
    area_names_by_processor: dict[int, list[str]] = {}
    for processor_id, area_name in area_rows:
        if area_name:
            area_names_by_processor.setdefault(processor_id, []).append(area_name)

    records = []
    for processor in processor_rows:
        mapped_floor_ids = sorted(floor_ids_by_processor.get(processor.id, set()))
        observed_at = processor.pinged_at
        data_freshness = freshness(observed_at, now)
        ping_state = (processor.ping_status or "").strip().lower()
        if data_freshness != "fresh":
            state = data_freshness
        elif ping_state in PING_REACHABLE:
            state = "healthy"
        elif ping_state in PING_UNREACHABLE:
            state = "critical"
        else:
            state = "unknown"
        records.append(
            {
                "id": processor.id,
                "name": (
                    processor.system
                    or (processor.serial if details_visible else None)
                    or f"Processor {processor.id}"
                ),
                "floor_ids": mapped_floor_ids,
                "floor_names": [
                    floor_names[floor_id]
                    for floor_id in mapped_floor_ids
                    if floor_id in floor_names
                ],
                "area_names": list(dict.fromkeys(area_names_by_processor.get(processor.id, []))),
                "status": state,
                "observed_at": _iso(observed_at),
                "server": processor.server if details_visible else None,
                "ipv4": processor.ipv4 if details_visible else None,
                "system": processor.system,
                "model_number": processor.model_number,
                "serial": processor.serial if details_visible else None,
                "mac": processor.mac if details_visible else None,
                "claimed": processor.claimed,
                "firmware_version": (
                    processor.sw_version if details_visible else None
                ),
            }
        )
    return records, details_visible


def build_overview(
    db: Session,
    current_user: User,
    floor_id: Optional[int] = None,
    processor_inventory_only: bool = False,
    after_hours_meeting_rooms_only: bool = False,
    historical_after_hours_only: bool = False,
) -> dict[str, Any]:
    available_floors = visible_floors(db, current_user, floor_id)
    floors = (
        [floor for floor in available_floors if floor["id"] == floor_id]
        if floor_id is not None
        else available_floors
    )
    floor_ids = [floor["id"] for floor in floors]
    if after_hours_meeting_rooms_only:
        captured_at = datetime.now(timezone.utc)
        floor_names = {floor["id"]: floor["name"] for floor in floors}
        area_rows = (
            db.query(Area.id, Area.floor_id, Area.name)
            .filter(Area.floor_id.in_(floor_ids))
            .order_by(Area.floor_id, Area.id)
            .limit(MAX_VISIBLE_AREAS + 1)
            .all()
            if floor_ids
            else []
        )
        if len(area_rows) > MAX_VISIBLE_AREAS:
            raise HTTPException(
                status_code=422,
                detail="Select a floor to limit the Intelligence query.",
            )
        areas = [
            {
                "id": row.id,
                "floor_id": row.floor_id,
                "floor_name": floor_names[row.floor_id],
                "name": row.name,
            }
            for row in area_rows
        ]
        area_ids = [area["id"] for area in areas]
        occupancy = []
        if not historical_after_hours_only:
            occupancy_rows = (
                _latest_per_area(
                    db,
                    AreaOccupancyStat,
                    area_ids,
                    [AreaOccupancyStat.occupancy_status],
                )
                if area_ids
                else []
            )
            occupancy_by_area_id = {row[0]: row for row in occupancy_rows}
            for area in areas:
                row = occupancy_by_area_id.get(area["id"])
                observed_at = row[2] if row is not None else None
                freshness_status = freshness(observed_at, captured_at, LOCAL_NAIVE)
                raw_status = (row[1] or "").strip().lower() if row is not None else ""
                status = (
                    raw_status
                    if freshness_status == "fresh"
                    and raw_status in {"occupied", "unoccupied"}
                    else (
                        freshness_status
                        if freshness_status != "fresh"
                        else "unknown"
                    )
                )
                occupancy.append(
                    {
                        "area_id": area["id"],
                        "area_name": area["name"],
                        "floor_id": area["floor_id"],
                        "floor_name": area["floor_name"],
                        "status": status,
                        "observed_at": _iso(observed_at, LOCAL_NAIVE),
                    }
                )
        return {
            "captured_at": captured_at.isoformat(),
            "scope": {
                "floors": floors,
                "available_floors": available_floors,
                "floor_count": len(floors),
                "area_count": len(areas),
            },
            "stale_after_seconds": _stale_after_seconds(),
            "occupancy": {
                "areas": occupancy,
                "source": (
                    "occupancy_logs"
                    if historical_after_hours_only
                    else "area_occupancy_stats"
                ),
                "captured_at": captured_at.isoformat(),
            },
        }

    if processor_inventory_only:
        captured_at = datetime.now(timezone.utc)
        processors, details_visible = _processor_health_records(
            db,
            current_user,
            floors,
            captured_at,
            include_area_names=False,
        )
        return {
            "captured_at": _iso(captured_at),
            "scope": {
                "floors": floors,
                "available_floors": available_floors,
                "floor_count": len(floors),
            },
            "devices": {
                "processors": processors,
                "processor_firmware_visible": details_visible,
                "source": (
                    "processor table and floor_proc_mapping within authorized floor scope"
                ),
            },
        }

    areas: list[dict[str, Any]] = []
    if floor_ids:
        area_rows = (
            db.query(Area.id, Area.floor_id, Area.name)
            .filter(Area.floor_id.in_(floor_ids))
            .order_by(Area.floor_id, Area.id)
            .limit(MAX_VISIBLE_AREAS + 1)
            .all()
        )
        if len(area_rows) > MAX_VISIBLE_AREAS:
            raise HTTPException(
                status_code=422,
                detail="Select a floor to limit the Intelligence query.",
            )
        floor_names = {floor["id"]: floor["name"] for floor in floors}
        areas = [
            {"id": row[0], "floor_id": row[1], "floor_name": floor_names[row[1]], "name": row[2]}
            for row in area_rows
        ]

    area_ids = [area["id"] for area in areas]
    area_by_id = {area["id"]: area for area in areas}
    now = datetime.now(timezone.utc)
    stale_after_seconds = _stale_after_seconds()
    monthly_energy = _month_to_date_energy(db, area_ids)

    occupancy_rows = (
        _latest_per_area(
            db,
            AreaOccupancyStat,
            area_ids,
            [AreaOccupancyStat.occupancy_status],
        )
        if area_ids
        else []
    )
    occupancy_by_area_id = {row[0]: row for row in occupancy_rows}
    occupancy = []
    for area in areas:
        row = occupancy_by_area_id.get(area["id"])
        if row is None:
            occupancy.append(
                {
                    "area_id": area["id"],
                    "area_name": area["name"],
                    "floor_id": area["floor_id"],
                    "floor_name": area["floor_name"],
                    "status": "no_reading",
                    "observed_at": None,
                }
            )
            continue
        observed_at = row[2]
        # area_occupancy_stats.created_at is written by energy_logger with
        # datetime.now(), so naive values are the server wall clock, not UTC.
        data_freshness = freshness(observed_at, now, LOCAL_NAIVE)
        status = (row[1] or "").strip().lower()
        if data_freshness != "fresh":
            state = data_freshness
        elif status == "occupied":
            state = "occupied"
        elif status == "unoccupied":
            state = "unoccupied"
        else:
            state = "unknown"
        occupancy.append(
            {
                "area_id": area["id"],
                "area_name": area["name"],
                "floor_id": area["floor_id"],
                "floor_name": area["floor_name"],
                "status": state,
                "observed_at": _iso(observed_at, LOCAL_NAIVE),
            }
        )

    occupancy_counts = {
        "occupied": sum(item["status"] == "occupied" for item in occupancy),
        "unoccupied": sum(item["status"] == "unoccupied" for item in occupancy),
        "stale": sum(item["status"] == "stale" for item in occupancy),
        "unknown": sum(item["status"] == "unknown" for item in occupancy),
        "areas_without_observation": sum(
            item["status"] == "no_reading" for item in occupancy
        ),
    }
    known_occupancy = occupancy_counts["occupied"] + occupancy_counts["unoccupied"]
    occupancy_counts["occupancy_percent"] = (
        round(100 * occupancy_counts["occupied"] / known_occupancy, 1)
        if known_occupancy
        else None
    )

    energy_rows = (
        _latest_per_area(
            db,
            AreaEnergyStat,
            area_ids,
            [
                AreaEnergyStat.instantaneous_power,
                AreaEnergyStat.total_energy,
                AreaEnergyStat.energy_consumed_in_Wh,
            ],
        )
        if area_ids
        else []
    )
    current_area_power_by_id = _latest_current_area_power(db, area_ids)
    energy_by_area_id = {row[0]: row for row in energy_rows}
    energy = []
    for area_id in area_ids:
        area = area_by_id.get(area_id)
        if area is None:
            continue
        row = energy_by_area_id.get(area_id)
        current_power = current_area_power_by_id.get(area_id)
        power_observed_at = current_power[1] if current_power else None
        energy.append(
            {
                "area_id": area_id,
                "area_name": area["name"],
                "floor_id": area["floor_id"],
                "floor_name": area["floor_name"],
                "instantaneous_power_w": current_power[0] if current_power else None,
                "total_energy_wh": row[2] if row else None,
                "interval_energy_wh": row[3] if row else None,
                "observed_at": _iso(power_observed_at),
                "freshness": freshness(power_observed_at, now),
                "power_source": (
                    "current_area_status" if current_power else "unknown"
                ),
            }
        )
    fresh_power_values = [
        row["instantaneous_power_w"]
        for row in energy
        if row["freshness"] == "fresh" and row["instantaneous_power_w"] is not None
    ]
    energy_summary = {
        "fresh_area_power_readings": len(fresh_power_values),
        "stale_area_readings": sum(row["freshness"] == "stale" for row in energy),
        "unknown_area_readings": sum(row["freshness"] == "unknown" for row in energy),
        "current_power_w": (
            round(sum(fresh_power_values), 3) if fresh_power_values else None
        ),
        "power_aggregation": (
            "sum of fresh per-area instantaneous power samples"
            if fresh_power_values
            else None
        ),
    }

    devices: list[dict[str, Any]] = []
    if area_ids:
        device_rows = (
            db.query(SensorAndModule)
            .filter(SensorAndModule.area_id.in_(area_ids))
            .order_by(SensorAndModule.id)
            .limit(MAX_VISIBLE_DEVICES + 1)
            .all()
        )
        if len(device_rows) > MAX_VISIBLE_DEVICES:
            raise HTTPException(
                status_code=422,
                detail="Select a floor to limit the Intelligence query.",
            )
        for device in device_rows:
            state, health = _device_state(device, now)
            devices.append(
                {
                    "id": device.id,
                    "name": device.device_name or device.device_type or f"Device {device.id}",
                    "type": device.device_type,
                    "kind": device.device_kind,
                    "device_class": classify_device_type(device.device_type),
                    "area_id": device.area_id,
                    "area_name": area_by_id[device.area_id]["name"],
                    "floor_id": area_by_id[device.area_id]["floor_id"],
                    "floor_name": area_by_id[device.area_id]["floor_name"],
                    "status": state,
                    "health": health,
                    "observed_at": _iso(device.reported_time or device.created_at),
                }
            )

    device_summary = {
        "online": sum(item["status"] == "online" for item in devices),
        "offline": sum(item["status"] == "offline" for item in devices),
        "stale": sum(item["status"] == "stale" for item in devices),
        "unknown": sum(item["status"] == "unknown" for item in devices),
    }
    sensors = [device for device in devices if device["device_class"] in SENSOR_CLASSES]
    sensor_summary = {
        "total": len(sensors),
        "occupancy_sensors": sum(
            item["device_class"] == "occupancy_sensor" for item in sensors
        ),
        "daylight_sensors": sum(
            item["device_class"] == "daylight_sensor" for item in sensors
        ),
        "available": sum(item["status"] == "online" for item in sensors),
        "offline": sum(item["status"] == "offline" for item in sensors),
        "stale": sum(item["status"] == "stale" for item in sensors),
        "unknown": sum(item["status"] == "unknown" for item in sensors),
        "unclassified_devices": sum(
            item["device_class"] == "unknown" for item in devices
        ),
    }

    shade_devices = [
        device for device in devices if device["device_class"] == "shade"
    ]
    shade_summary = {
        "reported_devices": len(shade_devices),
        "online": sum(item["status"] == "online" for item in shade_devices),
        "offline": sum(item["status"] == "offline" for item in shade_devices),
        "unknown": sum(item["status"] in {"unknown", "stale"} for item in shade_devices),
        "position_readings_available": False,
        "message": (
            "This source does not store shade positions or shade-group state."
            if not shade_devices
            else "Only device availability and alert fields are available; position and group state are not stored."
        ),
    }

    alert_floor_scope = (
        None
        if floor_id is None and current_user.role in {"Admin", "Superadmin"}
        else floor_ids
    )
    canonical_alert_rows = get_active_alerts_for_user(
        db,
        current_user,
        floor_ids=alert_floor_scope,
        include_workflow=True,
    )
    active_alert_type_counts: dict[str, int] = {}
    active_alert_source_counts: dict[str, int] = {}
    acknowledgement_counts_by_type: dict[str, dict[str, int]] = {}
    for item in canonical_alert_rows:
        alert_type = item["alert_type"]
        active_alert_type_counts[alert_type] = (
            active_alert_type_counts.get(alert_type, 0) + 1
        )
        acknowledgement_counts = acknowledgement_counts_by_type.setdefault(
            alert_type, {"acknowledged": 0, "unacknowledged": 0}
        )
        acknowledgement_state = (
            "acknowledged" if item.get("acknowledged") else "unacknowledged"
        )
        acknowledgement_counts[acknowledgement_state] += 1
        source = item["source"]
        active_alert_source_counts[source] = (
            active_alert_source_counts.get(source, 0) + 1
        )
    alert_rows_truncated = False
    alerts = []
    returned_by_type: dict[str, int] = {}
    for item in canonical_alert_rows:
        returned_by_type[item["alert_type"]] = (
            returned_by_type.get(item["alert_type"], 0) + 1
        )
        if returned_by_type[item["alert_type"]] > 100:
            alert_rows_truncated = True
            continue
        area = area_by_id.get(item.get("area_id"), {})
        source = item["source"]
        name = item.get("device_name")
        if not name and item["source"] == "processor":
            name = item.get("serial_no") or f"Processor {item.get('processor_id')}"
        alerts.append(
            {
                "source": source,
                "device_id": item.get("device_id"),
                "alert_id": item["alert_id"],
                "alert_type": item["alert_type"],
                "name": name,
                "device_name": name,
                "processor_id": item.get("processor_id"),
                "area_id": item.get("area_id"),
                "area_code": item.get("area_code"),
                "area_name": area.get("name"),
                "location": item.get("location"),
                "floor_id": item.get("floor_id"),
                "floor_ids": item.get("floor_ids", []),
                "floor_name": next(
                    (
                        floor["name"]
                        for floor in floors
                        if floor["id"] == item.get("floor_id")
                    ),
                    None,
                ),
                "serial_no": item.get("serial_no"),
                "model_number": item.get("model_number"),
                "loadcontroller_code": item.get("loadcontroller_code"),
                "reported_at": item.get("reported_at"),
                "reported_time": item.get("reported_time"),
                "last_updated_at": item.get("last_updated_at"),
                "last_updated_time": item.get("last_updated_time"),
                "solved_at": item.get("solved_at"),
                "solved_time": item.get("solved_time"),
                "error_code": item.get("error_code"),
                "description": item.get("description"),
                "severity": item.get("severity"),
                "acknowledged": item.get("acknowledged", False),
                "acknowledged_by": item.get("acknowledged_by"),
                "acknowledged_at": item.get("acknowledged_at"),
                "hidden_for_current_user": item.get(
                    "hidden_for_current_user", False
                ),
            }
        )

    processor_health, processor_details_visible = _processor_health_records(
        db, current_user, floors, now
    )

    return {
        "captured_at": now.isoformat(),
        "scope": {
            "floors": floors,
            "available_floors": available_floors,
            "area_count": len(areas),
            "unassigned_areas": _unassigned_area_summary(db, current_user),
        },
        "stale_after_seconds": stale_after_seconds,
        "occupancy": {
            "summary": occupancy_counts,
            "areas": occupancy,
            "source": "area_occupancy_stats",
        },
        "energy": {
            "summary": energy_summary,
            "month_to_date": monthly_energy,
            "areas": energy,
            "source": "area_energy_stats",
        },
        "devices": {
            "summary": device_summary,
            "items": devices,
            "processors": processor_health,
            "processor_firmware_visible": processor_details_visible,
            "source": "sensors_and_modules and processor ping_status",
        },
        "sensors": {
            "summary": sensor_summary,
            "items": sensors,
            "source": "sensors_and_modules.device_type resolved by the device class registry",
        },
        "alarms": {
            "data_available": True,
            "active_source_alert_count": len(canonical_alert_rows),
            "active_alert_type_counts": active_alert_type_counts,
            "active_alert_source_counts": active_alert_source_counts,
            "acknowledgement_counts_by_type": acknowledgement_counts_by_type,
            "items": alerts,
            "truncated": alert_rows_truncated,
            "acknowledged_count": sum(
                item.get("acknowledged", False) for item in canonical_alert_rows
            ),
            "unacknowledged_count": sum(
                not item.get("acknowledged", False) for item in canonical_alert_rows
            ),
            "acknowledgement_lifecycle_available": True,
            "source": "canonical active alert records and alert acknowledgements",
        },
        "shades": {
            "summary": shade_summary,
            "items": shade_devices,
            "source": "sensors_and_modules device_type and availability",
        },
        "schedules": _schedule_overview(db, current_user, area_ids),
    }


def refresh_live_occupancy(db: Session, overview: dict[str, Any]) -> None:
    from app.crud.floor import get_area_occupancy_status_by_floor

    floor_names = {
        floor["id"]: floor["name"]
        for floor in (overview.get("scope") or {}).get("floors", [])
    }
    areas_by_id = {
        area["area_id"]: {
            **area,
            "status": "no_reading",
            "observed_at": None,
            "processor_reachable": False,
        }
        for area in overview["occupancy"]["areas"]
    }

    for floor_id, floor_name in floor_names.items():
        result = get_area_occupancy_status_by_floor(
            db,
            floor_id,
            live=True,
            include_coordinates=False,
        )
        if result.get("status") != "success":
            logger.warning(
                "Live occupancy unavailable floor_id=%s reason=%s",
                floor_id,
                result.get("message", "unknown"),
            )
            continue

        for live_area in result.get("areas", []):
            area_id = live_area.get("id")
            area = areas_by_id.get(area_id)
            if area is None:
                continue
            raw_status = live_area.get("occupancy_status")
            status = raw_status.strip().lower() if isinstance(raw_status, str) else None
            if not live_area.get("processor_reachable"):
                status = "offline"
            elif status not in {"occupied", "unoccupied", "unknown"}:
                status = "no_reading"
            area.update(
                {
                    "area_name": live_area.get("name") or area["area_name"],
                    "floor_id": floor_id,
                    "floor_name": floor_name,
                    "status": status,
                    "observed_at": None,
                    "processor_reachable": live_area.get("processor_reachable", False),
                }
            )

    live_areas = list(areas_by_id.values())
    occupied = sum(area["status"] == "occupied" for area in live_areas)
    unoccupied = sum(area["status"] == "unoccupied" for area in live_areas)
    unknown = sum(area["status"] == "unknown" for area in live_areas)
    no_reading = sum(area["status"] == "no_reading" for area in live_areas)
    known = occupied + unoccupied
    total_areas = len(live_areas)
    availability = (
        "unavailable"
        if known == 0
        else "partial"
        if unknown or no_reading
        else "available"
    )
    captured_at = datetime.now(timezone.utc).isoformat()
    overview["captured_at"] = captured_at
    overview["occupancy"].update(
        {
            "source": "live processor LEAP /area/status",
            "captured_at": captured_at,
            "live": True,
            "availability": availability,
            "areas": live_areas,
            "summary": {
                "occupied": occupied,
                "unoccupied": unoccupied,
                "stale": 0,
                "unknown": unknown,
                "areas_without_observation": no_reading,
                "valid_area_count": known,
                "total_areas": total_areas,
                "coverage_percent": (
                    round(100 * known / total_areas, 1)
                    if total_areas
                    else None
                ),
                "occupancy_percent": round(100 * occupied / known, 1) if known else None,
                "non_utilization_percent": (
                    round(100 * unoccupied / known, 1) if known else None
                ),
            },
        }
    )


def build_live_occupancy_report(
    db: Session,
    overview: dict[str, Any],
    question: str,
) -> dict[str, Any]:
    floors = (overview.get("scope") or {}).get("floors") or []
    floor_ids = [int(floor["id"]) for floor in floors]
    trees_by_floor = {
        floor_id: get_area_tree_by_floor(
            db,
            floor_id,
            preserve_unmapped_leaves=True,
        )
        for floor_id in floor_ids
    }

    area_rows = (
        db.query(Area.id, Area.floor_id, Area.processor_id, Area.code, Area.name, Area.is_leaf)
        .filter(Area.floor_id.in_(floor_ids))
        .order_by(Area.floor_id, Area.id)
        .limit(MAX_VISIBLE_AREAS + 1)
        .all()
        if floor_ids
        else []
    )
    if len(area_rows) > MAX_VISIBLE_AREAS:
        raise HTTPException(
            status_code=422,
            detail="Select a floor to limit the Intelligence query.",
        )
    areas = [
        {
            "id": row.id,
            "floor_id": row.floor_id,
            "processor_id": row.processor_id,
            "code": row.code,
            "name": row.name,
            "is_leaf": row.is_leaf,
        }
        for row in area_rows
    ]
    area_ids = [area["id"] for area in areas]
    group_mappings = []
    if area_ids:
        group_mappings = [
            {"name": name, "area_id": area_id, "floor_id": floor_id}
            for name, area_id, floor_id in (
                db.query(AreaGroup.name, AreaGroupMapping.area_id, Area.floor_id)
                .join(AreaGroupMapping, AreaGroupMapping.group_id == AreaGroup.id)
                .join(Area, Area.id == AreaGroupMapping.area_id)
                .filter(AreaGroupMapping.area_id.in_(area_ids))
                .all()
            )
        ]

    occupancy = overview.get("occupancy") or {}
    return build_live_occupancy_hierarchy_report(
        question,
        floors,
        trees_by_floor,
        areas,
        occupancy.get("areas") or [],
        group_mappings,
        occupancy.get("captured_at") or overview.get("captured_at"),
    )


def _is_meeting_room_label(value: Any) -> bool:
    if not isinstance(value, str):
        return False
    normalized = " ".join(value.casefold().replace("_", " ").replace("-", " ").split())
    return re.search(
        r"\b(?:meeting\s+(?:room|rooms|rm)|conference\s+(?:room|rooms|rm)|"
        r"boardroom|board\s+room|huddle\s+room)\b",
        normalized,
    ) is not None


def _meeting_room_nodes(
    records: list[dict[str, Any]],
    meeting_room_area_ids: set[int],
) -> list[dict[str, Any]]:
    """Return explicit room-labeled hierarchy nodes without double-counting children."""
    rooms: list[dict[str, Any]] = []

    def visit(node: dict[str, Any]) -> None:
        if _is_meeting_room_label(node.get("area_name")) or (
            node.get("area_id") in meeting_room_area_ids
        ):
            rooms.append(node)
            return
        for child in node.get("children") or []:
            if isinstance(child, dict):
                visit(child)

    for record in records:
        if isinstance(record, dict):
            visit(record)
    return rooms


def _room_leaf_records(node: dict[str, Any]) -> list[dict[str, Any]]:
    children = [
        child for child in node.get("children") or [] if isinstance(child, dict)
    ]
    if not children:
        return [node]
    return [
        leaf
        for child in children
        for leaf in _room_leaf_records(child)
    ]


def _occupied_since_by_area(db: Session, area_ids: list[int]) -> dict[int, datetime]:
    if not area_ids:
        return {}
    last_unoccupied = (
        db.query(
            OccupancyLog.area_id.label("area_id"),
            OccupancyLog.event_time.label("event_time"),
            OccupancyLog.id.label("id"),
            func.row_number()
            .over(
                partition_by=OccupancyLog.area_id,
                order_by=(OccupancyLog.event_time.desc(), OccupancyLog.id.desc()),
            )
            .label("row_number"),
        )
        .filter(OccupancyLog.area_id.in_(area_ids))
        .filter(OccupancyLog.event_time.is_not(None))
        .filter(func.lower(func.trim(OccupancyLog.occupation_status)) == "unoccupied")
        .subquery()
    )
    latest_unoccupied = (
        db.query(
            last_unoccupied.c.area_id,
            last_unoccupied.c.event_time,
            last_unoccupied.c.id,
        )
        .filter(last_unoccupied.c.row_number == 1)
        .subquery()
    )
    rows = (
        db.query(
            OccupancyLog.area_id,
            func.min(OccupancyLog.event_time).label("occupied_since"),
        )
        .join(latest_unoccupied, latest_unoccupied.c.area_id == OccupancyLog.area_id)
        .filter(OccupancyLog.area_id.in_(area_ids))
        .filter(OccupancyLog.event_time.is_not(None))
        .filter(func.lower(func.trim(OccupancyLog.occupation_status)) == "occupied")
        .filter(
            or_(
                OccupancyLog.event_time > latest_unoccupied.c.event_time,
                and_(
                    OccupancyLog.event_time == latest_unoccupied.c.event_time,
                    OccupancyLog.id > latest_unoccupied.c.id,
                ),
            )
        )
        .group_by(OccupancyLog.area_id)
        .all()
    )
    return {row.area_id: row.occupied_since for row in rows}


def _employee_hours_status(
    now: datetime,
    employee_working_hours: Optional[dict[str, Any]],
    timezone_name: str,
) -> tuple[bool, datetime]:
    local_now = now.astimezone(ZoneInfo(timezone_name))
    if employee_working_hours is None:
        return False, local_now
    start = datetime_time.fromisoformat(employee_working_hours["start"])
    end = datetime_time.fromisoformat(employee_working_hours["end"])
    days = set(employee_working_hours["days"])
    current_time = local_now.time().replace(tzinfo=None)
    weekday = local_now.strftime("%A").casefold()
    previous_weekday = (
        (local_now - timedelta(days=1)).strftime("%A").casefold()
    )
    if start < end:
        is_working = weekday in days and start <= current_time < end
    else:
        is_working = (
            weekday in days and current_time >= start
        ) or (
            previous_weekday in days and current_time < end
        )
    return is_working, local_now


def build_after_hours_meeting_rooms_report(
    db: Session,
    overview: dict[str, Any],
    employee_working_hours: Optional[dict[str, Any]],
    timezone_name: str,
    now: Optional[datetime] = None,
    employee_working_hours_by_floor: Optional[
        dict[int, dict[str, Any]]
    ] = None,
) -> dict[str, Any]:
    """Build current occupied meeting-room rows within the authorized floor scope."""
    captured_at = (
        _utc_datetime(now or datetime.now(timezone.utc))
        or datetime.now(timezone.utc)
    )
    floor_schedules = []
    after_hours_floor_ids = set()
    unconfigured_floor_count = 0
    schedules_by_floor = employee_working_hours_by_floor or {}
    for floor in (overview.get("scope") or {}).get("floors", []):
        floor_id = floor.get("id")
        schedule = schedules_by_floor.get(floor_id) or employee_working_hours
        if schedule is None:
            unconfigured_floor_count += 1
            floor_schedules.append(
                {
                    "floor_id": floor_id,
                    "floor": floor.get("name") or "Unknown floor",
                    "state": "not_configured",
                    "working_hours": None,
                    "timezone": None,
                    "current_local_time": None,
                }
            )
            continue
        floor_timezone = schedule.get("timezone") or timezone_name
        is_working, local_now = _employee_hours_status(
            captured_at,
            schedule,
            floor_timezone,
        )
        state = "within_hours" if is_working else "after_hours"
        if not is_working and floor_id is not None:
            after_hours_floor_ids.add(floor_id)
        floor_schedules.append(
            {
                "floor_id": floor_id,
                "floor": floor.get("name") or "Unknown floor",
                "state": state,
                "working_hours": schedule,
                "timezone": floor_timezone,
                "current_local_time": local_now.isoformat(),
                "override": floor_id in schedules_by_floor,
            }
        )
    configured_floor_count = len(floor_schedules) - unconfigured_floor_count
    authorized_floors = (overview.get("scope") or {}).get("floors") or []
    report_state = (
        "no_authorized_floors"
        if not authorized_floors
        else "not_configured"
        if configured_floor_count == 0
        else "after_hours"
        if after_hours_floor_ids
        else "partially_configured"
        if unconfigured_floor_count
        else "within_hours"
    )
    summary: dict[str, Any] = {
        "occupied_meeting_rooms": (
            None if configured_floor_count == 0 else 0
        ),
        "floors_affected": None if configured_floor_count == 0 else 0,
        "last_updated": captured_at.isoformat(),
        "employee_hours_configured": configured_floor_count > 0,
        "timezone": timezone_name,
        "working_hours": employee_working_hours,
        "working_hours_by_floor": floor_schedules,
        "unconfigured_floors": unconfigured_floor_count,
        "state": report_state,
    }
    if not authorized_floors:
        summary["employee_hours_configured"] = employee_working_hours is not None
        return {
            "summary": summary,
            "records": [],
            "availability": "unavailable",
            "data_quality": {
                "status": "unavailable",
                "note": "No authorized floors are available for this report.",
            },
            "source": "authorized area occupancy snapshot and processor area hierarchy",
        }
    if configured_floor_count == 0:
        return {
            "summary": summary,
            "records": [],
            "availability": "unavailable",
            "data_quality": {
                "status": "unavailable",
                "note": (
                    "Employee working hours are not configured. Configure the "
                    "employee_working_hours installation setting to evaluate after-hours occupancy."
                ),
            },
            "source": "authorized area occupancy snapshot and processor area hierarchy",
        }
    if not after_hours_floor_ids:
        has_missing_schedules = unconfigured_floor_count > 0
        summary["occupied_meeting_rooms"] = (
            None if has_missing_schedules else 0
        )
        summary["floors_affected"] = None if has_missing_schedules else 0
        note = (
            "Some authorized floors do not have employee working hours configured; "
            "their after-hours occupancy cannot be classified."
            if has_missing_schedules
            else "The current local time is within configured employee working hours; "
            "no rooms are classified as after-hours."
        )
        return {
            "summary": summary,
            "records": [],
            "availability": "partial" if has_missing_schedules else "available",
            "data_quality": {
                "status": "partial" if has_missing_schedules else "available",
                "note": note,
            },
            "source": "authorized area occupancy snapshot and processor area hierarchy",
        }

    after_hours_overview = {
        **overview,
        "scope": {
            **(overview.get("scope") or {}),
            "floors": [
                floor
                for floor in (overview.get("scope") or {}).get("floors", [])
                if floor.get("id") in after_hours_floor_ids
            ],
        },
    }
    hierarchy = build_live_occupancy_report(
        db,
        after_hours_overview,
        "show all occupancy",
    )
    authorized_floor_ids = sorted(after_hours_floor_ids)
    meeting_room_area_ids: set[int] = set()
    if authorized_floor_ids:
        meeting_room_area_ids = {
            area_id
            for group_name, area_id in (
                db.query(AreaGroup.name, AreaGroupMapping.area_id)
                .join(AreaGroupMapping, AreaGroupMapping.group_id == AreaGroup.id)
                .join(Area, Area.id == AreaGroupMapping.area_id)
                .filter(Area.floor_id.in_(authorized_floor_ids))
                .all()
            )
            if _is_meeting_room_label(group_name) and area_id is not None
        }
    room_nodes: list[tuple[dict[str, Any], dict[str, Any]]] = []
    seen_room_keys: set[tuple[Any, ...]] = set()
    for floor in hierarchy.get("floors") or []:
        for room in _meeting_room_nodes(
            floor.get("records") or [],
            meeting_room_area_ids,
        ):
            room_key = (
                floor.get("floor_id"),
                room.get("area_id")
                if room.get("area_id") is not None
                else str(room.get("path") or room.get("area_name") or "").casefold(),
            )
            if room_key in seen_room_keys:
                continue
            seen_room_keys.add(room_key)
            room_nodes.append((floor, room))

    occupied_leaf_ids = {
        area_id
        for _, room in room_nodes
        for leaf in _room_leaf_records(room)
        if leaf.get("status") == "occupied"
        and isinstance((area_id := leaf.get("area_id")), int)
        and not isinstance(area_id, bool)
    }
    occupied_since = _occupied_since_by_area(db, sorted(occupied_leaf_ids))
    records = []
    rooms_with_unknown_readings = 0
    stale_room_readings = 0
    for floor, room in room_nodes:
        leaves = _room_leaf_records(room)
        occupied_leaves = [leaf for leaf in leaves if leaf.get("status") == "occupied"]
        if not occupied_leaves:
            if any(leaf.get("status") == "stale" for leaf in leaves):
                stale_room_readings += 1
            elif any(
                leaf.get("status") not in {"unoccupied", "occupied"}
                for leaf in leaves
            ):
                rooms_with_unknown_readings += 1
            continue
        room_area_ids = {
            area_id
            for leaf in occupied_leaves
            if isinstance((area_id := leaf.get("area_id")), int)
            and not isinstance(area_id, bool)
        }
        starts = [
            occupied_since[area_id]
            for area_id in room_area_ids
            if area_id in occupied_since
        ]
        confirmed_start = (
            min(starts)
            if starts and len(starts) == len(room_area_ids)
            else None
        )
        occupied_since_utc = _utc_datetime(confirmed_start, LOCAL_NAIVE)
        if occupied_since_utc is not None and occupied_since_utc > captured_at:
            occupied_since_utc = None
        leaf_names = sorted(
            {
                str(leaf.get("area_name")).strip()
                for leaf in occupied_leaves
                if leaf.get("area_name")
                and str(leaf.get("area_name")).strip().casefold()
                != str(room.get("area_name") or "").strip().casefold()
            }
        )
        area_names = ", ".join(leaf_names) or "—"
        room_timezone = next(
            (
                item.get("timezone")
                for item in floor_schedules
                if item.get("floor_id") == floor.get("floor_id")
            ),
            None,
        )
        records.append(
            {
                "meeting_room": room.get("area_name") or "Unnamed meeting room",
                "floor_id": floor.get("floor_id"),
                "floor": floor.get("floor_name") or "Unknown floor",
                "timezone": room_timezone or timezone_name,
                "area": area_names,
                "occupancy": "Occupied",
                "occupied_since": (
                    occupied_since_utc.isoformat() if occupied_since_utc else None
                ),
                "duration_seconds": (
                    max(0, int((captured_at - occupied_since_utc).total_seconds()))
                    if occupied_since_utc
                    else None
                ),
                "area_ids": sorted(room_area_ids),
                "last_updated": captured_at.isoformat(),
            }
        )
    records.sort(key=lambda row: (row["floor"].casefold(), row["meeting_room"].casefold()))
    summary.update(
        {
            "occupied_meeting_rooms": (
                None
                if unconfigured_floor_count
                else len(records)
            ),
            "floors_affected": len({row["floor_id"] for row in records}),
            "rooms_with_unknown_readings": rooms_with_unknown_readings,
            "rooms_with_stale_readings": stale_room_readings,
            "meeting_room_labels_found": len(room_nodes),
            "rooms_missing_occupancy_start": sum(
                row["occupied_since"] is None for row in records
            ),
        }
    )
    hierarchy_complete = hierarchy.get("availability") == "available"
    labels_found = bool(room_nodes)
    if unconfigured_floor_count:
        availability = "partial"
        note = (
            f"{unconfigured_floor_count} authorized floor(s) do not have employee "
            "working hours configured; results include only floors with a configured threshold."
        )
    elif not labels_found:
        availability = "partial"
        note = (
            "No meeting-room labels were identified in the authorized area hierarchy. "
            "Only areas explicitly named as meeting, conference, board, or huddle rooms are included."
        )
    elif not hierarchy_complete or stale_room_readings or rooms_with_unknown_readings:
        availability = "partial"
        note = (
            "Results include only meeting rooms with fresh occupied readings. "
            "Some authorized hierarchy or occupancy readings are incomplete, stale, or unknown."
        )
    else:
        availability = "available"
        note = (
            "Only explicitly named meeting rooms with fresh occupied readings are included. "
            "Occupied-since and duration are shown only when occupancy transition history confirms them."
        )
    if not records and labels_found and availability == "available":
        note = "No occupied meeting rooms were detected outside configured employee working hours."
    return {
        "summary": summary,
        "records": records,
        "availability": availability,
        "data_quality": {"status": availability, "note": note},
        "source": (
            "authorized area_occupancy_stats, occupancy_logs, and processor area hierarchy"
        ),
        "hierarchy_data_quality": hierarchy.get("data_quality", {}),
    }


def apply_occupancy_category_scope(
    db: Session,
    overview: dict[str, Any],
    question: str,
) -> None:
    """Limit live occupancy to the requested area or LEAP hierarchy branch."""
    occupancy = overview.get("occupancy") or {}
    areas = occupancy.get("areas") or []
    named_areas = named_occupancy_records(question, areas)
    named_area_ids = {
        int(area["area_id"])
        for area in named_areas
        if area.get("area_id") is not None
    }

    def label_tokens(value: Any) -> set[str]:
        normalized = _normalized_scope_name(str(value or ""))
        normalized = re.sub(r"\bos\s+\d+\b", " ", normalized)
        return {
            token[:-1] if token.endswith("s") and len(token) > 3 else token
            for token in normalized.split()
            if token not in {"area", "areas", "group", "groups", "room", "rooms", "space", "spaces", "folder"}
        }

    question_tokens = label_tokens(question)
    generic_question_words = {
        "a", "all", "an", "are", "by", "count", "currently", "current",
        "each", "every", "for", "how", "is", "live", "many", "me", "of",
        "occupancy", "occupied", "on", "please", "right", "show", "status",
        "utilization", "percentage", "percent", "rate", "nonutilized",
        "nonutilization",
        "the", "there", "what", "which", "with", "now", "area", "areas",
        "room", "rooms", "space", "spaces", "today", "yesterday", "floor",
        "floors", "in", "at", "to", "across",
    }
    question_tokens -= generic_question_words
    floor_names = {
        _normalized_scope_name(str(floor.get("name") or ""))
        for floor in (overview.get("scope") or {}).get("floors", [])
    }
    floor_names.update(
        _normalized_scope_name(str(area.get("floor_name") or ""))
        for area in areas
    )
    question_tokens -= {
        token
        for floor_name in floor_names
        for token in label_tokens(floor_name)
    }
    question_tokens = {
        token
        for token in question_tokens
        if not token.isdigit()
        and not re.fullmatch(r"\d+(?:st|nd|rd|th)", token)
    }
    if not named_area_ids and not question_tokens:
        return

    authorized_area_ids = {
        int(area["area_id"])
        for area in areas
        if area.get("area_id") is not None
    }
    group_rows = (
        db.query(AreaGroup.id, AreaGroup.name, AreaGroupMapping.area_id)
        .join(AreaGroupMapping, AreaGroupMapping.group_id == AreaGroup.id)
        .filter(AreaGroupMapping.area_id.in_(authorized_area_ids))
        .all()
        if authorized_area_ids
        else []
    )
    mapped_area_ids = set()
    if not named_area_ids:
        mapped_area_ids = {
            int(area_id)
            for _group_id, group_name, area_id in group_rows
            if label_tokens(group_name)
            and label_tokens(group_name).issubset(question_tokens)
            and area_id is not None
        }
    # Match the user's words against available LEAP node, group, and area names.
    # Expanding every matched node to terminal nodes avoids parent/child double counts.
    from app.crud.area_tree import get_area_tree_by_floor

    selected_ids: set[int] = set()
    matched_tree_ids: set[int] = set()
    name_matched_ids: set[int] = set()

    def leaf_descendants(node: dict[str, Any]) -> set[int]:
        children = node.get("children") or []
        if children:
            return set().union(
                *(
                    leaf_descendants(child)
                    for child in children
                    if isinstance(child, dict)
                )
            )
        area_id = node.get("area_id")
        try:
            return {int(area_id)} if area_id is not None else set()
        except (TypeError, ValueError):
            return set()

    target_area_ids = named_area_ids | mapped_area_ids
    match_tree_labels = not target_area_ids
    for floor in (overview.get("scope") or {}).get("floors", []):
        tree = get_area_tree_by_floor(db, int(floor["id"]))

        def visit(nodes: list[dict[str, Any]]) -> None:
            for node in nodes:
                try:
                    node_area_id = int(node.get("area_id"))
                except (TypeError, ValueError):
                    node_area_id = None
                node_name_tokens = label_tokens(node.get("name"))
                label_matches = (
                    match_tree_labels
                    and
                    bool(question_tokens)
                    and bool(node_name_tokens)
                    and (
                        node_name_tokens.issubset(question_tokens)
                        or question_tokens.issubset(node_name_tokens)
                    )
                )
                if label_matches and node_area_id is not None:
                    name_matched_ids.add(node_area_id)
                if node_area_id in target_area_ids or label_matches:
                    if node_area_id is not None:
                        matched_tree_ids.add(node_area_id)
                    selected_ids.update(leaf_descendants(node))
                visit(node.get("children") or [])

        visit(tree if isinstance(tree, list) else [])

    if not target_area_ids:
        name_matched_ids.update(
            int(area["area_id"])
            for area in areas
            if area.get("area_id") is not None
            and question_tokens
            and label_tokens(area.get("area_name"))
            and question_tokens.issubset(label_tokens(area.get("area_name")))
        )
    # If a name has no LEAP node, use the matching authorized area directly.
    # A mapped parent is never used as a fallback when its LEAP children are unknown.
    fallback_area_ids = named_area_ids | name_matched_ids
    selected_ids.update(
        fallback_area_ids - mapped_area_ids - matched_tree_ids
    )
    selected_areas = [
        area for area in areas if area.get("area_id") in selected_ids
    ]

    occupied = sum(area.get("status") == "occupied" for area in selected_areas)
    unoccupied = sum(area.get("status") == "unoccupied" for area in selected_areas)
    unknown = sum(area.get("status") == "unknown" for area in selected_areas)
    no_reading = sum(area.get("status") == "no_reading" for area in selected_areas)
    total = len(selected_areas)
    known = occupied + unoccupied
    occupancy["areas"] = selected_areas
    occupancy["category_scope"] = " ".join(sorted(question_tokens))
    occupancy["category_not_found"] = not selected_areas
    occupancy["summary"] = {
        **occupancy.get("summary", {}),
        "occupied": occupied,
        "unoccupied": unoccupied,
        "stale": 0,
        "unknown": unknown,
        "areas_without_observation": no_reading,
        "valid_area_count": known,
        "total_areas": total,
        "coverage_percent": round(100 * known / total, 1) if total else None,
        "occupancy_percent": round(100 * occupied / known, 1) if known else None,
        "non_utilization_percent": (
            round(100 * unoccupied / known, 1) if known else None
        ),
    }
    occupancy["availability"] = (
        "unavailable"
        if known == 0
        else "partial"
        if unknown or no_reading
        else "available"
    )
    if not selected_areas:
        occupancy["availability"] = "unavailable"


def classify_question(question: str) -> str:
    normalized = question.lower()
    social = conversation_response(question)
    if social is not None:
        return social[0]
    if asks_after_hours_meeting_rooms(question):
        return (
            "historical_after_hours_meeting_rooms"
            if asks_historical_after_hours(question)
            else "after_hours_meeting_rooms"
        )
    if asks_processor_inventory(question):
        return "processor_inventory"
    if asks_processor_firmware(question):
        return "processor_firmware"
    if any(
        token in normalized
        for token in ("notification", "acknowledged", "acknowledgment")
    ):
        return "alerts"
    if any(token in normalized for token in ("system health", "service health", "database health", "api availability")):
        return "system_health"
    if any(token in normalized for token in ("shade", "blind", "curtain")):
        return "shades"
    if any(
        token in normalized
        for token in (
            "schedule",
            "scheduled",
            "automation",
            "upcoming",
            "ppm",
            "preventive maintenance",
            "maintenance due",
        )
    ):
        return "schedules"
    if any(
        token in normalized
        for token in (
            "alarm",
            "incident",
            "fault",
            "alert",
            "failure",
            "failed",
            "other warning",
            "other warnings",
        )
    ) or (
        any(token in normalized for token in ("not responding", "unreachable"))
        and any(
            token in normalized
            for token in ("device", "processor", "sensor", "module")
        )
    ) or "offline processor" in normalized or re.search(
        r"\boffline\s+(?:devices?|sensors?|modules?)\b",
        normalized,
    ) or re.search(
        r"\bprocessor\s+(?:is\s+)?offline\b",
        normalized,
    ):
        return "alarms"
    if any(token in normalized for token in ("energy", "power", "consumption", "watt")):
        return "energy"
    if any(
        token in normalized
        for token in (
            "occup",
            "room",
            "space",
            "area",
            "meeting",
            "unoccupied",
            "utilization",
        )
    ) or re.search(
        r"\b(?:non[\s-]?)?utili[sz](?:ation|ed|ing|e)\b",
        normalized,
    ):
        return "occupancy"
    if any(
        token in normalized
        for token in (
            "device",
            "processor",
            "offline",
            "health",
            "lighting",
            "light",
            "sensor",
        )
    ):
        return "devices"
    if any(token in normalized for token in ("driver", "error")):
        return "alarms"
    return "unsupported"


def _area_label(area: dict[str, Any]) -> str:
    return area["area_name"] or f'Area {area["area_id"]}'


def _occupancy_floor_order(floor_name: str) -> tuple[int, str]:
    normalized = re.sub(r"[^a-z0-9]+", " ", floor_name.casefold()).strip()
    aliases = (
        (r"^(?:ground|gf)(?: floor)?$", 0),
        (r"^(?:first|1st|1)(?: floor)?$", 1),
        (r"^(?:second|2nd|2)(?: floor)?$", 2),
        (r"^(?:third|3rd|3)(?: floor)?$", 3),
    )
    for pattern, rank in aliases:
        if re.fullmatch(pattern, normalized):
            return rank, normalized
    if re.search(r"\bterrace\b", normalized):
        return 4, normalized
    return 5, normalized


def _occupancy_floor_summary(
    question: str,
    overview: dict[str, Any],
) -> dict[str, Any]:
    scope = overview.get("scope") or {}
    occupancy = overview["occupancy"]
    counts = occupancy["summary"]
    floors_by_id = {
        floor["id"]: {"floor_id": floor["id"], "floor_name": floor["name"], "areas": []}
        for floor in scope.get("floors", [])
    }
    floors_by_name = {
        floor["floor_name"]: floor for floor in floors_by_id.values()
    }

    for area in occupancy["areas"]:
        floor_id = area.get("floor_id")
        floor_name = area.get("floor_name") or "Unknown floor"
        floor = floors_by_id.get(floor_id) if floor_id is not None else None
        if floor is None:
            floor = floors_by_name.get(floor_name)
        if floor is None:
            floor = {"floor_id": floor_id, "floor_name": floor_name, "areas": []}
            floors_by_name[floor_name] = floor
            if floor_id is not None:
                floors_by_id[floor_id] = floor
        floor["areas"].append(
            {
                "area_name": area.get("area_name") or _area_label(area),
                "status": area["status"],
                "observed_at": area.get("observed_at"),
            }
        )

    all_floors = list(floors_by_id.values()) + [
        floor
        for floor in floors_by_name.values()
        if floor["floor_id"] is None
    ]
    floor_summaries = []
    for floor in sorted(
        all_floors, key=lambda item: _occupancy_floor_order(item["floor_name"])
    ):
        areas = sorted(floor["areas"], key=lambda item: item["area_name"].casefold())
        floor_summaries.append(
            {
                "floor_id": floor["floor_id"],
                "floor_name": floor["floor_name"],
                "occupied_count": sum(area["status"] == "occupied" for area in areas),
                "unoccupied_count": sum(area["status"] == "unoccupied" for area in areas),
                "stale_count": sum(area["status"] == "stale" for area in areas),
                "unknown_count": sum(area["status"] == "unknown" for area in areas),
                "areas_without_observation_count": sum(
                    area["status"] == "no_reading" for area in areas
                ),
                "areas": areas,
            }
        )

    normalized_question = question.casefold()
    has_unoccupied = asks_unoccupied(normalized_question)
    has_occupied = re.search(r"\boccupied\b", normalized_question) is not None
    if has_unoccupied and has_occupied:
        requested_state = "all"
    elif has_unoccupied:
        requested_state = "unoccupied"
    elif has_occupied:
        requested_state = "occupied"
    elif re.search(r"\bstale\b", normalized_question):
        requested_state = "stale"
    elif re.search(r"\bunknown\b", normalized_question):
        requested_state = "unknown"
    elif "no reading" in normalized_question or "without a reading" in normalized_question:
        requested_state = "no_reading"
    else:
        requested_state = "all"

    return {
        "requested_state": requested_state,
        "summary": {
            "total_floors": len(floor_summaries),
            "floors_with_occupancy": sum(
                floor["occupied_count"] > 0 for floor in floor_summaries
            ),
            "total_areas": counts.get("total_areas", scope.get("area_count")),
            "occupied": counts.get("occupied", 0),
            "unoccupied": counts.get("unoccupied", 0),
            "stale": counts.get("stale", 0),
            "unknown": counts.get("unknown", 0),
            "areas_without_observation": counts.get("areas_without_observation", 0),
        },
        "floors": floor_summaries,
    }


def answer_from_evidence(question: str, overview: dict[str, Any]) -> tuple[str, str, list[dict[str, Any]]]:
    normalized = question.lower()
    intent = classify_question(question)
    social = conversation_response(question)
    if social is not None:
        return social[0], social[1], []
    if intent in {
        "after_hours_meeting_rooms",
        "historical_after_hours_meeting_rooms",
    }:
        report = overview.get("after_hours_meeting_rooms") or {}
        summary = report.get("summary") or {}
        records = report.get("records") or []
        evidence = [
            {
                "domain": "after_hours_meeting_rooms",
                "source": report.get("source"),
                "captured_at": summary.get("last_updated"),
                "timezone": summary.get("timezone"),
                "working_hours": summary.get("working_hours"),
                "authorized_floors": [
                    {
                        "id": floor.get("id"),
                        "name": floor.get("name"),
                    }
                    for floor in (overview.get("scope") or {}).get("floors", [])
                ],
                "summary": summary,
                "data_quality": report.get("data_quality"),
                "records": records[:50],
            }
        ]
        if summary.get("mode") == "historical":
            period_label = summary.get("period_label") or "the selected period"
            data_quality = report.get("data_quality") or {}
            if data_quality.get("needs_clarification") and data_quality.get("note"):
                answer = data_quality["note"]
            elif report.get("availability") == "unavailable" and data_quality.get("note"):
                answer = data_quality["note"]
            elif summary.get("state") == "not_configured":
                answer = (
                    "Employee working hours are not configured, so historical "
                    "after-hours occupancy cannot be determined."
                )
            elif records:
                room_count = len(records)
                room_label = "meeting room" if room_count == 1 else "meeting rooms"
                qualifier = (
                    "At least "
                    if report.get("availability") != "available"
                    else ""
                )
                answer = (
                    f"{qualifier}{room_count} {room_label} have verified after-hours "
                    f"occupancy during {period_label}."
                )
            elif report.get("availability") == "available":
                answer = (
                    "Complete occupancy-log coverage found no meeting rooms with "
                    f"verified after-hours occupancy during {period_label}."
                )
            else:
                answer = (
                    f"Historical after-hours occupancy during {period_label} could "
                    "not be fully verified. The report shows only confirmed intervals."
                )
            return intent, answer, evidence
        if summary.get("state") == "not_configured":
            answer = (
                "Employee working hours are not configured, so after-hours occupancy "
                "cannot be determined."
            )
        elif summary.get("state") == "no_authorized_floors":
            answer = "No authorized floors are available for this report."
        elif summary.get("state") == "within_hours":
            answer = (
                "The current local time is within configured employee working hours; "
                "no rooms are classified as after-hours."
            )
        elif records:
            room_count = len(records)
            room_label = "meeting room" if room_count == 1 else "meeting rooms"
            verb = "was" if room_count == 1 else "were"
            floor_count = summary.get("floors_affected", 0)
            floor_label = "floor" if floor_count == 1 else "floors"
            count_qualifier = (
                "At least "
                if summary.get("occupied_meeting_rooms") is None
                or report.get("availability") != "available"
                else ""
            )
            answer = (
                f"{count_qualifier}{room_count} occupied {room_label} {verb} detected "
                f"outside configured employee working hours across {floor_count} {floor_label}."
            )
        elif summary.get("unconfigured_floors", 0):
            answer = (
                "No occupied meeting rooms were detected on floors with configured "
                "working hours. After-hours occupancy cannot be classified for "
                f'{summary["unconfigured_floors"]} floor(s) without a schedule.'
            )
        else:
            answer = (
                "No occupied meeting rooms were detected outside configured employee "
                "working hours in the available authorized scope."
            )
        return intent, answer, evidence

    current_month_markers = (
        "this month",
        "month to date",
        "month-to-date",
        "so far this month",
        "current month",
    )
    if intent == "energy" and any(marker in normalized for marker in current_month_markers):
        monthly = overview["energy"]["month_to_date"]
        evidence = [
            {
                "source": monthly["source"],
                "period_start": monthly["period_start"],
                "period_end": monthly["period_end"],
                "complete_days_in_period": monthly["complete_days_in_period"],
                "recorded_days": monthly["recorded_days"],
                "measured_rows": monthly["measured_rows"],
                "estimated_rows": monthly["estimated_rows"],
                "measured_energy_wh": monthly["measured_energy_wh"],
                "estimated_energy_wh": monthly["estimated_energy_wh"],
                "total_energy_wh": monthly["total_energy_wh"],
                "total_energy_kwh": monthly["total_energy_kwh"],
                "current_day_included": monthly["current_day_included"],
                "coverage_note": monthly["coverage_note"],
            }
        ]
        if not monthly["data_available"]:
            return (
                "energy",
                "Month-to-date energy use cannot be determined because no completed-day readings are available in this authorized scope.",
                evidence,
            )
        answer = (
            f'Recorded energy use from {monthly["period_start"]} through '
            f'{monthly["period_end"]} is {monthly["total_energy_kwh"]} kWh '
            f'({monthly["total_energy_wh"]} Wh).'
        )
        if monthly["estimated_rows"]:
            estimated_kwh = round(monthly["estimated_energy_wh"] / 1000, 3)
            answer += (
                f" This includes {estimated_kwh} kWh from "
                f'{monthly["estimated_rows"]} gap-fill estimated readings.'
            )
        answer += (
            " Today's incomplete readings are excluded. Recorded interval coverage "
            "has not been verified."
        )
        return "energy", answer, evidence

    query_plan = plan_question(question)
    historical_markers = (
        "historical",
        "history",
        "trend",
        "yesterday",
        "last week",
        "last month",
        "last year",
        "last night",
        "past week",
        "past month",
        "past year",
        "over time",
        "during",
        "between",
        "since",
        "remained",
        "unused",
    )
    implies_history = any(marker in normalized for marker in historical_markers) or re.search(
        r"\b(?:last|past)\s+\d+\s+(?:hours?|days?|weeks?|months?|years?)\b",
        normalized,
    )
    if implies_history and not specialized_history_available(query_plan, intent):
        return (
            "unsupported",
            "Historical Intelligence ranges are not available for this question type. "
            "Use the existing Lumyn dashboard history views; no historical value was inferred.",
            [],
        )

    area_inventory_question = (
        re.search(
            r"\b(?:how\s+many|number\s+of|count(?:\s+of)?)\s+(?:total\s+)?areas?\b"
            r"|\btotal\s+(?:number\s+of\s+)?areas?\b"
            r"|\barea\s+count\b",
            normalized,
        )
        and not re.search(
            r"\b(?:occupied|unoccupied|occupancy|sensor|device|online|offline|"
            r"available|unavailable|power|energy|consume|consumption)\b",
            normalized,
        )
    )
    if area_inventory_question:
        scope = overview.get("scope") or {}
        area_count = scope.get("area_count")
        floors = scope.get("floors") or []
        if len(floors) == 1:
            floor = floors[0]
            floor_name = floor.get("name") or "the selected floor"
            location = f" on {floor_name}"
            floor_evidence = [
                {"floor_id": floor.get("id"), "floor_name": floor_name}
            ]
        elif floors:
            location = f" across {len(floors)} floors"
            floor_evidence = [
                {"floor_id": floor.get("id"), "floor_name": floor.get("name")}
                for floor in floors
            ]
        else:
            location = " in the selected scope"
            floor_evidence = []
        evidence = [
            {
                "source": "Area.id",
                "area_count": area_count,
                "floors": floor_evidence,
            }
        ]
        if not isinstance(area_count, int) or isinstance(area_count, bool):
            return (
                "occupancy",
                "The area count is unavailable for the selected scope.",
                evidence,
            )
        noun = "area" if area_count == 1 else "areas"
        return (
            "occupancy",
            f"There {'is' if area_count == 1 else 'are'} {area_count} {noun}{location}.",
            evidence,
        )

    named_areas = (
        named_occupancy_records(question, overview["occupancy"]["areas"])
        if intent == "occupancy"
        else []
    )
    if any(term in normalized for term in ("meeting room", "meeting rooms", "conference room")) and not named_areas:
        return (
            "unsupported",
            "The available Area records do not identify meeting-room categories, so I cannot verify which spaces are meeting rooms.",
            [],
        )

    if intent == "devices" and any(term in normalized for term in ("lighting", "light")):
        return (
            "unsupported",
            "The current device read model does not identify verified lighting-load status. Use Lumyn's existing lighting status views.",
            [],
        )

    evidence: list[dict[str, Any]] = []
    if intent == "schedules":
        schedule_data = overview.get("schedules") or {}
        records = schedule_data.get("records", [])
        status_filter = (
            "inactive"
            if re.search(r"\binactive\b|\bdisabled\b", normalized)
            else "active"
            if re.search(r"\bactive\b|\benabled\b", normalized)
            else None
        )
        matching = [
            item for item in records
            if status_filter is None or item.get("status") == status_filter
        ]
        evidence = [
            {
                "source": schedule_data.get(
                    "source", "schedules and quick_control_areas"
                ),
                "captured_at": overview["captured_at"],
                "schedule_count": len({
                    item.get("schedule_id") for item in matching
                }),
                "area_mappings": len(matching),
                "next_execution_available": False,
            }
        ]
        if not matching:
            return (
                intent,
                "No matching locally configured schedules are available in this authorized floor scope. "
                "Preconfigured controller schedules and PPM due dates are not included in this report.",
                evidence,
            )
        return (
            intent,
            f'{len({item.get("schedule_id") for item in matching})} configured schedule(s) '
            f'are linked to {len(matching)} authorized area mapping(s). The report shows '
            "configured times only; actual execution history and next-run timestamps are unavailable.",
            evidence,
        )

    if intent == "occupancy":
        summary = overview["occupancy"]["summary"]
        floor_summary = _occupancy_floor_summary(question, overview)
        if overview["occupancy"].get("category_not_found"):
            category = overview["occupancy"].get("category_scope", "requested")
            evidence = [
                {
                    "source": overview["occupancy"]["source"],
                    "captured_at": overview["captured_at"],
                    "category": category,
                    "floor_summary": floor_summary,
                }
            ]
            return (
                intent,
                f"No live occupancy areas matched the requested {category} category or folder "
                "in the authorized floor scope; no floor-wide total was substituted.",
                evidence,
            )
        if (
            overview["occupancy"].get("live")
            and overview["occupancy"].get("availability") == "unavailable"
        ):
            evidence = [
                {
                    "source": overview["occupancy"]["source"],
                    "captured_at": overview["captured_at"],
                    **summary,
                    "floor_summary": floor_summary,
                }
            ]
            return (
                intent,
                "Live occupancy data is unavailable because no occupied or unoccupied statuses were returned. "
                "No stored database snapshot was substituted; try again when the floor processor responds.",
                evidence,
            )
        if named_areas:
            evidence = [
                {
                    "source": overview["occupancy"]["source"],
                    "captured_at": overview["captured_at"],
                    "areas": [
                        {
                            "name": _area_label(area),
                            "floor": area["floor_name"],
                            "status": area["status"],
                            "observed_at": area["observed_at"],
                        }
                        for area in named_areas
                    ],
                    "floor_summary": floor_summary,
                }
            ]
            if len(named_areas) == 1:
                area = named_areas[0]
                state = area["status"]
                if state in {"occupied", "unoccupied"}:
                    answer = (
                        f'Latest recorded occupancy for {_area_label(area)} '
                        f'({area["floor_name"]}) is {state}.'
                    )
                elif state == "no_reading":
                    answer = (
                        f'No occupancy reading is available for {_area_label(area)} '
                        f'({area["floor_name"]}).'
                    )
                else:
                    answer = (
                        f'The latest occupancy reading for {_area_label(area)} '
                        f'({area["floor_name"]}) is {state}; current occupancy is not verified.'
                    )
                return intent, answer, evidence
            answer = "Latest recorded occupancy for the matching areas: " + "; ".join(
                f'{_area_label(area)} ({area["floor_name"]}): {area["status"]}'
                for area in named_areas
            ) + "."
            return intent, answer, evidence

        if any(term in normalized for term in ("which", "list", "names")):
            if asks_both_occupancy_states(normalized):
                requested_states = ("occupied", "unoccupied")
            elif asks_unoccupied(normalized):
                requested_states = ("unoccupied",)
            else:
                requested_states = ("occupied",)
            requested_state = " and ".join(requested_states)
            matching_areas = [
                area
                for area in overview["occupancy"]["areas"]
                if area["status"] in requested_states
            ]
            evidence = [
                {
                    "source": overview["occupancy"]["source"],
                    "captured_at": overview["captured_at"],
                    "areas": [
                        {
                            "name": _area_label(area),
                            "floor": area["floor_name"],
                            "status": area["status"],
                            "observed_at": area["observed_at"],
                        }
                        for area in matching_areas
                    ],
                    "floor_summary": floor_summary,
                }
            ]
            if not matching_areas:
                return (
                    intent,
                    f"No areas with fresh readings are currently {requested_state}.",
                    evidence,
                )
            area_names = [
                f'{_area_label(area)} ({area["floor_name"]})'
                + (f': {area["status"]}' if len(requested_states) > 1 else "")
                for area in matching_areas
            ]
            return intent, f'{requested_state.capitalize()}: {", ".join(area_names)}.', evidence

        evidence = [
            {
                "source": overview["occupancy"]["source"],
                "captured_at": overview["captured_at"],
                **summary,
                "floor_summary": floor_summary,
            }
        ]
        if summary["occupied"] + summary["unoccupied"] == 0:
            if overview["occupancy"].get("live"):
                return (
                    intent,
                    "Live occupancy data is unavailable because no occupied or unoccupied statuses were returned. "
                    "No stored database snapshot was substituted; try again when the floor processor responds.",
                    evidence,
                )
            return (
                intent,
                "Current occupancy cannot be determined from fresh, verified readings in this scope.",
                evidence,
            )
        if overview["occupancy"].get("live"):
            unverified = summary["unknown"] + summary["areas_without_observation"]
            answer = (
                f'Live occupied monitored-area percentage captured at '
                f'{overview["occupancy"].get("captured_at")}: '
                f'{summary["occupied"]}/{summary["valid_area_count"]} valid monitored-area '
                f'statuses occupied ({summary["occupancy_percent"]}%); monitored-area '
                f'non-utilized percentage '
                f'{summary["unoccupied"]}/{summary["valid_area_count"]} '
                f'({summary["non_utilization_percent"]}%). Coverage: '
                f'{summary["valid_area_count"]}/{summary["total_areas"]} areas '
                f'({summary["coverage_percent"]}%).'
            )
            if unverified:
                answer += (
                    f" Live status is unknown or missing for {unverified} areas; "
                    "these are excluded from both percentages."
                )
            return intent, answer, evidence
        answer = (
            f'{summary["occupied"]} of {summary["occupied"] + summary["unoccupied"]} areas '
            f'with fresh readings are occupied ({summary["occupancy_percent"]}%). '
            f'{summary["stale"]} areas have stale readings and '
            f'{summary["unknown"] + summary["areas_without_observation"]} have no usable reading.'
        )
        unassigned = (overview.get("scope") or {}).get("unassigned_areas") or {}
        if unassigned.get("visible") and unassigned.get("total"):
            answer += (
                f' A further {unassigned["total"]} areas are not assigned to any floor '
                f'({unassigned["active_today"]} with readings today) and are outside '
                "floor-scoped answers."
            )
        return intent, answer, evidence

    if intent == "energy":
        summary = overview["energy"]["summary"]
        if "by area" in normalized or "per area" in normalized:
            area_readings = [
                area
                for area in overview["energy"]["areas"]
                if area["freshness"] == "fresh"
                and area["instantaneous_power_w"] is not None
            ]
            evidence = [
                {
                    "source": overview["energy"]["source"],
                    "captured_at": overview["captured_at"],
                    "areas": [
                        {
                            "name": _area_label(area),
                            "power_w": area["instantaneous_power_w"],
                            "observed_at": area["observed_at"],
                        }
                        for area in area_readings[:10]
                    ],
                    "additional_readings": max(0, len(area_readings) - 10),
                }
            ]
            if not area_readings:
                return (
                    intent,
                    "No fresh per-area power readings are available in this scope.",
                    evidence,
                )
            values = [
                f'{_area_label(area)}: {area["instantaneous_power_w"]} W'
                for area in area_readings[:10]
            ]
            suffix = (
                f" and {len(area_readings) - 10} more"
                if len(area_readings) > 10
                else ""
            )
            return intent, f'Fresh instantaneous power by area: {", ".join(values)}{suffix}.', evidence

        evidence = [
            {
                "source": overview["energy"]["source"],
                "captured_at": overview["captured_at"],
                **summary,
            }
        ]
        if summary["current_power_w"] is None:
            answer = "Current power cannot be determined because no fresh power readings are available in this scope."
        else:
            answer = (
                f'Fresh instantaneous power samples sum to {summary["current_power_w"]} W '
                f'across {summary["fresh_area_power_readings"]} areas. '
                "This is a current power snapshot, not historical energy consumption."
            )
        return intent, answer, evidence

    if intent == "alerts":
        alarms = overview.get("alarms", {})
        if not alarms.get("data_available", True):
            return (
                intent,
                "Active alert acknowledgement data is unavailable for this request.",
                [
                    {
                        "source": alarms.get("source", "canonical active alert records"),
                        "captured_at": overview["captured_at"],
                        "data_available": False,
                        "items": [],
                    }
                ],
            )
        items = alarms.get("items", [])
        lifecycle_available = bool(
            alarms.get("acknowledgement_lifecycle_available", False)
        )
        requested_type = plan_question(question).alert_type
        requested_acknowledgement = (
            False
            if re.search(r"\bunacknowledged\b|\bnot acknowledged\b", normalized)
            else True
            if re.search(r"\backnowledged\b", normalized)
            else None
        )
        selected = [
            item
            for item in items
            if (not requested_type or item.get("alert_type") == requested_type)
            and (
                requested_acknowledgement is None
                or item.get("acknowledged") is requested_acknowledgement
            )
        ]
        if requested_type:
            type_ack_counts = (
                alarms.get("acknowledgement_counts_by_type") or {}
            ).get(requested_type, {"acknowledged": 0, "unacknowledged": 0})
            alert_type_count = (
                alarms.get("active_alert_type_counts") or {}
            ).get(requested_type, 0)
        else:
            type_ack_counts = {
                "acknowledged": alarms.get("acknowledged_count", 0),
                "unacknowledged": alarms.get("unacknowledged_count", 0),
            }
            alert_type_count = alarms.get("active_source_alert_count", 0)
        acknowledged_count = type_ack_counts["acknowledged"]
        unacknowledged_count = type_ack_counts["unacknowledged"]
        matching_count = (
            acknowledged_count
            if requested_acknowledgement is True
            else unacknowledged_count
            if requested_acknowledgement is False
            else alert_type_count
        )
        record_limit = 20
        evidence = [
            {
                "source": alarms.get("source", "notification_lifecycle"),
                "captured_at": overview["captured_at"],
                "lifecycle_records_available": lifecycle_available,
                "active_source_alert_count": alarms.get("active_source_alert_count", 0),
                "alert_type": requested_type,
                "matching_alert_count": matching_count,
                "records_returned": len(selected),
                "items": selected[:record_limit],
                "truncated": matching_count > min(len(selected), record_limit),
                "acknowledged_count": acknowledged_count,
                "unacknowledged_count": unacknowledged_count,
            }
        ]
        if not lifecycle_available:
            answer = (
                "Alert acknowledgement lifecycle data is unavailable. Active device and "
                "processor faults are reported separately as alarms."
            )
        else:
            type_label = f" {requested_type}" if requested_type else ""
            answer = (
                f'{acknowledged_count} active{type_label} alerts are acknowledged; '
                f'{unacknowledged_count} are not acknowledged.'
            )
            if evidence[0]["truncated"]:
                answer += (
                    f" Showing {min(len(selected), record_limit)} matching record(s); "
                    f"{matching_count - min(len(selected), record_limit)} more are not listed."
                )
            if any(term in normalized for term in ("which", "show", "list", "name")):
                details = [
                    f'{item.get("name") or item.get("source")}: '
                    f'{item.get("description") or item.get("alert_type")}'
                    + (f' at {item["location"]}' if item.get("location") else "")
                    for item in selected[:record_limit]
                ]
                if details:
                    answer += " Matching records: " + "; ".join(details) + "."
        return intent, answer, evidence

    if intent == "system_health":
        processors = overview["devices"].get("processors", [])
        counts = {
            state: sum(item.get("status") == state for item in processors)
            for state in ("healthy", "critical", "stale", "unknown")
        }
        evidence = [
            {
                "source": "processor.ping_status and authenticated Intelligence request",
                "captured_at": overview["captured_at"],
                "api_available": True,
                "database_available": True,
                "processors": len(processors),
                "processor_status_counts": counts,
            }
        ]
        return (
            intent,
            f'The Intelligence API and database responded for this snapshot. '
            f'{counts["healthy"]} processors are healthy, {counts["critical"]} are critical, '
            f'{counts["stale"]} are stale, and {counts["unknown"]} have unknown status. '
            "Other service health is not exposed by this report.",
            evidence,
        )

    if intent == "processor_inventory":
        device_data = overview.get("devices", {})
        processors = device_data.get("processors", [])
        details_visible = device_data.get("processor_firmware_visible") is True
        records = []
        for processor in processors:
            floor_names = [
                name
                for name in (processor.get("floor_names") or [])
                if isinstance(name, str) and name.strip()
            ]
            records.append(
                {
                    "floor": ", ".join(floor_names) if floor_names else "Not mapped",
                    "floor_ids": processor.get("floor_ids", []),
                    "floor_names": floor_names,
                    "processor_id": processor.get("id"),
                    "processor_name": (
                        processor.get("system")
                        or processor.get("model_number")
                        or (
                            processor.get("server") if details_visible else None
                        )
                    ),
                    "ip_address": (
                        processor.get("ipv4") if details_visible else None
                    ),
                    "mac_address": (
                        processor.get("mac") if details_visible else None
                    ),
                    "firmware_version": (
                        processor.get("firmware_version") if details_visible else None
                    ),
                }
            )
        scope_floors = (overview.get("scope") or {}).get("floors") or []
        source = (
            "processor table public.processor and authorized floor_proc_mapping"
        )
        evidence = [
            {
                "domain": "processor_inventory",
                "source": source,
                "api_source": "POST /intelligence/chat",
                "query_basis": (
                    "Processor records are limited to mappings for authorized floor IDs."
                ),
                "captured_at": overview.get("captured_at"),
                "authorized_floors": [
                    {"id": floor.get("id"), "name": floor.get("name")}
                    for floor in scope_floors
                ],
                "records_retrieved": len(records),
                "processor_details_visible": details_visible,
                "processors": records,
            }
        ]
        if not records:
            answer = "No processors are mapped to the authorized floor scope."
        else:
            floor_count = len({
                floor_name
                for record in records
                for floor_name in record["floor_names"]
            })
            answer = (
                f"Found {len(records)} processor(s) across {floor_count} mapped floor(s) "
                "in the authorized scope."
            )
        return intent, answer, evidence

    if intent == "processor_firmware":
        device_data = overview.get("devices", {})
        processors = device_data.get("processors", [])
        firmware_visible = device_data.get("processor_firmware_visible", True)
        records = []
        for processor in processors:
            version = processor.get("firmware_version")
            records.append(
                {
                    "processor_id": processor.get("id"),
                    "name": processor.get("name") or f"Processor {processor.get('id')}",
                    "server": processor.get("server"),
                    "ipv4": processor.get("ipv4"),
                    "system": processor.get("system"),
                    "model_number": processor.get("model_number"),
                    "serial": processor.get("serial"),
                    "mac": processor.get("mac"),
                    "claimed": processor.get("claimed"),
                    "status": processor.get("status"),
                    "floor_names": processor.get("floor_names", []),
                    "area_names": processor.get("area_names", []),
                    "firmware_version": (
                        version.strip()
                        if isinstance(version, str) and version.strip()
                        else None
                        if firmware_visible
                        else "Restricted"
                    ),
                }
            )
        scope_floors = (overview.get("scope") or {}).get("floors") or []
        source = "processor table public.processor (Processor.sw_version)"
        evidence = [
            {
                "domain": "processor_firmware",
                "source": source,
                "api_source": "POST /intelligence/chat",
                "query_basis": (
                    "Processor records joined through floor_proc_mapping and limited "
                    "to authorized floor IDs"
                ),
                "captured_at": overview.get("captured_at"),
                "authorized_floors": [
                    {"id": floor.get("id"), "name": floor.get("name")}
                    for floor in scope_floors
                ],
                "records_retrieved": len(records),
                "firmware_version_visible": firmware_visible,
                "processors": records,
            }
        ]
        if not records:
            answer = (
                "No processors are available in this authorized scope, so their "
                "firmware versions cannot be reported."
            )
        elif not firmware_visible:
            answer = (
                "Processor records are available in this authorized scope, but "
                "firmware and network identity fields are restricted for your role."
            )
        else:
            table_rows = []
            for processor in records:
                name = processor["name"].replace("|", "\\|").replace("\n", " ")
                floor_names = processor["floor_names"]
                floor = ", ".join(floor_names) if floor_names else "Not mapped"
                floor = floor.replace("|", "\\|").replace("\n", " ")
                version = processor["firmware_version"] or "Not available"
                version = version.replace("|", "\\|").replace("\n", " ")
                table_rows.append(f"| {name} | {floor} | {version} |")
            answer = (
                "Processor firmware versions in the authorized scope:\n\n"
                "| Processor | Floor | Firmware version |\n"
                "| --- | --- | --- |\n"
                + "\n".join(table_rows)
            )
        return intent, answer, evidence

    if intent == "alarms":
        alerts = overview["alarms"]
        if not alerts.get("data_available", True):
            return (
                intent,
                "Active alert data is unavailable for this request.",
                [
                    {
                        "source": alerts.get("source", "canonical active alert records"),
                        "captured_at": overview["captured_at"],
                        "data_available": False,
                        "items": [],
                    }
                ],
            )
        requested_type = plan_question(question).alert_type
        selected = list(alerts.get("items", []))
        if requested_type:
            selected = [
                item
                for item in selected
                if item.get("alert_type") == requested_type
            ]
        if "driver" in normalized:
            selected = [
                item
                for item in selected
                if item.get("source") in {"driver", "drivers"}
            ]
            source_counts = alerts.get("active_alert_source_counts") or {}
            total = source_counts.get(
                "driver",
                source_counts.get("drivers", len(selected)),
            )
        elif requested_type:
            total = (alerts.get("active_alert_type_counts") or {}).get(
                requested_type, 0
            )
        else:
            total = alerts.get("active_source_alert_count", 0)
        record_limit = 20
        described_items = selected[:record_limit]
        if "critical" in normalized:
            critical_items = [
                item
                for item in selected
                if str(item.get("severity") or "").casefold() == "critical"
            ]
            unclassified_count = sum(
                not item.get("severity")
                or str(item["severity"]).casefold() == "unclassified"
                for item in selected
            )
            classified_count = len(selected) - unclassified_count
            evidence = [
                {
                    "source": alerts["source"],
                    "captured_at": overview["captured_at"],
                    "active_source_alert_count": total,
                    "records_returned": len(selected),
                    "items": described_items,
                    "truncated": total > len(described_items),
                    "severity_classification_available": unclassified_count == 0,
                    "critical_alert_count": len(critical_items),
                    "unclassified_alert_count": unclassified_count,
                }
            ]
            if critical_items:
                descriptions = [
                    f'{item.get("name") or item.get("source")}: '
                    f'{item.get("description") or item.get("alert_type")} '
                    f'(Critical severity)'
                    + (f' at {item["location"]}' if item.get("location") else "")
                    for item in critical_items[:record_limit]
                ]
                answer = f'Critical active alerts ({len(critical_items)}): {"; ".join(descriptions)}.'
                if unclassified_count:
                    answer += f" Severity is unclassified for {unclassified_count} other alert(s)."
                return intent, answer, evidence
            if unclassified_count and not classified_count:
                return (
                    intent,
                    "The current alert records do not store a verified severity classification, so critical alarms cannot be distinguished. The count shown in the evidence is for the matching active alert records.",
                    evidence,
                )
            if unclassified_count:
                answer = (
                    f"No critical alerts were found among {classified_count} "
                    f"classified alert records; {unclassified_count} alert(s) "
                    "have unclassified severity."
                )
                return intent, answer, evidence
            return (
                intent,
                f"No active critical alerts were found among {len(selected)} classified alert records.",
                evidence,
            )
        evidence = [
            {
                "source": alerts["source"],
                "captured_at": overview["captured_at"],
                "alert_type": requested_type,
                "active_alert_count": total,
                "records_returned": len(selected),
                "items": described_items,
                "truncated": total > len(described_items),
                "severity_classification_available": all(
                    item.get("severity")
                    and str(item["severity"]).casefold() != "unclassified"
                    for item in selected
                ),
                "severity_counts": {
                    severity: sum(
                        1
                        for item in selected
                        if str(item.get("severity") or "Unclassified").casefold()
                        == severity.casefold()
                    )
                    for severity in sorted(
                        {
                            str(item.get("severity") or "Unclassified")
                            for item in selected
                        }
                    )
                },
                "acknowledgement_lifecycle_available": alerts.get(
                    "acknowledgement_lifecycle_available", False
                ),
            }
        ]
        if "driver" in normalized:
            evidence[0]["unresolved_error_count"] = total
            evidence[0]["items"] = [
                {
                    "name": item.get("name"),
                    "area": item.get("area_name"),
                    "error_code": item.get("error_code"),
                    "description": item.get("description"),
                    "reported_at": item.get("reported_at"),
                }
                for item in described_items
            ]
            evidence[0]["additional_errors"] = max(
                0, total - len(described_items)
            )
        if total == 0:
            type_label = f" of type {requested_type}" if requested_type else ""
            return (
                intent,
                f"No active alerts{type_label} are currently recorded in this scope.",
                evidence,
            )
        if any(term in normalized for term in ("which", "show", "list", "name")):
            descriptions = [
                f'{item.get("name") or item.get("source")}: '
                f'{item.get("description") or item.get("error_code") or item.get("alert_type")}'
                f' ({item.get("severity") or "Unclassified"} severity)'
                + (f' at {item["location"]}' if item.get("location") else "")
                for item in described_items
            ]
            suffix = (
                f" and {total - len(described_items)} more"
                if total > len(described_items)
                else ""
            )
            answer = f'Active alerts ({total}): {"; ".join(descriptions)}{suffix}.'
        else:
            type_label = f" of type {requested_type}" if requested_type else ""
            noun = "alert" if total == 1 else "alerts"
            answer = f"{total} active {noun}{type_label} are currently recorded in this scope."
        if evidence[0]["truncated"]:
            answer += (
                f" Showing {len(described_items)} of {total}; "
                f"{total - len(described_items)} additional alert(s) are not listed."
            )
        return intent, answer, evidence

    if intent == "devices":
        if "sensor" in normalized:
            summary = overview["sensors"]["summary"]
            evidence = [
                {
                    "source": overview["sensors"]["source"],
                    "captured_at": overview["captured_at"],
                    **summary,
                }
            ]
            if summary["total"] == 0:
                return (
                    intent,
                    "No devices are explicitly classified as sensors in this authorized scope.",
                    evidence,
                )
            return (
                intent,
                f'{summary["available"]} of {summary["total"]} explicitly classified sensors are currently available; {summary["offline"]} are offline, {summary["stale"]} are stale, and {summary["unknown"]} have unknown status.',
                evidence,
            )
        if any(term in normalized for term in ("which", "list", "names")):
            requested_status = "offline" if "offline" in normalized else "online"
            matching_devices = [
                device
                for device in overview["devices"]["items"]
                if device["status"] == requested_status
            ]
            evidence = [
                {
                    "source": overview["devices"]["source"],
                    "captured_at": overview["captured_at"],
                    "devices": [
                        {
                            "name": device["name"],
                            "area": device["area_name"],
                            "floor": device["floor_name"],
                            "status": device["status"],
                        }
                        for device in matching_devices[:20]
                    ],
                    "additional_devices": max(0, len(matching_devices) - 20),
                }
            ]
            if not matching_devices:
                return intent, f"No devices are currently recorded as {requested_status}.", evidence
            device_names = [
                f'{device["name"]} ({device["area_name"]}, {device["floor_name"]})'
                for device in matching_devices[:10]
            ]
            suffix = f" and {len(matching_devices) - 10} more" if len(matching_devices) > 10 else ""
            return intent, f'{requested_status.capitalize()} devices: {", ".join(device_names)}{suffix}.', evidence
        summary = overview["devices"]["summary"]
        evidence = [
            {
                "source": overview["devices"]["source"],
                "captured_at": overview["captured_at"],
                **summary,
            }
        ]
        return (
            intent,
            f'{summary["online"]} devices are explicitly available, {summary["offline"]} '
            f'have an offline or active-alert state, {summary["stale"]} are stale, '
            f'and {summary["unknown"]} have unknown status.',
            evidence,
        )

    if intent == "shades":
        summary = overview["shades"]["summary"]
        evidence = [
            {
                "source": overview["shades"]["source"],
                "captured_at": overview["captured_at"],
                **summary,
            }
        ]
        return (
            intent,
            summary["message"],
            evidence,
        )

    return (
        intent,
        "I can answer questions about current occupancy, instantaneous power, active alarms, device availability, shade availability, and the available system-health signals. Select an authorized floor when you need a narrower scope.",
        [],
    )
