from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.intelligence.runtime_config import IntelligenceRuntimeConfig
from app.models.alert_workflow import AlertAcknowledgement
from app.models.area import Area
from app.models.drivers import Driver
from app.models.floor_proc_mapping import FloorProcMapping
from app.models.processor import Processor
from app.models.sensors_and_modules import SensorAndModule
from app.utils.alert_severity import classify_alert_severity
from app.utils.alert_identity import alert_reference

DRIVER_ALERT_TYPES = {
    "E2": "Ballast Failure",
    "FC": "Lamp Failure",
}
_SEVERITY_ORDER = {"critical": 0, "high": 1, "medium": 2, "low": 3, "unclassified": 4}


def _severity(
    alert_type: str,
    *,
    source: str,
    device_kind: str | None = None,
    device_type: str | None = None,
    verified_severity: str | None = None,
) -> str:
    return classify_alert_severity(
        alert_type,
        source=source,
        device_kind=device_kind,
        device_type=device_type,
        verified_severity=verified_severity,
    )


def _utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _status(alert_status: str | None, solved_time: datetime | None, acknowledged: bool) -> str:
    if solved_time is not None:
        return "resolved"
    if (alert_status or "").strip().casefold() in {"not_ok", "not_okay"}:
        return "acknowledged" if acknowledged else "active"
    return "unresolved"


def build_alert_report(
    db: Session,
    floors: list[dict[str, Any]],
    config: IntelligenceRuntimeConfig,
    question_kind: str,
    *,
    now: datetime | None = None,
    alert_type: str | None = None,
    limit: int = 1,
) -> dict[str, Any]:
    if question_kind not in {
        "long_pending",
        "longest_pending",
        "most_recent",
        "latest_active",
        "recommendations",
    }:
        raise ValueError("Unsupported alert report type.")
    captured_at = now or datetime.now(timezone.utc)
    if captured_at.tzinfo is None:
        raise ValueError("Alert report time must be timezone-aware.")
    if limit < 1:
        raise ValueError("Alert report limit must be positive.")
    floor_by_id = {int(floor["id"]): floor for floor in floors}
    floor_ids = set(floor_by_id)
    current_time = _utc(captured_at)
    cutoff = current_time - timedelta(hours=config.long_pending_hours)
    type_filter = alert_type.casefold() if alert_type else None
    records: list[dict[str, Any]] = []
    truncated = False

    def append_record(
        *,
        source: str,
        record_id: int,
        event_time: datetime,
        state: str | None,
        solved_time: datetime | None,
        alert_type_value: str,
        device_name: str | None,
        area_name: str | None,
        floor_values: list[int],
        severity: str | None = None,
        description: str | None = None,
        acknowledged: bool = False,
        device_kind: str | None = None,
        device_type: str | None = None,
        fault_code: str | None = None,
    ) -> None:
        if type_filter and alert_type_value.casefold() != type_filter:
            return
        event_utc = _utc(event_time)
        status = _status(state, solved_time, acknowledged)
        age_seconds = max(0, int((current_time - event_utc).total_seconds()))
        if question_kind == "long_pending" and (
            status not in {"active", "acknowledged"} or event_utc > cutoff
        ):
            return
        if question_kind in {
            "latest_active",
            "longest_pending",
            "recommendations",
        } and status not in {"active", "acknowledged"}:
            return
        resolved_severity = _severity(
            alert_type_value,
            source=source,
            device_kind=device_kind,
            device_type=device_type,
            verified_severity=severity,
        )
        records.append(
            {
                "alert_id": alert_reference(source, record_id, event_time),
                "source": source,
                "alert_type": alert_type_value,
                "status": status,
                "severity": resolved_severity,
                "fault_code": fault_code,
                "device_name": device_name or alert_type_value,
                "area_name": area_name,
                "floor_ids": sorted(set(floor_values)),
                "floor_names": [
                    floor_by_id[floor_id]["name"]
                    for floor_id in sorted(set(floor_values))
                    if floor_id in floor_by_id
                ],
                "event_time": event_utc.isoformat(),
                "elapsed_seconds": age_seconds,
                "elapsed_hours": round(age_seconds / 3600, 2),
                "solved_at": _utc(solved_time).isoformat() if solved_time else None,
                "description": description,
                "recommendation_reason": (
                    f"{resolved_severity} severity; unresolved for "
                    f"{round(age_seconds / 3600, 2)} hours."
                    if question_kind == "recommendations"
                    else None
                ),
            }
        )

    ack_refs: set[str] = set()

    def load_acknowledgements(refs: list[str]) -> None:
        if not refs:
            return
        ack_refs.update(
            row.alert_ref
            for row in db.query(AlertAcknowledgement.alert_ref)
            .filter(AlertAcknowledgement.alert_ref.in_(refs))
            .all()
        )

    def make_ref(source: str, record_id: int, event_time: datetime) -> str:
        return alert_reference(source, record_id, event_time)

    if floor_ids:
        processor_query = (
            db.query(Processor, FloorProcMapping.floor_id)
            .join(FloorProcMapping, FloorProcMapping.processor_id == Processor.id)
            .filter(FloorProcMapping.floor_id.in_(floor_ids))
            .filter(Processor.reported_time.is_not(None))
            .filter(Processor.display.is_(True))
        )
        if question_kind in {
            "long_pending",
            "longest_pending",
            "latest_active",
            "recommendations",
        }:
            processor_query = processor_query.filter(
                Processor.ping_status == "not_ok",
                Processor.solved_time.is_(None),
            )
        elif alert_type:
            processor_query = processor_query.filter(
                or_(
                    Processor.ping_status == "not_ok",
                    Processor.solved_time.is_not(None),
                )
            )
        if question_kind == "long_pending":
            processor_query = processor_query.filter(
                Processor.reported_time <= cutoff.replace(tzinfo=None)
            )
        order = (
            Processor.reported_time.asc()
            if question_kind in {"long_pending", "longest_pending"}
            else Processor.reported_time.desc()
        )
        processor_rows = processor_query.order_by(order).limit(501).all()
        if question_kind == "long_pending" and len(processor_rows) > 500:
            truncated = True
            processor_rows = processor_rows[:500]
        processor_floors: dict[int, set[int]] = {}
        processor_by_id: dict[int, Processor] = {}
        for processor, floor_id in processor_rows:
            processor_by_id[processor.id] = processor
            processor_floors.setdefault(processor.id, set()).add(int(floor_id))
        processor_refs = [
            make_ref("processor", item.id, item.reported_time)
            for item in processor_by_id.values()
        ]
        load_acknowledgements(processor_refs)
        for processor in processor_by_id.values():
            ref = make_ref("processor", processor.id, processor.reported_time)
            append_record(
                source="processor",
                record_id=processor.id,
                event_time=processor.reported_time,
                state=processor.ping_status,
                solved_time=processor.solved_time,
                alert_type_value="Processor Not Responding",
                device_name=processor.system,
                area_name=None,
                floor_values=sorted(processor_floors[processor.id]),
                description="not pingable",
                acknowledged=ref in ack_refs,
                severity=_severity(
                    "Processor Not Responding",
                    source="processor",
                ),
            )

        for source, model in (
            ("device", SensorAndModule),
            ("driver", Driver),
        ):
            query = (
                db.query(model, Area.name, Area.floor_id)
                .join(Area, Area.id == model.area_id)
                .filter(Area.floor_id.in_(floor_ids))
                .filter(model.reported_time.is_not(None))
                .filter(model.display.is_(True))
            )
            if question_kind in {
                "long_pending",
                "longest_pending",
                "latest_active",
                "recommendations",
            }:
                status_clause = (
                    model.alert_status == "not_ok"
                    if source == "device"
                    else model.alert_status.in_(("not_ok", "not_okay"))
                )
                query = query.filter(status_clause, model.solved_time.is_(None))
            elif alert_type:
                query = query.filter(
                    or_(
                        model.alert_status.in_(("not_ok", "not_okay")),
                        model.solved_time.is_not(None),
                    )
                )
            if question_kind == "long_pending":
                query = query.filter(model.reported_time <= cutoff)
                if source == "driver":
                    query = query.filter(
                        model.error_code.is_not(None),
                        model.error_code != "",
                    )
            order = (
                model.reported_time.asc()
                if question_kind in {"long_pending", "longest_pending"}
                else model.reported_time.desc()
            )
            rows = query.order_by(order).limit(501).all()
            if question_kind == "long_pending" and len(rows) > 500:
                truncated = True
                rows = rows[:500]
            refs = []
            for item, _area_name, _floor_id in rows:
                refs.append(make_ref(source, item.id, item.reported_time))
            load_acknowledgements(refs)
            for item, area_name, floor_id in rows:
                if source == "device":
                    current_status = item.alert_status
                    kind = "Device Not Responding"
                    name = item.device_name
                    description = None
                    severity = None
                    device_kind = item.device_kind
                    device_type = item.device_type
                    fault_code = None
                else:
                    current_status = item.alert_status
                    kind = (
                        DRIVER_ALERT_TYPES.get(item.error_code, "Other Warnings")
                        if item.error_code
                        else "Driver Alert (type unavailable)"
                    )
                    name = item.device_name
                    description = item.description or (
                        "Original error details are unavailable."
                        if item.solved_time is not None
                        else None
                    )
                    severity = None
                    device_kind = "driver"
                    device_type = item.device_type
                    fault_code = item.error_code
                    if not item.error_code and item.solved_time is None:
                        continue
                ref = make_ref(source, item.id, item.reported_time)
                append_record(
                    source=source,
                    record_id=item.id,
                    event_time=item.reported_time,
                    state=current_status,
                    solved_time=item.solved_time,
                    alert_type_value=kind,
                    device_name=name,
                    area_name=area_name,
                    floor_values=[int(floor_id)],
                    severity=severity,
                    description=description,
                    acknowledged=ref in ack_refs,
                    device_kind=device_kind,
                    device_type=device_type,
                    fault_code=fault_code,
                )

    if question_kind in {"long_pending", "longest_pending"}:
        records.sort(key=lambda item: (item["event_time"], item["alert_id"]))
        if question_kind == "longest_pending":
            records = records[:1]
        elif len(records) > 100:
            truncated = True
            records = records[:100]
    elif question_kind == "recommendations":
        records.sort(
            key=lambda item: (
                _SEVERITY_ORDER.get(item["severity"].casefold(), 4),
                item["event_time"],
                item["alert_id"],
            )
        )
        records = records[:100]
    else:
        records.sort(key=lambda item: (item["event_time"], item["alert_id"]), reverse=True)
        truncated = limit > 1 and len(records) > limit
        records = records[:limit]
    return {
        "availability": "available" if records else "unavailable",
        "captured_at": captured_at.isoformat(),
        "filters": {
            "floor_ids": sorted(floor_ids),
            "alert_type": alert_type,
            "question_kind": question_kind,
            "long_pending_hours": config.long_pending_hours,
            "limit": limit,
        },
        "summary": {
            "count": len(records),
            "truncated": truncated,
            "scope_floor_count": len(floor_ids),
        },
        "records": records,
        "sources": [
            {
                "source": "processor, sensors_and_modules, drivers",
                "captured_at": captured_at.isoformat(),
            }
        ],
        "data_quality": {
            "event_timestamp": "reported_time",
            "resolution_timestamp": "solved_time",
            "acknowledgement_is_not_resolution": True,
            "alerts_without_an_authorized_floor_mapping_are_excluded": True,
        },
    }


def format_alert_answer(report: dict[str, Any]) -> str:
    kind = report["filters"]["question_kind"]
    records = report.get("records") or []
    if not records:
        if kind in {"long_pending", "longest_pending"}:
            return "No long-pending alerts were found in the requested authorized floor scope."
        if kind == "latest_active":
            return "No active alerts were found in the requested authorized floor scope."
        return "No alert was found in the requested authorized floor scope."

    if kind == "long_pending":
        lines = ["Long-pending alerts (oldest first):"]
    elif kind == "longest_pending":
        lines = ["Longest-pending unresolved alert:"]
    elif kind == "recommendations":
        lines = ["Recommended alert triage (severity, then age):"]
    elif kind == "latest_active":
        lines = [
            "Most recent active alerts:"
            if (report.get("filters") or {}).get("limit", 1) > 1
            else "Most recent active alert:"
        ]
    else:
        lines = [
            "Most recent alerts:"
            if (report.get("filters") or {}).get("limit", 1) > 1
            else "Most recent alert:"
        ]
    for item in records:
        floors = ", ".join(item["floor_names"]) or "authorized floor"
        area = f", area {item['area_name']}" if item.get("area_name") else ""
        severity = f", type {item['severity']}" if item.get("severity") else ""
        age = (
            f", pending {item['elapsed_hours']} hours"
            if kind in {"long_pending", "longest_pending", "recommendations"}
            else ""
        )
        lines.append(
            f"- {item['alert_type']}: {item['status']}{severity}; "
            f"{item['device_name']}{area}; floor {floors}; "
            f"event {item['event_time']}{age}."
        )
        if item.get("recommendation_reason"):
            lines.append(f"  Recommendation: address this first. {item['recommendation_reason']}")
    if report.get("summary", {}).get("truncated"):
        lines.append("The list is truncated; additional matching alerts were omitted.")
    if any(item["status"] == "acknowledged" for item in records):
        lines.append("Acknowledged alerts remain unresolved until solved.")
    return "\n".join(lines)
