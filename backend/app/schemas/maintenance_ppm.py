from datetime import date
import re
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, field_validator


class MaintenanceScheduleCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    site_name: str = Field(min_length=1, max_length=160)
    site_details: str | None = Field(default=None, max_length=2000)
    service_provider: str = Field(min_length=1, max_length=160)
    service_provider_contact_name: str | None = Field(default=None, max_length=160)
    service_provider_contact_email: str = Field(min_length=3, max_length=254)
    scheduled_date: date
    maintenance_type: str = Field(min_length=1, max_length=160)
    site_timezone: str = Field(min_length=1, max_length=64)
    recurrence: Literal["once", "quarterly"] = "quarterly"

    @field_validator(
        "site_name",
        "service_provider",
        "service_provider_contact_email",
        "maintenance_type",
        "site_timezone",
    )
    @classmethod
    def trim_required_values(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("This value must not be blank.")
        return value

    @field_validator("service_provider_contact_email")
    @classmethod
    def validate_contact_email(cls, value: str) -> str:
        value = value.strip()
        if not re.fullmatch(r"[^@\s]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,63}", value):
            raise ValueError("A valid configured service-provider email is required.")
        return value

    @field_validator("site_timezone")
    @classmethod
    def validate_timezone(cls, value: str) -> str:
        value = value.strip()
        try:
            ZoneInfo(value)
        except (ValueError, ZoneInfoNotFoundError):
            raise ValueError("A valid IANA site timezone is required.") from None
        return value


class MaintenanceScheduleUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    site_name: str | None = Field(default=None, min_length=1, max_length=160)
    site_details: str | None = Field(default=None, max_length=2000)
    service_provider: str | None = Field(default=None, min_length=1, max_length=160)
    service_provider_contact_name: str | None = Field(default=None, max_length=160)
    service_provider_contact_email: str | None = Field(default=None, min_length=3, max_length=254)
    scheduled_date: date | None = None
    maintenance_type: str | None = Field(default=None, min_length=1, max_length=160)
    site_timezone: str | None = Field(default=None, min_length=1, max_length=64)


class MaintenanceConfirmation(BaseModel):
    model_config = ConfigDict(extra="forbid")

    confirmed: bool
