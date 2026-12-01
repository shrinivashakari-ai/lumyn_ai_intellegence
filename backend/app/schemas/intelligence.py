from __future__ import annotations

from datetime import datetime
from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field


ReportModule = Literal[
    "occupancy",
    "energy",
    "alarms",
    "alerts",
    "device_health",
    "processor_firmware",
    "processor_inventory",
    "after_hours_meeting_rooms",
    "shades",
    "schedules",
    "system_health",
    "area_utilisation",
]


class IntelligenceReportGroup(BaseModel):
    model_config = ConfigDict(extra="forbid")

    floor_id: Optional[int] = None
    floor_name: str
    summary: dict[str, Any] = Field(default_factory=dict)
    records: list[dict[str, Any]] = Field(default_factory=list)


class IntelligenceReportSource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: str
    captured_at: Optional[datetime] = None


class IntelligenceReport(BaseModel):
    model_config = ConfigDict(extra="forbid")

    module: ReportModule
    title: str
    captured_at: datetime
    filters: dict[str, Any] = Field(default_factory=dict)
    summary: dict[str, Any] = Field(default_factory=dict)
    groups: list[IntelligenceReportGroup] = Field(default_factory=list)
    records: list[dict[str, Any]] = Field(default_factory=list)
    data_quality: dict[str, Any] = Field(default_factory=dict)
    sources: list[IntelligenceReportSource] = Field(default_factory=list)
    availability: Literal["available", "partial", "unavailable"] = "available"


class IntelligenceChatResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    answer: str
    intent: str
    content_type: Literal["plain_text", "structured_report"] = "plain_text"
    scope: dict[str, Any]
    captured_at: datetime
    evidence: list[dict[str, Any]] = Field(default_factory=list)
    sources: list[dict[str, Any]] = Field(default_factory=list)
    report: Optional[IntelligenceReport] = None
    reports: Optional[list[IntelligenceReport]] = None
    model: Optional[dict[str, Any]] = None
    schema_version: int = 1
