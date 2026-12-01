from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
import logging
import re
import threading
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Optional

from sqlalchemy.orm import Session
from sqlalchemy import func

from app.crud.maintenance_report import DEVICE_TYPE_MAPPING, classify_device_type
from app.models.area import Area
from app.models.floor import Floor
from app.models.floor_proc_mapping import FloorProcMapping
from app.models.processor import Processor
from app.models.sensors_and_modules import SensorAndModule
from app.utils.json_connection import (
    JsonReceiveError,
    connect_to_processor,
    recv_json,
    send_json,
)
from app.utils.system_identity import derive_system_key_from_project, processor_fallback_key

logger = logging.getLogger("lumyn.intelligence.live_serial")

CONNECT_TIMEOUT_SECONDS = 5
READ_TIMEOUT_SECONDS = 5
MAX_CONTROLLER_ATTEMPTS = 2
MAX_CONCURRENT_CONTROLLER_SCANS = 4
RETRY_DELAY_SECONDS = 0.1
AVAILABILITY_URL = "/device/status/availability"
PROJECT_URL = "/project"


@dataclass(frozen=True)
class ControllerConfig:
    id: int
    ipv4: str
    mac: str
    system: str
    serial: Optional[str]
    system_key: Optional[str]
    areas: dict[str, dict[str, Any]]
    unmapped_area_codes: set[str]

    @property
    def label(self) -> str:
        if self.system:
            return f"{self.system} (processor {self.id})"
        return f"Processor {self.id}"


@dataclass(frozen=True)
class SerialLookupResult:
    matches: list[dict[str, Any]]
    has_more: bool = False
    controller_statuses: list[dict[str, Any]] = field(default_factory=list)
    complete: bool = True
    unmapped_match: bool = False
    fallback_used: bool = False


@dataclass(frozen=True)
class LiveInventoryResult:
    devices: list[dict[str, Any]]
    controller_statuses: list[dict[str, Any]]
    complete: bool
    captured_at: datetime


class _ControllerReadError(Exception):
    def __init__(self, message: str, *, retryable: bool = True):
        super().__init__(message)
        self.message = message
        self.retryable = retryable


def canonical_serial(serial: Any) -> str:
    """Canonicalize only a serial's leading-zero numeric prefix for matching."""
    if serial is None:
        return ""
    text = str(serial).strip()
    if text[:2].casefold() == "0x":
        prefixed_value = text[2:]
        if re.fullmatch(r"[0-9A-Fa-f]+", prefixed_value):
            text = prefixed_value
    if re.fullmatch(r"[0-9A-Fa-f]+", text):
        return (text.lstrip("0") or "0").upper()
    return text


def _authorized_controller_configs(
    db: Session,
    floor_ids: list[int],
) -> list[ControllerConfig]:
    if not floor_ids:
        return []

    processor_rows = (
        db.query(Processor)
        .join(
            FloorProcMapping,
            FloorProcMapping.processor_id == Processor.id,
        )
        .filter(FloorProcMapping.floor_id.in_(floor_ids))
        .distinct()
        .order_by(Processor.id)
        .all()
    )
    if not processor_rows:
        return []

    processor_ids = [processor.id for processor in processor_rows]
    area_rows = (
        db.query(
            Area.processor_id,
            Area.code,
            Area.name,
            Area.floor_id,
            Floor.name,
        )
        .outerjoin(Floor, Floor.id == Area.floor_id)
        .filter(Area.processor_id.in_(processor_ids))
        .order_by(Area.processor_id, Area.code, Area.id)
        .all()
    )
    area_rows_by_processor: dict[
        int, dict[str, list[tuple[Any, ...]]]
    ] = {}
    for processor_id, code, name, floor_id, floor_name in area_rows:
        if code is None:
            continue
        area_rows_by_processor.setdefault(processor_id, {}).setdefault(
            str(code), []
        ).append((name, floor_id, floor_name))

    areas_by_processor: dict[int, dict[str, dict[str, Any]]] = {}
    unmapped_by_processor: dict[int, set[str]] = {}
    for processor_id, area_rows_by_code in area_rows_by_processor.items():
        for code, assignments in area_rows_by_code.items():
            if len(assignments) != 1:
                continue
            name, floor_id, floor_name = assignments[0]
            if floor_id in floor_ids:
                areas_by_processor.setdefault(processor_id, {})[code] = {
                    "area_name": name or "not available",
                    "floor_id": floor_id,
                    "floor_name": floor_name or "not available",
                }
            elif floor_id is None:
                unmapped_by_processor.setdefault(processor_id, set()).add(code)

    return [
        ControllerConfig(
            id=processor.id,
            ipv4=processor.ipv4 or "",
            mac=processor.mac or "",
            system=processor.system or "",
            serial=processor.serial,
            system_key=processor.system_key,
            areas=areas_by_processor.get(processor.id, {}),
            unmapped_area_codes=unmapped_by_processor.get(processor.id, set()),
        )
        for processor in processor_rows
    ]


def _device_href(status_row: Any) -> Optional[str]:
    if not isinstance(status_row, dict):
        return None
    reference = status_row.get("Device")
    href = reference.get("href") if isinstance(reference, dict) else reference
    if not isinstance(href, str):
        return None
    href = href.strip()
    if not re.fullmatch(r"/device/[A-Za-z0-9._-]+", href):
        return None
    return href


def _serial_text(value: Any) -> Optional[str]:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int):
        return f"{value:X}"
    if isinstance(value, str) and value.strip():
        return value
    return None


def _read_response(sock: Any, url: str, processor_id: int) -> dict[str, Any]:
    request = {"CommuniqueType": "ReadRequest", "Header": {"Url": url}}
    stage = {
        PROJECT_URL: "project identity read",
        AVAILABILITY_URL: "device availability read",
    }.get(url, "device detail read")
    if not send_json(sock, request):
        raise _ControllerReadError(f"{stage}: LEAP request could not be sent")
    try:
        response = recv_json(
            sock,
            processor_id=processor_id,
            raise_on_error=True,
        )
    except JsonReceiveError as error:
        reasons = {
            "connection_unavailable": "connection is unavailable",
            "connection_closed": "connection closed before a response arrived",
            "read_timeout": "timed out waiting for a response",
            "invalid_json": "response was not valid JSON",
            "response_too_large": "response exceeded the allowed size",
            "socket_read_error": "socket read failed",
            "receive_error": "response could not be read",
        }
        reason = reasons.get(error.reason, "response could not be read")
        raise _ControllerReadError(f"{stage}: {reason}") from None
    if not isinstance(response, dict):
        raise _ControllerReadError(f"{stage}: response was not a JSON object")
    header = response.get("Header")
    status_code = header.get("StatusCode") if isinstance(header, dict) else None
    if (
        response.get("CommuniqueType") == "ErrorResponse"
        or (
            isinstance(status_code, str)
            and status_code
            and not status_code.startswith("2")
        )
    ):
        safe_status = (
            status_code.split(maxsplit=1)[0]
            if isinstance(status_code, str)
            and re.match(r"^\d{3}(?:\s|$)", status_code)
            else "unknown"
        )
        raise _ControllerReadError(
            f"{stage}: controller rejected the request (status {safe_status})"
        )
    if not isinstance(response.get("Body"), dict):
        raise _ControllerReadError(f"{stage}: response was missing its expected body")
    return response


def _area_code(device: dict[str, Any]) -> Optional[str]:
    area = device.get("AssociatedArea") or device.get("Area")
    href = area.get("href") if isinstance(area, dict) else None
    if not isinstance(href, str):
        return None
    match = re.fullmatch(r"/area/([A-Za-z0-9._-]+)", href.strip())
    return match.group(1) if match else None


def _read_controller_once(
    config: ControllerConfig,
    cancel_event: threading.Event,
) -> tuple[list[dict[str, Any]], int, list[str], bool]:
    if not config.ipv4 or not config.mac or not config.system:
        return [], 0, ["controller connection configuration is incomplete"], False

    sock = connect_to_processor(
        config.ipv4,
        config.mac,
        config.system,
        processor_ipv4=config.ipv4,
        timeout=CONNECT_TIMEOUT_SECONDS,
        processor_id=config.id,
    )
    if sock is None:
        return [], 0, ["connection failed"], False

    devices: list[dict[str, Any]] = []
    errors: list[str] = []
    devices_checked = 0
    inventory_complete = True
    project_identity = config.system_key
    seen_hrefs: set[str] = set()

    try:
        sock.settimeout(READ_TIMEOUT_SECONDS)
        if not project_identity:
            try:
                project_response = _read_response(sock, PROJECT_URL, config.id)
                project_identity, _ = derive_system_key_from_project(project_response)
                if not project_identity:
                    project_identity = processor_fallback_key(config.serial)
                    errors.append("controller project identity is unavailable")
                    inventory_complete = False
            except _ControllerReadError as error:
                project_identity = processor_fallback_key(config.serial)
                errors.append(error.message)
                inventory_complete = False

        if cancel_event.is_set():
            return devices, devices_checked, ["scan cancelled"], False

        availability_response = _read_response(
            sock,
            AVAILABILITY_URL,
            config.id,
        )
        statuses = (
            availability_response["Body"]
            .get("DeviceAvailabilityStatuses")
        )
        if not isinstance(statuses, list):
            raise _ControllerReadError(
                "device availability read: response was missing its expected status list"
            )

        for status_row in statuses:
            if cancel_event.is_set():
                errors.append("scan cancelled")
                inventory_complete = False
                break

            href = _device_href(status_row)
            if href is None:
                errors.append("controller returned an invalid device reference")
                inventory_complete = False
                continue
            if href in seen_hrefs:
                continue
            seen_hrefs.add(href)

            try:
                device_response = _read_response(sock, href, config.id)
                device = device_response["Body"].get("Device")
                if not isinstance(device, dict):
                    raise _ControllerReadError(
                        "device detail read: response was missing its expected device"
                    )
            except _ControllerReadError as error:
                errors.append(error.message)
                inventory_complete = False
                continue

            devices_checked += 1
            area_code = _area_code(device)
            area = config.areas.get(area_code or "")
            reported_serial = _serial_text(device.get("SerialNumber"))
            if reported_serial is None:
                continue
            if area is None:
                if area_code in config.unmapped_area_codes:
                    device_code = href.rsplit("/", 1)[-1]
                    devices.append(
                        {
                            "_identity_key": (
                                project_identity or f"processor:{config.id}",
                                device_code,
                            ),
                            "_unmapped_area": True,
                            "serial": reported_serial,
                        }
                    )
                continue

            model = device.get("ModelNumber")
            category = (
                DEVICE_TYPE_MAPPING.get(classify_device_type(model), "Other")
                if isinstance(model, str) and model
                else (device.get("DeviceType") or "not available")
            )
            device_code = href.rsplit("/", 1)[-1]
            identity_key = (
                project_identity or f"processor:{config.id}",
                device_code,
            )
            devices.append(
                {
                    "_identity_key": identity_key,
                    "_href": href,
                    "source": "Live Lutron controller",
                    "controller": config.label,
                    "serial": reported_serial,
                    "name": device.get("Name") or "not available",
                    "type": category,
                    "model": model or "not available",
                    "floor_names": [area["floor_name"]],
                    "area_name": area["area_name"],
                    "status": next(
                        (
                            row.get("Availability")
                            for row in statuses
                            if _device_href(row) == href
                        ),
                        None,
                    )
                    or "unknown",
                    "last_observation": "not available",
                }
            )

        return devices, devices_checked, errors, inventory_complete
    except _ControllerReadError as error:
        errors.append(error.message)
        return devices, devices_checked, errors, False
    except (OSError, TimeoutError) as error:
        errors.append(
            "controller communication timed out"
            if isinstance(error, TimeoutError)
            else "controller communication failed"
        )
        return devices, devices_checked, errors, False
    finally:
        sock.close()


def _merge_verified_devices(
    devices: list[dict[str, Any]],
    queried_serial: str,
) -> list[dict[str, Any]]:
    canonical = canonical_serial(queried_serial)
    by_identity: dict[tuple[str, str], dict[str, Any]] = {}
    for device in devices:
        if device.get("_unmapped_area"):
            continue
        if canonical_serial(device["serial"]) != canonical:
            continue
        identity = device["_identity_key"]
        current = by_identity.get(identity)
        if current is None or (
            device["serial"] == queried_serial
            and current["serial"] != queried_serial
        ):
            by_identity[identity] = device
    matches = list(by_identity.values())
    matches.sort(
        key=lambda item: (
            item["type"],
            item["name"],
            item["floor_names"],
            item["area_name"],
            item["controller"],
        )
    )
    for match in matches:
        match.pop("_identity_key", None)
        match.pop("_href", None)
    return matches


def _has_unmapped_serial_match(
    devices: list[dict[str, Any]],
    queried_serial: str,
) -> bool:
    canonical = canonical_serial(queried_serial)
    return any(
        device.get("_unmapped_area")
        and canonical_serial(device.get("serial")) == canonical
        for device in devices
    )


def _scan_controller(
    config: ControllerConfig,
    cancel_event: threading.Event,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    all_devices: list[dict[str, Any]] = []
    all_errors: list[str] = []
    devices_checked = 0
    successful_attempt = False
    attempts_used = 0

    for attempt in range(1, MAX_CONTROLLER_ATTEMPTS + 1):
        if cancel_event.is_set():
            all_errors.append("scan cancelled")
            break
        attempts_used = attempt
        if attempt > 1:
            cancel_event.wait(RETRY_DELAY_SECONDS)
            if cancel_event.is_set():
                all_errors.append("scan cancelled")
                break
        devices, checked, errors, complete = _read_controller_once(
            config,
            cancel_event,
        )
        devices_checked = max(devices_checked, checked)
        all_devices.extend(devices)
        all_errors.extend(errors)
        if complete:
            successful_attempt = True
            all_devices = devices
            all_errors = []
            break

    unique_errors = list(dict.fromkeys(all_errors))
    if successful_attempt:
        status = "complete"
        error = None
    elif all_devices or devices_checked:
        status = "partial"
        error = "; ".join(unique_errors) or "controller scan was incomplete"
    else:
        status = "unavailable"
        error = "; ".join(unique_errors) or "controller could not be queried"

    return all_devices, {
        "controller": config.label,
        "status": status,
        "devices_checked": devices_checked,
        "retries": max(0, attempts_used - 1),
        "error": error,
    }


def lookup_serial(
    db: Session,
    serial: str,
    floor_ids: list[int],
    *,
    cancel_event: Optional[threading.Event] = None,
) -> SerialLookupResult:
    """Prefer live controller data; use authorized stored data only after scan failure."""
    stop_event = cancel_event or threading.Event()
    configs = _authorized_controller_configs(db, floor_ids)
    result = _scan_targets(configs, serial, stop_event)
    return _with_last_recorded_matches(db, serial, floor_ids, result)


def is_live_status_question(question: str) -> bool:
    normalized = question.casefold()
    asks_about_devices = re.search(r"\b(?:devices?|sensors?)\b", normalized) is not None
    asks_for_current_data = (
        re.search(r"\blive\b", normalized) is not None
        or re.search(r"\b(?:right now|currently|current)\b", normalized) is not None
    )
    asks_about_status = re.search(
        r"\b(?:status|availability|online|offline|available|unavailable)\b",
        normalized,
    ) is not None
    asks_historical = re.search(
        r"\b(?:historical|history|last week|last month|yesterday|previously|recorded)\b",
        normalized,
    ) is not None
    return (
        asks_about_devices
        and asks_about_status
        and not asks_historical
        and (
            asks_for_current_data
            or re.search(
                r"\b(?:online|offline)\b",
                normalized,
            )
            is not None
        )
    )


async def lookup_live_inventory_for_request(
    db: Session,
    floor_ids: list[int],
    request: Any,
) -> LiveInventoryResult:
    """Read live device availability from controllers in the authorized floor scope."""
    configs = _authorized_controller_configs(db, floor_ids)
    if not configs:
        return LiveInventoryResult(
            devices=[],
            controller_statuses=[],
            complete=False,
            captured_at=datetime.now(timezone.utc),
        )

    cancel_event = threading.Event()
    scan_task = asyncio.create_task(
        asyncio.to_thread(_scan_live_inventory, configs, cancel_event)
    )
    disconnect_task = asyncio.create_task(
        _watch_disconnect(request, scan_task, cancel_event)
    )
    try:
        done, _ = await asyncio.wait(
            {scan_task, disconnect_task},
            return_when=asyncio.FIRST_COMPLETED,
        )
        if disconnect_task in done and disconnect_task.result():
            cancel_event.set()
            return await scan_task
        disconnect_task.cancel()
        await asyncio.gather(disconnect_task, return_exceptions=True)
        return await scan_task
    except asyncio.CancelledError:
        cancel_event.set()
        disconnect_task.cancel()
        try:
            await asyncio.wait_for(
                asyncio.shield(scan_task),
                timeout=CONNECT_TIMEOUT_SECONDS * MAX_CONTROLLER_ATTEMPTS + 1,
            )
        except asyncio.TimeoutError:
            logger.warning("Cancelled live inventory scan did not stop within timeout")
        raise
    finally:
        if not disconnect_task.done():
            disconnect_task.cancel()


def format_live_status_answer(
    result: LiveInventoryResult,
    question: str,
) -> str:
    normalized = question.casefold()
    sensor_only = (
        re.search(r"\bsensors?\b", normalized) is not None
        and re.search(r"\bdevices?\b", normalized) is None
    )
    requested_availability = (
        "unavailable"
        if re.search(r"\b(?:offline|unavailable)\b", normalized)
        else "available"
        if re.search(r"\b(?:online|available)\b", normalized)
        else None
    )
    devices = [
        device
        for device in result.devices
        if (
            not sensor_only
            or str(device.get("type", "")).casefold() == "sensor"
        )
        and (
            requested_availability is None
            or str(device.get("status", "")).casefold() == requested_availability
        )
    ]

    lines = [
        f"Live controller scan captured at {result.captured_at.isoformat()}."
    ]
    if not result.controller_statuses:
        lines.append(
            "No authorized configured controllers were available to check; "
            "no live device status was verified."
        )
    elif not result.complete:
        lines.append(
            "The live scan was incomplete. Listed readings were verified from "
            "the responding controllers only; missing devices are not assumed online or offline."
        )
    elif not devices:
        if requested_availability == "unavailable":
            lines.append("No devices matching this scope were reported unavailable by the live scan.")
        elif requested_availability == "available":
            lines.append("No devices matching this scope were reported available by the live scan.")
        else:
            lines.append("The live scan found no devices matching this request in the authorized scope.")

    if devices:
        lines.append(f"Verified live device readings: {len(devices)}.")
        for device in devices[:50]:
            floor_names = ", ".join(device.get("floor_names") or []) or "not available"
            lines.append(
                f"- {device['name']} (serial {device['serial']}; {device['type']}; "
                f"controller {device['controller']}; floor {floor_names}; "
                f"area {device['area_name']}): {device['status']}."
            )
        if len(devices) > 50:
            lines.append(f"Showing 50 of {len(devices)} matching live readings.")

    controller_details = []
    for controller in result.controller_statuses:
        detail = (
            f"{controller['controller']}: {controller['status']} "
            f"({controller['devices_checked']} devices checked)"
        )
        if controller.get("retries"):
            detail += f", retries {controller['retries']}"
        if controller.get("error"):
            detail += f" — {controller['error']}"
        controller_details.append(detail)
    if controller_details:
        lines.append("Controller status: " + "; ".join(controller_details) + ".")
    return "\n".join(lines)


async def lookup_serial_for_request(
    db: Session,
    serial: str,
    floor_ids: list[int],
    request: Any,
) -> SerialLookupResult:
    """Run blocking LEAP reads off-loop and stop cooperatively on cancellation."""
    configs = _authorized_controller_configs(db, floor_ids)
    if not configs:
        return _scan_targets(configs, serial, threading.Event())

    cancel_event = threading.Event()
    scan_task = asyncio.create_task(
        asyncio.to_thread(_scan_targets, configs, serial, cancel_event)
    )
    disconnect_task = asyncio.create_task(
        _watch_disconnect(request, scan_task, cancel_event)
    )
    try:
        done, _ = await asyncio.wait(
            {scan_task, disconnect_task},
            return_when=asyncio.FIRST_COMPLETED,
        )
        if disconnect_task in done and disconnect_task.result():
            cancel_event.set()
            result = await scan_task
            return _with_last_recorded_matches(db, serial, floor_ids, result)
        disconnect_task.cancel()
        await asyncio.gather(disconnect_task, return_exceptions=True)
        result = await scan_task
        return _with_last_recorded_matches(db, serial, floor_ids, result)
    except asyncio.CancelledError:
        cancel_event.set()
        disconnect_task.cancel()
        try:
            await asyncio.wait_for(
                asyncio.shield(scan_task),
                timeout=CONNECT_TIMEOUT_SECONDS * MAX_CONTROLLER_ATTEMPTS + 1,
            )
        except asyncio.TimeoutError:
            logger.warning("Cancelled live serial scan did not stop within timeout")
        raise
    finally:
        if not disconnect_task.done():
            disconnect_task.cancel()


async def _watch_disconnect(
    request: Any,
    scan_task: asyncio.Task,
    cancel_event: threading.Event,
) -> bool:
    while not scan_task.done():
        if await request.is_disconnected():
            cancel_event.set()
            return True
        await asyncio.sleep(0.1)
    return False


def _scan_targets(
    configs: list[ControllerConfig],
    serial: str,
    cancel_event: threading.Event,
) -> SerialLookupResult:
    all_devices, statuses = _scan_configured_controllers(configs, cancel_event)
    matches = _merge_verified_devices(all_devices, serial)
    unmapped_match = _has_unmapped_serial_match(all_devices, serial)
    complete = bool(configs) and all(
        item["status"] == "complete" for item in statuses
    )
    return SerialLookupResult(
        matches=matches,
        controller_statuses=statuses,
        complete=complete,
        unmapped_match=unmapped_match,
    )


def _scan_live_inventory(
    configs: list[ControllerConfig],
    cancel_event: threading.Event,
) -> LiveInventoryResult:
    all_devices, statuses = _scan_configured_controllers(configs, cancel_event)
    devices_by_identity: dict[tuple[str, str], dict[str, Any]] = {}
    for device in all_devices:
        if device.get("_unmapped_area"):
            continue
        identity = device.pop("_identity_key", None)
        device.pop("_href", None)
        if identity is not None:
            devices_by_identity.setdefault(identity, device)
    devices = sorted(
        devices_by_identity.values(),
        key=lambda item: (
            item["type"],
            item["name"],
            item["floor_names"],
            item["area_name"],
            item["controller"],
        ),
    )
    return LiveInventoryResult(
        devices=devices,
        controller_statuses=statuses,
        complete=bool(configs) and all(
            item["status"] == "complete" for item in statuses
        ),
        captured_at=datetime.now(timezone.utc),
    )


def _scan_configured_controllers(
    configs: list[ControllerConfig],
    cancel_event: threading.Event,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    all_devices: list[dict[str, Any]] = []
    statuses: list[dict[str, Any]] = []

    def scan_controller(config: ControllerConfig):
        if cancel_event.is_set():
            return [], {
                "controller": config.label,
                "status": "cancelled",
                "devices_checked": 0,
                "retries": 0,
                "error": "scan cancelled before controller query",
            }
        try:
            devices, status = _scan_controller(config, cancel_event)
        except Exception as error:
            logger.warning(
                "Live serial controller scan failed processor_id=%s error_type=%s",
                config.id,
                type(error).__name__,
            )
            devices = []
            status = {
                "controller": config.label,
                "status": "unavailable",
                "devices_checked": 0,
                "retries": MAX_CONTROLLER_ATTEMPTS,
                "error": "controller scan failed",
            }
        return devices, status

    if configs:
        with ThreadPoolExecutor(
            max_workers=min(MAX_CONCURRENT_CONTROLLER_SCANS, len(configs)),
            thread_name_prefix="serial-controller-scan",
        ) as executor:
            for devices, status in executor.map(scan_controller, configs):
                all_devices.extend(devices)
                statuses.append(status)
    return all_devices, statuses


def _serial_storage_candidates(serial: str) -> list[str]:
    canonical = canonical_serial(serial)
    if not canonical or not re.fullmatch(r"[0-9A-F]+", canonical):
        return [serial.strip()]

    max_prefixes = max(0, 64 - len(canonical))
    values = {
        "0" * prefix_length + canonical
        for prefix_length in range(max_prefixes + 1)
    }
    values.update(f"0X{value}" for value in tuple(values))
    return sorted(values)


def _with_last_recorded_matches(
    db: Session,
    serial: str,
    floor_ids: list[int],
    result: SerialLookupResult,
) -> SerialLookupResult:
    if result.matches or not floor_ids:
        return result

    candidates = _serial_storage_candidates(serial)
    stored_serial = func.trim(SensorAndModule.serial_number)
    if canonical_serial(serial) and re.fullmatch(r"[0-9A-F]+", canonical_serial(serial)):
        stored_serial = func.upper(stored_serial)
        candidates = [candidate.upper() for candidate in candidates]

    rows = (
        db.query(
            SensorAndModule.id,
            SensorAndModule.system_key,
            SensorAndModule.device_code,
            SensorAndModule.serial_number,
            SensorAndModule.device_name,
            SensorAndModule.device_model,
            SensorAndModule.device_type,
            SensorAndModule.availability,
            SensorAndModule.reported_time,
            Area.name,
            Floor.name,
            Processor.system,
            Processor.id,
        )
        .join(Area, SensorAndModule.area_id == Area.id)
        .join(Floor, Area.floor_id == Floor.id)
        .outerjoin(Processor, SensorAndModule.processor_id == Processor.id)
        .filter(
            Floor.id.in_(floor_ids),
            SensorAndModule.serial_number.isnot(None),
            stored_serial.in_(candidates),
        )
        .order_by(SensorAndModule.id)
        .all()
    )

    by_identity: dict[tuple[Any, ...], dict[str, Any]] = {}
    for (
        row_id,
        system_key,
        device_code,
        stored_value,
        name,
        model,
        device_type,
        availability,
        reported_time,
        area_name,
        floor_name,
        controller_name,
        controller_id,
    ) in rows:
        if canonical_serial(stored_value) != canonical_serial(serial):
            continue
        if system_key and device_code is not None:
            identity = ("system", system_key, device_code)
        else:
            identity = ("record", row_id)
        category = (
            DEVICE_TYPE_MAPPING.get(classify_device_type(model), "Other")
            if isinstance(model, str) and model
            else (device_type or "not available")
        )
        observed_at = (
            reported_time.isoformat()
            if hasattr(reported_time, "isoformat")
            else "not available"
        )
        by_identity.setdefault(
            identity,
            {
                "source": "Last recorded authorized device data",
                "controller": (
                    controller_name
                    or (f"Processor {controller_id}" if controller_id else "not available")
                ),
                "serial": str(stored_value),
                "name": name or "not available",
                "type": category,
                "model": model or "not available",
                "floor_names": [floor_name or "not available"],
                "area_name": area_name or "not available",
                "status": availability or "unknown",
                "last_observation": observed_at,
            },
        )

    if not by_identity:
        unmapped_rows = (
            db.query(SensorAndModule.serial_number)
            .outerjoin(Area, SensorAndModule.area_id == Area.id)
            .filter(
                SensorAndModule.serial_number.isnot(None),
                stored_serial.in_(candidates),
                Area.floor_id.is_(None),
            )
            .all()
        )
        has_unmapped = any(
            canonical_serial(value) == canonical_serial(serial)
            for (value,) in unmapped_rows
        )
        if has_unmapped and not result.unmapped_match:
            return SerialLookupResult(
                matches=[],
                has_more=result.has_more,
                controller_statuses=result.controller_statuses,
                complete=result.complete,
                unmapped_match=True,
            )
        return result

    fallback_matches = list(by_identity.values())
    fallback_matches.sort(
        key=lambda item: (
            item["type"],
            item["name"],
            item["floor_names"],
            item["area_name"],
            item["controller"],
        )
    )
    return SerialLookupResult(
        matches=fallback_matches,
        has_more=result.has_more,
        controller_statuses=result.controller_statuses,
        complete=result.complete,
        unmapped_match=result.unmapped_match,
        fallback_used=True,
    )
