"""Schemas for Floor Plan Playback frames API."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class FloorPlaybackFramesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    floor_id: int
    playback_type: str = "energy"
    metric: str = "energy_savings"
    interval: str = "15min"
    start: str
    end: str


class FloorPlaybackFramesResponse(BaseModel):
    frames: list[dict[str, Any]] = Field(default_factory=list)
    meta: dict[str, Any] = Field(default_factory=dict)
