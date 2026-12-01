from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Optional

from app.intelligence.live_serial_lookup import (
    SerialLookupResult,
    canonical_serial,
    lookup_serial,
    lookup_serial_for_request,
)

_SERIAL_MARKER = re.compile(
    r"\bserial(?:\s*(?:number|no\.?|#))?\b",
    re.IGNORECASE,
)
_SERIAL_VALUE = re.compile(
    r"\s*(?:(?:is|=|:|#)\s*)?"
    r"(?P<serial>[A-Za-z0-9][A-Za-z0-9._/-]{0,63})",
    re.IGNORECASE,
)
_DEVICE_IDENTIFIER_MARKER = re.compile(
    r"\b(?:which|what)\s+device\s+(?:is|with|for)\s+"
    r"|\bwhere\s+is\s+(?:the\s+)?device\s+(?:with\s+)?",
    re.IGNORECASE,
)
_UNSAFE_SUFFIX = re.compile(
    r"""['";]|--|/\*|\*/|\b(?:or|union|select|insert|update|delete|drop)\b""",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class SerialQuestion:
    recognized: bool
    serial: Optional[str]
    serials: tuple[str, ...] = ()


MAX_SERIALS_PER_QUESTION = 5
_SERIAL_TOKEN = re.compile(r"[A-Za-z0-9][A-Za-z0-9._/-]{0,63}")
_LIST_SEPARATOR = re.compile(
    r"\s*(?:[,;&?]+|\b(?:and|or)\b)?\s*",
    re.IGNORECASE,
)
_LIST_WORDS = re.compile(r"\b(?:and|or)\b", re.IGNORECASE)


def _collect_serials(question: str, value_match: re.Match) -> SerialQuestion:
    first = value_match.group("serial").rstrip(".,?!")
    if len(first) < 4 or not any(char.isdigit() for char in first):
        return SerialQuestion(recognized=True, serial=None)
    position = value_match.start("serial") + len(first)
    serials = [first]
    while len(serials) < MAX_SERIALS_PER_QUESTION:
        separator = _LIST_SEPARATOR.match(question, position)
        token = _SERIAL_TOKEN.match(question, separator.end())
        if token is None:
            break
        value = token.group(0).rstrip(".,?!")
        if len(value) < 4 or not any(char.isdigit() for char in value):
            break
        gap = question[position:token.start()]
        if _UNSAFE_SUFFIX.search(_LIST_WORDS.sub(" ", gap)):
            break
        serials.append(value)
        position = token.start() + len(value)
    if not first or _UNSAFE_SUFFIX.search(question[position:]):
        return SerialQuestion(recognized=True, serial=None)
    unique = tuple(dict.fromkeys(serials))
    return SerialQuestion(recognized=True, serial=unique[0], serials=unique)


def parse_serial_question(question: str) -> Optional[SerialQuestion]:
    """Extract bounded identifiers only from an explicit serial/device query."""
    markers = list(_SERIAL_MARKER.finditer(question))
    for marker in markers:
        value_match = _SERIAL_VALUE.match(question, marker.end())
        if value_match is None:
            continue
        candidate = value_match.group("serial").rstrip(".,?!")
        if len(candidate) >= 4 and any(char.isdigit() for char in candidate):
            return _collect_serials(question, value_match)
    if markers:
        return SerialQuestion(recognized=True, serial=None)

    marker = _DEVICE_IDENTIFIER_MARKER.search(question)
    if marker is None:
        return None
    value_match = _SERIAL_VALUE.match(question, marker.end())
    if value_match is None:
        return SerialQuestion(recognized=True, serial=None)
    return _collect_serials(question, value_match)


def format_serial_answers(
    results: list[tuple[str, SerialLookupResult]],
    question: str = "",
) -> str:
    if len(results) == 1:
        return format_serial_answer(results[0][0], results[0][1], question)
    sections = []
    for serial, result in results:
        body = format_serial_answer(serial, result, question)
        sections.append(f"Serial {serial}:\n{body}")
    return "\n\n".join(sections)


def format_serial_location_answers(
    results: list[tuple[str, SerialLookupResult]],
) -> str:
    locations: dict[tuple[str, str], bool] = {}
    for _serial, result in results:
        for match in result.matches:
            area_name = match.get("area_name")
            if not area_name:
                continue
            for floor_name in match.get("floor_names", []):
                if floor_name:
                    key = (floor_name, area_name)
                    locations[key] = locations.get(key, True) and result.fallback_used
    if not locations:
        if any(not result.complete or result.fallback_used for _, result in results):
            return "A live location could not be verified in the authorized floor scope."
        return "No floor and area match was found in the authorized floor scope."
    sections = []
    for (floor_name, area_name), is_last_recorded in locations.items():
        if is_last_recorded:
            sections.append(
                f"Last recorded floor: {floor_name}\n"
                f"Last recorded area: {area_name}"
            )
        else:
            sections.append(f"Floor: {floor_name}\nArea: {area_name}")
    answer = "\n".join(sections)
    if any(is_last_recorded for is_last_recorded in locations.values()):
        answer += (
            "\nThis is last-recorded database information, not a live-verified "
            "location."
        )
    return answer


def format_serial_answer(
    serial: str,
    result: SerialLookupResult,
    question: str = "",
) -> str:
    if not result.matches:
        if result.unmapped_match:
            answer = (
                "A device with this serial is recorded in an area without "
                "an authoritative floor assignment, so I can't identify it "
                "within your authorized floor scope."
            )
            if not result.complete:
                answer += " The live controller scan was also incomplete."
            return answer + "\n" + _controller_status_summary(result)
        if not result.complete:
            return (
                f"I couldn't complete the live lookup for serial {serial}; "
                "no match was verified. "
                + _controller_status_summary(result)
            )
        return (
            "I couldn't find a matching device in your accessible data.\n"
            + _controller_status_summary(result)
        )

    normalized_question = question.casefold()
    asks_status = re.search(
        r"\b(status|availability|online|offline)\b",
        normalized_question,
    ) is not None
    asks_location = re.search(
        r"\b(where|location|located|floor|area)\b",
        normalized_question,
    ) is not None
    asks_identity = re.search(
        r"\b(?:which|what)\s+device\b",
        normalized_question,
    ) is not None
    asks_details = re.search(
        r"\b(details?|information|everything)\b",
        normalized_question,
    ) is not None
    if asks_details:
        show_identity = show_location = show_status = True
    elif asks_status and not asks_identity and not asks_location:
        show_identity = show_location = False
        show_status = True
    elif asks_location and not asks_identity and not asks_status:
        show_identity = show_status = False
        show_location = True
    else:
        show_identity = True
        show_location = asks_location or asks_identity
        show_status = asks_status

    if asks_identity and not asks_status and not asks_details:
        return _format_serial_identity_answer(serial, result)

    if len(result.matches) == 1:
        match_serial = result.matches[0]["serial"]
        if result.fallback_used:
            if result.complete:
                opening = (
                    "The complete live controller scan did not report this serial. "
                    f"Last recorded authorized device data identifies serial "
                    f"{match_serial}:"
                )
            else:
                opening = (
                    f"The live controller lookup was incomplete. The last recorded "
                    f"authorized device data identifies serial {match_serial}:"
                )
        elif match_serial == serial:
            opening = f"The live controller reports this device for serial {serial}:"
        else:
            opening = (
                f"The live controller reports serial {match_serial} "
                f"as a leading-zero equivalent of {serial}:"
            )
    else:
        if result.fallback_used:
            if result.complete:
                opening = (
                    "The complete live controller scan did not report this serial. "
                    f"Last recorded authorized data has {len(result.matches)} "
                    f"distinct devices with serials equivalent to {serial}; "
                    "please choose one:"
                )
            else:
                opening = (
                    f"The live controller lookup was incomplete. Last recorded "
                    f"authorized data has {len(result.matches)} distinct devices "
                    f"with serials equivalent to {serial}; please choose one:"
                )
        else:
            opening = (
                f"I found {len(result.matches)} distinct live devices with serials "
                f"equivalent to {serial}. Please choose one:"
            )

    lines = [opening]
    for match in result.matches:
        details = [f"- Serial {match['serial']}"]
        details.append(f"Controller: {match['controller']}")
        if show_identity:
            details.append(
                f"Device: {match['name']} ({match['type']}; model {match['model']})"
            )
        if show_location:
            floors = ", ".join(match["floor_names"]) or "not available"
            details.append(f"Floor: {floors}")
            details.append(f"Area: {match['area_name']}")
        if show_status:
            status_label = "Last recorded status" if result.fallback_used else "Status"
            observation_label = (
                "Last recorded observation"
                if result.fallback_used
                else "Last observation"
            )
            details.append(f"{status_label}: {match['status']}")
            details.append(
                f"{observation_label}: {match['last_observation']}"
            )
        elif result.fallback_used:
            details.append(f"Last recorded status: {match['status']}")
            details.append(
                f"Last recorded observation: {match['last_observation']}"
            )
        lines.append(". ".join(details) + ".")
    if result.fallback_used:
        lines.append(
            "This is last-recorded database information, not a live-verified "
            "device response."
        )
    elif not result.complete:
        lines.append("Warning: the live controller scan was incomplete.")
    if result.unmapped_match:
        lines.append(
            "A matching live device was reported in an area without an "
            "authoritative floor assignment and is not included in the results."
        )
    lines.append(_controller_status_summary(result))
    return "\n".join(lines)


def _format_serial_identity_answer(
    serial: str,
    result: SerialLookupResult,
) -> str:
    lines = []
    for match in result.matches:
        reported_serial = match.get("serial") or serial
        name = match.get("name") or "not available"
        device_type = match.get("type") or "not available"
        model = match.get("model") or "not available"
        floors = ", ".join(match.get("floor_names") or []) or "not available"
        area = match.get("area_name") or "not available"
        lines.extend(
            [
                f"Serial: {reported_serial}",
                f"Device: {name}",
                f"Type: {device_type} (model {model})",
                f"Location: {floors} / {area}",
                f"Processor: {match.get('controller') or 'not available'}",
                "",
            ]
        )
    if result.fallback_used:
        if result.complete:
            lines.append(
                "Last-recorded data; not a live-verified device response. "
                "The complete live controller scan did not report this serial."
            )
        else:
            lines.append(
                "Last-recorded data; not a live-verified device response. "
                "The live scan was incomplete."
            )
    elif not result.complete:
        lines.append("Live scan incomplete; other matches may be missing.")
    return "\n".join(lines).strip()


def _controller_status_summary(result: SerialLookupResult) -> str:
    if not result.controller_statuses:
        return "Controller status: no authorized configured controllers were checked."
    details = []
    for controller in result.controller_statuses:
        entry = (
            f"{controller['controller']}: {controller['status']} "
            f"({controller['devices_checked']} devices checked)"
        )
        if controller.get("retries"):
            entry += f", retries {controller['retries']}"
        if controller.get("error"):
            entry += f" — {controller['error']}"
        details.append(entry)
    return "Controller status: " + "; ".join(details) + "."
