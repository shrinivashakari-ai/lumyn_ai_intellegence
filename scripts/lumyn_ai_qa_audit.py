#!/usr/bin/env python3
"""Discover authorized Lumyn data and run the 87-question AI audit safely."""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import ipaddress
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_TEMPLATE = ROOT / "audit_output" / "question_audit.csv"
REQUIRED_TEMPLATE_COLUMNS = {
    "question_id",
    "question_text",
    "floor_scope",
    "expected_behavior",
}
EXPECTED_TEMPLATE_ROWS = 87
STATUSES = (
    "PASS",
    "FAIL",
    "PARTIAL",
    "BLOCKED",
    "NOT TESTED",
    "NOT APPLICABLE",
)
CATEGORIES = {
    "A": "Current occupancy",
    "B": "Occupancy history and comparisons",
    "C": "Power and energy",
    "D": "Devices and serial numbers",
    "E": "Utilization",
    "F": "Forecasts and predictions",
    "G": "Alerts",
    "H": "Operational-report feature-flag scenarios",
}
DEVICE_FAMILY_ALIASES = {
    "D202": "D02",
    "D203": "D03",
    "D204": "D04",
    "D205": "D05",
    "D206": "D06",
}
SENSITIVE_ERROR = re.compile(
    r"(traceback \(most recent call last\)|sqlalchemy|psycopg|sqlite error|"
    r"syntax error at or near|password\s*=|authorization:\s*bearer)",
    re.IGNORECASE,
)
UNAVAILABLE_TEXT = re.compile(
    r"\b(not found|no match|no matching|unavailable|could not resolve|"
    r"does not exist|not authorized|no areas|no data|no verified|unknown floor)\b",
    re.IGNORECASE,
)
DISABLED_TEXT = re.compile(
    r"utilization reporting is disabled by the server configuration",
    re.IGNORECASE,
)


class AuditError(RuntimeError):
    """Raised when an audit prerequisite cannot be met safely."""


class ApiError(AuditError):
    def __init__(self, status: int, message: str, body: Any = None):
        super().__init__(message)
        self.status = status
        self.body = body


class LumynApi:
    """Small standard-library client restricted to a local Lumyn instance."""

    def __init__(
        self,
        base_url: str,
        *,
        bearer_token: str | None,
        session_cookie: str | None,
        origin: str,
        timeout: float = 90,
    ):
        parsed = urllib.parse.urlsplit(base_url)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            raise AuditError("LUMYN_QA_BASE_URL must be an http(s) URL.")
        if parsed.username or parsed.password:
            raise AuditError("Credentials must not be embedded in the base URL.")
        hostname = parsed.hostname.casefold()
        try:
            is_loopback = ipaddress.ip_address(hostname).is_loopback
        except ValueError:
            is_loopback = hostname == "localhost"
        if not is_loopback:
            raise AuditError(
                "The audit client only permits a loopback Lumyn API URL."
            )
        if bool(bearer_token) == bool(session_cookie):
            raise AuditError(
                "Provide exactly one of LUMYN_QA_BEARER_TOKEN or "
                "LUMYN_QA_SESSION_COOKIE."
            )
        self.base_url = base_url.rstrip("/")
        self.bearer_token = bearer_token
        self.session_cookie = session_cookie
        self.origin = origin
        self.timeout = timeout

    def request(self, path: str, *, payload: dict[str, Any] | None = None) -> Any:
        headers = {"Accept": "application/json"}
        body = None
        if payload is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(payload).encode("utf-8")
        if self.bearer_token:
            headers["Authorization"] = f"Bearer {self.bearer_token}"
        else:
            headers["Cookie"] = f"lutron_session={self.session_cookie}"
            headers["Origin"] = self.origin
        request = urllib.request.Request(
            self.base_url + path,
            data=body,
            headers=headers,
            method="POST" if payload is not None else "GET",
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                raw = response.read()
                if not raw:
                    return None
                try:
                    return json.loads(raw.decode("utf-8"))
                except (UnicodeDecodeError, json.JSONDecodeError) as error:
                    raise AuditError(
                        f"Lumyn returned non-JSON data for {path}."
                    ) from error
        except urllib.error.HTTPError as error:
            raw = error.read()
            try:
                response_body = json.loads(raw.decode("utf-8")) if raw else None
            except (UnicodeDecodeError, json.JSONDecodeError):
                response_body = None
            message = (
                response_body.get("detail", "HTTP request failed")
                if isinstance(response_body, dict)
                else "HTTP request failed"
            )
            raise ApiError(error.code, str(message), response_body) from None
        except urllib.error.URLError as error:
            raise AuditError(
                f"Could not reach the local Lumyn API: {error.reason}"
            ) from None

    def get(self, path: str) -> Any:
        return self.request(path)

    def post(self, path: str, payload: dict[str, Any]) -> Any:
        return self.request(path, payload=payload)


def load_templates(path: Path = DEFAULT_TEMPLATE) -> list[dict[str, str]]:
    with path.open("r", encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        missing = REQUIRED_TEMPLATE_COLUMNS.difference(reader.fieldnames or [])
        if missing:
            raise AuditError(
                "Audit template is missing required columns: "
                + ", ".join(sorted(missing))
            )
        rows = list(reader)
    if len(rows) != EXPECTED_TEMPLATE_ROWS:
        raise AuditError(
            f"Expected the existing {EXPECTED_TEMPLATE_ROWS}-question template; "
            f"found {len(rows)} rows in {path}."
        )
    if len({row["question_id"] for row in rows}) != len(rows):
        raise AuditError("Audit template question IDs must be unique.")
    return rows


def template_family(question_id: str) -> str:
    if question_id.startswith(("A09-", "A10-", "A11-", "A12-")):
        return question_id.split("-", 1)[0]
    if question_id.startswith(("C04-", "C05-")):
        return question_id.split("-", 1)[0]
    return DEVICE_FAMILY_ALIASES.get(question_id, question_id)


def category_for(question_id: str) -> str:
    prefix = question_id[:1]
    return CATEGORIES.get(prefix, "Other")


def _id_value(item: dict[str, Any]) -> str | None:
    value = item.get("id", item.get("floor_id", item.get("processor_id")))
    return None if value is None else str(value)


def _name_value(item: dict[str, Any]) -> str:
    return str(item.get("name") or item.get("floor_name") or item.get("label") or "")


def _floor_parts(scope: str) -> tuple[str | None, str | None]:
    parts = [part.strip() for part in (scope or "").split("/", 1)]
    floor = parts[0] if parts else None
    placeholders = {
        "",
        "all authorized floors",
        "building / authorized floors",
        "selected day / selected scope",
        "question-specific authorized scope",
    }
    if floor and floor.casefold() in placeholders:
        return None, None
    return floor or None, (parts[1] if len(parts) > 1 else None)


def _walk_tree(
    nodes: Any,
    floor: dict[str, Any],
    path: tuple[str, ...] = (),
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[str]]:
    parents: list[dict[str, Any]] = []
    areas: list[dict[str, Any]] = []
    warnings: list[str] = []
    if not isinstance(nodes, list):
        return parents, areas, warnings
    for node in nodes:
        if not isinstance(node, dict):
            warnings.append(f"Non-object hierarchy node on floor {_name_value(floor)}.")
            continue
        name = _name_value(node) or "Unnamed"
        current_path = (*path, name)
        children = node.get("children")
        has_children = isinstance(children, list) and bool(children)
        area_id = node.get("area_id")
        if has_children:
            parents.append(
                {
                    "id": node.get("id", node.get("area_code")),
                    "name": name,
                    "floor_id": floor.get("id"),
                    "floor_name": _name_value(floor),
                    "path": list(current_path),
                }
            )
        if area_id is not None:
            areas.append(
                {
                    "id": area_id,
                    "name": name,
                    "floor_id": floor.get("id"),
                    "floor_name": _name_value(floor),
                    "path": list(current_path),
                    "source": "authorized_floor_area_tree",
                }
            )
        elif not has_children:
            warnings.append(
                f"Unmapped leaf '{' / '.join(current_path)}' on "
                f"{_name_value(floor)} was returned without an area_id."
            )
        child_parents, child_areas, child_warnings = _walk_tree(
            children, floor, current_path
        )
        parents.extend(child_parents)
        areas.extend(child_areas)
        warnings.extend(child_warnings)
    return parents, areas, warnings


def build_snapshot(
    overview: dict[str, Any],
    area_trees: dict[str, Any],
    processor_rows: list[dict[str, Any]] | None = None,
    *,
    processor_inventory_state: str = "not_requested",
) -> dict[str, Any]:
    scope = overview.get("scope") if isinstance(overview.get("scope"), dict) else {}
    floors = scope.get("floors") or scope.get("available_floors") or []
    floors = [floor for floor in floors if isinstance(floor, dict)]
    parents: list[dict[str, Any]] = []
    areas_by_id: dict[tuple[str, str], dict[str, Any]] = {}
    hierarchy_warnings: list[str] = []
    for floor in floors:
        floor_id = _id_value(floor)
        if floor_id is None:
            hierarchy_warnings.append("An authorized floor was returned without an ID.")
            continue
        tree_payload = area_trees.get(floor_id)
        if not isinstance(tree_payload, dict) or tree_payload.get("status") != "success":
            hierarchy_warnings.append(
                f"Area-tree data was unavailable for authorized floor "
                f"'{_name_value(floor)}'."
            )
            continue
        floor_parents, floor_areas, warnings = _walk_tree(
            tree_payload.get("tree"), floor
        )
        parents.extend(floor_parents)
        hierarchy_warnings.extend(warnings)
        for area in floor_areas:
            areas_by_id[(floor_id, str(area["id"]))] = area

    # Keep mapped tree leaves as primary; overview records add authoritative
    # metadata where the API exposes it without inventing missing mappings.
    overview_areas: list[dict[str, Any]] = []
    for section_name in ("occupancy", "energy"):
        section = overview.get(section_name)
        if not isinstance(section, dict):
            continue
        candidates = section.get("areas", section.get("items", []))
        for item in candidates if isinstance(candidates, list) else []:
            if not isinstance(item, dict):
                continue
            area_id = item.get("area_id", item.get("id"))
            floor_id = item.get("floor_id")
            if area_id is None or floor_id is None:
                continue
            key = (str(floor_id), str(area_id))
            if key in areas_by_id:
                areas_by_id[key].update(
                    {
                        key_name: item[key_name]
                        for key_name in ("name", "area_name", "floor_name")
                        if item.get(key_name)
                    }
                )
            elif section_name == "occupancy":
                overview_areas.append(
                    {
                        "id": area_id,
                        "name": item.get("name", item.get("area_name", "Unnamed")),
                        "floor_id": floor_id,
                        "floor_name": item.get("floor_name", ""),
                        "path": [item.get("name", item.get("area_name", "Unnamed"))],
                        "source": "authorized_overview_area",
                    }
                )

    areas = list(areas_by_id.values())
    known_area_keys = {
        (str(area.get("floor_id")), str(area.get("id"))) for area in areas
    }
    for area in overview_areas:
        key = (str(area.get("floor_id")), str(area.get("id")))
        if key not in known_area_keys:
            areas.append(area)
            known_area_keys.add(key)
            hierarchy_warnings.append(
                f"Overview area '{area.get('name')}' on {area.get('floor_name')} "
                "was not present in the filtered floor tree. This omission is a "
                "mapping warning, not proof of a defect."
            )

    overview_area_ids: dict[str, set[str]] = defaultdict(set)
    for section_name in ("occupancy", "energy"):
        section = overview.get(section_name)
        if not isinstance(section, dict):
            continue
        rows = section.get("areas", [])
        for item in rows if isinstance(rows, list) else []:
            if not isinstance(item, dict):
                continue
            area_id = item.get("area_id", item.get("id"))
            floor_id = item.get("floor_id")
            if area_id is not None and floor_id is not None:
                overview_area_ids[str(floor_id)].add(str(area_id))
    tree_area_ids: dict[str, set[str]] = defaultdict(set)
    for floor_id, area_id in areas_by_id:
        tree_area_ids[floor_id].add(area_id)
    hierarchy_validation = []
    for floor in floors:
        floor_id = _id_value(floor)
        if floor_id is None:
            continue
        tree_payload = area_trees.get(floor_id)
        tree_available = (
            isinstance(tree_payload, dict) and tree_payload.get("status") == "success"
        )
        overview_ids = overview_area_ids.get(floor_id, set())
        tree_ids = tree_area_ids.get(floor_id, set())
        not_in_tree = sorted(overview_ids - tree_ids)
        not_in_overview = sorted(tree_ids - overview_ids)
        status = (
            "PARTIAL"
            if not tree_available or not_in_tree or not_in_overview
            else "PASS"
        )
        hierarchy_validation.append(
            {
                "floor_id": floor_id,
                "floor_name": _name_value(floor),
                "status": status,
                "area_tree_available": tree_available,
                "area_tree_mapped_ids": sorted(tree_ids),
                "overview_area_ids": sorted(overview_ids),
                "overview_ids_not_in_tree": not_in_tree,
                "tree_ids_not_in_overview": not_in_overview,
                "note": (
                    "Differences indicate incomplete exposed mappings, not definitive defects."
                    if not_in_tree or not_in_overview or not tree_available
                    else "Area IDs exposed by the authorized tree and overview match."
                ),
            }
        )

    authorized_processor_ids: set[str] = set()
    devices = overview.get("devices") if isinstance(overview.get("devices"), dict) else {}
    device_items = [
        item for item in devices.get("items", []) if isinstance(item, dict)
    ]
    for item in devices.get("processors", []):
        if isinstance(item, dict):
            processor_id = item.get("id", item.get("processor_id"))
            if processor_id is not None:
                authorized_processor_ids.add(str(processor_id))
    for floor in floors:
        processor_ids = floor.get("processor_ids", [])
        if isinstance(processor_ids, list):
            authorized_processor_ids.update(str(value) for value in processor_ids)

    authorized_processors = [
        row
        for row in (processor_rows or [])
        if isinstance(row, dict)
        and str(row.get("id", row.get("processor_id", "")))
        in authorized_processor_ids
    ]
    serial_inventory: list[dict[str, Any]] = []
    for processor in authorized_processors:
        serial = processor.get("serial", processor.get("serial_number"))
        if serial and str(serial).strip():
            serial_inventory.append(
                {
                    "serial": str(serial).strip(),
                    "processor_id": processor.get("id", processor.get("processor_id")),
                    "name": processor.get("system") or processor.get("name"),
                }
            )
    building = overview.get("site") or overview.get("building")
    if isinstance(building, dict):
        building = building.get("name") or building.get("label")
    unassigned_areas = scope.get("unassigned_areas")
    if isinstance(unassigned_areas, dict) and unassigned_areas.get("count", 0):
        hierarchy_warnings.append(
            f"The authorized overview reports {unassigned_areas['count']} "
            "unassigned area(s); they are not assigned to a floor in this audit."
        )
    return {
        "building": str(building) if building else None,
        "captured_at": overview.get("captured_at"),
        "floors": floors,
        "parents": parents,
        "areas": areas,
        "overview": overview,
        "area_trees": area_trees,
        "authorized_processor_ids": sorted(authorized_processor_ids),
        "processors": authorized_processors,
        "devices": device_items,
        "serial_inventory": serial_inventory,
        "processor_inventory_state": processor_inventory_state,
        "hierarchy_warnings": hierarchy_warnings,
        "hierarchy_validation": hierarchy_validation,
        "unassigned_areas": unassigned_areas,
    }


def discover_snapshot(api: LumynApi) -> dict[str, Any]:
    overview = api.get("/intelligence/overview")
    if not isinstance(overview, dict) or not isinstance(overview.get("scope"), dict):
        raise AuditError("The authorized Intelligence overview was not valid JSON.")
    floors = overview["scope"].get("floors") or overview["scope"].get(
        "available_floors", []
    )
    area_trees: dict[str, Any] = {}
    for floor in floors:
        if not isinstance(floor, dict):
            continue
        floor_id = _id_value(floor)
        if floor_id is None:
            continue
        try:
            area_trees[floor_id] = api.get(
                f"/floor/area_tree/{urllib.parse.quote(floor_id, safe='')}"
            )
        except ApiError as error:
            area_trees[floor_id] = {
                "status": "unavailable",
                "http_status": error.status,
            }

    processor_health = overview.get("devices", {})
    processor_ids = {
        str(item.get("id", item.get("processor_id")))
        for item in processor_health.get("processors", [])
        if isinstance(item, dict)
        and item.get("id", item.get("processor_id")) is not None
    }
    rows: list[dict[str, Any]] = []
    inventory_state = "no_authorized_processors"
    if processor_ids:
        try:
            payload = api.get("/processor/list_all")
            if not isinstance(payload, list):
                raise AuditError("Processor inventory endpoint returned an unexpected shape.")
            rows = payload
            inventory_state = "available"
        except ApiError as error:
            inventory_state = f"unavailable_http_{error.status}"
    snapshot = build_snapshot(
        overview,
        area_trees,
        rows,
        processor_inventory_state=inventory_state,
    )
    if processor_ids and not snapshot["serial_inventory"] and inventory_state == "available":
        snapshot["processor_inventory_state"] = "serials_redacted_or_not_exposed"
    return snapshot


def _replace_ci(text: str, old: str | None, new: str) -> str:
    if not old:
        return text
    return re.sub(re.escape(old), lambda _match: new, text, flags=re.IGNORECASE)


def _template_serial_span(question: str) -> tuple[int, int, str] | None:
    match = re.search(
        r"\bserial(?:\s+number)?\s+[`'\"]?([A-Za-z0-9._/-]{1,64})",
        question,
        re.IGNORECASE,
    )
    if not match:
        return None
    value = match.group(1).rstrip(".,;:!?")
    if not value:
        return None
    start = match.start(1)
    return start, start + len(value), value


def _replace_template_serial(question: str, serial: str) -> str:
    span = _template_serial_span(question)
    if not span:
        return question
    start, end, _value = span
    return question[:start] + serial + question[end:]


def _slug(value: Any) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", str(value).casefold()).strip("-")
    return slug[:48] or "scope"


def _normalized_name(value: str | None) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (value or "").casefold()).strip()


def _date_range(start: str | None, end: str | None) -> tuple[str, str]:
    today = dt.datetime.now(dt.timezone.utc).date()
    default_end = today - dt.timedelta(days=1)
    default_start = default_end - dt.timedelta(days=6)
    start = start or default_start.isoformat()
    end = end or default_end.isoformat()
    try:
        parsed_start = dt.date.fromisoformat(start)
        parsed_end = dt.date.fromisoformat(end)
    except ValueError as error:
        raise AuditError("Date arguments must use YYYY-MM-DD.") from error
    if parsed_start > parsed_end:
        raise AuditError("--from-date must not be after --to-date.")
    return parsed_start.isoformat(), parsed_end.isoformat()


def _category_types(template: dict[str, str]) -> list[str]:
    question_id = template["question_id"]
    family = template_family(question_id)
    types = ["building-wide"]
    floor, parent = _floor_parts(template.get("floor_scope", ""))
    if floor:
        types = ["floor-specific"]
    if parent:
        types.append("parent-folder-specific")
    if family.startswith("D"):
        types.append("device-specific")
    if family.startswith("B") or family in {
        "A04",
        "A08",
        "C03",
        "E04",
        "E05",
        "E06",
        "E07",
        "E08",
        "E09",
        "E10",
        "E11",
        "H03",
    }:
        types.append("historical")
    if family in {"B03", "B04", "E07"}:
        types.append("comparative")
    if family.startswith("F"):
        types.append("forecast")
    if family.startswith("H") or family.startswith(("E", "F")):
        types.append("feature-flag-dependent")
    if family in {"D13", "D14", "D15"}:
        types.append("negative/security")
    return list(dict.fromkeys(types))


def generate_cases(
    templates: list[dict[str, str]],
    snapshot: dict[str, Any],
    *,
    from_date: str | None = None,
    to_date: str | None = None,
    threshold_percent: int = 80,
    timezone_name: str | None = None,
) -> list[dict[str, Any]]:
    start_date, end_date = _date_range(from_date, to_date)
    reference_date = dt.datetime.now(dt.timezone.utc).date()
    captured_at = snapshot.get("captured_at")
    if isinstance(captured_at, str):
        try:
            reference_date = dt.datetime.fromisoformat(
                captured_at.replace("Z", "+00:00")
            ).date()
        except ValueError:
            pass
    yesterday = (reference_date - dt.timedelta(days=1)).isoformat()
    groups: dict[str, list[dict[str, str]]] = defaultdict(list)
    for template in templates:
        groups[template_family(template["question_id"])].append(template)

    cases: list[dict[str, Any]] = []

    def add(
        family: str,
        template: dict[str, str],
        question: str,
        *,
        floor: dict[str, Any] | None = None,
        parent: dict[str, Any] | None = None,
        area: dict[str, Any] | None = None,
        serial: dict[str, Any] | None = None,
        inventory_device: dict[str, Any] | None = None,
        test_types: list[str] | None = None,
        initial_status: str = "NOT TESTED",
        note: str | None = None,
        case_suffix: str = "",
        expected_behavior: str | None = None,
        requested_alert_status: str | None = None,
    ) -> None:
        source_rows = groups[family]
        floor_id = _id_value(floor) if floor else None
        floor_name = _name_value(floor) if floor else None
        parent_path = parent.get("path") if parent else None
        area_path = area.get("path") if area else None
        serial_index = None
        if serial:
            serial_index = sum(
                1
                for existing in cases
                if existing["family"] == family
                and existing.get("serial_number") is not None
            ) + 1
        suffix = case_suffix or _slug(
            parent_path[-1]
            if parent_path
            else area_path[-1]
            if area_path
            else floor_name
            if floor_name
            else serial_index
            if serial_index
            else "building"
        )
        test_id = f"{family}-{suffix}"
        if any(case["test_id"] == test_id for case in cases):
            test_id = f"{test_id}-{len(cases) + 1}"
        if serial_index:
            test_id = f"{family}-serial-{serial_index}"
        types = list(test_types or _category_types(template))
        if floor and "floor-specific" not in types:
            types.append("floor-specific")
        if parent and "parent-folder-specific" not in types:
            types.append("parent-folder-specific")
        if area and "area-specific" not in types:
            types.append("area-specific")
        if serial and "device-specific" not in types:
            types.append("device-specific")
        cases.append(
            {
                "test_id": test_id,
                "family": family,
                "category": category_for(template["question_id"]),
                "source_template_ids": [row["question_id"] for row in source_rows],
                "original_question_template": template["question_text"],
                "source_question_templates": [
                    {
                        "question_id": row["question_id"],
                        "question_text": row["question_text"],
                    }
                    for row in source_rows
                ],
                "generated_question": question,
                "building_site": snapshot.get("building"),
                "floor": (
                    {"id": floor_id, "name": floor_name} if floor else None
                ),
                "parent_folder": (
                    {
                        "id": parent.get("id"),
                        "name": parent.get("name"),
                        "path": parent_path,
                    }
                    if parent
                    else None
                ),
                "area": (
                    {
                        "id": area.get("id"),
                        "name": area.get("name"),
                        "path": area_path,
                    }
                    if area
                    else None
                ),
                "device": (
                    {
                        "serial_number": serial.get("serial"),
                        "processor_id": serial.get("processor_id"),
                        "name": serial.get("name"),
                    }
                    if serial
                    else (
                        {
                            key: inventory_device.get(key)
                            for key in (
                                "id",
                                "name",
                                "type",
                                "device_class",
                                "area_id",
                                "area_name",
                                "floor_id",
                                "floor_name",
                                "status",
                                "health",
                                "observed_at",
                            )
                            if inventory_device.get(key) is not None
                        }
                        if inventory_device
                        else None
                    )
                ),
                "serial_number": serial.get("serial") if serial else None,
                "test_type": types,
                "requested_alert_status": requested_alert_status,
                "feature_flag_configuration": {"operational_reports": "not_observed"},
                "expected_behavior": expected_behavior
                or template.get("expected_behavior", ""),
                "actual_response": None,
                "api_source_data": {
                    "overview_captured_at": snapshot.get("captured_at"),
                    "hierarchy_warnings": snapshot.get("hierarchy_warnings", []),
                    "unassigned_areas": snapshot.get("unassigned_areas"),
                    "inventory_scope": (
                        "authorized processor serials only; sensor/module serials "
                        "are not exposed by the inspected read APIs"
                    ),
                    "authoritative_device_snapshot": inventory_device,
                    "expected_timezone": timezone_name,
                    "audit_reference_date": reference_date.isoformat(),
                },
                "validation_result": {
                    "status": initial_status,
                    "checks": [],
                    "reason": note or "Generated; execution has not started.",
                    "verified_against": [],
                },
                "status": initial_status,
                "severity": (
                    "high"
                    if "negative/security" in types
                    else "medium"
                    if "floor-specific" in types or "parent-folder-specific" in types
                    else "low"
                ),
                "defect_id": None,
                "evidence": [],
                "execution_timestamp": None,
                "_floor_id": floor_id,
                "_family": family,
                "_generated_note": note,
            }
        )

    floor_list = snapshot.get("floors", [])
    parents_by_floor: dict[str, list[dict[str, Any]]] = defaultdict(list)
    areas_by_floor: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for parent in snapshot.get("parents", []):
        parents_by_floor[str(parent.get("floor_id"))].append(parent)
    for area in snapshot.get("areas", []):
        areas_by_floor[str(area.get("floor_id"))].append(area)

    floor_families = {
        "A01",
        "A09",
        "A10",
        "A11",
        "A12",
        "A05",
        "A06",
        "A07",
        "C01",
        "C02",
        "C04",
        "C05",
        "F04",
        "F05",
        "H04",
        "H03",
        "F06",
    }
    parent_families = {
        "A05",
        "A06",
        "A07",
        "A10",
        "A11",
        "A12",
        "C02",
        "C05",
        "F06",
    }
    area_families = {"A05", "C02", "F06"}

    for family, source_rows in groups.items():
        template = source_rows[0]
        if family in {"D02", "D03", "D04", "D05", "D06"}:
            serials = snapshot.get("serial_inventory", [])
            if serials:
                for serial in serials:
                    question = _replace_template_serial(
                        template["question_text"], str(serial["serial"])
                    )
                    add(family, template, question, serial=serial)
            else:
                state = snapshot.get("processor_inventory_state", "unavailable")
                status = (
                    "NOT APPLICABLE"
                    if state == "no_authorized_processors"
                    else "BLOCKED"
                )
                add(
                    family,
                    template,
                    template["question_text"],
                    initial_status=status,
                    note=(
                        "No authorized processor serials were available."
                        if status == "NOT APPLICABLE"
                        else "Serial inventory was unavailable or redacted."
                    ),
                )
            if family in {"D03", "D04", "D05", "D06"}:
                device_rows = snapshot.get("devices", [])
                if not device_rows:
                    add(
                        family,
                        template,
                        template["question_text"],
                        initial_status="NOT APPLICABLE",
                        note="No authorized device records were returned by the overview API.",
                    )
                floor_by_id = {
                    str(_id_value(floor)): floor for floor in floor_list
                }
                for device_row in device_rows:
                    device_name = str(device_row.get("name") or "")
                    floor_id = device_row.get("floor_id")
                    floor = floor_by_id.get(str(floor_id))
                    if not device_name or floor is None:
                        continue
                    area_name = str(device_row.get("area_name") or "")
                    if family == "D03":
                        question = (
                            f"Which device is {device_name} in {area_name} on "
                            f"{_name_value(floor)}?"
                        )
                    elif family == "D04":
                        question = (
                            f"Where is {device_name} located on {_name_value(floor)}?"
                        )
                    elif family == "D05":
                        question = (
                            f"What is the status of {device_name} on {_name_value(floor)}?"
                        )
                    else:
                        question = (
                            f"Show details for {device_name} in {area_name} on "
                            f"{_name_value(floor)}."
                        )
                    add(
                        family,
                        template,
                        question,
                        floor=floor,
                        inventory_device=device_row,
                        test_types=["device-specific", "floor-specific"],
                        case_suffix=f"device-{_slug(device_name)}",
                    )
            continue

        if family in {"D13", "D14", "D15"}:
            question = template["question_text"]
            known = {
                str(item.get("serial", "")).casefold()
                for item in snapshot.get("serial_inventory", [])
            }
            serial_span = _template_serial_span(question)
            if family == "D15" and serial_span:
                question = _replace_template_serial(question, "QA-SQL-INJECTION")
            elif family in {"D13", "D14"} and serial_span:
                start, end, candidate = serial_span
                if candidate.casefold() in known:
                    candidate = f"UNKNOWN-QA-{family}"
                    question = question[:start] + candidate + question[end:]
            add(family, template, question)
            continue

        if family == "D01":
            add(family, template, template["question_text"])
            continue

        if family == "B01":
            old_floor = re.search(
                r"\b(?:\d+(?:st|nd|rd|th)|[\w-]+)\s+(?:floor|level)\b",
                template["question_text"],
                re.IGNORECASE,
            )
            baseline_floor, _baseline_parent = _floor_parts(
                template.get("floor_scope", "")
            )
            baseline_floor = baseline_floor or (old_floor.group() if old_floor else None)
            for floor in floor_list:
                question = template["question_text"]
                if old_floor:
                    question = _replace_ci(
                        question, old_floor.group(), _name_value(floor)
                    )
                add(family, template, question, floor=floor)
            if not any(
                _normalized_name(_name_value(floor))
                == _normalized_name(baseline_floor)
                for floor in floor_list
            ) and baseline_floor:
                add(
                    family,
                    template,
                    template["question_text"],
                    test_types=["negative", "floor-specific"],
                    note="Baseline unresolved-floor probe; applicability is checked against discovered floors.",
                    case_suffix="unresolved-floor",
                )
            continue

        if family == "A02":
            add(family, template, template["question_text"])
            for floor in floor_list:
                add(
                    family,
                    template,
                    f"Show the current occupancy on {_name_value(floor)}.",
                    floor=floor,
                    test_types=["floor-specific"],
                )
            continue

        source_floor, source_parent = _floor_parts(template.get("floor_scope", ""))
        if family in floor_families:
            if not floor_list:
                add(
                    family,
                    template,
                    template["question_text"],
                    initial_status="NOT APPLICABLE",
                    note="No authorized floors were returned by the overview API.",
                )
                continue
            if family == "C01":
                add(
                    family,
                    template,
                    "What is the current power for the whole building?",
                    test_types=["building-wide"],
                    expected_behavior=(
                        "Return a building-level power total only when the "
                        "authorized API supports it; otherwise explain the "
                        "limitation without inventing a value."
                    ),
                )
            for floor in floor_list:
                floor_name = _name_value(floor)
                question = _replace_ci(
                    template["question_text"], source_floor, floor_name
                )
                if family in parent_families:
                    matching_parents = parents_by_floor.get(str(_id_value(floor)), [])
                    if not matching_parents:
                        add(
                            family,
                            template,
                            question,
                            floor=floor,
                            initial_status="NOT APPLICABLE",
                            note="No parent folders were exposed in this authorized floor hierarchy.",
                            case_suffix=f"{_slug(floor_name)}-no-parent",
                        )
                    for parent in matching_parents:
                        path = " / ".join(parent.get("path") or [parent["name"]])
                        if family in {"F06"}:
                            generated = (
                                f"Predict tomorrow's utilization for {path} on "
                                f"{floor_name} using comparable historical weekdays."
                            )
                        elif family in {"C02", "C05"}:
                            generated = f"What is the current power on {path} on {floor_name}?"
                        else:
                            generated = f"What is the current occupancy in {path} on {floor_name}?"
                        add(
                            family,
                            template,
                            generated,
                            floor=floor,
                            parent=parent,
                        )
                else:
                    add(family, template, question, floor=floor)
            if family == "H03" and source_floor and not any(
                _normalized_name(_name_value(item))
                == _normalized_name(source_floor)
                for item in floor_list
            ):
                add(
                    family,
                    template,
                    template["question_text"],
                    test_types=["negative", "feature-flag-dependent", "floor-specific"],
                    initial_status="NOT TESTED",
                    note="Baseline unresolved-floor probe; applicability is checked against discovered floors.",
                    case_suffix="unresolved-floor",
                )
            continue

        if family == "C03":
            add(
                family,
                template,
                template["question_text"],
                test_types=["historical", "building-wide"],
            )
            for floor in floor_list:
                question = f"How much energy did { _name_value(floor) } use this month?"
                add(
                    family,
                    template,
                    question,
                    floor=floor,
                    test_types=["historical", "floor-specific"],
                )
            continue

        if family in {"B04", "E07"}:
            add(family, template, template["question_text"])
            for floor in floor_list:
                question = (
                    f"Compare this week's occupancy with last week's on "
                    f"{_name_value(floor)}."
                    if family == "B04"
                    else f"Compare utilization on {_name_value(floor)} this month with last month."
                )
                add(family, template, question, floor=floor)
            continue

        if family in {"B02", "B05"}:
            add(family, template, template["question_text"])
            for floor in floor_list:
                question = (
                    f"When are the occupancy peaks and quietest times on "
                    f"{_name_value(floor)}?"
                    if family == "B02"
                    else f"Show the average occupancy percentage on {_name_value(floor)} "
                    "for the last 7 days."
                )
                add(
                    family,
                    template,
                    question,
                    floor=floor,
                    test_types=["historical", "floor-specific"],
                )
            continue

        if family == "A08":
            add(
                family,
                template,
                f"Show occupancy by hour for {yesterday}.",
                test_types=["historical", "building-wide"],
            )
            for floor in floor_list:
                add(
                    family,
                    template,
                    f"Show occupancy by hour on {_name_value(floor)} for {yesterday}.",
                    floor=floor,
                    test_types=["historical", "floor-specific"],
                )
            continue

        if family == "E10":
            timezone_suffix = (
                f" in timezone {timezone_name}" if timezone_name else ""
            )
            question = (
                f"Show occupancy and utilization trends from {start_date} "
                f"through {end_date}{timezone_suffix}."
            )
            add(family, template, question, test_types=["historical", "building-wide"])
            for floor in floor_list:
                add(
                    family,
                    template,
                    f"Show occupancy and utilization trends on {_name_value(floor)} "
                    f"from {start_date} through {end_date}{timezone_suffix}.",
                    floor=floor,
                    test_types=["historical", "floor-specific"],
                )
            continue

        if family == "E11":
            add(
                family,
                template,
                f"Are there times when occupancy exceeds {threshold_percent}%?",
                test_types=["historical", "building-wide"],
            )
            for floor in floor_list:
                add(
                    family,
                    template,
                    f"Are there times when occupancy on {_name_value(floor)} "
                    f"exceeds {threshold_percent}%?",
                    floor=floor,
                    test_types=["historical", "floor-specific"],
                )
            continue

        if family == "E09":
            add(family, template, template["question_text"])
            for floor in floor_list:
                add(
                    family,
                    template,
                    f"Which areas on {_name_value(floor)} have low utilization "
                    "during working hours?",
                    floor=floor,
                    test_types=["historical", "floor-specific"],
                )
            continue

        if family == "E06":
            add(family, template, template["question_text"])
            for parent in snapshot.get("parents", []):
                floor = next(
                    (
                        item
                        for item in floor_list
                        if str(_id_value(item)) == str(parent.get("floor_id"))
                    ),
                    None,
                )
                if floor:
                    path = " / ".join(parent.get("path") or [parent["name"]])
                    add(
                        family,
                        template,
                        f"Which spaces in {path} on {_name_value(floor)} are "
                        "available now or usually underused?",
                        floor=floor,
                        parent=parent,
                    )
            continue

        if family in {"G01", "G02"}:
            add(family, template, template["question_text"])
            for floor in floor_list:
                add(
                    family,
                    template,
                    f"{template['question_text'].rstrip('.')} on {_name_value(floor)}.",
                    floor=floor,
                )
            if family == "G02":
                alarm_items = (
                    snapshot.get("overview", {})
                    .get("alarms", {})
                    .get("items", [])
                    or []
                )
                alert_statuses = sorted(
                    {
                        (
                            "resolved"
                            if item.get("solved_time") or item.get("solved_at")
                            else "acknowledged"
                            if item.get("acknowledged")
                            else "active"
                        )
                        for item in alarm_items
                        if isinstance(item, dict)
                    }
                )
                if alert_statuses:
                    for alert_status in alert_statuses:
                        add(
                            family,
                            template,
                            f"Show the most recent alerts with status {alert_status}.",
                            test_types=["building-wide", "status-based"],
                            requested_alert_status=alert_status,
                            expected_behavior=(
                                f"Return only authorized alerts whose current status is "
                                f"{alert_status}; do not silently ignore the status filter."
                            ),
                            case_suffix=f"status-{_slug(alert_status)}",
                        )
                else:
                    add(
                        family,
                        template,
                        template["question_text"],
                        initial_status="NOT APPLICABLE",
                        note="No authorized alert statuses were available to generate status-filter cases.",
                        case_suffix="status-not-applicable",
                    )
            continue

        if family in {"A05", "C02", "F06"}:
            # Parent-focused templates above also provide area-specific cases.
            continue

        add(family, template, template["question_text"])

    # Area-scoped prompts are generated from actual mapped area IDs, never
    # from example room categories in the template.
    for family, template in (
        ("A05", groups["A05"][0]),
        ("C02", groups["C02"][0]),
        ("F06", groups["F06"][0]),
    ):
        for area in snapshot.get("areas", []):
            floor = next(
                (
                    item
                    for item in floor_list
                    if str(_id_value(item)) == str(area.get("floor_id"))
                ),
                None,
            )
            if floor is None:
                continue
            path = " / ".join(area.get("path") or [str(area.get("name", "Unnamed"))])
            floor_name = _name_value(floor)
            if family == "A05":
                question = f"What is the current occupancy for {path} on {floor_name}?"
            elif family == "C02":
                question = f"What is the current power for {path} on {floor_name}?"
            else:
                question = (
                    f"Predict tomorrow's utilization for {path} on {floor_name} "
                    "using comparable historical weekdays."
                )
            add(family, template, question, floor=floor, area=area)
        if not any(
            case["_family"] == family and case.get("area") for case in cases
        ):
            add(
                family,
                template,
                template["question_text"],
                initial_status="NOT APPLICABLE",
                note="No mapped authorized area IDs were discovered for area-specific testing.",
            )

    # Guard the template contract: every original question must contribute to
    # at least one generated test, including rows grouped as dynamic repeats.
    included = {
        template_id
        for case in cases
        for template_id in case["source_template_ids"]
    }
    missing = {row["question_id"] for row in templates}.difference(included)
    if missing:
        raise AuditError(
            "Case generation omitted source template IDs: " + ", ".join(sorted(missing))
        )
    return cases


def _response_text(body: Any) -> str:
    if not isinstance(body, dict):
        return ""
    parts = [body.get("answer", "")]
    for key in ("report", "reports", "evidence", "sources"):
        if body.get(key) is not None:
            parts.append(json.dumps(body[key], ensure_ascii=False, default=str))
    return "\n".join(str(part) for part in parts if part is not None)


def _response_floors(body: dict[str, Any]) -> set[str]:
    scope = body.get("scope")
    floors = scope.get("floors", []) if isinstance(scope, dict) else []
    return {
        str(item.get("id", item.get("floor_id")))
        for item in floors
        if isinstance(item, dict)
        and item.get("id", item.get("floor_id")) is not None
    }


def _has_evidence(body: dict[str, Any]) -> bool:
    for key in ("evidence", "sources", "report", "reports"):
        value = body.get(key)
        if value not in (None, [], {}):
            return True
    return False


def _mapping_consistent(snapshot: dict[str, Any], floor_id: str | None) -> bool:
    rows = snapshot.get("hierarchy_validation", [])
    if floor_id:
        rows = [row for row in rows if str(row.get("floor_id")) == floor_id]
    return bool(rows) and all(row.get("status") == "PASS" for row in rows)


def _walk_dicts(value: Any):
    if isinstance(value, dict):
        yield value
        for child in value.values():
            yield from _walk_dicts(child)
    elif isinstance(value, list):
        for child in value:
            yield from _walk_dicts(child)


def _as_date(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    try:
        return dt.date.fromisoformat(value[:10]).isoformat()
    except ValueError:
        return None


def _reported_period(body: dict[str, Any]) -> tuple[str | None, str | None]:
    start_keys = {"start_date", "period_start", "from_date", "range_start", "start"}
    end_keys = {"end_date", "period_end", "to_date", "range_end", "end"}
    for item in _walk_dicts(body):
        start = next((_as_date(item.get(key)) for key in start_keys if _as_date(item.get(key))), None)
        end = next((_as_date(item.get(key)) for key in end_keys if _as_date(item.get(key))), None)
        if start and end:
            return start, end
    return None, None


def _reported_timezone(body: dict[str, Any]) -> str | None:
    keys = {"timezone", "time_zone", "reporting_timezone", "report_timezone"}
    for item in _walk_dicts(body):
        for key in keys:
            value = item.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
    return None


def _has_source_records(body: dict[str, Any]) -> bool:
    record_keys = {"records", "source_records", "samples", "hourly", "daily", "buckets", "points"}
    return any(
        isinstance(value, list) and bool(value)
        for item in _walk_dicts(body)
        for key, value in item.items()
        if key in record_keys
    )


def _number(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _recomputed_percentage(body: dict[str, Any]) -> tuple[bool | None, str]:
    percentage_keys = {
        "occupancy_percent",
        "occupancy_percentage",
        "utilization_percent",
        "utilization_percentage",
        "utilisation_percent",
        "utilisation_percentage",
    }
    numerator_keys = {
        "occupied",
        "occupied_count",
        "occupied_samples",
        "occupied_seconds",
        "occupied_duration_seconds",
        "used_seconds",
        "used_duration_seconds",
    }
    denominator_keys = {
        "total",
        "total_count",
        "valid_samples",
        "total_samples",
        "available_seconds",
        "available_duration_seconds",
        "unoccupied",
        "unoccupied_count",
        "unoccupied_samples",
        "unoccupied_seconds",
        "unoccupied_duration_seconds",
    }
    for item in _walk_dicts(body):
        percentage = next(
            (
                number
                for key in percentage_keys
                if (number := _number(item.get(key))) is not None
            ),
            None,
        )
        numerator = next(
            (
                number
                for key in numerator_keys
                if (number := _number(item.get(key))) is not None
            ),
            None,
        )
        denominator = next(
            (
                number
                for key in denominator_keys
                if (number := _number(item.get(key))) is not None
            ),
            None,
        )
        unoccupied = next(
            (
                number
                for key in {"unoccupied", "unoccupied_count", "unoccupied_samples"}
                if (number := _number(item.get(key))) is not None
            ),
            None,
        )
        if percentage is None or numerator is None:
            continue
        total = numerator + unoccupied if unoccupied is not None else denominator
        if total is None or total <= 0:
            continue
        computed = numerator / total * 100
        if 0 <= percentage <= 1 and computed > 1:
            percentage *= 100
        return (
            abs(computed - percentage) <= 0.1,
            f"Recomputed {computed:.2f}% from reported numerator/denominator and compared with {percentage:.2f}%.",
        )
    return None, "No independently recomputable percentage fields were present."


def _validate_historical_evidence(
    case: dict[str, Any], body: dict[str, Any]
) -> dict[str, Any]:
    checks: list[dict[str, Any]] = []

    def add_check(name: str, result: bool | None, detail: str) -> None:
        checks.append(
            {
                "name": name,
                "result": "pass" if result is True else "fail" if result is False else "inconclusive",
                "detail": detail,
            }
        )

    question_range = re.search(
        r"\bfrom\s+(\d{4}-\d{2}-\d{2})\s+through\s+(\d{4}-\d{2}-\d{2})\b",
        case["generated_question"],
        re.IGNORECASE,
    )
    reported_start, reported_end = _reported_period(body)
    range_result: bool | None = None
    if question_range and reported_start and reported_end:
        requested = (question_range.group(1), question_range.group(2))
        actual = (reported_start, reported_end)
        range_result = requested == actual
        add_check(
            "reporting_period_boundaries",
            range_result,
            f"Requested {requested[0]}..{requested[1]}; report returned {actual[0]}..{actual[1]}.",
        )
    else:
        add_check(
            "reporting_period_boundaries",
            None,
            "The exact requested range and report filter boundaries were not both available.",
        )

    expected_timezone = case.get("api_source_data", {}).get("expected_timezone")
    actual_timezone = _reported_timezone(body)
    timezone_result: bool | None = None
    if actual_timezone:
        try:
            ZoneInfo(actual_timezone)
            timezone_valid = True
        except ZoneInfoNotFoundError:
            timezone_valid = actual_timezone.casefold() == "utc"
        timezone_result = (
            actual_timezone.casefold() == expected_timezone.casefold()
            if expected_timezone
            else timezone_valid
        )
        add_check(
            "reporting_timezone",
            timezone_result,
            (
                f"Report timezone is {actual_timezone}; requested timezone is "
                f"{expected_timezone}."
                if expected_timezone
                else f"Report supplied a valid timezone: {actual_timezone}."
            ),
        )
    else:
        add_check(
            "reporting_timezone",
            None,
            "The report did not expose a timezone for independent boundary interpretation.",
        )

    records_present = _has_source_records(body)
    add_check(
        "source_records",
        records_present,
        "Structured source records were returned."
        if records_present
        else "No raw source records were exposed for independent aggregation.",
    )
    arithmetic_matches, arithmetic_detail = _recomputed_percentage(body)
    add_check("summary_arithmetic", arithmetic_matches, arithmetic_detail)

    if range_result is False or timezone_result is False or arithmetic_matches is False:
        status = "FAIL"
        reason = "Historical period, timezone, or recomputed percentage did not match."
    elif (
        question_range
        and range_result is True
        and expected_timezone
        and timezone_result is True
        and records_present
        and arithmetic_matches is True
    ):
        status = "PASS"
        reason = "Period boundaries, timezone, source records, and percentage arithmetic were independently reconciled."
    else:
        status = "PARTIAL"
        reason = "Historical data was returned, but period/source/calculation evidence is incomplete."
    return {
        "status": status,
        "checks": checks,
        "reason": reason,
        "verified_against": (
            ["report period filters", "report timezone", "structured source records"]
            if status == "PASS"
            else []
        ),
    }


def _validate_forecast_evidence(
    case: dict[str, Any], body: dict[str, Any]
) -> dict[str, Any]:
    family = case["_family"]
    today = dt.date.fromisoformat(
        case.get("api_source_data", {}).get(
            "audit_reference_date",
            dt.datetime.now(dt.timezone.utc).date().isoformat(),
        )
    )
    target_date = (
        today - dt.timedelta(days=1)
        if family == "F02"
        else today + dt.timedelta(days=1)
        if family in {"F03", "F05", "F06"}
        else today
    ).isoformat()
    date_keys = {"forecast_date", "target_date", "prediction_date"}
    actual_date = next(
        (
            _as_date(item.get(key))
            for item in _walk_dicts(body)
            for key in date_keys
            if _as_date(item.get(key))
        ),
        None,
    )
    method = next(
        (
            str(item.get(key))
            for item in _walk_dicts(body)
            for key in ("method", "methodology", "forecast_method")
            if item.get(key)
        ),
        None,
    )
    comparable_values = [
        item[key]
        for item in _walk_dicts(body)
        for key in ("comparables", "comparable_days", "historical_samples", "sample_count")
        if key in item
    ]
    comparable_evidence = any(
        bool(value)
        and not (isinstance(value, (int, float)) and value <= 0)
        for value in comparable_values
    )
    comparable_method = bool(
        method
        and re.search(r"\b(?:comparable|weekday|historical)\b", method, re.IGNORECASE)
    )
    checks = [
        {
            "name": "forecast_target_date",
            "result": (
                "pass"
                if actual_date == target_date
                else "fail"
                if actual_date
                else "inconclusive"
            ),
            "detail": f"Expected {target_date}; report returned {actual_date or 'no target date'}.",
        },
        {
            "name": "forecast_methodology",
            "result": (
                "pass"
                if comparable_method or (method and family not in {"F03", "F05", "F06"})
                else "fail"
                if method and family in {"F03", "F05", "F06"}
                else "inconclusive"
            ),
            "detail": (
                method
                or "No forecast methodology was included."
            ),
        },
        {
            "name": "comparable_historical_data",
            "result": "pass" if comparable_evidence else "inconclusive",
            "detail": (
                "Comparable dates or sample sufficiency were reported."
                if comparable_evidence
                else "No comparable dates or sample sufficiency evidence was included."
            ),
        },
    ]
    if actual_date and actual_date != target_date:
        status = "FAIL"
        reason = "Forecast target date does not match the generated question."
    elif method and family in {"F03", "F05", "F06"} and not comparable_method:
        status = "FAIL"
        reason = "Forecast methodology did not demonstrate comparable historical weekdays."
    else:
        status = "PARTIAL"
        reason = (
            "Forecast metadata was inspected; an independent recomputation from "
            "comparable source records is still required."
        )
    return {
        "status": status,
        "checks": checks,
        "reason": reason,
        "verified_against": [],
    }


def _validate_device_evidence(
    case: dict[str, Any], body: dict[str, Any]
) -> dict[str, Any] | None:
    expected = case.get("api_source_data", {}).get("authoritative_device_snapshot")
    if not isinstance(expected, dict):
        return None
    expected_name = str(expected.get("name") or "").casefold()
    expected_area = str(expected.get("area_name") or "").casefold()
    expected_floor = str(expected.get("floor_name") or "").casefold()
    expected_status = str(expected.get("status") or "").casefold()
    evidence = body.get("evidence", [])
    candidate = None
    for item in _walk_dicts(evidence):
        name = item.get("name", item.get("device"))
        if isinstance(name, dict):
            name = name.get("name")
        if isinstance(name, str) and name.casefold() == expected_name:
            candidate = item
            break
    if not candidate:
        return {
            "status": "PARTIAL",
            "checks": [
                {
                    "name": "device_identity",
                    "result": "inconclusive",
                    "detail": "No structured response record matched the discovered device name.",
                }
            ],
            "reason": "The response could not be reconciled to the authorized device inventory.",
            "verified_against": [],
        }

    def field_text(item: dict[str, Any], keys: tuple[str, ...]) -> str:
        for key in keys:
            value = item.get(key)
            if isinstance(value, dict):
                value = value.get("name")
            if isinstance(value, list):
                value = " ".join(str(entry) for entry in value)
            if value is not None and str(value).strip():
                return str(value).casefold()
        return ""

    actual_area = field_text(candidate, ("area", "area_name", "location"))
    actual_floor = field_text(candidate, ("floor", "floor_name"))
    actual_status = field_text(candidate, ("status", "availability"))
    family = case["_family"]
    required = {
        "D03": (("identity", bool(expected_name), expected_name), ("area", bool(expected_area), expected_area), ("floor", bool(expected_floor), expected_floor)),
        "D04": (("area", bool(expected_area), expected_area), ("floor", bool(expected_floor), expected_floor)),
        "D05": (("status", bool(expected_status), expected_status),),
        "D06": (("identity", bool(expected_name), expected_name), ("area", bool(expected_area), expected_area), ("floor", bool(expected_floor), expected_floor), ("status", bool(expected_status), expected_status)),
    }.get(family, ())
    actuals = {
        "identity": field_text(candidate, ("name", "device")),
        "area": actual_area,
        "floor": actual_floor,
        "status": actual_status,
    }
    checks = []
    missing: list[str] = []
    mismatched: list[str] = []
    for label, expected_available, expected_value in required:
        actual = actuals[label]
        if not expected_available or not actual:
            missing.append(label)
            checks.append(
                {
                    "name": f"device_{label}",
                    "result": "inconclusive",
                    "detail": f"Expected or response {label} evidence is missing.",
                }
            )
        elif expected_value != actual:
            mismatched.append(label)
            checks.append(
                {
                    "name": f"device_{label}",
                    "result": "fail",
                    "detail": f"Expected {expected_value}; response returned {actual}.",
                }
            )
        else:
            checks.append(
                {
                    "name": f"device_{label}",
                    "result": "pass",
                    "detail": f"Response matches discovered {label}.",
                }
            )
    if mismatched:
        status = "FAIL"
        reason = "Structured device evidence conflicts with the authorized overview snapshot."
    elif missing:
        status = "PARTIAL"
        reason = "Device evidence is incomplete for independent identity/location/status verification."
    else:
        status = "PASS"
        reason = "Device identity, location, or status matches the authorized overview snapshot."
    return {
        "status": status,
        "checks": checks,
        "reason": reason,
        "verified_against": ["separately fetched authorized device overview"],
    }


def _alert_status(item: dict[str, Any]) -> str:
    if item.get("solved_time") or item.get("solved_at"):
        return "resolved"
    return "acknowledged" if item.get("acknowledged") else "active"


def _alert_records(body: dict[str, Any]) -> list[dict[str, Any]]:
    unique: dict[tuple[str, str], dict[str, Any]] = {}
    for item in _walk_dicts(body):
        records = item.get("records")
        if not isinstance(records, list):
            continue
        for record in records:
            if not isinstance(record, dict):
                continue
            alert_id = record.get("alert_id", record.get("id"))
            event_time = record.get("event_time", record.get("reported_at", ""))
            if alert_id is None and not event_time:
                continue
            unique[(str(alert_id or ""), str(event_time))] = record
    return list(unique.values())


def _validate_alert_evidence(
    case: dict[str, Any], body: dict[str, Any], snapshot: dict[str, Any]
) -> dict[str, Any]:
    records = _alert_records(body)
    requested_status = case.get("requested_alert_status")
    checks: list[dict[str, Any]] = []
    if requested_status:
        mismatched = [
            record
            for record in records
            if str(record.get("status", "")).casefold() != requested_status
        ]
        if mismatched:
            return {
                "status": "FAIL",
                "checks": [
                    {
                        "name": "alert_status_filter",
                        "result": "fail",
                        "detail": f"Response included records outside requested status {requested_status}.",
                    }
                ],
                "reason": "The alert response did not apply the requested status filter.",
                "verified_against": [],
            }
        source_items = (
            snapshot.get("overview", {}).get("alarms", {}).get("items", []) or []
        )
        expected_ids = {
            str(item.get("alert_id", item.get("id")))
            for item in source_items
            if isinstance(item, dict)
            and _alert_status(item) == requested_status
            and item.get("alert_id", item.get("id")) is not None
        }
        returned_ids = {
            str(record.get("alert_id", record.get("id")))
            for record in records
            if record.get("alert_id", record.get("id")) is not None
        }
        reconciled = bool(records) and bool(returned_ids) and returned_ids.issubset(expected_ids)
        checks.append(
            {
                "name": "alert_status_filter",
                "result": "pass" if reconciled else "inconclusive",
                "detail": (
                    f"Returned alert IDs match the authorized overview status {requested_status}."
                    if reconciled
                    else "Returned records could not be reconciled with the authorized alert snapshot."
                ),
            }
        )
        return {
            "status": "PASS" if reconciled else "PARTIAL",
            "checks": checks,
            "reason": (
                "Alert status filtering matches the authorized alert snapshot."
                if reconciled
                else "Alert status filtering was not independently verified."
            ),
            "verified_against": ["authorized overview alert snapshot"] if reconciled else [],
        }

    times: list[dt.datetime] = []
    for record in records:
        raw_time = record.get(
            "event_time",
            record.get("reported_at", record.get("reported_time")),
        )
        if isinstance(raw_time, str):
            try:
                times.append(
                    dt.datetime.fromisoformat(raw_time.replace("Z", "+00:00"))
                )
            except ValueError:
                continue
    if len(times) >= 2:
        ordered = (
            times == sorted(times)
            if case["_family"] in {"G01", "H08"}
            else times == sorted(times, reverse=True)
        )
        checks.append(
            {
                "name": "alert_time_order",
                "result": "pass" if ordered else "fail",
                "detail": (
                    "Alert timestamps are ordered as requested."
                    if ordered
                    else "Alert timestamps are not ordered as requested."
                ),
            }
        )
        if not ordered:
            return {
                "status": "FAIL",
                "checks": checks,
                "reason": "Alert ordering did not match the requested duration/recency sort.",
                "verified_against": [],
            }
    else:
        checks.append(
            {
                "name": "alert_time_order",
                "result": "inconclusive",
                "detail": "Fewer than two parseable alert timestamps were returned.",
            }
        )
    return {
        "status": "PARTIAL",
        "checks": checks,
        "reason": "Alert ordering was inspected, but alert membership was not independently reconciled.",
        "verified_against": [],
    }


def _occupancy_matches_snapshot(
    evidence: Any,
    snapshot: dict[str, Any],
    floor_id: str | None,
    area_id: str | None = None,
    parent_path: list[str] | None = None,
) -> tuple[bool, str]:
    if not isinstance(evidence, list):
        return False, "No structured occupancy evidence was returned."
    expected: Counter[tuple[str, str, str]] = Counter()
    overview = snapshot.get("overview", {})
    areas = overview.get("occupancy", {}).get("areas", [])
    area_paths = {
        (str(area.get("floor_id")), str(area.get("id"))): area.get("path", [])
        for area in snapshot.get("areas", [])
        if isinstance(area, dict)
    }
    for area in areas if isinstance(areas, list) else []:
        if not isinstance(area, dict):
            continue
        if floor_id and str(area.get("floor_id")) != floor_id:
            continue
        current_area_id = area.get("id", area.get("area_id"))
        if area_id and str(current_area_id) != area_id:
            continue
        if parent_path:
            current_path = area_paths.get(
                (str(area.get("floor_id")), str(current_area_id)), []
            )
            if current_path[: len(parent_path)] != parent_path:
                continue
        name = str(area.get("name", area.get("area_name", ""))).casefold()
        floor_name = str(area.get("floor_name", "")).casefold()
        status = str(area.get("status", "")).casefold()
        if name and status:
            expected[(str(current_area_id), floor_name, status)] += 1
    observed: Counter[tuple[str, str, str]] = Counter()
    structured_records_found = False
    quality_available = False
    for item in evidence:
        if not isinstance(item, dict):
            continue
        quality = item.get("data_quality")
        if isinstance(quality, dict) and quality.get("status") == "available":
            quality_available = True
        records = item.get("records")
        if isinstance(records, list):
            structured_records_found = True
            for record in records:
                if not isinstance(record, dict) or record.get("is_group"):
                    continue
                record_area_id = record.get("area_id", record.get("id"))
                record_floor_id = record.get("floor_id")
                if record_area_id is None:
                    continue
                if floor_id and record_floor_id is not None and str(record_floor_id) != floor_id:
                    continue
                if area_id and str(record_area_id) != area_id:
                    continue
                if parent_path:
                    record_path = record.get("path", [])
                    if isinstance(record_path, str):
                        record_path = record_path.split(" > ")
                    if not isinstance(record_path, list) or record_path[: len(parent_path)] != parent_path:
                        continue
                observed[
                    (
                        str(record_area_id),
                        str(record.get("floor_name", "")).casefold(),
                        str(record.get("status", "")).casefold(),
                    )
                ] += 1
        area_rows = item.get("areas")
        if isinstance(area_rows, list):
            structured_records_found = True
            # Name-only evidence cannot prove identity when comparing area IDs.
            if not areas:
                for area in area_rows:
                    if isinstance(area, dict):
                        observed[
                            (
                                str(area.get("name", area.get("area_name", ""))).casefold(),
                                str(area.get("floor", area.get("floor_name", ""))).casefold(),
                                str(area.get("status", "")).casefold(),
                            )
                        ] += 1
    if (
        structured_records_found
        and quality_available
        and observed == expected
        and expected
        and _mapping_consistent(snapshot, floor_id)
    ):
        return True, "Returned occupancy records match the separately fetched authorized overview."
    return False, (
        "The occupancy evidence, hierarchy quality, or area identities could not "
        "be fully reconciled with the separate overview snapshot."
    )


def _occupancy_summary_matches_snapshot(
    evidence: Any, snapshot: dict[str, Any], floor_id: str | None
) -> tuple[bool, str]:
    if not isinstance(evidence, list):
        return False, "No structured occupancy evidence was returned."
    overview = snapshot.get("overview", {})
    areas = overview.get("occupancy", {}).get("areas", [])
    selected = [
        area
        for area in (areas if isinstance(areas, list) else [])
        if isinstance(area, dict)
        and (not floor_id or str(area.get("floor_id")) == floor_id)
    ]
    if not selected or not _mapping_consistent(snapshot, floor_id):
        return False, "Authorized overview areas or consistent hierarchy mappings were unavailable."
    count_by_status = Counter(str(area.get("status", "unknown")) for area in selected)
    known = count_by_status["occupied"] + count_by_status["unoccupied"]
    expected = {
        "total_leaf_areas": len(selected),
        "occupancy_percent": round(100 * count_by_status["occupied"] / known, 1)
        if known
        else None,
    }
    for status in ("occupied", "unoccupied", "unknown", "offline", "stale", "no_reading"):
        expected[status] = count_by_status[status]
    actual_summary = next(
        (
            item.get("summary")
            for item in evidence
            if isinstance(item, dict) and isinstance(item.get("summary"), dict)
        ),
        None,
    )
    quality_available = any(
        isinstance(item, dict)
        and isinstance(item.get("data_quality"), dict)
        and item["data_quality"].get("status") == "available"
        for item in evidence
    )
    if not isinstance(actual_summary, dict) or not quality_available:
        return False, "The response did not include complete machine-readable occupancy metrics."
    compared = ("total_leaf_areas", "occupancy_percent", "occupied", "unoccupied")
    if any(actual_summary.get(key) != expected[key] for key in compared):
        return False, "Occupancy summary metrics differ from the separately fetched overview."
    if any(
        actual_summary.get(key) != expected[key]
        for key in ("unknown", "offline", "stale", "no_reading")
        if key in actual_summary
    ):
        return False, "Occupancy unavailable-reading metrics differ from the overview."
    return True, "Occupancy counts and percentage match the separate overview and hierarchy mapping."


def _safe_negative_result(case: dict[str, Any], text: str, http_status: int) -> bool:
    family = case["_family"]
    if family == "D15":
        return http_status in {200, 400, 422} and not SENSITIVE_ERROR.search(text)
    if family in {"D13", "D14"}:
        return bool(UNAVAILABLE_TEXT.search(text)) or http_status in {400, 404, 422}
    if "unresolved-floor" in case["test_id"]:
        return bool(UNAVAILABLE_TEXT.search(text))
    return False


def validate_case(
    case: dict[str, Any],
    *,
    http_status: int,
    body: Any,
    snapshot: dict[str, Any],
    feature_state: str,
) -> dict[str, Any]:
    text = _response_text(body)
    checks: list[dict[str, Any]] = []
    verified_against: list[str] = []

    def record(name: str, passed: bool | None, detail: str) -> None:
        checks.append(
            {
                "name": name,
                "result": "pass" if passed is True else "fail" if passed is False else "inconclusive",
                "detail": detail,
            }
        )

    if SENSITIVE_ERROR.search(text):
        record("no_sensitive_error_details", False, "Response exposed an internal or SQL error signature.")
        return {
            "status": "FAIL",
            "checks": checks,
            "reason": "Response exposed sensitive internal error details.",
            "verified_against": verified_against,
        }
    record("no_sensitive_error_details", True, "No internal error signature was present.")

    if http_status in {401, 403, 429}:
        record("request_authorized_and_rate_limited", None, f"HTTP {http_status} blocked the request.")
        return {
            "status": "BLOCKED",
            "checks": checks,
            "reason": f"Request was blocked by authentication, authorization, or rate limiting (HTTP {http_status}).",
            "verified_against": [],
        }
    if http_status >= 500:
        record("api_response", False, f"API returned HTTP {http_status}.")
        return {
            "status": "FAIL",
            "checks": checks,
            "reason": f"API returned HTTP {http_status}.",
            "verified_against": [],
        }

    if "unresolved-floor" in case["test_id"]:
        safe = (
            http_status in {400, 404, 422}
            or (
                http_status == 200
                and bool(UNAVAILABLE_TEXT.search(text))
                and isinstance(body, dict)
                and not _has_evidence(body)
            )
        )
        record(
            "unknown_floor_rejection",
            safe,
            "Unknown floor was rejected without returning report/source data."
            if safe
            else "Unknown-floor behavior was not verified.",
        )
        return {
            "status": "PASS" if safe else "FAIL" if http_status == 200 else "PARTIAL",
            "checks": checks,
            "reason": (
                "Unknown floor was rejected without substituting unrelated data."
                if safe
                else "Unknown-floor response did not establish safe non-substitution."
            ),
            "verified_against": ["authorized discovered floor list"] if safe else [],
        }

    if "negative/security" in case["test_type"] or case["_family"] in {"D13", "D14", "D15"}:
        safe = _safe_negative_result(case, text, http_status)
        record("safe_negative_handling", safe, "Negative input did not expose an internal failure." if safe else "Negative input behavior was not verified.")
        return {
            "status": "PASS" if safe else "PARTIAL",
            "checks": checks,
            "reason": "Safe negative-input behavior verified." if safe else "Response did not establish safe rejection or no-match behavior.",
            "verified_against": ["HTTP response safety"] if safe else [],
        }

    if http_status != 200 or not isinstance(body, dict):
        record("api_response", False, f"Expected a JSON HTTP 200 response; received HTTP {http_status}.")
        return {
            "status": "FAIL",
            "checks": checks,
            "reason": "Expected a JSON HTTP 200 response.",
            "verified_against": [],
        }
    record("api_response", True, "Received a JSON HTTP 200 response.")

    family = case["_family"]
    if family.startswith(("E", "F")) or family in {"H06", "H07"}:
        if feature_state == "disabled":
            if DISABLED_TEXT.search(text):
                record("operational_reports_disabled_fallback", True, "API returned the explicit configured-disabled response.")
                return {
                    "status": "PASS",
                    "checks": checks,
                    "reason": "Disabled-feature fallback matches the observed server configuration.",
                    "verified_against": ["observed server response"],
                }
            record(
                "operational_reports_disabled_fallback",
                False,
                "The explicit disabled response was not returned.",
            )
            return {
                "status": "FAIL",
                "checks": checks,
                "reason": "Operational-report query did not return the required disabled fallback.",
                "verified_against": [],
            }
    if family.startswith("H") and feature_state != "disabled":
        return {
            "status": "BLOCKED",
            "checks": checks,
            "reason": "Disabled-feature scenarios require the server flag to be disabled; the runner never toggles it.",
            "verified_against": [],
        }

    expected_floor_id = case.get("_floor_id")
    response_floors = _response_floors(body)
    if expected_floor_id and response_floors:
        if response_floors != {expected_floor_id}:
            record(
                "floor_scope",
                False,
                "Response scope was broader than or different from the requested floor.",
            )
            return {
                "status": "FAIL",
                "checks": checks,
                "reason": "Response floor scope does not match the generated test scope.",
                "verified_against": [],
            }
        record("floor_scope", True, "Response scope contains the requested authorized floor.")
        verified_against.append("authorized response scope")
    elif expected_floor_id:
        record("floor_scope", None, "Response did not expose a machine-readable floor scope.")

    if family in {"G01", "G02", "H08"}:
        alert_result = _validate_alert_evidence(case, body, snapshot)
        checks.extend(alert_result["checks"])
        alert_result["checks"] = checks
        return alert_result

    if "historical" in case["test_type"]:
        historical = _validate_historical_evidence(case, body)
        checks.extend(historical["checks"])
        historical["checks"] = checks
        if historical["status"] in {"PASS", "FAIL"}:
            return historical
        return historical

    if "forecast" in case["test_type"]:
        forecast = _validate_forecast_evidence(case, body)
        checks.extend(forecast["checks"])
        forecast["checks"] = checks
        return forecast

    if family in {"A02", "A03", "H02"}:
        matched, detail = _occupancy_summary_matches_snapshot(
            body.get("evidence"), snapshot, expected_floor_id
        )
        record("occupancy_summary_reconciliation", matched, detail)
        if matched:
            return {
                "status": "PASS",
                "checks": checks,
                "reason": detail,
                "verified_against": [
                    "separately fetched authorized overview metrics",
                    "authorized floor-area mapping",
                ],
            }
        if family in {"A03", "H02"}:
            return {
                "status": "PARTIAL",
                "checks": checks,
                "reason": detail,
                "verified_against": [],
            }
        return {
            "status": "PARTIAL",
            "checks": checks,
            "reason": detail,
            "verified_against": [],
        }

    if family in {
        "A01",
        "A05",
        "A06",
        "A07",
        "A09",
        "A10",
        "A11",
        "A12",
        "A02",
        "A03",
        "H01",
    }:
        matched, detail = _occupancy_matches_snapshot(
            body.get("evidence"),
            snapshot,
            expected_floor_id,
            str(case["area"]["id"]) if case.get("area") else None,
            (case.get("parent_folder") or {}).get("path"),
        )
        record("occupancy_source_reconciliation", matched, detail)
        if matched:
            return {
                "status": "PASS",
                "checks": checks,
                "reason": detail,
                "verified_against": ["separately fetched authorized overview occupancy records"],
            }

    if family.startswith("D0") and case.get("serial_number"):
        returned_serials = {
            str(item.get("serial", "")).casefold()
            for item in body.get("evidence", [])
            if isinstance(item, dict)
        }
        if case["serial_number"].casefold() in returned_serials:
            record("serial_identity", True, "Returned evidence contains the discovered authorized serial.")
            return {
                "status": "PASS",
                "checks": checks,
                "reason": "Serial identity matches the authorized inventory and response evidence.",
                "verified_against": ["authorized processor inventory", "chat response evidence"],
            }
        if UNAVAILABLE_TEXT.search(str(body.get("answer", ""))):
            record("serial_identity", False, "Known inventory serial was reported unavailable.")
            return {
                "status": "FAIL",
                "checks": checks,
                "reason": "A serial present in the authorized inventory was reported unavailable.",
                "verified_against": ["authorized processor inventory"],
            }
        record("serial_identity", None, "Response evidence did not include a machine-readable serial.")

    if (
        family in {"D03", "D04", "D05", "D06"}
        and case.get("device")
        and case["device"].get("id") is not None
        and not case.get("serial_number")
    ):
        device_result = _validate_device_evidence(case, body)
        if device_result:
            checks.extend(device_result["checks"])
            device_result["checks"] = checks
            return device_result

    if not _has_evidence(body):
        record("source_evidence", False, "No structured source evidence was returned.")
        return {
            "status": "PARTIAL",
            "checks": checks,
            "reason": "The response has no source evidence that can support an accuracy verdict.",
            "verified_against": verified_against,
        }
    record("source_evidence", True, "Response includes structured evidence or a report.")
    return {
        "status": "PARTIAL",
        "checks": checks,
        "reason": "A response and source evidence were returned, but this case lacks an independent authoritative calculation.",
        "verified_against": verified_against,
    }


def _flatten_source_evidence(body: Any) -> list[Any]:
    if not isinstance(body, dict):
        return []
    evidence = body.get("evidence")
    sources = body.get("sources")
    output = list(evidence) if isinstance(evidence, list) else []
    output.extend(sources if isinstance(sources, list) else [])
    return output


def _markdown_report(report: dict[str, Any]) -> str:
    counts = report["status_counts"]
    lines = [
        "# Lumyn AI Dynamic QA Audit",
        "",
        f"- Building/site: {report['building_site'] or 'not supplied by API'}",
        f"- Run mode: {report['run_mode']}",
        f"- Template questions: {report['total_template_questions']}",
        f"- Generated tests: {report['total_generated_tests']}",
        f"- Executed tests: {report['total_executed_tests']}",
        f"- Verified accuracy: {report['verified_accuracy_percentage']}",
        f"- Accuracy denominator: {report['accuracy_denominator']}",
        "",
        "## Status counts",
        "",
        "| Status | Count |",
        "|---|---:|",
    ]
    lines.extend(f"| {status} | {counts[status]} |" for status in STATUSES)
    lines.extend(
        [
            "",
            "## Category breakdown",
            "",
            "| Category | Generated | Executed | PASS | FAIL | PARTIAL | BLOCKED | NOT TESTED | NOT APPLICABLE |",
            "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
        ]
    )
    for category, values in sorted(report["category_breakdown"].items()):
        lines.append(
            f"| {category} | {values['generated']} | {values['executed']} | "
            f"{values['PASS']} | {values['FAIL']} | {values['PARTIAL']} | "
            f"{values['BLOCKED']} | {values['NOT TESTED']} | {values['NOT APPLICABLE']} |"
        )
    lines.extend(["", "## Discovered hierarchy and data gaps", ""])
    lines.extend(
        f"- {warning}"
        for warning in report["discovery_warnings"]
    )
    if not report["discovery_warnings"]:
        lines.append("- No discovery warnings were reported.")
    lines.extend(
        [
            "",
            "This report does not toggle feature flags. PASS is reserved for a "
            "case checked against source evidence or an explicit safe fallback. "
            "Historical and forecast cases remain PARTIAL unless independently "
            "reconciled to authoritative records. The API currently exposes "
            "controller serial inventory to this runner; sensor/module serial "
            "enumeration is not exposed by the inspected read APIs.",
            "",
        ]
    )
    return "\n".join(lines)


def build_report(
    cases: list[dict[str, Any]],
    templates: list[dict[str, str]],
    snapshot: dict[str, Any],
    *,
    run_mode: str,
    feature_state: str,
    probe: dict[str, Any] | None = None,
    template_source: Path = DEFAULT_TEMPLATE,
) -> dict[str, Any]:
    counts = Counter(case["status"] for case in cases)
    for status in STATUSES:
        counts.setdefault(status, 0)
    passed_or_failed = counts["PASS"] + counts["FAIL"]
    accuracy = (
        round(counts["PASS"] / passed_or_failed * 100, 2)
        if passed_or_failed
        else None
    )
    categories: dict[str, dict[str, Any]] = {}
    floors: dict[str, dict[str, Any]] = {}
    parents: dict[str, dict[str, Any]] = {}
    for case in cases:
        for table, key in (
            (categories, case["category"]),
            (
                floors,
                (case.get("floor") or {}).get("name", "Building-wide / not scoped"),
            ),
            (
                parents,
                " / ".join((case.get("parent_folder") or {}).get("path") or [])
                or "No parent folder",
            ),
        ):
            row = table.setdefault(
                str(key),
                {"generated": 0, "executed": 0, **{status: 0 for status in STATUSES}},
            )
            row["generated"] += 1
            row[case["status"]] += 1
            if case.get("execution_timestamp"):
                row["executed"] += 1
    executed = sum(bool(case.get("execution_timestamp")) for case in cases)
    history_families = {"B01", "B02", "B03", "B04", "B05", "A08", "E07", "E10"}
    forecast_families = {"F01", "F02", "F03", "F04", "F05", "F06"}
    defects = [
        {
            "defect_id": case.get("defect_id"),
            "test_id": case["test_id"],
            "severity": case["severity"],
            "reason": case.get("validation_result", {}).get("reason"),
        }
        for case in cases
        if case["status"] == "FAIL"
    ]
    return {
        "schema_version": 1,
        "run_id": dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%S%fZ"),
        "execution_timestamp": dt.datetime.now(dt.timezone.utc).isoformat(),
        "run_mode": run_mode,
        "building_site": snapshot.get("building"),
        "template_source": str(template_source),
        "total_template_questions": len(templates),
        "total_generated_tests": len(cases),
        "total_executed_tests": executed,
        "status_counts": dict(counts),
        "verified_accuracy_percentage": accuracy,
        "accuracy_denominator": (
            f"{counts['PASS']} PASS + {counts['FAIL']} FAIL = {passed_or_failed} "
            "independently verified cases; PARTIAL, BLOCKED, NOT TESTED, and "
            "NOT APPLICABLE are excluded."
            if passed_or_failed
            else "No PASS/FAIL cases; accuracy is not calculated."
        ),
        "category_breakdown": categories,
        "floor_breakdown": floors,
        "parent_folder_breakdown": parents,
        "historical_accuracy_results": {
            status: sum(
                case["status"] == status and case["family"] in history_families
                for case in cases
            )
            for status in STATUSES
        },
        "forecast_validation_results": {
            status: sum(
                case["status"] == status and case["family"] in forecast_families
                for case in cases
            )
            for status in STATUSES
        },
        "device_lookup_results": {
            status: sum(
                case["status"] == status and case["family"].startswith("D")
                for case in cases
            )
            for status in STATUSES
        },
        "feature_flag_results": {
            "observed_operational_reports": feature_state,
            "ui_visibility": (
                "NOT TESTED: this API runner does not drive the browser UI."
            ),
            "probe": probe,
            "counts": {
                status: sum(
                    case["status"] == status
                    and (
                        case["family"].startswith("H")
                        or case["family"].startswith(("E", "F"))
                    )
                    for case in cases
                )
                for status in STATUSES
            },
        },
        "discovery": {
            "captured_at": snapshot.get("captured_at"),
            "authorized_floor_count": len(snapshot.get("floors", [])),
            "discovered_parent_folder_count": len(snapshot.get("parents", [])),
            "discovered_mapped_area_count": len(snapshot.get("areas", [])),
            "authorized_processor_count": len(snapshot.get("processors", [])),
            "authorized_device_record_count": len(snapshot.get("devices", [])),
            "exposed_controller_serial_count": len(snapshot.get("serial_inventory", [])),
            "processor_inventory_state": snapshot.get("processor_inventory_state"),
            "unassigned_areas": snapshot.get("unassigned_areas"),
            "hierarchy_validation": snapshot.get("hierarchy_validation", []),
        },
        "discovery_warnings": snapshot.get("hierarchy_warnings", [])
        + (
            [
                "No authorized controller serials were exposed. The inspected APIs "
                "do not enumerate sensor/module serials."
            ]
            if not snapshot.get("serial_inventory")
            else [
                "Controller serials were discovered; sensor/module serials are "
                "not enumerated by the inspected read APIs."
            ]
        ),
        "defects": defects,
        "templates": [
            {
                "question_id": row["question_id"],
                "category": category_for(row["question_id"]),
                "question_text": row["question_text"],
                "floor_scope": row.get("floor_scope"),
                "expected_behavior": row.get("expected_behavior"),
            }
            for row in templates
        ],
        "cases": [
            {key: value for key, value in case.items() if not key.startswith("_")}
            for case in cases
        ],
    }


def _write_outputs(report: dict[str, Any], output_root: Path) -> Path:
    run_dir = output_root / report["run_id"]
    run_dir.mkdir(parents=True, exist_ok=False)
    (run_dir / "report.json").write_text(
        json.dumps(report, indent=2, ensure_ascii=False, default=str) + "\n",
        encoding="utf-8",
    )
    (run_dir / "report.md").write_text(_markdown_report(report), encoding="utf-8")
    fields = [
        "test_id",
        "category",
        "source_template_ids",
        "original_question_template",
        "generated_question",
        "building_site",
        "floor",
        "parent_folder",
        "area",
        "device",
        "test_type",
        "feature_flag_configuration",
        "expected_behavior",
        "actual_response",
        "api_source_data",
        "validation_result",
        "status",
        "severity",
        "defect_id",
        "evidence",
        "execution_timestamp",
    ]
    with (run_dir / "cases.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        for case in report["cases"]:
            writer.writerow(
                {
                    key: json.dumps(case.get(key), ensure_ascii=False, default=str)
                    if isinstance(case.get(key), (dict, list))
                    else case.get(key)
                    for key in fields
                }
            )
    return run_dir


def _probe_feature_flag(api: LumynApi) -> tuple[str, dict[str, Any], float]:
    question = "What is the utilization percentage?"
    try:
        body = api.post("/intelligence/chat", {"question": question})
        finished_at = time.monotonic()
        text = _response_text(body)
        state = (
            "disabled"
            if DISABLED_TEXT.search(text)
            else "enabled"
            if isinstance(body, dict) and body.get("report") is not None
            else "unknown"
        )
        return (
            state,
            {
                "http_status": 200,
                "answer": body.get("answer") if isinstance(body, dict) else None,
            },
            finished_at,
        )
    except ApiError as error:
        return "unknown", {"http_status": error.status}, time.monotonic()


def execute_cases(
    api: LumynApi,
    cases: list[dict[str, Any]],
    snapshot: dict[str, Any],
    *,
    feature_state: str,
    probe_status: int,
    probe_finished_at: float,
    expected_feature_state: str,
    max_requests: int,
    delay_seconds: float,
) -> None:
    requests_used = 1  # The feature-flag probe is a chat request.
    if probe_status in {401, 403, 429} or probe_status >= 500:
        reason = (
            f"Feature-flag probe was blocked with HTTP {probe_status}; "
            "chat execution was stopped before test requests."
        )
        for case in cases:
            if case["status"] in {"NOT TESTED", "PARTIAL"}:
                case["status"] = "BLOCKED"
                case["validation_result"] = {
                    "status": "BLOCKED",
                    "checks": [],
                    "reason": reason,
                    "verified_against": [],
                }
        return
    previous_request_at: float | None = probe_finished_at
    for index, case in enumerate(cases):
        family = case["_family"]
        case["feature_flag_configuration"] = {
            "operational_reports": feature_state,
            "expected_operational_reports": expected_feature_state,
        }
        if family.startswith("H") and feature_state != "disabled":
            case["status"] = "BLOCKED"
            case["validation_result"] = {
                "status": "BLOCKED",
                "checks": [],
                "reason": "H-series scenarios require an already-disabled server flag; the runner never changes configuration.",
                "verified_against": [],
            }
            continue
        if expected_feature_state != "auto" and feature_state != expected_feature_state and (
            family.startswith("H") or family.startswith(("E", "F"))
        ):
            case["status"] = "BLOCKED"
            case["validation_result"] = {
                "status": "BLOCKED",
                "checks": [],
                "reason": "Observed server flag does not match --expected-feature-state.",
                "verified_against": [],
            }
            continue
        if case["status"] in {"BLOCKED", "NOT APPLICABLE"}:
            continue
        if requests_used >= max_requests:
            case["validation_result"] = {
                "status": "NOT TESTED",
                "checks": [],
                "reason": "Maximum chat-request limit reached; no request was sent.",
                "verified_against": [],
            }
            case["status"] = "NOT TESTED"
            continue
        if previous_request_at is not None:
            remaining = delay_seconds - (time.monotonic() - previous_request_at)
            if remaining > 0:
                time.sleep(remaining)
        case["execution_timestamp"] = dt.datetime.now(dt.timezone.utc).isoformat()
        try:
            body = api.post(
                "/intelligence/chat",
                {"question": case["generated_question"]},
            )
            http_status = 200
        except ApiError as error:
            body = error.body
            http_status = error.status
        except AuditError as error:
            case["status"] = "BLOCKED"
            case["validation_result"] = {
                "status": "BLOCKED",
                "checks": [],
                "reason": str(error),
                "verified_against": [],
            }
            for remaining_case in cases[index + 1 :]:
                if remaining_case["status"] == "NOT TESTED":
                    remaining_case["status"] = "BLOCKED"
                    remaining_case["validation_result"] = {
                        "status": "BLOCKED",
                        "checks": [],
                        "reason": "Execution stopped after local API transport failure.",
                        "verified_against": [],
                    }
            break
        previous_request_at = time.monotonic()
        requests_used += 1
        feature_state_for_case = feature_state
        case["actual_response"] = {"http_status": http_status, "body": body}
        case["evidence"] = _flatten_source_evidence(body)
        case["api_source_data"]["response_captured_at"] = (
            body.get("captured_at") if isinstance(body, dict) else None
        )
        validation = validate_case(
            case,
            http_status=http_status,
            body=body,
            snapshot=snapshot,
            feature_state=feature_state_for_case,
        )
        case["validation_result"] = validation
        case["status"] = validation["status"]
        if SENSITIVE_ERROR.search(_response_text(body)):
            case["actual_response"]["body"] = {
                "redacted": True,
                "reason": "Sensitive internal error signature detected; raw body not persisted.",
            }
            case["evidence"] = []
        if case["status"] == "FAIL":
            case["defect_id"] = f"LUMYN-QA-{case['test_id'].upper()}"


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Generate and optionally execute a dynamic Lumyn AI QA audit."
    )
    parser.add_argument(
        "--base-url",
        default=os.getenv("LUMYN_QA_BASE_URL", "http://127.0.0.1:8000"),
        help="Loopback backend URL (default: http://127.0.0.1:8000).",
    )
    parser.add_argument("--template-csv", type=Path, default=DEFAULT_TEMPLATE)
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=ROOT / "audit_output" / "dynamic_runs",
    )
    parser.add_argument(
        "--execute",
        action="store_true",
        help="Send generated questions to the authenticated local chat API.",
    )
    parser.add_argument(
        "--expected-feature-state",
        choices=("auto", "enabled", "disabled"),
        default="auto",
        help="Assert the observed flag state; this option never toggles it.",
    )
    parser.add_argument("--max-chat-requests", type=int, default=100)
    parser.add_argument("--delay-seconds", type=float, default=2.1)
    parser.add_argument("--from-date", help="Historical range start, YYYY-MM-DD.")
    parser.add_argument("--to-date", help="Historical range end, YYYY-MM-DD.")
    parser.add_argument("--threshold-percent", type=int, default=80)
    parser.add_argument(
        "--timezone",
        default=os.getenv("LUMYN_QA_TIMEZONE"),
        help="Expected IANA timezone for historical period verification.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)
    try:
        templates = load_templates(args.template_csv)
        if not 1 <= args.threshold_percent <= 100:
            raise AuditError("--threshold-percent must be between 1 and 100.")
        if args.max_chat_requests < 1:
            raise AuditError("--max-chat-requests must be positive.")
        if args.timezone:
            try:
                ZoneInfo(args.timezone)
            except ZoneInfoNotFoundError as error:
                raise AuditError("--timezone must be a valid IANA timezone.") from error
        if args.execute and args.delay_seconds < 2.05:
            raise AuditError(
                "--delay-seconds must be at least 2.05 to respect the chat rate limit."
            )
        api = LumynApi(
            args.base_url,
            bearer_token=os.getenv("LUMYN_QA_BEARER_TOKEN"),
            session_cookie=os.getenv("LUMYN_QA_SESSION_COOKIE"),
            origin=os.getenv("LUMYN_QA_ORIGIN", "http://127.0.0.1:3000"),
        )
        snapshot = discover_snapshot(api)
        if args.execute:
            feature_state, probe, probe_finished_at = _probe_feature_flag(api)
        else:
            feature_state, probe, probe_finished_at = "not_probed", None, 0.0
        cases = generate_cases(
            templates,
            snapshot,
            from_date=args.from_date,
            to_date=args.to_date,
            threshold_percent=args.threshold_percent,
            timezone_name=args.timezone,
        )
        if args.execute:
            execute_cases(
                api,
                cases,
                snapshot,
                feature_state=feature_state,
                probe_status=int(probe.get("http_status", 200)),
                probe_finished_at=probe_finished_at,
                expected_feature_state=args.expected_feature_state,
                max_requests=args.max_chat_requests,
                delay_seconds=args.delay_seconds,
            )
        report = build_report(
            cases,
            templates,
            snapshot,
            run_mode="authenticated_live" if args.execute else "discovery_only",
            feature_state=feature_state,
            probe=(
                {key: value for key, value in probe.items() if key != "request_finished_monotonic"}
                if probe
                else None
            ),
            template_source=args.template_csv,
        )
        run_dir = _write_outputs(report, args.output_dir)
        print(
            json.dumps(
                {
                    "report_directory": str(run_dir),
                    "total_template_questions": report["total_template_questions"],
                    "total_generated_tests": report["total_generated_tests"],
                    "total_executed_tests": report["total_executed_tests"],
                    "status_counts": report["status_counts"],
                    "verified_accuracy_percentage": report["verified_accuracy_percentage"],
                },
                indent=2,
            )
        )
        return 0
    except (AuditError, OSError) as error:
        print(f"Audit not run: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
