"""Floor and scope resolution for Intelligence chat (authorization-aware)."""

from __future__ import annotations

import re
from typing import Any, Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.intelligence.service import visible_floors
from app.models.user_model import User


_ALL_FLOORS_MARKERS = (
    "all floors",
    "all permitted",
    "every floor",
    "by floor",
    "building wide",
    "building-wide",
    "whole building",
    "whole-building",
    "entire building",
    "across floors",
    "all floor",
)
_EXPLICIT_FLOOR_PATTERN = re.compile(
    r"\b(?:\d+(?:st|nd|rd|th)|ground|first|second|third|fourth|fifth|"
    r"sixth|seventh|eighth|ninth|tenth|mezzanine|basement|terrace|"
    r"[a-z][a-z0-9-]*)\s+floors?\b"
    r"|\bfloors?\s+(?:\d+|[a-z][a-z0-9-]*)\b",
    re.IGNORECASE,
)


def _normalize_floor_name(name: str) -> str:
    return re.sub(r"\s+", " ", (name or "").strip().lower())


def has_unresolved_explicit_area(
    question: str,
    known_area_names: list[str],
    floor_names: list[str],
) -> bool:
    normalized = _normalize_floor_name(question)
    if any(marker in normalized for marker in _ALL_FLOORS_MARKERS) or re.search(
        r"\ball\s+(?:authorized\s+)?(?:areas?|rooms?|cabins?)\b",
        normalized,
    ):
        return False

    location = re.search(
        r"\b(?:in|at|for|of|within|on)\s+(?:the\s+)?(.+)$",
        normalized,
    )
    if not location:
        return False
    phrase = location.group(1)
    for name in sorted(
        (*known_area_names, *floor_names),
        key=len,
        reverse=True,
    ):
        normalized_name = _normalize_floor_name(name)
        if normalized_name:
            phrase = re.sub(
                rf"\b{re.escape(normalized_name)}\b",
                " ",
                phrase,
            )

    phrase = re.sub(
        r"\b(?:last|past)\s+\d+\s+(?:hours?|days?|weeks?|months?)\b",
        " ",
        phrase,
    )
    phrase = re.sub(
        r"\b(?:last|previous)\s+(?:week|month|saturday|sunday|monday|tuesday|"
        r"wednesday|thursday|friday)\b|\b(?:today|yesterday|tomorrow)\b",
        " ",
        phrase,
    )
    phrase = re.sub(
        r"\b20\d{2}\s+\d{1,2}\s+\d{1,2}\b|"
        r"\b\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|"
        r"may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|"
        r"oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+20\d{2}\b",
        " ",
        phrase,
    )
    remaining = re.sub(
        r"\b(?:the|a|an|all|every|each|selected|authorized|whole|entire|area|areas|"
        r"room|rooms|cabin|cabins|space|spaces|floor|floors|building|"
        r"occupancy|occupied|unoccupied|utilization|utilisation|percentage|"
        r"percent|status|report|historical|current|is|was|were|are|had|has|"
        r"have|with|on|by|in|at|for|of|within|and|or)\b",
        " ",
        phrase,
    )
    return bool(re.findall(r"[a-z0-9]+", remaining))


def _floor_from_question(question: str, floors: list[dict[str, Any]]) -> Optional[int]:
    normalized = question.lower()
    if any(marker in normalized for marker in _ALL_FLOORS_MARKERS):
        return None

    best_id: Optional[int] = None
    best_len = 0
    for floor in floors:
        floor_id = floor.get("id")
        name = _normalize_floor_name(floor.get("name") or "")
        if not name or floor_id is None:
            continue
        if name in normalized and len(name) > best_len:
            best_id = int(floor_id)
            best_len = len(name)
            continue
        tokens = [token for token in re.split(r"[^a-z0-9]+", name) if len(token) >= 2]
        if tokens and all(token in normalized for token in tokens) and len(name) > best_len:
            best_id = int(floor_id)
            best_len = len(name)

    only_match = re.search(
        r"\b(?:only|just|on|for)\s+(?:the\s+)?(.{2,40}?)(?:\?|\.|$|,|\s+floor\b)",
        normalized,
    )
    if only_match and best_id is None:
        fragment = only_match.group(1).strip()
        for floor in floors:
            name = _normalize_floor_name(floor.get("name") or "")
            if name and (name in fragment or fragment in name):
                return int(floor["id"])

    return best_id


def resolve_chat_floor_id(
    db: Session,
    current_user: User,
    question: str,
    request_floor_id: Optional[int],
    *,
    authorized_floors: Optional[list[dict[str, Any]]] = None,
) -> Optional[int]:
    """
    Resolve the floor filter for a chat turn.

    Priority: explicit floor in the question, UI/request floor_id, otherwise
    all permitted floors.
    """
    permitted_floors = (
        authorized_floors
        if authorized_floors is not None
        else visible_floors(db, current_user)
    )
    normalized_question = question.casefold()
    if any(marker in normalized_question for marker in _ALL_FLOORS_MARKERS):
        return None

    from_question = _floor_from_question(question, permitted_floors)
    if from_question is not None:
        if not any(floor["id"] == from_question for floor in permitted_floors):
            visible_floors(db, current_user, from_question)
        return from_question
    if _EXPLICIT_FLOOR_PATTERN.search(question):
        raise HTTPException(
            status_code=404,
            detail="The explicitly requested floor is not available in your authorized scope.",
        )

    if request_floor_id is not None:
        if not any(floor["id"] == request_floor_id for floor in permitted_floors):
            visible_floors(db, current_user, request_floor_id)
        return request_floor_id

    return None
