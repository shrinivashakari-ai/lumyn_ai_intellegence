from __future__ import annotations

import re
from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone
from typing import Any

from sqlalchemy import case, func, or_
from sqlalchemy.orm import Session

from app.crud.area_tree import filter_area_tree_for_floor
from app.intelligence.runtime_config import IntelligenceRuntimeConfig
from app.intelligence.scope import has_unresolved_explicit_area
from app.intelligence.time_range import parse_reporting_period
from app.models.area import Area
from app.models.area_occupancy_stats import AreaOccupancyStat
from app.models.space_utilization_daily_fact import SpaceUtilizationDailyFact
from app.models.space_utilization_hourly_fact import SpaceUtilizationHourlyFact

_VALID_OCCUPANCY = ("Occupied", "Unoccupied")
_MAX_AREAS = 2500


def _normalized(value: str | None) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (value or "").casefold()).strip()


def _singular_token(value: str) -> str:
    if len(value) > 4 and value.endswith("ies"):
        return value[:-3] + "y"
    if len(value) > 4 and value.endswith(("ches", "shes", "xes", "zes", "sses")):
        return value[:-2]
    if len(value) > 3 and value.endswith("s") and not value.endswith("ss"):
        return value[:-1]
    return value


def _area_id(value: Any) -> int | None:
    try:
        result = int(value)
    except (TypeError, ValueError):
        return None
    return result if result > 0 else None


def _walk_tree(nodes: Any, parents: tuple[str, ...] = ()):
    if isinstance(nodes, dict):
        nodes = [nodes]
    if not isinstance(nodes, list):
        return
    for node in nodes:
        if not isinstance(node, dict):
            continue
        name = str(node.get("name") or "").strip()
        path = parents + ((name,) if name else ())
        children = node.get("children") or []
        yield {
            "node": node,
            "name": name,
            "normalized_name": _normalized(name),
            "path": path,
            "area_id": _area_id(node.get("area_id")),
            "area_code": str(node.get("area_code") or ""),
            "has_children": bool(children),
        }
        yield from _walk_tree(children, path)


def _contains_phrase(question: str, phrase: str) -> bool:
    question_tokens = _normalized(question).split()
    phrase_tokens = _normalized(phrase).split()
    if not phrase_tokens or len(phrase_tokens) > len(question_tokens) + 2:
        return False

    canonical_phrase = tuple(_singular_token(token) for token in phrase_tokens)
    for start in range(len(question_tokens)):
        for end in range(start + 1, min(len(question_tokens), start + 5) + 1):
            candidate = tuple(
                _singular_token(token) for token in question_tokens[start:end]
            )
            if candidate == canonical_phrase:
                return True
            if "".join(candidate) == "".join(canonical_phrase):
                return True
    return False


def _contains_exact_phrase(question: str, phrase: str) -> bool:
    normalized_question = f" {_normalized(question)} "
    normalized_phrase = _normalized(phrase)
    return bool(normalized_phrase) and f" {normalized_phrase} " in normalized_question


def _period(
    question: str,
    config: IntelligenceRuntimeConfig,
    now: datetime,
) -> dict[str, Any]:
    local_now = now.astimezone(config.timezone)
    local_today = local_now.date()
    normalized_question = question.casefold()
    asks_forecast = any(
        term in normalized_question
        for term in ("forecast", "predict", "prediction", "tentative", "estimate", "expected")
    )
    if not asks_forecast and "tomorrow" not in normalized_question:
        forecast_day = None
    elif "tomorrow" in normalized_question:
        forecast_day = local_today + timedelta(days=1)
    elif "today" in normalized_question:
        forecast_day = local_today
    elif "yesterday" in normalized_question:
        forecast_day = local_today - timedelta(days=1)
    else:
        forecast_day = local_today + timedelta(days=1)
    if forecast_day is not None:
        return {
            "kind": "forecast",
            "start_date": forecast_day,
            "end_date": forecast_day,
            "label": forecast_day.isoformat(),
        }

    needs_default_today = any(
        term in normalized_question
        for term in (
            "available now",
            "available or",
            "usually underused",
            "low utilization",
            "busy",
            "available capacity",
            "in use",
        )
    )
    if needs_default_today:
        return {
            "kind": "today",
            "start_date": local_today,
            "end_date": local_today,
            "label": "today",
        }

    parsed = parse_reporting_period(question, today=local_today)
    if not parsed.get("supported"):
        raise ValueError(parsed.get("reason") or "Unsupported utilization period.")
    start_day = parsed.get("start_date") or local_today
    end_day = parsed.get("end_date") or local_today
    return {
        "kind": "today" if start_day == end_day == local_today else "measured",
        "start_date": start_day,
        "end_date": end_day,
        "label": parsed.get("label") or str(start_day),
    }


def _entry_area_id(entry: dict[str, Any]) -> int | None:
    return entry.get("area_id")


def _tree_floor_data(
    db: Session,
    floors: list[dict[str, Any]],
) -> tuple[
    dict[int, list[dict[str, Any]]],
    dict[int, dict[int, Area]],
    dict[int, set[str]],
    dict[str, Any],
]:
    floor_ids = [int(floor["id"]) for floor in floors]
    raw_entries = {
        floor_id: list(_walk_tree(floor.get("area_tree") or []))
        for floor_id, floor in zip(floor_ids, floors)
    }
    referenced_ids = {
        entry["area_id"]
        for entries in raw_entries.values()
        for entry in entries
        if entry["area_id"] is not None
    }
    area_query = db.query(Area).filter(
        or_(
            Area.floor_id.in_(floor_ids) if floor_ids else False,
            Area.id.in_(referenced_ids) if referenced_ids else False,
        )
    )
    area_rows = area_query.order_by(Area.floor_id, Area.id).limit(_MAX_AREAS + 1).all()
    if len(area_rows) > _MAX_AREAS:
        raise ValueError("Select fewer floors to limit the utilization query.")
    area_by_id = {int(area.id): area for area in area_rows}
    areas_by_floor = {
        floor_id: {
            int(area.id): area
            for area in area_rows
            if area.floor_id == floor_id
        }
        for floor_id in floor_ids
    }

    entries_by_floor: dict[int, list[dict[str, Any]]] = {}
    unknown_ids: set[int] = set()
    unknown_tree_nodes: set[tuple[int, str]] = set()
    mismatched_names: set[int] = set()
    tree_id_floor_conflicts: set[int] = set()
    inconsistent_paths_by_floor: dict[int, set[str]] = defaultdict(set)
    for floor in floors:
        floor_id = int(floor["id"])
        floor_areas = areas_by_floor[floor_id]
        filtered_tree = filter_area_tree_for_floor(
            floor.get("area_tree") or [],
            db,
            floor_id,
            valid_area_ids=set(floor_areas),
        )
        entries = list(_walk_tree(filtered_tree))
        entries_by_floor[floor_id] = entries

        for entry in raw_entries[floor_id]:
            canonical_id = entry["area_id"]
            if canonical_id is None:
                if not entry["has_children"] and entry["area_code"]:
                    unknown_tree_nodes.add((floor_id, entry["area_code"]))
                continue
            area = area_by_id.get(canonical_id)
            if area is None:
                unknown_ids.add(canonical_id)
                inconsistent_paths_by_floor[floor_id].add(" > ".join(entry["path"]))
                continue
            if area.floor_id != floor_id:
                unknown_ids.add(canonical_id)
                if area.floor_id is not None:
                    inconsistent_paths_by_floor[floor_id].add(
                        " > ".join(entry["path"])
                    )
                    tree_id_floor_conflicts.add(canonical_id)
                continue
            if str(area.code or "") != entry["area_code"]:
                unknown_ids.add(canonical_id)
                inconsistent_paths_by_floor[floor_id].add(" > ".join(entry["path"]))
                continue
            if _normalized(area.name) != entry["normalized_name"]:
                mismatched_names.add(canonical_id)
                inconsistent_paths_by_floor[floor_id].add(" > ".join(entry["path"]))

    quality = {
        "unassigned_or_unresolved_area_ids": len(unknown_ids),
        "unmapped_tree_leaf_count": len(unknown_tree_nodes),
        "tree_floor_conflicts": len(tree_id_floor_conflicts),
        "tree_name_mismatches": len(mismatched_names),
    }
    return entries_by_floor, areas_by_floor, inconsistent_paths_by_floor, quality


def _valid_tree_areas(
    entries: list[dict[str, Any]],
    areas_by_id: dict[int, Area],
    floor_id: int,
    inconsistent_paths: set[str],
) -> tuple[dict[int, dict[str, Any]], set[int]]:
    entries_by_id: dict[int, dict[str, Any]] = {}
    for entry in entries:
        path = " > ".join(entry["path"])
        if any(
            path == inconsistent_path
            or path.startswith(inconsistent_path + " > ")
            for inconsistent_path in inconsistent_paths
        ):
            continue
        area_id = _entry_area_id(entry)
        area = areas_by_id.get(area_id) if area_id is not None else None
        if (
            area is None
            or area.floor_id != floor_id
            or str(area.code or "") != entry["area_code"]
        ):
            continue
        entries_by_id.setdefault(
            area_id,
            {
                "area_id": area_id,
                "area_name": entry["name"] or area.name or f"Area {area_id}",
                "area_path": " > ".join(entry["path"]),
                "floor_id": floor_id,
                "floor_name": "",
            },
        )

    leaf_ids: set[int] = set()
    for entry in entries:
        area_id = entry["area_id"]
        if area_id not in entries_by_id:
            continue
        prefix = " > ".join(entry["path"])
        has_measurable_descendant = any(
            candidate["area_id"] in entries_by_id
            and len(candidate["path"]) > len(entry["path"])
            and " > ".join(candidate["path"]).startswith(prefix + " > ")
            for candidate in entries
        )
        if not has_measurable_descendant:
            leaf_ids.add(area_id)
    return entries_by_id, leaf_ids


def _configured_area_aliases(
    config: IntelligenceRuntimeConfig,
    floor_id: int,
    question: str,
    raw_entries: list[dict[str, Any]],
    entries_by_id: dict[int, dict[str, Any]],
    leaf_ids: set[int],
    areas_by_id: dict[int, Area],
) -> tuple[set[int], list[str]]:
    selected: set[int] = set()
    warnings: list[str] = []
    raw_by_id: dict[int, dict[str, Any]] = {}
    for entry in raw_entries:
        if entry["area_id"] is not None:
            raw_by_id.setdefault(entry["area_id"], entry)

    for alias, target_ids in config.aliases.get(floor_id, {}).items():
        if not _contains_phrase(question, alias):
            continue
        if any(entry["normalized_name"] == alias for entry in raw_entries):
            continue
        for area_id in target_ids:
            area = areas_by_id.get(area_id)
            tree_entry = raw_by_id.get(area_id)
            if (
                area is None
                or tree_entry is None
                or (area.floor_id not in {None, floor_id})
                or str(area.code or "") != tree_entry["area_code"]
                or _normalized(area.name) != tree_entry["normalized_name"]
            ):
                warnings.append(
                    f"Configured alias {alias!r} has an invalid or conflicting area mapping."
                )
                continue
            if area.floor_id == floor_id:
                if area_id in entries_by_id:
                    target_entry = raw_by_id[area_id]
                    target_path = " > ".join(target_entry["path"])
                    descendants = {
                        leaf_id
                        for leaf_id in leaf_ids
                        if entries_by_id[leaf_id]["area_path"].startswith(
                            target_path + " > "
                        )
                    }
                    selected.update(descendants or {area_id})
            else:
                entries_by_id.setdefault(
                    area_id,
                    {
                        "area_id": area_id,
                        "area_name": tree_entry["name"] or area.name or f"Area {area_id}",
                        "area_path": " > ".join(tree_entry["path"]),
                        "floor_id": floor_id,
                        "floor_name": "",
                    },
                )
                target_path = " > ".join(tree_entry["path"])
                descendants = {
                    leaf_id
                    for leaf_id in leaf_ids
                    if entries_by_id[leaf_id]["area_path"].startswith(
                        target_path + " > "
                    )
                }
                selected.update(descendants or {area_id})
    return selected, warnings


def _select_areas(
    question: str,
    floor: dict[str, Any],
    entries: list[dict[str, Any]],
    entries_by_id: dict[int, dict[str, Any]],
    leaf_ids: set[int],
    raw_entries: list[dict[str, Any]],
    areas_by_id: dict[int, Area],
    config: IntelligenceRuntimeConfig,
) -> tuple[set[int], bool, list[str]]:
    floor_id = int(floor["id"])
    question_normalized = _normalized(question)
    wants_cabins = bool(re.search(r"\bcabins?\b", question_normalized))
    all_names = [
        entry for entry in entries
        if entry["normalized_name"]
        and _contains_phrase(question, entry["normalized_name"])
    ]
    alias_ids, alias_warnings = _configured_area_aliases(
        config, floor_id, question, raw_entries, entries_by_id, leaf_ids, areas_by_id
    )
    matching_aliases = [
        alias
        for alias in config.aliases.get(floor_id, {})
        if _contains_phrase(question, alias)
        and not any(
            entry["normalized_name"] == alias
            for entry in raw_entries
        )
    ]
    if alias_ids and matching_aliases:
        all_names = [
            entry
            for entry in all_names
            if _contains_exact_phrase(question, entry["normalized_name"])
            or not any(
                _contains_phrase(alias, entry["normalized_name"])
                for alias in matching_aliases
            )
        ]

    is_each_cabin = bool(
        wants_cabins
        and re.search(r"\b(each|every|all)\s+cabins?\b", question_normalized)
    )

    def is_cabin_area(area_id: int) -> bool:
        entry = entries_by_id[area_id]
        path_names = {_normalized(part) for part in entry["area_path"].split(" > ")}
        name = _normalized(entry["area_name"])
        return (
            "cabin" in path_names
            or "cabin" in name.split()
            or name.endswith(" cabin")
        )

    if is_each_cabin:
        selected = {area_id for area_id in leaf_ids if is_cabin_area(area_id)}
        return selected, True, alias_warnings

    matched_ids: set[int] = set()
    for entry in all_names:
        child_ids: set[int] = set()
        path_names = {_normalized(part) for part in entry["path"]}
        for area_id in leaf_ids:
            area_entry = entries_by_id[area_id]
            if area_entry["area_path"] == " > ".join(entry["path"]):
                child_ids.add(area_id)
            elif area_entry["area_path"].startswith(" > ".join(entry["path"]) + " > "):
                child_ids.add(area_id)
            elif entry["normalized_name"] == "cabin" and any(
                "cabin" in _normalized(part).split()
                for part in area_entry["area_path"].split(" > ")
            ):
                child_ids.add(area_id)
        if child_ids:
            matched_ids.update(child_ids)
        elif entry["area_id"] in entries_by_id:
            matched_ids.add(entry["area_id"])
    matched_ids.update(alias_ids)

    requested_area = bool(all_names or alias_ids or matching_aliases)
    if requested_area:
        return matched_ids, wants_cabins, alias_warnings
    if has_unresolved_explicit_area(
        question,
        [
            str(value or "")
            for entry in raw_entries
            for value in (entry["name"], entry["area_code"])
        ],
        [str(floor.get("name") or "")],
    ):
        return set(), False, alias_warnings
    if wants_cabins:
        fallback = {area_id for area_id in leaf_ids if is_cabin_area(area_id)}
        return fallback, True, alias_warnings
    return set(leaf_ids), False, alias_warnings


def _metrics_from_fact_rows(
    rows: list[Any],
    area_ids: set[int],
    area_by_id: dict[int, Area],
    *,
    floor_id: int | None = None,
    floor_id_by_area: dict[int, int] | None = None,
) -> dict[int, dict[str, Any]]:
    result: dict[int, dict[str, Any]] = {
        area_id: {
            "occupied_seconds": 0,
            "available_seconds": 0,
            "event_count": 0,
            "unknown_readings": 0,
            "invalid_fact_rows": 0,
            "latest_bucket": None,
        }
        for area_id in area_ids
    }
    for row in rows:
        area_id = int(row.area_id)
        if area_id not in area_ids:
            continue
        area = area_by_id.get(area_id)
        if area is None:
            continue
        expected_floor_id = (floor_id_by_area or {}).get(area_id, area.floor_id)
        if (
            (floor_id is not None and expected_floor_id != floor_id)
            or area.floor_id not in {None, expected_floor_id}
            or row.floor_id != expected_floor_id
        ):
            result[area_id]["invalid_fact_rows"] += 1
            continue
        occupied = int(row.occupied_seconds or 0)
        available = int(row.available_seconds or 0)
        if occupied < 0 or available < 0 or occupied > available:
            result[area_id]["invalid_fact_rows"] += 1
            continue
        if available == 0:
            continue
        metric = result[area_id]
        metric["occupied_seconds"] += occupied
        metric["available_seconds"] += available
        metric["event_count"] += int(row.event_count or 0)
        bucket = row.bucket if hasattr(row, "bucket") else getattr(row, "date", None)
        if bucket is not None and (
            metric["latest_bucket"] is None or bucket > metric["latest_bucket"]
        ):
            metric["latest_bucket"] = bucket
    return result


def _sample_metrics(
    db: Session,
    area_ids: set[int],
    start_day: date,
    end_day: date,
    *,
    observed_before: datetime | None = None,
) -> dict[tuple[int, date], dict[str, Any]]:
    if not area_ids:
        return {}
    query = (
        db.query(
            AreaOccupancyStat.area_id,
            AreaOccupancyStat.created_date,
            func.sum(
                case((AreaOccupancyStat.occupancy_status == "Occupied", 1), else_=0)
            ).label("occupied_samples"),
            func.sum(
                case(
                    (AreaOccupancyStat.occupancy_status.in_(_VALID_OCCUPANCY), 1),
                    else_=0,
                )
            ).label("valid_samples"),
            func.sum(
                case(
                    (
                        AreaOccupancyStat.occupancy_status.in_(_VALID_OCCUPANCY),
                        0,
                    ),
                    else_=1,
                )
            ).label("unknown_samples"),
            func.max(AreaOccupancyStat.created_at).label("latest_sample"),
        )
        .filter(AreaOccupancyStat.area_id.in_(area_ids))
        .filter(AreaOccupancyStat.created_date >= start_day)
        .filter(AreaOccupancyStat.created_date <= end_day)
        .filter(AreaOccupancyStat.approximated_filler.is_not(True))
    )
    if observed_before is not None:
        query = query.filter(
            AreaOccupancyStat.created_at
            <= observed_before.astimezone(timezone.utc).replace(tzinfo=None)
        )
    rows = query.group_by(
        AreaOccupancyStat.area_id, AreaOccupancyStat.created_date
    ).all()
    return {
        (int(row.area_id), row.created_date): {
            "occupied_samples": int(row.occupied_samples or 0),
            "valid_samples": int(row.valid_samples or 0),
            "unknown_samples": int(row.unknown_samples or 0),
            "latest_sample": row.latest_sample,
        }
        for row in rows
        if row.area_id is not None and row.created_date is not None
    }


def _metric_summary(
    area_ids: set[int],
    area_measurements: dict[int, dict[str, Any]],
    *,
    occupied_key: str,
    denominator_key: str,
    unknown_key: str,
    unit: str,
    latest_key: str,
) -> dict[str, Any]:
    occupied = sum(int(item.get(occupied_key) or 0) for item in area_measurements.values())
    denominator = sum(
        int(item.get(denominator_key) or 0) for item in area_measurements.values()
    )
    measured = sum(
        1 for item in area_measurements.values() if int(item.get(denominator_key) or 0) > 0
    )
    utilization = round(100 * occupied / denominator, 2) if denominator > 0 else None
    latest_values = [
        item.get(latest_key)
        for item in area_measurements.values()
        if item.get(latest_key) is not None
    ]
    latest = None
    if latest_values:
        latest_datetimes = [
            value for value in latest_values if isinstance(value, datetime)
        ]
        latest_dates = [
            value
            for value in latest_values
            if isinstance(value, date) and not isinstance(value, datetime)
        ]
        latest = (
            max(_as_utc_datetime(value) for value in latest_datetimes).isoformat()
            if latest_datetimes
            else max(latest_dates).isoformat()
            if latest_dates
            else None
        )
    unknown_readings = sum(int(item.get(unknown_key) or 0) for item in area_measurements.values())
    return {
        "utilization_percent": utilization,
        "non_utilization_percent": (
            round(100.0 - utilization, 2) if utilization is not None else None
        ),
        "occupied": occupied,
        "valid_denominator": denominator,
        "denominator_unit": unit,
        "areas_with_valid_data": measured,
        "areas_unknown": max(0, len(area_ids) - measured),
        "unknown_readings": unknown_readings,
        "latest_observation_at": latest,
        "event_count": sum(
            int(item.get("event_count") or 0) for item in area_measurements.values()
        ),
        "coverage_percent": (
            round(100 * measured / len(area_ids), 2) if area_ids else None
        ),
    }


def _aggregate_area_metric(
    area_ids: set[int],
    raw: dict[int, dict[str, Any]],
    *,
    occupied_key: str,
    denominator_key: str,
    unknown_key: str,
    unit: str,
    latest_key: str,
) -> dict[str, Any]:
    return _metric_summary(
        area_ids,
        {area_id: raw.get(area_id, {}) for area_id in area_ids},
        occupied_key=occupied_key,
        denominator_key=denominator_key,
        unknown_key=unknown_key,
        unit=unit,
        latest_key=latest_key,
    )


def _day_fact_rows(
    db: Session,
    area_ids: set[int],
    start_day: date,
    end_day: date,
) -> list[Any]:
    if not area_ids:
        return []
    return (
        db.query(SpaceUtilizationDailyFact)
        .filter(SpaceUtilizationDailyFact.area_id.in_(area_ids))
        .filter(SpaceUtilizationDailyFact.date >= start_day)
        .filter(SpaceUtilizationDailyFact.date <= end_day)
        .all()
    )


def _hour_fact_rows(
    db: Session,
    area_ids: set[int],
    day: date,
    now: datetime,
    config: IntelligenceRuntimeConfig,
) -> list[Any]:
    if not area_ids:
        return []
    start = datetime.combine(day, time.min, tzinfo=config.timezone)
    end = min(
        datetime.combine(day, time.max, tzinfo=config.timezone),
        now.astimezone(config.timezone),
    )
    return (
        db.query(SpaceUtilizationHourlyFact)
        .filter(SpaceUtilizationHourlyFact.area_id.in_(area_ids))
        .filter(SpaceUtilizationHourlyFact.bucket >= start)
        .filter(SpaceUtilizationHourlyFact.bucket <= end)
        .all()
    )


def _to_area_metrics(
    area_ids: set[int],
    entries_by_id: dict[int, dict[str, Any]],
    duration_raw: dict[int, dict[str, Any]],
    sample_raw: dict[tuple[int, date], dict[str, Any]],
    report_day: date,
    *,
    duration_basis: str,
) -> list[dict[str, Any]]:
    records = []
    for area_id in sorted(area_ids):
        area_info = entries_by_id.get(area_id)
        if area_info is None:
            continue
        duration = duration_raw.get(area_id, {})
        sample = sample_raw.get(
            area_id,
            sample_raw.get((area_id, report_day), {}),
        )
        seconds = int(duration.get("available_seconds") or 0)
        occupied_seconds = int(duration.get("occupied_seconds") or 0)
        samples = int(sample.get("valid_samples") or 0)
        occupied_samples = int(sample.get("occupied_samples") or 0)
        duration_percent = (
            round(100 * occupied_seconds / seconds, 2) if seconds else None
        )
        sample_percent = (
            round(100 * occupied_samples / samples, 2) if samples else None
        )
        latest_datetime_values = [
            value
            for value in (duration.get("latest_bucket"), sample.get("latest_sample"))
            if isinstance(value, datetime)
        ]
        latest_date_values = [
            value
            for value in (duration.get("latest_bucket"), sample.get("latest_sample"))
            if isinstance(value, date) and not isinstance(value, datetime)
        ]
        latest = (
            max(_as_utc_datetime(value) for value in latest_datetime_values).isoformat()
            if latest_datetime_values
            else max(latest_date_values).isoformat()
            if latest_date_values
            else None
        )
        records.append(
            {
                **area_info,
                "metric_basis": duration_basis,
                "duration_utilization_percent": duration_percent,
                "duration_non_utilization_percent": (
                    round(100 - duration_percent, 2)
                    if duration_percent is not None
                    else None
                ),
                "occupied_seconds": occupied_seconds,
                "available_seconds": seconds,
                "duration_valid": seconds > 0,
                "sample_utilization_percent": sample_percent,
                "sample_non_utilization_percent": (
                    round(100 - sample_percent, 2)
                    if sample_percent is not None
                    else None
                ),
                "occupied_samples": occupied_samples,
                "valid_samples": samples,
                "unknown_samples": int(sample.get("unknown_samples") or 0),
                "sample_valid": samples > 0,
                "latest_observation_at": latest,
                "invalid_fact_rows": int(duration.get("invalid_fact_rows") or 0),
            }
        )
    return records


def _as_utc_datetime(value: datetime | date) -> datetime:
    if isinstance(value, datetime):
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)
    return datetime.combine(value, time.min, tzinfo=timezone.utc)


def _sample_totals_for_days(
    samples: dict[tuple[int, date], dict[str, Any]],
    area_ids: set[int],
    dates: list[date],
) -> dict[date, dict[str, Any]]:
    result: dict[date, dict[str, Any]] = {}
    for day in dates:
        values = {
            area_id: samples.get((area_id, day), {})
            for area_id in area_ids
        }
        summary = _metric_summary(
            area_ids,
            values,
            occupied_key="occupied_samples",
            denominator_key="valid_samples",
            unknown_key="unknown_samples",
            unit="valid samples",
            latest_key="latest_sample",
        )
        result[day] = summary
    return result


def _sample_period_by_area(
    samples: dict[tuple[int, date], dict[str, Any]],
    area_ids: set[int],
    start_day: date,
    end_day: date,
) -> dict[int, dict[str, Any]]:
    daily_by_area: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for (area_id, day), metric in samples.items():
        if area_id in area_ids and start_day <= day <= end_day:
            daily_by_area[area_id].append(metric)
    result: dict[int, dict[str, Any]] = {}
    for area_id in area_ids:
        daily = daily_by_area.get(area_id, [])
        latest_values = [
            metric["latest_sample"]
            for metric in daily
            if metric.get("latest_sample") is not None
        ]
        result[area_id] = {
            "occupied_samples": sum(
                int(metric.get("occupied_samples") or 0) for metric in daily
            ),
            "valid_samples": sum(
                int(metric.get("valid_samples") or 0) for metric in daily
            ),
            "unknown_samples": sum(
                int(metric.get("unknown_samples") or 0) for metric in daily
            ),
            "latest_sample": (
                max(latest_values, key=_as_utc_datetime) if latest_values else None
            ),
        }
    return result


def _forecast(
    db: Session,
    area_ids: set[int],
    area_by_id: dict[int, Area],
    config: IntelligenceRuntimeConfig,
    target_day: date,
    *,
    floor_id_by_area: dict[int, int] | None = None,
) -> dict[str, Any]:
    start_day = target_day - timedelta(days=config.forecast_lookback_days)
    comparable_days = [
        start_day + timedelta(days=offset)
        for offset in range(config.forecast_lookback_days)
        if (start_day + timedelta(days=offset)).weekday() == target_day.weekday()
        and start_day + timedelta(days=offset) < target_day
    ]
    fact_rows = _day_fact_rows(db, area_ids, start_day, target_day - timedelta(days=1))
    per_area_day: dict[date, dict[int, dict[str, Any]]] = defaultdict(dict)
    invalid_fact_rows = 0
    for row in fact_rows:
        area_id = int(row.area_id)
        area = area_by_id.get(area_id)
        expected_floor_id = (floor_id_by_area or {}).get(
            area_id,
            area.floor_id if area is not None else None,
        )
        if (
            area is None
            or area.floor_id not in {None, expected_floor_id}
            or row.floor_id != expected_floor_id
        ):
            continue
        occupied = int(row.occupied_seconds or 0)
        available = int(row.available_seconds or 0)
        if occupied < 0 or available < 0 or occupied > available:
            invalid_fact_rows += 1
            continue
        if available == 0:
            continue
        per_area_day[row.date][int(row.area_id)] = {
            "occupied_seconds": occupied,
            "available_seconds": available,
            "unknown_readings": 0,
            "latest_bucket": row.updated_at,
        }
    duration_by_day = {}
    for day in comparable_days:
        duration_by_day[day] = _metric_summary(
            area_ids,
            per_area_day.get(day, {}),
            occupied_key="occupied_seconds",
            denominator_key="available_seconds",
            unknown_key="unknown_readings",
            unit="seconds",
            latest_key="latest_bucket",
        )

    sample_rows = _sample_metrics(
        db,
        area_ids,
        start_day,
        target_day - timedelta(days=1),
    )
    sample_by_day = _sample_totals_for_days(sample_rows, area_ids, comparable_days)

    results = {}
    per_area_results: dict[int, dict[str, Any]] = {}
    for area_id in area_ids:
        per_area_results[area_id] = {}
        for basis in ("duration_weighted_facts", "valid_sample_counts"):
            area_days: list[tuple[date, float, int]] = []
            for day in comparable_days:
                if basis == "duration_weighted_facts":
                    daily_metric = per_area_day.get(day, {}).get(area_id, {})
                    denominator = int(daily_metric.get("available_seconds") or 0)
                    numerator = int(daily_metric.get("occupied_seconds") or 0)
                else:
                    daily_metric = sample_rows.get((area_id, day), {})
                    denominator = int(daily_metric.get("valid_samples") or 0)
                    numerator = int(daily_metric.get("occupied_samples") or 0)
                if denominator > 0:
                    area_days.append((day, 100 * numerator / denominator, denominator))
            predicted = (
                round(sum(value for _, value, _ in area_days) / len(area_days), 2)
                if len(area_days) >= config.forecast_min_days
                else None
            )
            measurement_unit = (
                "seconds" if basis == "duration_weighted_facts" else "valid samples"
            )
            per_area_results[area_id][basis] = {
                "status": (
                    "available"
                    if predicted is not None
                    else "insufficient_history"
                    if area_days
                    else "no_valid_denominator"
                ),
                "predicted_utilization_percent": predicted,
                "predicted_non_utilization_percent": (
                    round(100 - predicted, 2) if predicted is not None else None
                ),
                "forecast_for": target_day.isoformat(),
                "method": "arithmetic mean of valid comparable same-weekday daily percentages",
                "lookback_days": config.forecast_lookback_days,
                "minimum_valid_days": config.forecast_min_days,
                "valid_sample_count": len(area_days),
                "valid_comparable_day_count": len(area_days),
                "valid_measurement_count": sum(
                    denominator for _, _, denominator in area_days
                ),
                "measurement_unit": measurement_unit,
                "comparable_days": [day.isoformat() for day, _, _ in area_days],
                "coverage_by_day": [
                    {
                        "date": day.isoformat(),
                        "areas_with_valid_data": 1,
                        "areas_unknown": 0,
                        "valid_measurements": denominator,
                        "measurement_unit": measurement_unit,
                    }
                    for day, _, denominator in area_days
                ],
            }

    for basis, rows in (
        ("duration_weighted_facts", duration_by_day),
        ("valid_sample_counts", sample_by_day),
    ):
        valid = [
            (day, metrics["utilization_percent"], metrics["valid_denominator"])
            for day, metrics in rows.items()
            if metrics["utilization_percent"] is not None
        ]
        forecast = (
            round(sum(value for _, value, _ in valid) / len(valid), 2)
            if len(valid) >= config.forecast_min_days
            else None
        )
        measurement_unit = (
            "seconds" if basis == "duration_weighted_facts" else "valid samples"
        )
        results[basis] = {
            "status": (
                "available"
                if forecast is not None
                else "insufficient_history"
                if valid
                else "no_valid_denominator"
            ),
            "predicted_utilization_percent": forecast,
            "predicted_non_utilization_percent": (
                round(100 - forecast, 2) if forecast is not None else None
            ),
            "forecast_for": target_day.isoformat(),
            "method": "arithmetic mean of valid comparable same-weekday daily percentages",
            "lookback_days": config.forecast_lookback_days,
            "minimum_valid_days": config.forecast_min_days,
            "valid_sample_count": len(valid),
            "valid_comparable_day_count": len(valid),
            "valid_measurement_count": sum(
                denominator for _, _, denominator in valid
            ),
            "measurement_unit": measurement_unit,
            "comparable_days": [day.isoformat() for day, _, _ in valid],
            "invalid_fact_rows": invalid_fact_rows if basis == "duration_weighted_facts" else 0,
            "coverage_by_day": [
                {
                    "date": day.isoformat(),
                    "areas_with_valid_data": rows[day]["areas_with_valid_data"],
                    "areas_unknown": rows[day]["areas_unknown"],
                    "valid_measurements": denominator,
                    "measurement_unit": measurement_unit,
                }
                for day, _, denominator in valid
            ],
        }
    return {"metrics": results, "per_area": per_area_results}


def build_utilization_report(
    db: Session,
    floors: list[dict[str, Any]],
    question: str,
    config: IntelligenceRuntimeConfig,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    captured_at = now or datetime.now(timezone.utc)
    if captured_at.tzinfo is None:
        raise ValueError("Utilization report time must be timezone-aware.")
    period = _period(question, config, captured_at)
    selected_floors = floors
    floor_ids = {int(floor["id"]) for floor in selected_floors}
    if not floor_ids:
        return {
            "availability": "unavailable",
            "filters": {"reporting_period": period},
            "groups": [],
            "summary": {},
            "data_quality": {"note": "No authorized floors are available."},
            "sources": [],
            "captured_at": captured_at.isoformat(),
        }

    entries_by_floor, areas_by_floor, inconsistent_paths_by_floor, quality = _tree_floor_data(
        db, selected_floors
    )
    all_tree_ids = {
        entry["area_id"]
        for entries in entries_by_floor.values()
        for entry in entries
        if entry["area_id"] is not None
    }
    area_by_id = {
        area_id: area
        for floor_areas in areas_by_floor.values()
        for area_id, area in floor_areas.items()
    }
    # Alias targets may refer to a tree-linked legacy row without a normalized floor.
    configured_targets = {
        area_id
        for floor_id in floor_ids
        for target_ids in config.aliases.get(floor_id, {}).values()
        for area_id in target_ids
    }
    if configured_targets - all_tree_ids:
        target_rows = (
            db.query(Area)
            .filter(Area.id.in_(configured_targets - all_tree_ids))
            .all()
        )
        area_by_id.update({int(area.id): area for area in target_rows})

    floors_by_id = {int(floor["id"]): floor for floor in selected_floors}
    raw_entries_by_floor = {
        int(floor["id"]): list(_walk_tree(floor.get("area_tree") or []))
        for floor in selected_floors
    }
    valid_entries_by_floor = {}
    config_warnings: list[str] = []
    selected_ids_by_floor: dict[int, set[int]] = {}
    floor_has_specific_area: dict[int, bool] = {}
    for floor_id, entries in entries_by_floor.items():
        valid_entries, leaf_ids = _valid_tree_areas(
            entries,
            areas_by_floor[floor_id],
            floor_id,
            inconsistent_paths_by_floor.get(floor_id, set()),
        )
        valid_entries_by_floor[floor_id] = valid_entries
        selected, specific, warnings = _select_areas(
            question,
            floors_by_id[floor_id],
            entries,
            valid_entries,
            leaf_ids,
            raw_entries_by_floor[floor_id],
            area_by_id,
            config,
        )
        selected_ids_by_floor[floor_id] = selected
        floor_has_specific_area[floor_id] = specific
        config_warnings.extend(warnings)

    # A legacy, unassigned area can only be assigned to one floor through an
    # explicit floor-scoped alias. If multiple aliases assign it, do not guess.
    floors_for_area: dict[int, set[int]] = defaultdict(set)
    for floor_id, area_ids in selected_ids_by_floor.items():
        for area_id in area_ids:
            floors_for_area[area_id].add(floor_id)
    conflicts = {
        area_id
        for area_id, assigned_floors in floors_for_area.items()
        if len(assigned_floors) > 1 and area_by_id.get(area_id)
        and area_by_id[area_id].floor_id is None
    }
    if conflicts:
        for floor_id in selected_ids_by_floor:
            selected_ids_by_floor[floor_id].difference_update(conflicts)
        quality["alias_floor_conflicts"] = len(conflicts)

    selected_area_ids = set().union(*selected_ids_by_floor.values())
    floor_id_by_area = {
        area_id: floor_id
        for floor_id, area_ids in selected_ids_by_floor.items()
        for area_id in area_ids
    }
    explicitly_assigned_legacy_ids = {
        area_id
        for area_id in selected_area_ids
        if area_by_id.get(area_id) is not None
        and area_by_id[area_id].floor_id is None
    }
    quality["unassigned_or_unresolved_area_ids"] = max(
        0,
        quality["unassigned_or_unresolved_area_ids"]
        - len(explicitly_assigned_legacy_ids),
    )
    for floor_id, selected_ids in selected_ids_by_floor.items():
        for area_id in selected_ids:
            entry = valid_entries_by_floor[floor_id].get(area_id)
            if entry is None:
                tree_entry = next(
                    (
                        item
                        for item in raw_entries_by_floor[floor_id]
                        if item["area_id"] == area_id
                    ),
                    None,
                )
                area = area_by_id.get(area_id)
                if tree_entry is not None and area is not None:
                    entry = {
                        "area_id": area_id,
                        "area_name": tree_entry["name"] or area.name or f"Area {area_id}",
                        "area_path": " > ".join(tree_entry["path"]),
                        "floor_id": floor_id,
                        "floor_name": "",
                    }
                    valid_entries_by_floor[floor_id][area_id] = entry
            if entry is not None:
                entry["floor_name"] = floors_by_id[floor_id]["name"]
                entry["area_path"] = " > ".join(
                    [floors_by_id[floor_id]["name"], entry["area_path"]]
                    if entry["area_path"]
                    else [floors_by_id[floor_id]["name"], entry["area_name"]]
                )

    start_day = period["start_date"]
    end_day = period["end_date"]
    if period["kind"] == "forecast":
        overall_forecast = _forecast(
            db,
            selected_area_ids,
            area_by_id,
            config,
            start_day,
            floor_id_by_area=floor_id_by_area,
        )
        groups = []
        for floor_id, area_ids in selected_ids_by_floor.items():
            floor_forecast = _forecast(
                db,
                area_ids,
                area_by_id,
                config,
                start_day,
                floor_id_by_area={
                    area_id: floor_id for area_id in area_ids
                },
            )
            floor_entries = valid_entries_by_floor[floor_id]
            area_records = []
            for area_id in sorted(area_ids):
                entry = floor_entries.get(area_id)
                if not entry:
                    continue
                area_forecast = floor_forecast["per_area"].get(area_id)
                area_records.append(
                    {
                        **entry,
                        "forecast": area_forecast,
                        "observed": False,
                        "metric_basis": "forecast",
                    }
                )
            groups.append(
                {
                    "floor_id": floor_id,
                    "floor_name": floors_by_id[floor_id]["name"],
                    "summary": {
                        "records": len(area_records),
                        "forecast": floor_forecast["metrics"],
                        "observed": False,
                    },
                    "records": area_records,
                }
            )
        floor_metrics = {
            "forecast": overall_forecast["metrics"],
            "observed": False,
            "forecast_for": start_day.isoformat(),
        }
        return {
            "availability": (
                "available"
                if any(
                    result["status"] == "available"
                    for result in overall_forecast["metrics"].values()
                )
                else "unavailable"
            ),
            "captured_at": captured_at.isoformat(),
            "filters": {
                "floor_ids": sorted(floor_ids),
                "reporting_period": {
                    "label": f"forecast for {start_day.isoformat()}",
                    "date": start_day.isoformat(),
                    "timezone": config.timezone_name,
                    "kind": "predicted",
                },
                "area_ids": sorted(selected_area_ids),
                "metric_bases": [
                    "duration_weighted_facts",
                    "valid_sample_counts",
                ],
            },
            "summary": floor_metrics,
            "groups": groups,
            "data_quality": {
                **quality,
                "configuration_warnings": sorted(set(config_warnings)),
                "note": (
                    "Forecast values are not measured readings. They use only valid "
                    "same-weekday daily history; current observed-to-date values are "
                    "not projected into the forecast. Floor forecasts are calculated "
                    "from that floor's selected areas; each selected area's forecast "
                    "is reported independently."
                ),
            },
            "sources": [
                {
                    "source": "space_utilization_daily_fact and area_occupancy_stats",
                    "captured_at": captured_at.isoformat(),
                }
            ],
        }

    today = captured_at.astimezone(config.timezone).date()
    if period["kind"] == "today":
        fact_rows = _hour_fact_rows(
            db,
            selected_area_ids,
            today,
            captured_at,
            config,
        )
    else:
        fact_rows = _day_fact_rows(
            db,
            selected_area_ids,
            start_day,
            end_day,
        )
    duration_raw = _metrics_from_fact_rows(
        fact_rows,
        selected_area_ids,
        area_by_id,
        floor_id_by_area=floor_id_by_area,
    )
    sample_rows = _sample_metrics(
        db,
        selected_area_ids,
        start_day,
        end_day,
        observed_before=(
            captured_at.astimezone(timezone.utc)
            if period["kind"] == "today"
            else None
        ),
    )
    day_sample_metrics = _sample_period_by_area(
        sample_rows,
        selected_area_ids,
        start_day,
        end_day,
    )

    stale_duration_ids: set[int] = set()
    stale_sample_ids: set[int] = set()
    if period["kind"] == "today":
        freshness_cutoff = captured_at.astimezone(config.timezone) - timedelta(
            seconds=config.stale_after_seconds
        )
        stale_cutoff_utc = freshness_cutoff.astimezone(timezone.utc)
        for area_id, metric in duration_raw.items():
            latest = metric.get("latest_bucket")
            if (
                latest is not None
                and _as_utc_datetime(latest) < stale_cutoff_utc
            ):
                stale_duration_ids.add(area_id)
                metric["occupied_seconds"] = 0
                metric["available_seconds"] = 0
        for area_id, metric in day_sample_metrics.items():
            latest = metric.get("latest_sample")
            if (
                latest is not None
                and _as_utc_datetime(latest) < stale_cutoff_utc
            ):
                stale_sample_ids.add(area_id)
                metric["occupied_samples"] = 0
                metric["valid_samples"] = 0

    groups = []
    overall_duration = {"occupied_seconds": 0, "available_seconds": 0}
    overall_samples = {"occupied_samples": 0, "valid_samples": 0}
    overall_known_duration: set[int] = set()
    overall_known_samples: set[int] = set()
    for floor in selected_floors:
        floor_id = int(floor["id"])
        area_ids = selected_ids_by_floor[floor_id]
        entries = valid_entries_by_floor[floor_id]
        records = _to_area_metrics(
            area_ids,
            entries,
            duration_raw,
            sample_rows,
            end_day,
            duration_basis=(
                "hourly_facts"
                if period["kind"] == "today"
                else "daily_facts"
            ),
        )
        floor_duration = _aggregate_area_metric(
            area_ids,
            duration_raw,
            occupied_key="occupied_seconds",
            denominator_key="available_seconds",
            unknown_key="unknown_readings",
            unit="seconds",
            latest_key="latest_bucket",
        )
        floor_sample = _metric_summary(
            area_ids,
            day_sample_metrics,
            occupied_key="occupied_samples",
            denominator_key="valid_samples",
            unknown_key="unknown_samples",
            unit="valid samples",
            latest_key="latest_sample",
        )
        for area_id in area_ids:
            item = duration_raw.get(area_id, {})
            overall_duration["occupied_seconds"] += int(
                item.get("occupied_seconds") or 0
            )
            overall_duration["available_seconds"] += int(
                item.get("available_seconds") or 0
            )
            if int(item.get("available_seconds") or 0) > 0:
                overall_known_duration.add(area_id)
            sample = day_sample_metrics.get(area_id, {})
            overall_samples["occupied_samples"] += int(
                sample.get("occupied_samples") or 0
            )
            overall_samples["valid_samples"] += int(sample.get("valid_samples") or 0)
            if int(sample.get("valid_samples") or 0) > 0:
                overall_known_samples.add(area_id)
        groups.append(
            {
                "floor_id": floor_id,
                "floor_name": floor["name"],
                "summary": {
                    "records": len(records),
                    "duration_weighted": floor_duration,
                    "valid_sample_counts": floor_sample,
                },
                "records": records,
            }
        )

    overall_duration_pct = (
        round(
            100
            * overall_duration["occupied_seconds"]
            / overall_duration["available_seconds"],
            2,
        )
        if overall_duration["available_seconds"] > 0
        else None
    )
    overall_sample_pct = (
        round(
            100
            * overall_samples["occupied_samples"]
            / overall_samples["valid_samples"],
            2,
        )
        if overall_samples["valid_samples"] > 0
        else None
    )
    quality.update(
        {
            "selected_area_count": len(selected_area_ids),
            "invalid_fact_rows": sum(
                int(metric.get("invalid_fact_rows") or 0)
                for metric in duration_raw.values()
            ),
            "duration_areas_with_valid_data": len(overall_known_duration),
            "sample_areas_with_valid_data": len(overall_known_samples),
            "duration_areas_unknown": max(
                0, len(selected_area_ids) - len(overall_known_duration)
            ),
            "sample_areas_unknown": max(
                0, len(selected_area_ids) - len(overall_known_samples)
            ),
            "configuration_warnings": sorted(set(config_warnings)),
        }
    )
    if period["kind"] == "today":
        quality["stale_duration_areas"] = len(stale_duration_ids)
        quality["stale_sample_areas"] = len(stale_sample_ids)
        quality["stale_areas"] = len(stale_duration_ids | stale_sample_ids)

    include_floor_rollup = (
        "by floor" in question.casefold()
        or "across floors" in question.casefold()
        or "overall" in question.casefold()
        or bool(re.search(r"\bcabins?\b", question.casefold()))
    )
    if not include_floor_rollup:
        for group in groups:
            if floor_has_specific_area.get(group["floor_id"]):
                group["summary"] = {
                    "records": len(group["records"]),
                    "duration_weighted": None,
                    "valid_sample_counts": None,
                }

    summary = {
        "duration_weighted": {
            "utilization_percent": overall_duration_pct,
            "non_utilization_percent": (
                round(100 - overall_duration_pct, 2)
                if overall_duration_pct is not None
                else None
            ),
            "occupied_seconds": overall_duration["occupied_seconds"],
            "available_seconds": overall_duration["available_seconds"],
            "areas_with_valid_data": len(overall_known_duration),
            "areas_unknown": max(0, len(selected_area_ids) - len(overall_known_duration)),
            "unknown_readings": sum(
                int(metric.get("unknown_readings") or 0)
                for metric in duration_raw.values()
            ),
            "invalid_fact_rows": quality["invalid_fact_rows"],
            "coverage_percent": (
                round(100 * len(overall_known_duration) / len(selected_area_ids), 2)
                if selected_area_ids
                else None
            ),
        },
        "valid_sample_counts": {
            "utilization_percent": overall_sample_pct,
            "non_utilization_percent": (
                round(100 - overall_sample_pct, 2)
                if overall_sample_pct is not None
                else None
            ),
            "occupied_samples": overall_samples["occupied_samples"],
            "valid_samples": overall_samples["valid_samples"],
            "unknown_samples": sum(
                int(metric.get("unknown_samples") or 0)
                for metric in day_sample_metrics.values()
            ),
            "areas_with_valid_data": len(overall_known_samples),
            "areas_unknown": max(0, len(selected_area_ids) - len(overall_known_samples)),
            "coverage_percent": (
                round(100 * len(overall_known_samples) / len(selected_area_ids), 2)
                if selected_area_ids
                else None
            ),
        },
        "selected_areas": len(selected_area_ids),
        "unassigned_or_unresolved_area_ids": quality["unassigned_or_unresolved_area_ids"],
    }
    measured_period = {
        "label": period["label"],
        "start_date": start_day.isoformat(),
        "end_date": end_day.isoformat(),
        "timezone": config.timezone_name,
        "kind": "observed_to_date" if period["kind"] == "today" else "measured",
    }
    availability = (
        "available"
        if overall_duration_pct is not None or overall_sample_pct is not None
        else "unavailable"
    )
    return {
        "availability": availability,
        "captured_at": captured_at.isoformat(),
        "filters": {
            "floor_ids": sorted(floor_ids),
            "area_ids": sorted(selected_area_ids),
            "reporting_period": measured_period,
            "metric_bases": [
                "duration_weighted_facts",
                "valid_sample_counts",
            ],
        },
        "summary": summary,
        "groups": groups,
        "data_quality": {
            **quality,
            "note": (
                "Duration utilization uses summed occupied seconds divided by summed "
                "available seconds. Sample utilization uses valid Occupied/Unoccupied "
                "samples only; unknown statuses and synthetic filler rows are excluded. "
                "Unassigned or inconsistent tree mappings are not attributed to a floor."
            ),
        },
        "sources": [
            {
                "source": (
                    "space_utilization_hourly_fact"
                    if period["kind"] == "today"
                    else "space_utilization_daily_fact"
                ),
                "captured_at": captured_at.isoformat(),
            },
            {
                "source": "area_occupancy_stats valid Occupied/Unoccupied samples",
                "captured_at": captured_at.isoformat(),
            },
        ],
    }


def format_utilization_answer(report: dict[str, Any], question: str) -> str:
    period = report.get("filters", {}).get("reporting_period", {})
    label = period.get("label") or "the requested period"
    is_forecast = period.get("kind") == "predicted"
    asks_non_utilization = bool(
        re.search(r"\bnon[\s-]?utili[sz]ation\b", question.casefold())
    )
    asks_occupancy_percentage = bool(
        re.search(r"\boccup(?:ancy|ied)\b", question.casefold())
        and re.search(r"\bpercent(?:age)?\b", question.casefold())
    )
    metric_key = (
        "predicted_non_utilization_percent"
        if asks_non_utilization
        else "predicted_utilization_percent"
    )
    measured_key = (
        "non_utilization_percent"
        if asks_non_utilization
        else "utilization_percent"
    )
    metric_label = (
        "non-utilization"
        if asks_non_utilization
        else "occupancy"
        if asks_occupancy_percentage
        else "utilization"
    )

    def percent_text(value: Any) -> str:
        return f"{value}%" if value is not None else "unknown"

    if is_forecast:
        forecasts = report.get("summary", {}).get("forecast", {})
        def forecast_text(metric: dict[str, Any]) -> str:
            value = metric.get(metric_key)
            valid_days = int(metric.get("valid_comparable_day_count") or 0)
            minimum_days = int(metric.get("minimum_valid_days") or 0)
            if value is not None:
                return (
                    f"{percent_text(value)} ({valid_days} valid comparable days; "
                    f"{int(metric.get('valid_measurement_count') or 0)} valid "
                    f"{metric.get('measurement_unit') or 'measurements'})"
                )
            if valid_days:
                return (
                    f"{valid_days} of {minimum_days} comparable days; "
                    "insufficient same-weekday history."
                )
            return (
                "Unavailable: no valid denominator on comparable days "
                f"(0 of {minimum_days} required)."
            )

        forecast_date = period.get("date") or label
        answer = (
            f"Predicted {metric_label} for {forecast_date} "
            "(same-weekday historical baseline; forecast, not measured data)."
        )
        for group in report.get("groups", []):
            floor_name = group.get("floor_name") or "Unknown floor"
            for record in group.get("records", []):
                area_forecast = record.get("forecast") or {}
                duration_area = area_forecast.get("duration_weighted_facts", {})
                sample_area = area_forecast.get("valid_sample_counts", {})
                answer += (
                    f" {record.get('area_path') or record.get('area_name')}: "
                    f"time-weighted {forecast_text(duration_area)}; "
                    f"valid-sample {forecast_text(sample_area)}."
                )
            floor_forecast = group.get("summary", {}).get("forecast", {})
            duration_floor = floor_forecast.get("duration_weighted_facts", {})
            sample_floor = floor_forecast.get("valid_sample_counts", {})
            answer += (
                f" {floor_name} roll-up: time-weighted "
                f"{forecast_text(duration_floor)}; valid-sample "
                f"{forecast_text(sample_floor)}."
            )
        if len(report.get("groups", [])) > 1:
            duration_scope = forecasts.get("duration_weighted_facts", {})
            sample_scope = forecasts.get("valid_sample_counts", {})
            answer += (
                f" Overall selected-floors roll-up: time-weighted "
                f"{forecast_text(duration_scope)}; valid-sample "
                f"{forecast_text(sample_scope)}."
            )
        lookback = forecasts.get("duration_weighted_facts", {}).get("lookback_days", 28)
        answer += (
            f" Baseline method: mean of valid same-weekday daily percentages "
            f"from the prior {lookback} days."
        )
    else:
        summary = report.get("summary", {})
        duration = summary.get("duration_weighted", {})
        samples = summary.get("valid_sample_counts", {})
        if report.get("availability") == "unavailable":
            answer = (
                f"{label.capitalize()}: utilization is unknown; no valid "
                "denominator is available in this authorized scope."
            )
        else:
            answer = (
                f"{'Observed to date — ' if period.get('kind') == 'observed_to_date' else ''}"
                f"{label.capitalize()}: time-weighted {metric_label} "
                f"{percent_text(duration.get(measured_key))} "
                f"({duration.get('occupied_seconds', 0)} / "
                f"{duration.get('available_seconds', 0)} valid seconds); "
                f"valid-sample {metric_label} {percent_text(samples.get(measured_key))} "
                f"({samples.get('occupied_samples', 0)} / "
                f"{samples.get('valid_samples', 0)} valid samples)."
            )
    for group in report.get("groups", []):
        floor_name = group.get("floor_name") or "Unknown floor"
        floor_summary = group.get("summary", {})
        if is_forecast:
            duration_floor = floor_summary.get("forecast", {}).get(
                "duration_weighted_facts", {}
            )
            sample_floor = floor_summary.get("forecast", {}).get(
                "valid_sample_counts", {}
            )
            duration_value = duration_floor.get(metric_key)
            sample_value = sample_floor.get(metric_key)
        else:
            duration_value = floor_summary.get("duration_weighted", {}).get(
                measured_key
            )
            sample_value = floor_summary.get("valid_sample_counts", {}).get(
                measured_key
            )
        answer += (
            f" {floor_name} roll-up: time-weighted "
            f"{percent_text(duration_value)}; "
            f"valid-sample "
            f"{percent_text(sample_value)}."
        )
    quality = report.get("data_quality") or {}
    unknown = quality.get("unassigned_or_unresolved_area_ids", 0)
    if unknown:
        answer += (
            f" {unknown} area mapping(s) are unassigned or inconsistent and were "
            "excluded from floor totals; they are unknown, not unoccupied."
        )
    stale = quality.get("stale_areas", 0)
    if stale:
        answer += (
            f" Latest data is stale for {stale} area(s); no missing time was "
            "treated as unoccupied."
        )
    normalized_question = question.casefold()
    if not is_forecast:
        ranked_records = []
        for group in report.get("groups", []):
            for record in group.get("records", []):
                value = record.get("duration_utilization_percent")
                if value is not None:
                    ranked_records.append(
                        (
                            float(value),
                            record.get("area_path")
                            or record.get("area_name")
                            or f"Area {record.get('area_id')}",
                        )
                    )
        ranked_records.sort(key=lambda item: (-item[0], item[1]))
        if ranked_records and any(
            term in normalized_question
            for term in ("used most", "used least", "underused", "available now")
        ):
            highest = ranked_records[0]
            lowest = ranked_records[-1]
            answer += (
                f" Highest utilization: {highest[1]} at {highest[0]:g}%; "
                f"lowest utilization: {lowest[1]} at {lowest[0]:g}%."
            )
        if "low utilization" in normalized_question or "busy" in normalized_question:
            floor_values = []
            for group in report.get("groups", []):
                value = (
                    group.get("summary", {})
                    .get("duration_weighted", {})
                    .get(measured_key)
                )
                if value is not None:
                    floor_values.append(
                        (float(value), group.get("floor_name") or "Unknown floor")
                    )
            floor_values.sort(key=lambda item: item[0])
            if floor_values:
                if "low utilization" in normalized_question:
                    lowest_floor = floor_values[0]
                    answer += (
                        f" Lowest floor utilization: {lowest_floor[1]} at "
                        f"{lowest_floor[0]:g}%."
                    )
                else:
                    highest_floor = floor_values[-1]
                    answer += (
                        f" Highest/busiest floor utilization: {highest_floor[1]} at "
                        f"{highest_floor[0]:g}%."
                    )
    if "threshold" in normalized_question:
        threshold_numbers = re.findall(
            r"\b(?:100|[0-9]{1,2}(?:\.[0-9]+)?)\s*(?:%|percent)\b",
            normalized_question,
        )
        if not threshold_numbers:
            answer += (
                " No threshold was supplied. Choose a numeric percentage threshold "
                "before threshold-crossing times can be answered."
            )
        else:
            answer += (
                " Threshold crossings require time-of-day utilization detail; "
                "this aggregate report does not treat hourly data as a threshold crossing."
            )
    return answer
