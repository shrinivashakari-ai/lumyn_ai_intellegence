from __future__ import annotations

import re
from typing import Any, Literal, Optional

from app.intelligence.query_plan import (
    asks_both_occupancy_states,
    asks_unoccupied,
    requested_alert_type,
)
from app.intelligence.time_range import json_safe_period
from app.schemas.intelligence import IntelligenceReport, ReportModule


_MODULES: dict[str, tuple[ReportModule, str]] = {
    "occupancy": ("occupancy", "Occupancy report"),
    "energy": ("energy", "Energy report"),
    "alarms": ("alarms", "Active alarm report"),
    "alerts": ("alerts", "Alerts and notifications report"),
    "devices": ("device_health", "Device health report"),
    "processor_firmware": (
        "processor_firmware",
        "Firmware & Software Version — Processors",
    ),
    "processor_inventory": (
        "processor_inventory",
        "Processor Network & Firmware Inventory",
    ),
    "after_hours_meeting_rooms": (
        "after_hours_meeting_rooms",
        "Occupied Meeting Rooms — After Employee Hours",
    ),
    "historical_after_hours_meeting_rooms": (
        "after_hours_meeting_rooms",
        "Historical After-Hours Meeting Room Occupancy",
    ),
    "shades": ("shades", "Shade report"),
    "schedules": ("schedules", "Schedule report"),
    "system_health": ("system_health", "System health report"),
}


def _floor_groups(
    floors: list[dict[str, Any]],
    records: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    grouped = {
        floor.get("id"): {
            "floor_id": floor.get("id"),
            "floor_name": floor.get("name") or "Unknown floor",
            "records": [],
        }
        for floor in floors
    }
    by_name = {
        (group["floor_name"] or "").casefold(): group
        for group in grouped.values()
    }

    for record in records:
        record_floor_ids = record.get("floor_ids") or [record.get("floor_id")]
        matched_groups = [
            grouped[floor_id]
            for floor_id in record_floor_ids
            if floor_id in grouped
        ]
        if not matched_groups:
            floor_name = record.get("floor_name") or "Unknown floor"
            group = by_name.get(floor_name.casefold())
            if group is None:
                group = {
                    "floor_id": record.get("floor_id"),
                    "floor_name": floor_name,
                    "records": [],
                }
                if group["floor_id"] is None:
                    by_name[floor_name.casefold()] = group
                else:
                    grouped[group["floor_id"]] = group
            matched_groups = [group]
        for group in matched_groups:
            group["records"].append(record)

    ordered_groups = list(grouped.values())
    ordered_groups.extend(
        group for group in by_name.values() if group["floor_id"] is None
    )
    result = []
    seen: set[tuple[Optional[int], str]] = set()
    for group in ordered_groups:
        key = (group["floor_id"], group["floor_name"].casefold())
        if key in seen:
            continue
        seen.add(key)
        records_for_floor = group["records"]
        counts: dict[str, int] = {}
        for record in records_for_floor:
            state = record.get("status") or record.get("freshness")
            if isinstance(state, str):
                counts[state] = counts.get(state, 0) + 1
        floor_summary: dict[str, Any] = {"records": len(records_for_floor), **counts}
        energy_values = [
            record["energy_consumption"]
            for record in records_for_floor
            if isinstance(record.get("energy_consumption"), (int, float))
        ]
        if energy_values:
            floor_summary["energy_consumption"] = round(sum(energy_values), 2)
            floor_summary["energy_unit"] = next(
                (
                    record.get("energy_unit")
                    for record in records_for_floor
                    if record.get("energy_consumption") is not None
                ),
                None,
            )
        savings_values = [
            record["energy_savings"]
            for record in records_for_floor
            if isinstance(record.get("energy_savings"), (int, float))
        ]
        if savings_values:
            floor_summary["energy_savings"] = round(sum(savings_values), 2)
            floor_summary["energy_savings_unit"] = next(
                (
                    record.get("energy_savings_unit")
                    for record in records_for_floor
                    if record.get("energy_savings") is not None
                ),
                None,
            )
        current_power_values = [
            record["current_power_w"]
            for record in records_for_floor
            if isinstance(record.get("current_power_w"), (int, float))
        ]
        if current_power_values:
            floor_summary["current_power_w"] = round(sum(current_power_values), 3)
        fresh_power_values = [
            record["current_power_w"]
            for record in records_for_floor
            if record.get("freshness") == "fresh"
            and isinstance(record.get("current_power_w"), (int, float))
        ]
        if fresh_power_values:
            floor_summary["fresh_current_power_w"] = round(
                sum(fresh_power_values), 3
            )
        stale_power_values = [
            record["current_power_w"]
            for record in records_for_floor
            if record.get("freshness") == "stale"
            and isinstance(record.get("current_power_w"), (int, float))
        ]
        if stale_power_values:
            floor_summary["stale_current_power_w"] = round(
                sum(stale_power_values), 3
            )
        result.append(
            {
                "floor_id": group["floor_id"],
                "floor_name": group["floor_name"],
                "summary": floor_summary,
                "records": records_for_floor,
            }
        )
    return result


def _normalized_words(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", value.casefold()).strip()


def named_occupancy_records(
    question: str,
    records: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    question_words = f" {_normalized_words(question)} "
    matches = []
    for record in records:
        area_name = record.get("area_name") or ""
        normalized_name = _normalized_words(area_name)
        if normalized_name and f" {normalized_name} " in question_words:
            matches.append(record)
            continue
        normalized_name = re.sub(r"\s+os(?:\s+\d+)+$", "", normalized_name)
        words = normalized_name.split()
        candidates = [
            " ".join(words[:end])
            for end in range(len(words), 1, -1)
        ]
        if any(f" {candidate} " in question_words for candidate in candidates):
            matches.append(record)
    return matches


def _status_filter(question: str) -> Optional[str]:
    normalized = question.casefold()
    if asks_both_occupancy_states(normalized):
        return None
    if asks_unoccupied(normalized):
        return "unoccupied"
    for state in ("unoccupied", "occupied", "stale", "unknown"):
        if re.search(rf"\b{state}\b", normalized):
            return state
    if "no reading" in normalized or "without a reading" in normalized:
        return "no_reading"
    return None


def _deduplicate(
    records: list[dict[str, Any]],
    identity_fields: tuple[str, ...],
) -> tuple[list[dict[str, Any]], int]:
    unique_records = []
    seen = set()
    for index, record in enumerate(records):
        key = tuple(record.get(field) for field in identity_fields)
        if all(value is None for value in key):
            key = ("unidentified", index)
        if key in seen:
            continue
        seen.add(key)
        unique_records.append(record)
    return unique_records, len(records) - len(unique_records)


def _records_by_floor(
    overview: dict[str, Any],
    records: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    return _floor_groups(
        (overview.get("scope") or {}).get("floors") or [],
        records,
    )


def build_structured_report(
    intent: str,
    question: str,
    overview: dict[str, Any],
    floor_id: Optional[int] = None,
) -> Optional[dict[str, Any]]:
    """Create a validated, deterministic report from the authorized overview."""
    module_spec = _MODULES.get(intent)
    if module_spec is None:
        return None

    module, title = module_spec
    captured_at = overview["captured_at"]
    floors = (overview.get("scope") or {}).get("floors") or []
    hierarchy_groups: list[dict[str, Any]] | None = None
    additional_sources: list[str] = []
    filters: dict[str, Any] = {
        "floor_id": floor_id,
        "requested_status": _status_filter(question) if intent == "occupancy" else None,
    }
    summary: dict[str, Any]
    records: list[dict[str, Any]]
    data_quality: dict[str, Any]
    availability: Literal["available", "partial", "unavailable"] = "available"
    source: str
    duplicates_removed = 0

    if intent in {
        "after_hours_meeting_rooms",
        "historical_after_hours_meeting_rooms",
    }:
        after_hours_data = overview.get("after_hours_meeting_rooms") or {}
        source = after_hours_data.get(
            "source",
            (
                "authorized occupancy transition history"
                if intent == "historical_after_hours_meeting_rooms"
                else "authorized area occupancy snapshot and processor area hierarchy"
            ),
        )
        records = list(after_hours_data.get("records") or [])
        summary = after_hours_data.get("summary") or {}
        filters.update(
            {
                "employee_hours_configured": summary.get(
                    "employee_hours_configured"
                ),
                "timezone": summary.get("timezone"),
                "working_hours": summary.get("working_hours"),
                "state": summary.get("state"),
                "records_retrieved": len(records),
            }
        )
        if intent == "historical_after_hours_meeting_rooms":
            filters.update(
                {
                    "reporting_period": json_safe_period(summary.get("period")),
                    "period_by_floor": summary.get("period_by_floor", []),
                }
            )
        data_quality = after_hours_data.get("data_quality") or {
            "status": "unavailable",
            "note": "After-hours occupancy data is unavailable.",
        }
        availability = after_hours_data.get("availability", "unavailable")

    elif intent == "occupancy":
        history_report = (overview.get("occupancy") or {}).get("history_report")
        hierarchy_report = (overview.get("occupancy") or {}).get(
            "hierarchy_report"
        )
        if history_report is not None:
            source = history_report.get("source", "occupancy_logs")
            records = history_report.get("records", [])
            records, duplicates_removed = _deduplicate(records, ("area_id",))
            summary = {
                **history_report.get("summary", {}),
                "duplicate_records_removed": duplicates_removed,
            }
            history_filters = history_report.get("filters", {})
            if history_filters.get("reporting_period"):
                history_filters = {
                    **history_filters,
                    "reporting_period": json_safe_period(
                        history_filters.get("reporting_period")
                    ),
                }
            filters.update(history_filters)
            raw_availability = history_report.get("availability", "unavailable")
            availability = (
                "unavailable"
                if raw_availability == "empty"
                else raw_availability
            )
            data_quality = {
                "status": availability,
                "note": (
                    "Historical occupancy uses occupancy_logs timespans; "
                    "areas without log coverage are listed separately."
                ),
            }
        elif hierarchy_report is not None:
            source = hierarchy_report.get("source", "live LEAP occupancy hierarchy")
            records = hierarchy_report.get("records", [])
            summary = hierarchy_report.get("summary", {})
            filters.update(hierarchy_report.get("filters", {}))
            filters["selection"] = hierarchy_report.get("selection", {})
            availability = hierarchy_report.get("availability", "unavailable")
            data_quality = hierarchy_report.get("data_quality", {})
            hierarchy_groups = [
                {
                    "floor_id": floor.get("floor_id"),
                    "floor_name": floor.get("floor_name") or "Unknown floor",
                    "summary": floor.get("summary", {}),
                    "records": floor.get("records", []),
                }
                for floor in hierarchy_report.get("floors", [])
            ]
            additional_sources = hierarchy_report.get("sources", [])
        else:
            source = overview["occupancy"]["source"]
            all_records = overview["occupancy"]["areas"]
            named_records = named_occupancy_records(question, all_records)
            if named_records:
                records, duplicates_removed = _deduplicate(
                    named_records, ("area_id",)
                )
                filters["requested_status"] = None
                filters["area_names"] = [item["area_name"] for item in records]
            else:
                requested_status = filters["requested_status"]
                selected_records = [
                    record
                    for record in all_records
                    if requested_status is None or record.get("status") == requested_status
                ]
                records, duplicates_removed = _deduplicate(
                    selected_records, ("area_id",)
                )
            summary = {
                **overview["occupancy"]["summary"],
                "total_floors": len(floors),
                "areas_in_report": len(all_records),
                "duplicate_records_removed": duplicates_removed,
            }
            quality_summary = overview["occupancy"]["summary"]
            data_quality = {
                "status": (
                    "partial"
                    if quality_summary.get("stale")
                    or quality_summary.get("unknown")
                    or quality_summary.get("areas_without_observation")
                    else "available"
                ),
                "stale_readings": quality_summary.get("stale", 0),
                "unknown_readings": quality_summary.get("unknown", 0),
                "areas_without_observation": quality_summary.get(
                    "areas_without_observation", 0
                ),
                "note": (
                    "Occupancy values are from a live processor query; database snapshots "
                    "are not used. Areas without a verified live status remain unclassified."
                    if overview["occupancy"].get("live")
                    else "Occupancy values are the latest non-filler area_occupancy_stats records."
                ),
            }
            if overview["occupancy"].get("live"):
                availability = overview["occupancy"].get(
                    "availability", "unavailable"
                )
                data_quality["status"] = availability
                if availability == "unavailable":
                    data_quality["note"] = (
                        "No live occupied or unoccupied statuses were returned. "
                        "No database snapshot was substituted."
                    )
            if not records and summary.get("areas_in_report", 0):
                data_quality["note"] += " No records matched the requested status or area."

    elif intent == "energy":
        energy = overview["energy"]
        dashboard_report = energy.get("dashboard_report")
        if dashboard_report is not None:
            source = dashboard_report["source"]
            records = dashboard_report.get("records", [])
            records, duplicates_removed = _deduplicate(records, ("area_id",))
            summary = {
                **dashboard_report.get("summary", {}),
                "duplicate_records_removed": duplicates_removed,
            }
            stale_count = sum(item.get("freshness") == "stale" for item in records)
            unknown_count = sum(item.get("freshness") == "unknown" for item in records)
            missing_count = max(
                0,
                len(records)
                - dashboard_report.get("summary", {}).get(
                    "areas_with_energy_readings", 0
                ),
            )
            dashboard_filters = dashboard_report.get("filters", {})
            if dashboard_filters.get("reporting_period"):
                dashboard_filters = {
                    **dashboard_filters,
                    "reporting_period": json_safe_period(
                        dashboard_filters.get("reporting_period")
                    ),
                }
            if dashboard_filters.get("comparison_period"):
                dashboard_filters = {
                    **dashboard_filters,
                    "comparison_period": json_safe_period(
                        dashboard_filters.get("comparison_period")
                    ),
                }
            filters.update(dashboard_filters)
            data_quality = {
                "status": dashboard_report.get("availability", "unavailable"),
                "stale_readings": stale_count,
                "unknown_readings": unknown_count,
                "areas_without_energy_readings": missing_count,
                "areas_without_power_reading": dashboard_report.get(
                    "summary", {}
                ).get("areas_without_power_reading", 0),
                "note": dashboard_report.get("note", ""),
            }
            availability = dashboard_report.get("availability", "unavailable")
        else:
            source = energy["source"]
            records = [
                {
                    "area_id": item.get("area_id"),
                    "area_name": item.get("area_name") or f"Area {item.get('area_id')}",
                    "floor_id": item.get("floor_id"),
                    "floor_name": item.get("floor_name") or "Unknown floor",
                    "instantaneous_power_w": item.get("instantaneous_power_w"),
                    "total_energy_wh": item.get("total_energy_wh"),
                    "interval_energy_wh": item.get("interval_energy_wh"),
                    "freshness": item.get("freshness"),
                    "observed_at": item.get("observed_at"),
                }
                for item in energy.get("areas", [])
            ]
            records, duplicates_removed = _deduplicate(records, ("area_id",))
            monthly = energy.get("month_to_date") or {}
            summary = {
                **energy.get("summary", {}),
                "month_to_date_kwh": monthly.get("total_energy_kwh"),
                "month_to_date_period_start": monthly.get("period_start"),
                "month_to_date_period_end": monthly.get("period_end"),
                "month_to_date_data_available": monthly.get("data_available", False),
                "energy_savings_available": False,
                "duplicate_records_removed": duplicates_removed,
            }
            area_count = (overview.get("scope") or {}).get("area_count", 0)
            missing_count = max(0, area_count - len(records))
            stale_count = sum(item.get("freshness") == "stale" for item in records)
            unknown_count = sum(item.get("freshness") == "unknown" for item in records)
            data_quality = {
                "status": "partial" if stale_count or unknown_count or missing_count else "available",
                "stale_readings": stale_count,
                "unknown_readings": unknown_count,
                "areas_without_readings": missing_count,
                "note": (
                    "Savings are unavailable because this source does not provide a verified baseline. "
                    "Current power (W) is not historical energy consumption (kWh)."
                ),
            }

    elif intent == "alarms":
        alarm_data = overview["alarms"]
        source = alarm_data["source"]
        alert_type = requested_alert_type(question.casefold())
        filters["alert_type"] = alert_type
        requested_acknowledgement = None
        if re.search(r"\bunacknowledged\b|\bnot acknowledged\b", question, re.IGNORECASE):
            requested_acknowledgement = False
        elif re.search(r"\backnowledged\b", question, re.IGNORECASE):
            requested_acknowledgement = True
        filters["acknowledged"] = requested_acknowledgement
        records = list(alarm_data.get("items", []))
        if alert_type:
            records = [
                item for item in records if item.get("alert_type") == alert_type
            ]
        if requested_acknowledgement is not None:
            records = [
                item
                for item in records
                if item.get("acknowledged") is requested_acknowledgement
            ]
        records, duplicates_removed = _deduplicate(
            records, ("alert_id",)
        )
        by_type = alarm_data.get("acknowledgement_counts_by_type") or {}
        if alert_type:
            acknowledgement_counts = by_type.get(
                alert_type, {"acknowledged": 0, "unacknowledged": 0}
            )
            matching_count = (alarm_data.get("active_alert_type_counts") or {}).get(
                alert_type, 0
            )
        else:
            acknowledgement_counts = {
                state: sum(counts.get(state, 0) for counts in by_type.values())
                for state in ("acknowledged", "unacknowledged")
            }
            matching_count = alarm_data.get("active_source_alert_count", 0)
        if requested_acknowledgement is not None:
            matching_count = acknowledgement_counts[
                "acknowledged" if requested_acknowledgement else "unacknowledged"
            ]
        truncated = matching_count > len(records)
        severity_counts = {
            severity: sum(
                str(item.get("severity") or "").casefold() == severity
                for item in records
            )
            for severity in ("critical", "high", "medium", "low")
        }
        unclassified_count = sum(
            not item.get("severity")
            or str(item["severity"]).casefold() == "unclassified"
            for item in records
        )
        severity_classification_available = (
            not truncated and unclassified_count == 0
        )
        summary = {
            "active_alarms": matching_count,
            "active_alert_type_counts": alarm_data.get(
                "active_alert_type_counts", {}
            ),
            "acknowledged": acknowledgement_counts["acknowledged"],
            "unacknowledged": acknowledgement_counts["unacknowledged"],
            "duplicate_records_removed": duplicates_removed,
            **severity_counts,
            "unclassified": unclassified_count,
            "severity_classification_available": severity_classification_available,
            "acknowledgement_lifecycle_available": alarm_data.get(
                "acknowledgement_lifecycle_available", False
            ),
        }
        data_quality = {
            "status": "partial",
            "truncated": truncated,
            "note": (
                "Records include active device, driver, and processor fault states. "
                + (
                    "Severity is classified using configured alert-type and device mappings. "
                    if severity_classification_available
                    else f"{unclassified_count} returned alert record(s) have unclassified severity. "
                )
                + "Acknowledgement status is available for active records."
                + (
                    f" {matching_count - len(records)} matching record(s) are not listed."
                    if truncated
                    else ""
                )
            ),
        }

    elif intent == "alerts":
        alarm_data = overview["alarms"]
        source = alarm_data["source"]
        alert_type = requested_alert_type(question.casefold())
        filters["alert_type"] = alert_type
        records = list(alarm_data.get("items", []))
        if alert_type:
            records = [
                item for item in records if item.get("alert_type") == alert_type
            ]
        requested_acknowledgement = None
        if re.search(r"\bunacknowledged\b|\bnot acknowledged\b", question, re.IGNORECASE):
            requested_acknowledgement = False
        elif re.search(r"\backnowledged\b", question, re.IGNORECASE):
            requested_acknowledgement = True
        filters["acknowledged"] = requested_acknowledgement
        if requested_acknowledgement is not None:
            records = [
                item
                for item in records
                if item.get("acknowledged") is requested_acknowledgement
            ]
        records, duplicates_removed = _deduplicate(records, ("alert_id",))
        acknowledgement_counts = (
            (alarm_data.get("acknowledgement_counts_by_type") or {}).get(alert_type)
            if alert_type
            else None
        ) or {
            "acknowledged": alarm_data.get("acknowledged_count", 0),
            "unacknowledged": alarm_data.get("unacknowledged_count", 0),
        }
        active_count = (
            (alarm_data.get("active_alert_type_counts") or {}).get(alert_type, 0)
            if alert_type
            else alarm_data.get("active_source_alert_count", 0)
        )
        if requested_acknowledgement is not None:
            active_count = acknowledgement_counts[
                "acknowledged" if requested_acknowledgement else "unacknowledged"
            ]
        summary = {
            "lifecycle_records_available": True,
            "active": active_count,
            "acknowledged": acknowledgement_counts["acknowledged"],
            "unacknowledged": acknowledgement_counts["unacknowledged"],
            "historical_notifications_available": False,
            "duplicate_records_removed": duplicates_removed,
        }
        truncated = active_count > len(records)
        data_quality = {
            "status": "partial",
            "truncated": truncated,
            "note": (
                "Acknowledgement status is available for current active alert records. "
                "Historical notification lifecycle records are not exposed."
                + (
                    f" {active_count - len(records)} matching record(s) are not listed."
                    if truncated
                    else ""
                )
            ),
        }
        availability = "partial"

    elif intent == "processor_inventory":
        device_data = overview.get("devices", {})
        processors = device_data.get("processors", [])
        details_visible = device_data.get("processor_firmware_visible") is True
        records = []
        for item in processors:
            floor_names = [
                name
                for name in (item.get("floor_names") or [])
                if isinstance(name, str) and name.strip()
            ]
            processor_name = (
                item.get("system")
                or item.get("model_number")
                or (item.get("server") if details_visible else None)
            )
            records.append(
                {
                    "floor": ", ".join(floor_names) if floor_names else "Not mapped",
                    "floor_ids": item.get("floor_ids", []),
                    "floor_names": floor_names,
                    "processor_id": item.get("id"),
                    "processor_name": processor_name,
                    "ip_address": item.get("ipv4") if details_visible else None,
                    "mac_address": item.get("mac") if details_visible else None,
                    "firmware_version": (
                        item.get("firmware_version") if details_visible else None
                    ),
                }
            )

        def has_value(value: Any) -> bool:
            return value is not None and (
                not isinstance(value, str) or bool(value.strip())
            )

        def is_complete(record: dict[str, Any]) -> bool:
            return (
                record["floor"] != "Not mapped"
                and all(
                    has_value(record.get(field))
                    for field in (
                        "processor_id",
                        "processor_name",
                        "ip_address",
                        "mac_address",
                        "firmware_version",
                    )
                )
            )

        total_processors = len(records)
        complete_processors = (
            sum(is_complete(record) for record in records)
            if details_visible
            else None
        )
        processors_with_missing_fields = (
            total_processors - complete_processors
            if complete_processors is not None
            else None
        )
        firmware_versions_available = (
            sum(has_value(record.get("firmware_version")) for record in records)
            if details_visible
            else None
        )
        floors_covered = {
            floor_name
            for record in records
            for floor_name in record["floor_names"]
        }
        summary = {
            "total_processors": total_processors,
            "floors_covered": len(floors_covered),
            "complete_processors": complete_processors,
            "processors_with_missing_fields": processors_with_missing_fields,
            "firmware_versions_available": firmware_versions_available,
            "firmware_coverage_percent": (
                round(100 * firmware_versions_available / total_processors)
                if details_visible and total_processors
                else None
            ),
            "processor_details_visible": details_visible,
            "records_retrieved": total_processors,
        }
        source = "processor table public.processor and authorized floor_proc_mapping"
        filters.update(
            {
                "authorized_floor_ids": [floor.get("id") for floor in floors],
                "authorized_floor_names": [floor.get("name") for floor in floors],
                "api_source": "POST /intelligence/chat",
                "query_basis": (
                    "Processor records are limited to mappings for authorized floor IDs."
                ),
                "records_retrieved": total_processors,
            }
        )
        if not records:
            availability = "unavailable"
            data_quality = {
                "status": "unavailable",
                "note": "No processors are mapped to the authorized floor scope.",
            }
        elif not details_visible:
            availability = "partial"
            data_quality = {
                "status": "partial",
                "note": (
                    "Processor network and firmware fields are restricted for this role."
                ),
            }
        elif processors_with_missing_fields:
            availability = "partial"
            data_quality = {
                "status": "partial",
                "note": (
                    f"{processors_with_missing_fields} processor(s) have one or more "
                    "missing inventory fields."
                ),
            }
        else:
            data_quality = {
                "status": "available",
                "note": "Processor inventory is complete for the authorized floor scope.",
            }

    elif intent == "processor_firmware":
        device_data = overview["devices"]
        processors = device_data.get("processors", [])
        firmware_visible = device_data.get("processor_firmware_visible", True)
        records = [
            {
                "processor_id": item.get("id"),
                "server": item.get("server"),
                "ipv4": item.get("ipv4"),
                "system": item.get("system") or item.get("model_number") or item.get("name"),
                "serial": item.get("serial"),
                "mac": item.get("mac"),
                "claimed": item.get("claimed"),
                "firmware_version": (
                    item.get("firmware_version") if firmware_visible else None
                ),
                "status": item.get("status"),
                "floor_ids": item.get("floor_ids", []),
                "floor_names": item.get("floor_names", []),
                "area_names": item.get("area_names", []),
            }
            for item in processors
        ]
        claimed_values = [
            str(record["claimed"]).strip().casefold()
            for record in records
            if record.get("claimed") is not None
        ]
        available_versions = [
            record["firmware_version"].strip()
            for record in records
            if isinstance(record.get("firmware_version"), str)
            and record["firmware_version"].strip()
        ] if firmware_visible else []
        version_counts: dict[str, int] = {}
        for version in available_versions:
            version_counts[version] = version_counts.get(version, 0) + 1
        summary = {
            "total_processors": len(records),
            "claimed_processors": sum(value == "claimed" for value in claimed_values),
            "claimed_status_available": len(claimed_values),
            "firmware_versions_available": len(available_versions)
            if firmware_visible
            else None,
            "processors_missing_firmware_version": len(records) - len(available_versions)
            if firmware_visible
            else None,
            "firmware_version_distribution": [
                {"version": version, "processors": count}
                for version, count in sorted(version_counts.items())
            ],
            "records_retrieved": len(records),
            "firmware_version_visible": firmware_visible,
        }
        source = (
            "processor table public.processor "
            "(Processor.sw_version and processor identity fields)"
        )
        filters.update(
            {
                "authorized_floor_ids": [
                    floor.get("id") for floor in floors
                ],
                "authorized_floor_names": [
                    floor.get("name") for floor in floors
                ],
                "api_source": "POST /intelligence/chat",
                "query_basis": (
                    "Processor records joined through floor_proc_mapping and limited "
                    "to authorized floor IDs"
                ),
                "records_retrieved": len(records),
            }
        )
        if not records:
            availability = "unavailable"
            data_quality = {
                "status": "unavailable",
                "note": (
                    "No processors mapped to the authorized floor scope were returned."
                ),
            }
        elif not firmware_visible:
            availability = "partial"
            data_quality = {
                "status": "partial",
                "note": (
                    "Processor firmware and selected network identity fields are restricted "
                    "for this role."
                ),
            }
        elif summary["processors_missing_firmware_version"]:
            availability = "partial"
            data_quality = {
                "status": "partial",
                "note": (
                    f'{summary["processors_missing_firmware_version"]} processor(s) '
                    "do not have a recorded firmware version."
                ),
            }
        else:
            data_quality = {
                "status": "available",
                "note": (
                    "Firmware versions are read from processor.sw_version; each row "
                    "is limited to processors mapped to the authorized floor scope."
                ),
            }

    elif intent == "devices":
        device_data = overview["devices"]
        source = device_data["source"]
        records = [
            {
                "id": item.get("id"),
                "name": item.get("name"),
                "device_type": item.get("type"),
                "device_class": item.get("device_class"),
                "area_name": item.get("area_name"),
                "floor_id": item.get("floor_id"),
                "floor_name": item.get("floor_name") or "Unknown floor",
                "status": item.get("status"),
                "health": item.get("health"),
                "last_communication": item.get("observed_at"),
            }
            for item in device_data.get("items", [])
        ]
        records, duplicates_removed = _deduplicate(
            records, ("id", "name", "area_name")
        )
        summary = {
            **device_data["summary"],
            "total": len(records),
            "duplicate_records_removed": duplicates_removed,
        }
        data_quality = {
            "status": "partial" if summary.get("unknown") or summary.get("stale") else "available",
            "unknown_devices": summary.get("unknown", 0),
            "stale_devices": summary.get("stale", 0),
            "note": "Device status is derived from stored availability, alert state, and last reported time.",
        }

    elif intent == "shades":
        shade_data = overview["shades"]
        source = shade_data["source"]
        records = [
            {
                "id": item.get("id"),
                "name": item.get("name"),
                "area_name": item.get("area_name"),
                "floor_id": item.get("floor_id"),
                "floor_name": item.get("floor_name") or "Unknown floor",
                "communication_status": item.get("status"),
                "position_percent": None,
                "last_reported": item.get("observed_at"),
            }
            for item in shade_data.get("items", [])
        ]
        records, duplicates_removed = _deduplicate(
            records, ("id", "name", "area_name")
        )
        summary = {
            **shade_data["summary"],
            "open": None,
            "closed": None,
            "partially_open": None,
            "duplicate_records_removed": duplicates_removed,
        }
        data_quality = {
            "status": "partial",
            "position_readings_available": False,
            "note": shade_data["summary"].get("message"),
        }

    elif intent == "schedules":
        schedule_data = overview.get("schedules") or {}
        source = schedule_data.get("source", "schedules and quick_control_areas")
        requested_status = (
            "inactive"
            if re.search(r"\binactive\b|\bdisabled\b", question, re.IGNORECASE)
            else "active"
            if re.search(r"\bactive\b|\benabled\b", question, re.IGNORECASE)
            else None
        )
        filters["requested_status"] = requested_status
        selected_records = [
            item
            for item in schedule_data.get("records", [])
            if requested_status is None or item.get("status") == requested_status
        ]
        records, duplicates_removed = _deduplicate(
            selected_records, ("schedule_id", "area_id")
        )
        schedule_ids = {item.get("schedule_id") for item in records}
        summary = {
            "schedules": len(schedule_ids),
            "active": len({
                item.get("schedule_id")
                for item in records
                if item.get("status") == "active"
            }),
            "inactive": len({
                item.get("schedule_id")
                for item in records
                if item.get("status") == "inactive"
            }),
            "area_mappings": len(records),
            "unmapped_schedules": len({
                item.get("schedule_id")
                for item in records
                if item.get("area_id") is None
            }),
            "next_execution_available": False,
            "duplicate_records_removed": duplicates_removed,
        }
        data_quality = {
            "status": "partial" if records else "unavailable",
            "note": schedule_data.get(
                "note",
                "Configured times are reported as stored; execution history and next-run "
                "timestamps are not available in the schedule read model.",
            ),
        }
        if not records:
            availability = "unavailable"

    else:
        source = "processor.ping_status and authenticated Intelligence request"
        devices = overview["devices"]
        processors = devices.get("processors", [])
        processor_counts: dict[str, int] = {}
        for processor in processors:
            state = processor.get("status") or "unknown"
            processor_counts[state] = processor_counts.get(state, 0) + 1
        records = [
            {
                "id": item.get("id"),
                "name": item.get("name"),
                "floor_ids": item.get("floor_ids", []),
                "floor_names": item.get("floor_names", []),
                "status": item.get("status"),
                "last_communication": item.get("observed_at"),
            }
            for item in processors
        ]
        records, duplicates_removed = _deduplicate(records, ("id", "name"))
        summary = {
            "api_available": True,
            "database_available": True,
            "processors": len(processors),
            "processors_healthy": processor_counts.get("healthy", 0),
            "processors_critical": processor_counts.get("critical", 0),
            "processors_stale": processor_counts.get("stale", 0),
            "processors_unknown": processor_counts.get("unknown", 0),
            "duplicate_records_removed": duplicates_removed,
            "telemetry_stale": overview["occupancy"]["summary"].get("stale", 0),
            "telemetry_unknown": overview["occupancy"]["summary"].get("unknown", 0),
        }
        data_quality = {
            "status": "partial" if processor_counts.get("stale") or processor_counts.get("unknown") else "available",
            "note": (
                "API and database are responding for this request. Processor and telemetry "
                "states are shown only where stored readings exist; other service health is not exposed here."
            ),
        }

    if intent in {"alarms", "alerts"} and not (overview.get("alarms") or {}).get(
        "data_available", True
    ):
        records = []
        summary = {"data_available": False}
        data_quality = {
            "status": "unavailable",
            "truncated": False,
            "note": "Active alert data is unavailable; no alert records are returned.",
        }
        availability = "unavailable"

    groups = (
        hierarchy_groups
        if hierarchy_groups is not None
        else _records_by_floor(overview, records)
    )
    sources = [{"source": source, "captured_at": captured_at}]
    sources.extend(
        {"source": item, "captured_at": captured_at}
        for item in additional_sources
        if item != source
    )
    if intent == "energy" and overview["energy"].get("dashboard_report"):
        savings_source = overview["energy"]["dashboard_report"].get("savings_source")
        if savings_source:
            sources.append(
                {"source": savings_source, "captured_at": captured_at}
            )
    if (
        intent == "energy"
        and overview["energy"].get("dashboard_report") is None
        and (overview["energy"].get("month_to_date") or {}).get("source")
    ):
        sources.append(
            {
                "source": overview["energy"]["month_to_date"]["source"],
                "captured_at": captured_at,
            }
        )

    return IntelligenceReport(
        module=module,
        title=title,
        captured_at=captured_at,
        filters=filters,
        summary=summary,
        groups=groups,
        records=records,
        data_quality=data_quality,
        sources=sources,
        availability=availability,
    ).model_dump(mode="json")
