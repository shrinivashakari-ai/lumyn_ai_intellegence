from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Iterable

from sqlalchemy.orm import Session

from app.crud.alert_reconciliation import (
    active_device_filter_clauses,
    active_driver_filter_clauses,
    active_processor_filter_clauses,
    heal_active_driver_alerts_for_read,
    heal_unmapped_active_device_areas,
    partition_active_driver_alert_duplicates,
)
from app.models.alert_type_display_settings import AlertTypeDisplaySetting
from app.models.alert_workflow import AlertAcknowledgement, AlertUserAction
from app.models.area import Area
from app.models.drivers import Driver
from app.models.floor_proc_mapping import FloorProcMapping
from app.models.processor import Processor
from app.models.sensors_and_modules import SensorAndModule
from app.models.user_model import User
from app.utils.alert_area_path import AreaPathResolver, area_alert_scope, sanitize_stored_path
from app.utils.alert_identity import alert_reference
from app.utils.alert_list_dedupe import dedupe_active_alert_dicts
from app.utils.alert_severity import classify_alert_severity
from app.utils.utc import iso_utc
from app.utils.json_connection import connect_to_processor, recv_json, send_json
from app.utils.system_identity import (
    partition_active_device_alert_duplicates,
    processor_system_key_map,
)

logger = logging.getLogger(__name__)

DEFAULT_ALERT_TYPE_DISPLAY = {
    "Processor Not Responding": True,
    "Device Not Responding": True,
    "Ballast Failure": True,
    "Lamp Failure": True,
    "Other Warnings": True,
}
DRIVER_ALERT_TYPES = {"E2": "Ballast Failure", "FC": "Lamp Failure"}


def _format_datetime_to_ist(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone(timedelta(hours=5, minutes=30))).strftime(
        "%d-%m-%Y %H.%M"
    )


def _iso(value: datetime | None) -> str | None:
    return iso_utc(value)


def _format_serial(value: Any) -> str | None:
    if value is None or value == "":
        return None
    serial = str(value).strip()
    return f"0{serial}" if len(serial) == 7 else serial


def _get_area_full_path_from_processor(
    ip: str,
    mac: str,
    system: str,
    area_code: str,
) -> str | None:
    if not area_code:
        return None
    sock = None
    try:
        sock = connect_to_processor(ip=ip, mac=mac, system=system, processor_ipv4=ip)
        if not sock:
            return None
        path_parts: list[str] = []
        current_href = f"/area/{area_code}"
        while current_href:
            send_json(
                sock,
                {"CommuniqueType": "ReadRequest", "Header": {"Url": current_href}},
            )
            response = recv_json(sock)
            area = response.get("Body", {}).get("Area")
            if not area:
                break
            name = area.get("Name")
            if name:
                path_parts.insert(0, name)
            current_href = area.get("Parent", {}).get("href")
        return "/".join(path_parts)
    except Exception:
        return None
    finally:
        if sock:
            try:
                sock.close()
            except Exception:
                pass


def _alert_type_visibility(db: Session) -> dict[str, bool]:
    result = dict(DEFAULT_ALERT_TYPE_DISPLAY)
    for row in db.query(AlertTypeDisplaySetting).all():
        result[row.alert_type] = bool(row.display)
    return result


def _requested_types(types: Iterable[str] | None) -> set[str] | None:
    if not types:
        return None
    normalized = {value.strip().casefold() for value in types if value.strip()}
    return normalized or None


def _allowed_floors(
    current_user: User,
    floor_ids: Iterable[int] | None,
) -> set[int] | None:
    if floor_ids is not None:
        return {int(floor_id) for floor_id in floor_ids}
    if current_user.role == "Operator":
        return {
            int(permission.floor_id)
            for permission in current_user.user_permissions
            if permission.floor_id is not None
        }
    return None


def get_active_alerts_for_user(
    db: Session,
    current_user: User,
    types: Iterable[str] | None = None,
    floor_ids: Iterable[int] | None = None,
    include_workflow: bool = False,
) -> list[dict[str, Any]]:
    """Return canonical, visible active alerts for a user and optional floor scope."""
    allowed_types = _requested_types(types)
    allowed_floor_ids = _allowed_floors(current_user, floor_ids)
    type_display = _alert_type_visibility(db)
    path_resolver = AreaPathResolver(db)
    records: list[dict[str, Any]] = []

    def include_type(alert_type: str) -> bool:
        return (
            type_display.get(alert_type, True)
            and (allowed_types is None or alert_type.casefold() in allowed_types)
        )

    def include_floor(floor_id: int | None) -> bool:
        return allowed_floor_ids is None or (
            floor_id is not None and floor_id in allowed_floor_ids
        )

    processor_query = db.query(Processor).filter(*active_processor_filter_clauses())
    if allowed_floor_ids is not None:
        if not allowed_floor_ids:
            processor_query = processor_query.filter(False)
        else:
            processor_query = processor_query.join(
                FloorProcMapping, FloorProcMapping.processor_id == Processor.id
            ).filter(FloorProcMapping.floor_id.in_(allowed_floor_ids))

    if include_type("Processor Not Responding"):
        for processor in processor_query.distinct().all():
            area = None
            associated_code = None
            if processor.associated_area:
                associated_code = (
                    processor.associated_area.split("/")[-1]
                    if "/" in processor.associated_area
                    else processor.associated_area
                )
                area = (
                    db.query(Area)
                    .filter(
                        Area.code == associated_code,
                        Area.processor_id == processor.id,
                    )
                    .first()
                )
            scope = area_alert_scope(area, area_code=associated_code)
            location = path_resolver.resolve(
                area, None, area_code=scope["area_code"]
            )
            if not location and associated_code:
                location = sanitize_stored_path(
                    _get_area_full_path_from_processor(
                        processor.ipv4,
                        processor.mac,
                        processor.system,
                        associated_code,
                    )
                )
            mapped_floors = [
                row[0]
                for row in (
                    db.query(FloorProcMapping.floor_id)
                    .filter(FloorProcMapping.processor_id == processor.id)
                    .order_by(FloorProcMapping.floor_id)
                    .all()
                )
            ]
            scoped_floors = [
                value for value in mapped_floors if include_floor(value)
            ]
            floor_id = (
                area.floor_id
                if area is not None and include_floor(area.floor_id)
                else (scoped_floors[0] if scoped_floors else None)
            )
            if not include_floor(floor_id):
                continue
            records.append(
                {
                    "alert_id": alert_reference(
                        "processor", processor.id, processor.reported_time
                    ),
                    "alert_type": "Processor Not Responding",
                    "source": "processor",
                    "device_id": None,
                    "processor_id": processor.id,
                    "device_name": processor.system,
                    "location": location,
                    **scope,
                    "floor_id": floor_id,
                    "floor_ids": scoped_floors,
                    "serial_no": _format_serial(processor.serial),
                    "model_number": processor.model_number,
                    "description": "not pingable",
                    "reported_at": _iso(processor.reported_time),
                    "reported_time": _format_datetime_to_ist(processor.reported_time),
                    "last_updated_at": _iso(processor.created_at),
                    "last_updated_time": _format_datetime_to_ist(processor.created_at),
                    "solved_at": _iso(processor.solved_time),
                    "solved_time": _format_datetime_to_ist(processor.solved_time),
                    "time": _format_datetime_to_ist(processor.created_at),
                    "severity": classify_alert_severity(
                        "Processor Not Responding",
                        source="processor",
                    ),
                }
            )

    if include_type("Device Not Responding"):
        try:
            if heal_unmapped_active_device_areas(db):
                db.commit()
        except Exception:
            db.rollback()
            logger.exception(
                "Active device area backfill failed; returning stored alert rows"
            )

        candidates = (
            db.query(SensorAndModule)
            .filter(*active_device_filter_clauses())
            .all()
        )
        devices, _ = partition_active_device_alert_duplicates(
            candidates, processor_system_key_map(db)
        )
        for device in devices:
            area = path_resolver.get_area(device.area_id) if device.area_id else None
            if area is None and getattr(device, "area_code", None):
                area = path_resolver.get_area_by_code(
                    device.area_code, getattr(device, "processor_id", None)
                )
            floor_id = area.floor_id if area is not None else None
            if not include_floor(floor_id):
                continue
            scope = area_alert_scope(
                area, area_id=device.area_id, area_code=device.area_code
            )
            records.append(
                {
                    "alert_id": alert_reference("device", device.id, device.reported_time),
                    "alert_type": "Device Not Responding",
                    "source": "device",
                    "device_id": str(device.id),
                    "processor_id": device.processor_id,
                    "device_name": device.device_name,
                    "location": path_resolver.resolve(
                        area,
                        getattr(device, "area_path", None),
                        area_code=scope["area_code"],
                    ),
                    **scope,
                    "floor_id": floor_id,
                    "serial_no": _format_serial(device.serial_number),
                    "model_number": device.device_model,
                    "description": "",
                    "reported_at": _iso(device.reported_time),
                    "reported_time": _format_datetime_to_ist(device.reported_time),
                    "last_updated_at": _iso(device.created_at),
                    "last_updated_time": _format_datetime_to_ist(device.created_at),
                    "solved_at": _iso(device.solved_time),
                    "solved_time": _format_datetime_to_ist(device.solved_time),
                    "time": _format_datetime_to_ist(device.created_at),
                    "severity": classify_alert_severity(
                        "Device Not Responding",
                        source="device",
                        device_kind=device.device_kind,
                        device_type=device.device_type,
                    ),
                }
            )

    driver_types_to_fetch = {
        alert_type
        for alert_type in ("Ballast Failure", "Lamp Failure", "Other Warnings")
        if include_type(alert_type)
    }
    if driver_types_to_fetch:
        try:
            if heal_active_driver_alerts_for_read(db):
                db.commit()
        except Exception:
            db.rollback()
            logger.exception(
                "Active driver area backfill failed; returning stored alert rows"
            )

        candidates = (
            db.query(Driver)
            .filter(*active_driver_filter_clauses(require_area=False))
            .all()
        )
        drivers, _ = partition_active_driver_alert_duplicates(
            candidates, processor_system_key_map(db)
        )
        for driver in drivers:
            alert_type = DRIVER_ALERT_TYPES.get(driver.error_code, "Other Warnings")
            if not include_type(alert_type):
                continue
            area = path_resolver.get_area(driver.area_id) if driver.area_id else None
            if area is None and getattr(driver, "area_code", None):
                area = path_resolver.get_area_by_code(
                    driver.area_code, getattr(driver, "processor_id", None)
                )
            floor_id = area.floor_id if area is not None else None
            if not include_floor(floor_id):
                continue
            scope = area_alert_scope(
                area, area_id=driver.area_id, area_code=driver.area_code
            )
            records.append(
                {
                    "alert_id": alert_reference("driver", driver.id, driver.reported_time),
                    "alert_type": alert_type,
                    "source": "driver",
                    "device_id": str(driver.id),
                    "processor_id": driver.processor_id,
                    "device_name": driver.device_name,
                    "location": path_resolver.resolve(
                        area,
                        getattr(driver, "area_path", None),
                        area_code=scope["area_code"],
                    ),
                    **scope,
                    "floor_id": floor_id,
                    "serial_no": None,
                    "model_number": None,
                    "error_code": driver.error_code,
                    "description": driver.description or "",
                    "loadcontroller_code": driver.loadcontroller_code,
                    "reported_at": _iso(driver.reported_time),
                    "reported_time": _format_datetime_to_ist(driver.reported_time),
                    "last_updated_at": _iso(driver.created_at),
                    "last_updated_time": _format_datetime_to_ist(driver.created_at),
                    "solved_at": _iso(driver.solved_time),
                    "solved_time": _format_datetime_to_ist(driver.solved_time),
                    "time": _format_datetime_to_ist(driver.created_at),
                    "severity": classify_alert_severity(
                        alert_type,
                        source="driver",
                        device_kind="driver",
                        device_type=driver.device_type,
                    ),
                }
            )

    records = dedupe_active_alert_dicts(records)
    if not include_workflow or not records:
        return records

    refs = [record["alert_id"] for record in records]
    acknowledgements = {
        row.alert_ref: row
        for row in db.query(AlertAcknowledgement)
        .filter(AlertAcknowledgement.alert_ref.in_(refs))
        .all()
    }
    hidden_refs = {
        row.alert_ref
        for row in db.query(AlertUserAction.alert_ref)
        .filter(
            AlertUserAction.alert_ref.in_(refs),
            AlertUserAction.user_id == current_user.id,
            AlertUserAction.action == "hide",
        )
        .all()
    }
    for record in records:
        acknowledgement = acknowledgements.get(record["alert_id"])
        record["acknowledged"] = acknowledgement is not None
        record["acknowledged_by"] = (
            acknowledgement.user_id if acknowledgement is not None else None
        )
        record["acknowledged_at"] = (
            _iso(acknowledgement.acknowledged_at)
            if acknowledgement is not None
            else None
        )
        record["hidden_for_current_user"] = record["alert_id"] in hidden_refs
    return records
