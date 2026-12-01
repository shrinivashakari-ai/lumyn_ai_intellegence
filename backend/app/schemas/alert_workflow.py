from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class ComplaintCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    description: str = Field(min_length=10, max_length=4000)
    priority: Literal["critical", "high", "medium", "low"]
    confirmed: Literal[True]


class AlertResolveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    confirmed_resolved: Literal[True]


class ComplaintResponse(BaseModel):
    reference: str
    alert_ref: str
    description: str
    priority: str
    status: str
    assigned_technician: str | None
    created_at: str


class ComplaintUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["open", "in_progress", "resolved"] | None = None
    assigned_technician: str | None = Field(default=None, max_length=160)
