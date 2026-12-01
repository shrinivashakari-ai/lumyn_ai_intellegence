from __future__ import annotations

import calendar
import re
from datetime import date, datetime, time, timedelta, tzinfo
from typing import Any, Optional
from zoneinfo import ZoneInfo

_MONTHS = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}
_MONTH_PATTERN = "|".join(sorted(_MONTHS, key=len, reverse=True))
_DAY_PATTERN = r"\d{1,2}(?:st|nd|rd|th)?"
_DATE_TOKEN_PATTERN = (
    rf"(?:20\d{{2}}-\d{{2}}-\d{{2}}|"
    rf"{_DAY_PATTERN}\s+(?:{_MONTH_PATTERN})(?:\s+20\d{{2}})?|"
    rf"(?:{_MONTH_PATTERN})\s+{_DAY_PATTERN}(?:,?\s+20\d{{2}})?)"
)


def _parse_date_token(
    value: str,
    default_year: int | None = None,
) -> tuple[date | None, str | None]:
    token = value.strip().casefold()
    if re.fullmatch(r"20\d{2}-\d{2}-\d{2}", token):
        try:
            return date.fromisoformat(token), None
        except ValueError:
            return None, "A requested calendar date is invalid."

    match = re.fullmatch(
        rf"(?:(\d{{1,2}})(?:st|nd|rd|th)?\s+({_MONTH_PATTERN})|"
        rf"({_MONTH_PATTERN})\s+(\d{{1,2}})(?:st|nd|rd|th)?)(?:,?\s+(20\d{{2}}))?",
        token,
    )
    if not match:
        return None, "Please provide both dates in an unambiguous format."
    day = int(match.group(1) or match.group(4))
    month = _MONTHS[match.group(2) or match.group(3)]
    year = match.group(5) or (str(default_year) if default_year else None)
    if year is None:
        return None, "Please include the year for each date."
    try:
        return date(int(year), month, day), None
    except ValueError:
        return None, "A requested calendar date is invalid."


def _explicit_period(
    start_token: str,
    end_token: str,
    today: date,
    *,
    infer_shared_year: bool = False,
) -> dict[str, Any]:
    explicit_year = (
        re.search(r"\b(20\d{2})\b", end_token)
        or re.search(r"\b(20\d{2})\b", start_token)
        if infer_shared_year
        else None
    )
    default_year = int(explicit_year.group(1)) if explicit_year else None
    start, start_error = _parse_date_token(start_token, default_year)
    end, end_error = _parse_date_token(end_token, default_year)
    if start_error or end_error:
        reason = start_error or end_error
        return {
            "supported": False,
            "needs_clarification": "include the year" in str(reason).casefold()
            or "provide both dates" in str(reason).casefold(),
            "reason": reason,
        }
    if start is None or end is None:
        return {
            "supported": False,
            "needs_clarification": True,
            "reason": "Please provide both start and end dates, including their years.",
        }
    if start > end:
        return {
            "supported": False,
            "reason": "The requested start date must be on or before the end date.",
        }
    if end > today:
        return {
            "supported": False,
            "reason": "The requested date range includes a future date.",
        }
    inclusive_days = (end - start).days + 1
    if inclusive_days > 366:
        return {
            "supported": False,
            "reason": "Historical reporting ranges cannot exceed 366 inclusive dates.",
        }
    return {
        "supported": True,
        "time_range": "custom",
        "start_date": start,
        "end_date": end,
        "inclusive_days": inclusive_days,
        "label": f"{start.isoformat()} through {end.isoformat()}",
    }


def _today() -> date:
    return date.today()


def parse_reporting_period(question: str, *, today: Optional[date] = None) -> dict[str, Any]:
    """Resolve reporting periods using the caller-provided site-local date."""
    today = today or _today()
    normalized = question.casefold()

    compares_weeks = (
        "compare" in normalized
        and "this week" in normalized
        and any(marker in normalized for marker in ("last week", "previous week"))
    )
    compares_months = (
        "compare" in normalized
        and "this month" in normalized
        and any(marker in normalized for marker in ("last month", "previous month"))
    )
    if compares_weeks or compares_months:
        return {
            "supported": False,
            "needs_clarification": True,
            "reason": (
                "This report supports one reporting period per request, so it cannot "
                "verify a two-period comparison yet. Ask for each period separately."
            ),
        }

    requests_unspecified_period = bool(
        re.search(r"\b(?:selected|specified|chosen)\s+(?:date\s+)?(?:day|date\s+range)\b", normalized)
        or re.search(r"\bdate\s+range\b", normalized)
    )
    if requests_unspecified_period and not re.search(
        rf"{_DATE_TOKEN_PATTERN}|"
        r"\b(?:today|yesterday|this week|last week|previous week|this month|last month|previous month|"
        r"last \d+ (?:hours?|days?|weeks?|months?))\b",
        normalized,
    ):
        return {
            "supported": False,
            "needs_clarification": True,
            "reason": "Please specify the date or start and end dates for the requested report.",
        }

    if (
        "compare" in normalized
        and "yesterday" in normalized
        and re.search(r"\btoday\b", normalized)
    ):
        yesterday = today - timedelta(days=1)
        return {
            "supported": True,
            "time_range": "this_day",
            "start_date": None,
            "end_date": None,
            "label": "today",
            "comparison": {
                "time_range": "custom",
                "start_date": yesterday,
                "end_date": yesterday,
                "label": "yesterday",
            },
        }

    weekday_match = re.search(
        r"\blast\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b",
        normalized,
    )
    if weekday_match:
        weekdays = (
            "monday", "tuesday", "wednesday", "thursday",
            "friday", "saturday", "sunday",
        )
        weekday = weekdays.index(weekday_match.group(1))
        days_back = (today.weekday() - weekday) % 7 or 7
        resolved = today - timedelta(days=days_back)
        return {
            "supported": True,
            "time_range": "custom",
            "start_date": resolved,
            "end_date": resolved,
            "label": resolved.isoformat(),
        }

    explicit_range = re.search(
        rf"\b(?:(?:from|between)\s+)?({_DATE_TOKEN_PATTERN})"
        rf"\s+(?:to|through|until|and)\s+({_DATE_TOKEN_PATTERN})\b",
        normalized,
    )
    if explicit_range:
        return _explicit_period(
            explicit_range.group(1),
            explicit_range.group(2),
            today,
        )

    incomplete_range = re.search(
        rf"\b(?:from|between)\b.*(?:{_DATE_TOKEN_PATTERN})",
        normalized,
    )
    if incomplete_range:
        return {
            "supported": False,
            "needs_clarification": True,
            "reason": "Please provide both start and end dates, including their years.",
        }

    month_day = re.search(
        r"\b(\d{1,2})\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|"
        r"may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|"
        r"nov(?:ember)?|dec(?:ember)?)\s+(20\d{2})\b",
        normalized,
    )
    if month_day:
        month_names = {
            "jan": 1,
            "feb": 2,
            "mar": 3,
            "apr": 4,
            "may": 5,
            "jun": 6,
            "jul": 7,
            "aug": 8,
            "sep": 9,
            "oct": 10,
            "nov": 11,
            "dec": 12,
        }
        day = int(month_day.group(1))
        year = int(month_day.group(2))
        token = re.search(
            r"(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)",
            month_day.group(0),
        )
        month = month_names[token.group(1)] if token else 1
        try:
            resolved = date(year, month, day)
        except ValueError:
            return {"supported": False, "reason": "The requested calendar date is invalid."}
        if resolved > today:
            return {"supported": False, "reason": "The requested date is in the future."}
        return {
            "supported": True,
            "time_range": "custom",
            "start_date": resolved,
            "end_date": resolved,
            "label": resolved.isoformat(),
        }

    month_day_without_year = re.search(
        rf"\b(?:{_DAY_PATTERN}\s+(?:{_MONTH_PATTERN})|"
        rf"(?:{_MONTH_PATTERN})\s+{_DAY_PATTERN})\b",
        normalized,
    )
    if month_day_without_year:
        return {
            "supported": False,
            "needs_clarification": True,
            "reason": "Please include the year for the requested date.",
        }

    month_year = re.search(
        rf"\b({_MONTH_PATTERN})\s*,?\s+(20\d{{2}})\b",
        normalized,
    )
    if month_year:
        month = _MONTHS[month_year.group(1)]
        year = int(month_year.group(2))
        month_start = date(year, month, 1)
        month_end = date(year, month, calendar.monthrange(year, month)[1])
        if month_start > today:
            return {
                "supported": False,
                "reason": "The requested calendar month is in the future.",
            }
        if month_end > today:
            return {
                "supported": False,
                "reason": (
                    "The requested calendar month has not ended; use month to date "
                    "for a partial current-month report."
                ),
            }
        return {
            "supported": True,
            "time_range": "custom",
            "start_date": month_start,
            "end_date": month_end,
            "inclusive_days": (month_end - month_start).days + 1,
            "label": f"{calendar.month_name[month]} {year}",
        }

    relative = re.search(
        r"\b(?:last|past)\s+(\d+)\s+(hours?|days?|weeks?|months?)\b",
        normalized,
    )
    if relative:
        amount = int(relative.group(1))
        unit = relative.group(2)
        if unit.startswith("hour"):
            if amount > 168:
                return {
                    "supported": False,
                    "reason": "Hour ranges longer than 168 hours are not supported.",
                }
            end = today
            start = today - timedelta(days=1 if amount <= 24 else min(7, (amount // 24) + 1))
            return {
                "supported": True,
                "time_range": "custom",
                "start_date": start,
                "end_date": end,
                "label": f"last {amount} hours (approximate day window)",
                "relative_hours": amount,
            }
        if unit.startswith("day"):
            if amount > 366:
                return {
                    "supported": False,
                    "reason": "Day ranges longer than 366 days are not supported.",
                }
            end = today - timedelta(days=1) if "yesterday" not in normalized else today
            if "last" in relative.group(0) or "past" in relative.group(0):
                end = today
            start = end - timedelta(days=amount - 1)
            return {
                "supported": True,
                "time_range": "custom",
                "start_date": start,
                "end_date": end,
                "label": f"{start.isoformat()} through {end.isoformat()}",
            }
        if unit.startswith("week"):
            end = today
            start = end - timedelta(days=amount * 7 - 1)
            return {
                "supported": True,
                "time_range": "custom",
                "start_date": start,
                "end_date": end,
                "label": f"{start.isoformat()} through {end.isoformat()}",
            }
        if unit.startswith("month"):
            end = today
            start = end - timedelta(days=min(amount * 31, 366))
            return {
                "supported": False,
                "reason": "Multi-month relative ranges are ambiguous; use explicit ISO dates.",
            }

    if "last 24 hours" in normalized or "past 24 hours" in normalized:
        return {
            "supported": True,
            "time_range": "custom",
            "start_date": today - timedelta(days=1),
            "end_date": today,
            "label": "last 24 hours (approximate day window)",
            "relative_hours": 24,
        }
    if "last 7 days" in normalized or "past 7 days" in normalized:
        start = today - timedelta(days=6)
        return {
            "supported": True,
            "time_range": "custom",
            "start_date": start,
            "end_date": today,
            "label": f"{start.isoformat()} through {today.isoformat()}",
        }
    if "last 30 days" in normalized or "past 30 days" in normalized:
        start = today - timedelta(days=29)
        return {
            "supported": True,
            "time_range": "custom",
            "start_date": start,
            "end_date": today,
            "label": f"{start.isoformat()} through {today.isoformat()}",
        }

    if "yesterday" in normalized:
        yesterday = today - timedelta(days=1)
        return {
            "supported": True,
            "time_range": "custom",
            "start_date": yesterday,
            "end_date": yesterday,
            "label": yesterday.isoformat(),
        }
    if "last week" in normalized or "previous week" in normalized:
        this_week_start = today - timedelta(days=(today.weekday() + 1) % 7)
        last_week_end = this_week_start - timedelta(days=1)
        last_week_start = last_week_end - timedelta(days=6)
        return {
            "supported": True,
            "time_range": "custom",
            "start_date": last_week_start,
            "end_date": last_week_end,
            "label": f"{last_week_start.isoformat()} through {last_week_end.isoformat()}",
        }
    if "last month" in normalized or "previous month" in normalized:
        month_end = today.replace(day=1) - timedelta(days=1)
        month_start = month_end.replace(day=1)
        return {
            "supported": True,
            "time_range": "custom",
            "start_date": month_start,
            "end_date": month_end,
            "label": f"{month_start.isoformat()} through {month_end.isoformat()}",
        }
    for marker, time_range in (
        ("this week", "this_week"),
        ("this month", "this_month"),
        ("month to date", "this_month"),
        ("this year", "this_year"),
    ):
        if marker in normalized:
            return {
                "supported": True,
                "time_range": time_range,
                "start_date": None,
                "end_date": None,
                "label": marker,
            }
    if re.search(r"\btoday\b", normalized):
        return {
            "supported": True,
            "time_range": "this_day",
            "start_date": None,
            "end_date": None,
            "label": "today",
        }
    return {
        "supported": True,
        "time_range": "this_day",
        "start_date": None,
        "end_date": None,
        "label": "today (default reporting period)",
    }


def parse_after_hours_reporting_period(
    question: str,
    *,
    today: Optional[date] = None,
    parsed_period: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """Resolve date periods for after-hours history without changing other reports."""
    today = today or _today()
    normalized = question.casefold()

    weekday_prefix = (
        r"(?:(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)"
        r"\s*,?\s*)?"
    )
    explicit_range = re.search(
        rf"\b(?:(?:from|between)\s+)?{weekday_prefix}({_DATE_TOKEN_PATTERN})"
        rf"\s+(?:to|through|until|and)\s+{weekday_prefix}"
        rf"({_DATE_TOKEN_PATTERN})\b",
        normalized,
    )
    if explicit_range:
        return _explicit_period(
            explicit_range.group(1),
            explicit_range.group(2),
            today,
            infer_shared_year=True,
        )

    previous_week = re.search(
        r"\b(?:last|previous)\s+week\b|"
        r"\blast\s+monday\s+(?:to|through|until|and)\s+sunday\b",
        normalized,
    )
    if previous_week:
        week_start = today - timedelta(days=today.weekday() + 7)
        week_end = week_start + timedelta(days=6)
        return {
            "supported": True,
            "time_range": "custom",
            "start_date": week_start,
            "end_date": week_end,
            "label": (
                f"Previous calendar week ({week_start.isoformat()} through "
                f"{week_end.isoformat()})"
            ),
        }

    if re.search(r"\bthis\s+week\b", normalized):
        week_start = today - timedelta(days=today.weekday())
        return {
            "supported": True,
            "time_range": "custom",
            "start_date": week_start,
            "end_date": today,
            "label": f"This week to date ({week_start.isoformat()} through {today.isoformat()})",
        }

    if re.search(r"\bpast\s+week\b", normalized):
        week_start = today - timedelta(days=6)
        return {
            "supported": True,
            "time_range": "custom",
            "start_date": week_start,
            "end_date": today,
            "label": f"Past 7 calendar days ({week_start.isoformat()} through {today.isoformat()})",
        }

    if re.search(r"\b(?:specific|selected|specified)\s+period\b", normalized) and not re.search(
        rf"{_DATE_TOKEN_PATTERN}\s+(?:to|through|until|and)\s+{_DATE_TOKEN_PATTERN}\b",
        normalized,
    ):
        return {
            "supported": False,
            "needs_clarification": True,
            "reason": (
                "Please provide the start and end dates for the historical "
                "after-hours report."
            ),
        }

    period = parsed_period or parse_reporting_period(question, today=today)
    if period.get("relative_hours") is not None:
        return {
            "supported": False,
            "reason": (
                "Historical after-hours reports require calendar dates; provide "
                "a date range or a calendar period."
            ),
        }
    return period


def json_safe_period(period: dict[str, Any] | None) -> dict[str, Any] | None:
    """Copy a reporting period for API responses and SQLite metadata."""
    if not period:
        return period
    copied = dict(period)
    for key in ("start_date", "end_date"):
        value = copied.get(key)
        if isinstance(value, date):
            copied[key] = value.isoformat()
    comparison = copied.get("comparison")
    if isinstance(comparison, dict):
        copied["comparison"] = json_safe_period(comparison)
    return copied


def period_to_datetimes(
    period: dict[str, Any],
    *,
    now: Optional[datetime] = None,
    timezone_name: str = "UTC",
    database_timezone: Optional[tzinfo] = None,
) -> tuple[datetime, datetime]:
    """Convert inclusive local dates to half-open naive database-local bounds."""
    site_timezone = ZoneInfo(timezone_name)
    if now is None:
        now = datetime.now(site_timezone)
    elif now.tzinfo is None:
        now = now.replace(tzinfo=site_timezone)
    else:
        now = now.astimezone(site_timezone)

    time_range = period.get("time_range") or "this_day"
    if time_range == "this_day":
        start_day = now.date()
        end_day = start_day
    elif time_range == "this_week":
        start_day = now.date() - timedelta(days=(now.weekday() + 1) % 7)
        end_day = start_day + timedelta(days=6)
    elif time_range == "this_month":
        start_day = now.date().replace(day=1)
        next_month = (
            start_day.replace(year=start_day.year + 1, month=1)
            if start_day.month == 12
            else start_day.replace(month=start_day.month + 1)
        )
        end_day = next_month - timedelta(days=1)
    elif time_range == "this_year":
        start_day = now.date().replace(month=1, day=1)
        end_day = now.date().replace(month=12, day=31)
    elif time_range == "custom":
        raw_start = period.get("start_date")
        raw_end = period.get("end_date")
        if not raw_start or not raw_end:
            raise ValueError("Custom period requires start_date and end_date")
        start_day = (
            raw_start
            if isinstance(raw_start, date)
            else date.fromisoformat(str(raw_start))
        )
        end_day = (
            raw_end
            if isinstance(raw_end, date)
            else date.fromisoformat(str(raw_end))
        )
    else:
        raise ValueError(f"Unsupported time_range: {time_range}")

    start = datetime.combine(start_day, time.min, tzinfo=site_timezone)
    end_exclusive = datetime.combine(
        end_day + timedelta(days=1),
        time.min,
        tzinfo=site_timezone,
    )

    def database_local(bound: datetime) -> datetime:
        converted = bound.astimezone(database_timezone) if database_timezone else bound.astimezone()
        return converted.replace(tzinfo=None)

    return database_local(start), database_local(end_exclusive)
