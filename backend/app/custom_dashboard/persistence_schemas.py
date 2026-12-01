from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class DashboardCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    description: str | None = None
    dashboard_type: str
    variant_slug: str = "customized"
    is_template: bool = False
    slug: str | None = None
    allow_duplicate: bool = False


class DashboardSummary(BaseModel):
    id: int
    name: str
    description: str | None = None
    dashboard_type: str
    variant_slug: str
    slug: str = "default"
    visibility: str = "private"
    is_template: bool
    is_default_template: bool = False
    created_by_user_id: int | None = None
    owner_user_id: int | None = None
    shared_scope_type: str | None = None
    shared_scope_id: int | None = None
    cloned_from_template_id: int | None = None
    access_level: str | None = None
    widget_count: int = 0
    created_at: datetime | None = None
    updated_at: datetime | None = None


class DashboardListResponse(BaseModel):
    dashboards: list[DashboardSummary]
    import_completed: bool = False


class WidgetLayout(BaseModel):
    model_config = ConfigDict(extra="forbid")

    x: int = 0
    y: int = 0
    w: int = 6
    h: int = 4


class WidgetCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str
    widget_type: str | None = None
    visualization: str | None = None
    query_config: dict[str, Any] | None = None
    chart_config: dict[str, Any] | None = None
    playback_config: dict[str, Any] | None = None
    legacy_config: dict[str, Any] | None = None
    layout: dict[str, Any] | None = None
    sort_order: int | None = None
    refresh_interval_seconds: int | None = None
    external_id: str | None = None
    page: str | None = None
    dashboard_id: int | None = None


class WidgetUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = None
    visualization: str | None = None
    query_config: dict[str, Any] | None = None
    chart_config: dict[str, Any] | None = None
    playback_config: dict[str, Any] | None = None
    legacy_config: dict[str, Any] | None = None
    layout: dict[str, Any] | None = None
    sort_order: int | None = None
    refresh_interval_seconds: int | None = None
    enabled: bool | None = None


class WidgetResponse(BaseModel):
    id: str
    widget_db_id: int
    dashboard_id: int
    title: str
    name: str
    widget_type: str
    visualization: str | None = None
    graph_type: str | None = None
    page: str
    query_config: dict[str, Any] | None = None
    chart_config: dict[str, Any] | None = None
    playback_config: dict[str, Any] | None = None
    legacy_config: dict[str, Any] | None = None
    api_path: str | None = None
    layout: dict[str, Any] | None = None
    sort_order: int = 0
    refresh_interval_seconds: int = 300
    last_refreshed_at: datetime | None = None
    enabled: bool = True
    is_system: bool = False
    system_key: str | None = None
    floor_ids: list[int] | None = None
    area_ids: list[int] | None = None
    group_scope: str | None = None
    scoped_group_ids: list[int] | None = None
    is_area_group_widget: bool | None = None
    custom_area_group_ids: list[int] | None = None


class DashboardDetailResponse(BaseModel):
    id: int
    name: str
    description: str | None = None
    dashboard_type: str
    variant_slug: str
    slug: str = "default"
    visibility: str = "private"
    is_template: bool
    access_level: str | None = None
    widgets: list[WidgetResponse]


class DashboardManagerResponse(BaseModel):
    my_dashboards: list[DashboardSummary]
    templates: list[DashboardSummary]
    shared_with_me: list[DashboardSummary]


class SaveAsTemplateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    shared_scope_type: str | None = None
    shared_scope_id: int | None = None
    is_default_template: bool = False


class TemplateCloneRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    slug: str | None = None
    variant_slug: str | None = None
    dashboard_type: str | None = None


class DashboardShareCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    share_type: str
    share_target_id: int | None = None
    share_target_key: str | None = None
    permission: str = "view"


class DashboardShareResponse(BaseModel):
    id: int
    dashboard_id: int
    share_type: str
    share_target_id: int = 0
    share_target_key: str | None = None
    permission: str
    created_by_user_id: int | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)


class LocalGraphImportItem(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: str | None = None
    name: str | None = None
    title: str | None = None
    page: str | None = None
    graph_type: str | None = None
    visualization: str | None = None
    api_path: str | None = None
    query_config: dict[str, Any] | None = None
    chart_config: dict[str, Any] | None = None
    playback_config: dict[str, Any] | None = None
    layout: dict[str, Any] | None = None
    floor_ids: list[int] | None = None
    area_ids: list[int] | None = None
    group_scope: str | None = None
    scoped_group_ids: list[int] | None = None
    is_area_group_widget: bool | None = None
    custom_area_group_ids: list[int] | None = None


class ImportLocalRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    variant_slug: str = "customized"
    graphs: list[LocalGraphImportItem] = Field(default_factory=list)


class ImportLocalResponse(BaseModel):
    imported_count: int
    skipped_count: int
    variant_slug: str
    dashboards: list[DashboardSummary]
