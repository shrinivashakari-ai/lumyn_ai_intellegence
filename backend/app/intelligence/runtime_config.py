from __future__ import annotations

import os
import re
from dataclasses import dataclass
from typing import Any, Optional
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy.orm import Session

from app.crud.installation_settings import (
    DEFAULT_SETTING_VALUES,
    SETTING_KEY_EMPLOYEE_WORKING_HOURS,
    SETTING_KEY_EMPLOYEE_WORKING_HOURS_BY_FLOOR,
    SETTING_KEY_INTELLIGENCE_AREA_ALIASES,
    SETTING_KEY_INTELLIGENCE_FORECAST_LOOKBACK_DAYS,
    SETTING_KEY_INTELLIGENCE_FORECAST_MIN_DAYS,
    SETTING_KEY_INTELLIGENCE_LONG_PENDING_HOURS,
    SETTING_KEY_TIMEZONE,
)
from app.models.installation_settings import InstallationSettings

_SETTING_KEYS = (
    SETTING_KEY_TIMEZONE,
    SETTING_KEY_EMPLOYEE_WORKING_HOURS,
    SETTING_KEY_EMPLOYEE_WORKING_HOURS_BY_FLOOR,
    SETTING_KEY_INTELLIGENCE_AREA_ALIASES,
    SETTING_KEY_INTELLIGENCE_FORECAST_LOOKBACK_DAYS,
    SETTING_KEY_INTELLIGENCE_FORECAST_MIN_DAYS,
    SETTING_KEY_INTELLIGENCE_LONG_PENDING_HOURS,
)
OPERATIONAL_REPORTS_ENABLED_ENV = "INTELLIGENCE_OPERATIONAL_REPORTS_ENABLED"


def operational_reports_enabled() -> bool:
    raw = os.getenv(OPERATIONAL_REPORTS_ENABLED_ENV, "false").strip().casefold()
    if raw in {"1", "true", "yes", "on"}:
        return True
    if raw in {"0", "false", "no", "off", ""}:
        return False
    raise RuntimeError(
        f"{OPERATIONAL_REPORTS_ENABLED_ENV} must be a boolean value."
    )


@dataclass(frozen=True)
class IntelligenceRuntimeConfig:
    timezone_name: str
    employee_working_hours: Optional[dict[str, Any]]
    employee_working_hours_by_floor: dict[int, dict[str, Any]]
    aliases: dict[int, dict[str, tuple[int, ...]]]
    forecast_lookback_days: int
    forecast_min_days: int
    long_pending_hours: int
    stale_after_seconds: int

    @property
    def timezone(self) -> ZoneInfo:
        return ZoneInfo(self.timezone_name)


_WEEKDAY_NAMES = (
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
)


def normalize_employee_working_hours(value: Any) -> Optional[dict[str, Any]]:
    """Validate an explicit schedule; missing/null means no configured threshold."""
    if value is None:
        return None
    if not isinstance(value, dict):
        raise ValueError(
            f"{SETTING_KEY_EMPLOYEE_WORKING_HOURS} must be an object or null."
        )

    start = value.get("start")
    end = value.get("end")
    days = value.get("days")
    if (
        not isinstance(start, str)
        or re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", start) is None
        or not isinstance(end, str)
        or re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", end) is None
        or start == end
    ):
        raise ValueError(
            f"{SETTING_KEY_EMPLOYEE_WORKING_HOURS} requires distinct start/end "
            "times in HH:MM 24-hour format."
        )
    if not isinstance(days, list) or not days:
        raise ValueError(
            f"{SETTING_KEY_EMPLOYEE_WORKING_HOURS}.days must contain weekday names."
        )
    normalized_days = []
    for day in days:
        if not isinstance(day, str) or day.casefold() not in _WEEKDAY_NAMES:
            raise ValueError(
                f"{SETTING_KEY_EMPLOYEE_WORKING_HOURS}.days must use weekday names "
                "monday through sunday."
            )
        normalized_day = day.casefold()
        if normalized_day not in normalized_days:
            normalized_days.append(normalized_day)

    normalized = {
        "start": start,
        "end": end,
        "days": [
            day for day in _WEEKDAY_NAMES if day in normalized_days
        ],
    }
    configured_timezone = value.get("timezone")
    if configured_timezone is not None:
        if not isinstance(configured_timezone, str) or not configured_timezone.strip():
            raise ValueError(
                f"{SETTING_KEY_EMPLOYEE_WORKING_HOURS}.timezone must be an IANA name."
            )
        try:
            ZoneInfo(configured_timezone.strip())
        except ZoneInfoNotFoundError:
            raise ValueError(
                f"{SETTING_KEY_EMPLOYEE_WORKING_HOURS}.timezone must be a valid IANA name."
            ) from None
        normalized["timezone"] = configured_timezone.strip()
    return normalized


def normalize_employee_working_hours_by_floor(
    value: Any,
) -> dict[int, dict[str, Any]]:
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise ValueError(
            f"{SETTING_KEY_EMPLOYEE_WORKING_HOURS_BY_FLOOR} must be a JSON object."
        )
    schedules: dict[int, dict[str, Any]] = {}
    for floor_key, schedule in value.items():
        try:
            floor_id = int(floor_key)
        except (TypeError, ValueError):
            raise ValueError(
                f"{SETTING_KEY_EMPLOYEE_WORKING_HOURS_BY_FLOOR} keys must be floor IDs."
            ) from None
        if floor_id < 1 or str(floor_id) != str(floor_key).strip():
            raise ValueError(
                f"{SETTING_KEY_EMPLOYEE_WORKING_HOURS_BY_FLOOR} keys must be positive floor IDs."
            )
        normalized_schedule = normalize_employee_working_hours(schedule)
        if normalized_schedule is None:
            raise ValueError(
                f"{SETTING_KEY_EMPLOYEE_WORKING_HOURS_BY_FLOOR} requires a schedule for each floor."
            )
        schedules[floor_id] = normalized_schedule
    return schedules


def _bounded_integer(
    values: dict[str, Any],
    key: str,
    default: int,
    minimum: int,
    maximum: int,
) -> int:
    raw = values.get(key, default)
    if isinstance(raw, bool):
        raise ValueError(f"{key} must be an integer.")
    try:
        result = int(raw)
    except (TypeError, ValueError):
        raise ValueError(f"{key} must be an integer.") from None
    if not minimum <= result <= maximum:
        raise ValueError(f"{key} must be between {minimum} and {maximum}.")
    return result


def _normalize_aliases(value: Any) -> dict[int, dict[str, tuple[int, ...]]]:
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise ValueError(
            f"{SETTING_KEY_INTELLIGENCE_AREA_ALIASES} must be a JSON object."
        )

    result: dict[int, dict[str, tuple[int, ...]]] = {}
    for floor_key, floor_aliases in value.items():
        try:
            floor_id = int(floor_key)
        except (TypeError, ValueError):
            raise ValueError("Area alias floor keys must be numeric floor IDs.") from None
        if floor_id < 1 or not isinstance(floor_aliases, dict):
            raise ValueError("Area aliases must map floor IDs to alias objects.")

        normalized_aliases: dict[str, tuple[int, ...]] = {}
        for alias, target in floor_aliases.items():
            normalized_alias = " ".join(str(alias).casefold().split())
            if not normalized_alias:
                raise ValueError("Area aliases must not be blank.")
            if normalized_alias in normalized_aliases:
                raise ValueError(
                    f"Area alias {alias!r} is duplicated after normalization."
                )
            targets = target if isinstance(target, list) else [target]
            if any(isinstance(area_id, bool) for area_id in targets):
                raise ValueError(
                    f"Area alias {alias!r} must target canonical area IDs."
                )
            try:
                area_ids = tuple(sorted({int(area_id) for area_id in targets}))
            except (TypeError, ValueError):
                raise ValueError(
                    f"Area alias {alias!r} must target canonical area IDs."
                ) from None
            if not area_ids or any(area_id < 1 for area_id in area_ids):
                raise ValueError(
                    f"Area alias {alias!r} must target positive canonical area IDs."
                )
            normalized_aliases[normalized_alias] = area_ids
        result[floor_id] = normalized_aliases
    return result


def load_intelligence_runtime_config(db: Session) -> IntelligenceRuntimeConfig:
    """Read only non-secret Intelligence settings via the application DB session."""
    rows = (
        db.query(InstallationSettings.setting_key, InstallationSettings.setting_value)
        .filter(InstallationSettings.setting_key.in_(_SETTING_KEYS))
        .all()
    )
    values = {row.setting_key: row.setting_value for row in rows}

    timezone_name = values.get(
        SETTING_KEY_TIMEZONE,
        DEFAULT_SETTING_VALUES.get(SETTING_KEY_TIMEZONE, "UTC"),
    )
    if not isinstance(timezone_name, str) or not timezone_name.strip():
        raise ValueError("The installation timezone must be a non-empty IANA name.")
    timezone_name = timezone_name.strip()
    try:
        ZoneInfo(timezone_name)
    except ZoneInfoNotFoundError:
        raise ValueError("The installation timezone is not a valid IANA name.") from None

    raw_stale_after = os.getenv("INTELLIGENCE_STALE_AFTER_SECONDS", "1800")
    try:
        stale_after_seconds = int(raw_stale_after)
    except ValueError:
        raise ValueError(
            "INTELLIGENCE_STALE_AFTER_SECONDS must be an integer."
        ) from None
    if not 60 <= stale_after_seconds <= 86400:
        raise ValueError(
            "INTELLIGENCE_STALE_AFTER_SECONDS must be between 60 and 86400."
        )

    return IntelligenceRuntimeConfig(
        timezone_name=timezone_name,
        employee_working_hours=normalize_employee_working_hours(
            values.get(SETTING_KEY_EMPLOYEE_WORKING_HOURS)
        ),
        employee_working_hours_by_floor=normalize_employee_working_hours_by_floor(
            values.get(SETTING_KEY_EMPLOYEE_WORKING_HOURS_BY_FLOOR)
        ),
        aliases=_normalize_aliases(
            values.get(SETTING_KEY_INTELLIGENCE_AREA_ALIASES)
        ),
        forecast_lookback_days=_bounded_integer(
            values,
            SETTING_KEY_INTELLIGENCE_FORECAST_LOOKBACK_DAYS,
            28,
            7,
            366,
        ),
        forecast_min_days=_bounded_integer(
            values,
            SETTING_KEY_INTELLIGENCE_FORECAST_MIN_DAYS,
            3,
            1,
            52,
        ),
        long_pending_hours=_bounded_integer(
            values,
            SETTING_KEY_INTELLIGENCE_LONG_PENDING_HOURS,
            24,
            1,
            720,
        ),
        stale_after_seconds=stale_after_seconds,
    )
