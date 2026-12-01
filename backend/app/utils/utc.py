from datetime import datetime, timezone

from sqlalchemy import inspect
from sqlalchemy.exc import NoInspectionAvailable


def iso_utc(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None or value.utcoffset() is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat()


def utc_datetime_for_column(record, field_name: str, value: datetime) -> datetime:
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("UTC timestamp must be timezone-aware.")

    value = value.astimezone(timezone.utc)
    try:
        column_type = inspect(record).mapper.columns[field_name].type
    except NoInspectionAvailable:
        return value

    if not getattr(column_type, "timezone", False):
        return value.replace(tzinfo=None)
    return value
