"""CRUD and import logic for custom dashboard persistence."""

from __future__ import annotations

import secrets
from typing import Any

from sqlalchemy.orm import Session, joinedload
from sqlalchemy.sql import func

from app.custom_dashboard.dashboard_access_service import can_edit_dashboard, can_view_dashboard
from app.custom_dashboard.governance_constants import VISIBILITY_PRIVATE
from app.custom_dashboard.dashboard_access_service import is_dashboard_active
from app.custom_dashboard.dashboard_audit import log_dashboard_audit, log_widget_modified
from app.custom_dashboard.persistence_models import (
    CustomDashboardImportState,
    Dashboard,
    DashboardWidget,
)
from app.custom_dashboard.persistence_schemas import (
    DashboardCreateRequest,
    DashboardDetailResponse,
    DashboardListResponse,
    DashboardSummary,
    ImportLocalRequest,
    ImportLocalResponse,
    WidgetCreateRequest,
    WidgetResponse,
    WidgetUpdateRequest,
)
from app.models.user_model import User

DEFAULT_DASHBOARD_NAMES = {
    "energy": "Energy Dashboard",
    "space": "Space Dashboard",
    "custom": "Custom Dashboard",
}

DEFAULT_LIVE_REFRESH_SECONDS = 300
DEFAULT_HISTORICAL_REFRESH_SECONDS = 3600


def resolve_default_refresh_interval(
    *,
    widget_type: str,
    page: str,
    query_config: dict[str, Any] | None = None,
) -> int:
    granularity = str((query_config or {}).get("granularity") or "day").lower()
    if widget_type == "custom_chart" and granularity == "hour":
        return DEFAULT_LIVE_REFRESH_SECONDS
    if page == "energy" and widget_type == "legacy_api":
        return DEFAULT_LIVE_REFRESH_SECONDS
    return DEFAULT_HISTORICAL_REFRESH_SECONDS


def _new_external_id() -> str:
    return f"{int(__import__('time').time() * 1000)}_{secrets.token_hex(4)}"


def _normalize_page(value: str | None) -> str:
    page = str(value or "energy").strip().lower()
    if page in {"energy", "space", "custom"}:
        return page
    return "energy"


def _widget_type_from_graph(graph: dict[str, Any]) -> str:
    if graph.get("playback_config") or graph.get("type") == "floor_plan_playback":
        return "floor_plan_playback"
    if graph.get("query_config") and isinstance(graph["query_config"], dict):
        if graph["query_config"].get("dataset"):
            return "custom_chart"
    if graph.get("type") == "custom_chart":
        return "custom_chart"
    return "legacy_api"


def _merge_playback_into_legacy(
    legacy: dict[str, Any] | None,
    playback_config: dict[str, Any] | None,
) -> dict[str, Any] | None:
    """Persist playback_config inside legacy_config JSON (no DB column migration)."""
    merged: dict[str, Any] = dict(legacy or {})
    if playback_config:
        merged["playback_config"] = playback_config
        merged.setdefault("graph_type", "floor_plan_playback")
    return merged or None


def _playback_from_legacy(legacy: dict[str, Any] | None) -> dict[str, Any] | None:
    if not legacy or not isinstance(legacy, dict):
        return None
    cfg = legacy.get("playback_config")
    return cfg if isinstance(cfg, dict) else None


def _legacy_config_from_graph(graph: dict[str, Any]) -> dict[str, Any] | None:
    """Build legacy_config JSON for storage.

    Semantic ``custom_chart`` widgets previously returned ``None``, which dropped
    ``group_scope`` / ``scoped_group_ids`` on save. Area filters survive in
    ``query_config.filters``; group picks do not — so ≤4 Special/User group
    line charts collapsed to combined on the Energy dashboard.
    """
    is_custom_chart = _widget_type_from_graph(graph) == "custom_chart"
    legacy: dict[str, Any] = {}

    if not is_custom_chart:
        if graph.get("api_path"):
            legacy["api_path"] = graph["api_path"]
        if graph.get("graph_type"):
            legacy["graph_type"] = graph["graph_type"]
        if graph.get("playback_config"):
            legacy["playback_config"] = graph["playback_config"]
            legacy["graph_type"] = "floor_plan_playback"

    # Scope fields are required for both legacy and semantic widgets.
    for key in (
        "floor_ids",
        "area_ids",
        "group_scope",
        "scoped_group_ids",
        "is_area_group_widget",
        "custom_area_group_ids",
    ):
        if graph.get(key) is not None:
            legacy[key] = graph[key]

    if graph.get("legacy_config") and isinstance(graph["legacy_config"], dict):
        # Existing legacy wins as base; explicit graph keys above override.
        legacy = {**graph["legacy_config"], **legacy}
        if is_custom_chart:
            # Keep only scope-related keys for semantic charts (no api_path).
            allowed = {
                "floor_ids",
                "area_ids",
                "group_scope",
                "scoped_group_ids",
                "is_area_group_widget",
                "custom_area_group_ids",
            }
            legacy = {k: v for k, v in legacy.items() if k in allowed}

    return legacy or None


def _graph_to_widget_create(graph: dict[str, Any], *, page: str) -> WidgetCreateRequest:
    title = str(graph.get("title") or graph.get("name") or "Custom Chart").strip()
    widget_type = _widget_type_from_graph(graph)
    visualization = graph.get("visualization") or graph.get("graph_type") or "bar"
    playback_config = graph.get("playback_config")
    legacy = _legacy_config_from_graph(graph)
    if playback_config:
        legacy = _merge_playback_into_legacy(legacy, playback_config)
        visualization = "floor_plan_playback"

    return WidgetCreateRequest(
        title=title,
        widget_type=widget_type,
        visualization=str(visualization),
        query_config=None if playback_config else graph.get("query_config"),
        chart_config=None if playback_config else graph.get("chart_config"),
        playback_config=playback_config,
        legacy_config=legacy,
        layout=graph.get("layout"),
        external_id=str(graph.get("id") or _new_external_id()),
        page=page,
    )


def _with_default_time_range(query_config: dict[str, Any] | None) -> dict[str, Any] | None:
    """Ensure Custom-time semantic widgets expose time_range.preset in API responses.

    Older Compare Locations widgets only stored granularity (e.g. \"day\"), so the
    UI Duration fell back to This Month while the payload looked like a day bucket.
    """
    if not isinstance(query_config, dict):
        return query_config
    if query_config.get("time_range") is not None:
        return query_config
    fs = query_config.get("filter_sources")
    if isinstance(fs, dict) and fs.get("time") == "dashboard":
        return query_config
    return {**query_config, "time_range": {"preset": "this-month"}}


def widget_to_response(widget: DashboardWidget, *, page: str) -> WidgetResponse:
    legacy = widget.legacy_config or {}
    external_id = widget.external_id or str(widget.id)
    visualization = widget.visualization or legacy.get("graph_type") or "bar"
    playback_config = _playback_from_legacy(legacy)
    query_config = widget.query_config if isinstance(widget.query_config, dict) else {}
    query_config = _with_default_time_range(query_config) or query_config

    # Prefer top-level legacy scope; fall back to query_config dual-write used by
    # semantic group time charts (≤4 Special/User group separate series).
    group_scope = legacy.get("group_scope")
    if group_scope is None:
        group_scope = query_config.get("group_scope")
    scoped_group_ids = legacy.get("scoped_group_ids")
    if scoped_group_ids is None:
        scoped_group_ids = query_config.get("scoped_group_ids")

    return WidgetResponse(
        id=external_id,
        widget_db_id=widget.id,
        dashboard_id=widget.dashboard_id,
        title=widget.title,
        name=widget.title,
        widget_type=widget.widget_type,
        visualization=visualization,
        graph_type=visualization,
        page=page,
        query_config=query_config,
        chart_config=widget.chart_config,
        playback_config=playback_config,
        legacy_config=widget.legacy_config,
        api_path=legacy.get("api_path"),
        layout=widget.layout,
        sort_order=widget.sort_order or 0,
        refresh_interval_seconds=widget.refresh_interval_seconds or DEFAULT_LIVE_REFRESH_SECONDS,
        last_refreshed_at=widget.last_refreshed_at,
        enabled=widget.enabled,
        is_system=bool(getattr(widget, "is_system", False)),
        system_key=getattr(widget, "system_key", None),
        floor_ids=legacy.get("floor_ids"),
        area_ids=legacy.get("area_ids"),
        group_scope=group_scope,
        scoped_group_ids=scoped_group_ids,
        is_area_group_widget=legacy.get("is_area_group_widget"),
        custom_area_group_ids=legacy.get("custom_area_group_ids"),
    )


def _dashboard_summary(db: Session, dashboard: Dashboard) -> DashboardSummary:
    widget_count = (
        db.query(DashboardWidget)
        .filter(
            DashboardWidget.dashboard_id == dashboard.id,
            DashboardWidget.enabled.is_(True),
        )
        .count()
    )
    return DashboardSummary(
        id=dashboard.id,
        name=dashboard.name,
        description=dashboard.description,
        dashboard_type=dashboard.dashboard_type,
        variant_slug=dashboard.variant_slug,
        slug=dashboard.slug or dashboard.dashboard_type,
        visibility=dashboard.visibility or VISIBILITY_PRIVATE,
        is_template=dashboard.is_template,
        is_default_template=bool(dashboard.is_default_template),
        created_by_user_id=dashboard.created_by_user_id,
        owner_user_id=dashboard.owner_user_id,
        shared_scope_type=dashboard.shared_scope_type,
        shared_scope_id=dashboard.shared_scope_id,
        cloned_from_template_id=dashboard.cloned_from_template_id,
        widget_count=widget_count,
        created_at=dashboard.created_at,
        updated_at=dashboard.updated_at,
    )


def import_completed_for_user(db: Session, user_id: int, variant_slug: str) -> bool:
    row = (
        db.query(CustomDashboardImportState)
        .filter(
            CustomDashboardImportState.owner_user_id == user_id,
            CustomDashboardImportState.variant_slug == variant_slug,
        )
        .one_or_none()
    )
    return row is not None


def list_dashboards(db: Session, user: User, *, variant_slug: str | None = None) -> DashboardListResponse:
    query = db.query(Dashboard).filter(
        Dashboard.owner_user_id == user.id,
        Dashboard.enabled.is_(True),
        Dashboard.deleted_at.is_(None),
    )
    if variant_slug:
        query = query.filter(Dashboard.variant_slug == variant_slug)

    rows = query.order_by(Dashboard.dashboard_type.asc(), Dashboard.id.asc()).all()
    variant = variant_slug or "customized"
    return DashboardListResponse(
        dashboards=[_dashboard_summary(db, row) for row in rows],
        import_completed=import_completed_for_user(db, user.id, variant),
    )


def get_or_create_dashboard(
    db: Session,
    user: User,
    *,
    dashboard_type: str,
    variant_slug: str,
    name: str | None = None,
) -> Dashboard:
    dashboard_type = _normalize_page(dashboard_type)
    row = (
        db.query(Dashboard)
        .filter(
            Dashboard.owner_user_id == user.id,
            Dashboard.dashboard_type == dashboard_type,
            Dashboard.variant_slug == variant_slug,
            Dashboard.is_template.is_(False),
        )
        .one_or_none()
    )
    if row:
        return row

    row = Dashboard(
        owner_user_id=user.id,
        created_by_user_id=user.id,
        name=name or DEFAULT_DASHBOARD_NAMES.get(dashboard_type, "Custom Dashboard"),
        dashboard_type=dashboard_type,
        variant_slug=variant_slug,
        slug=dashboard_type,
        visibility=VISIBILITY_PRIVATE,
        is_template=False,
    )
    db.add(row)
    db.flush()
    return row


def create_dashboard(db: Session, user: User, payload: DashboardCreateRequest) -> DashboardSummary:
    from app.custom_dashboard.governance_service import create_personal_dashboard

    return create_personal_dashboard(db, user, payload)


def get_dashboard_detail(db: Session, user: User, dashboard_id: int) -> DashboardDetailResponse:
    from app.custom_dashboard.governance_service import get_dashboard_detail_with_access

    return get_dashboard_detail_with_access(db, user, dashboard_id)


def _next_sort_order(db: Session, dashboard_id: int) -> int:
    current = (
        db.query(DashboardWidget.sort_order)
        .filter(DashboardWidget.dashboard_id == dashboard_id)
        .order_by(DashboardWidget.sort_order.desc())
        .first()
    )
    return int(current[0] + 1) if current else 0


def create_widget(
    db: Session,
    user: User,
    dashboard_id: int,
    payload: WidgetCreateRequest,
) -> WidgetResponse:
    dashboard = db.query(Dashboard).filter(Dashboard.id == dashboard_id).one_or_none()
    if dashboard is None:
        raise LookupError("Dashboard not found")
    if not can_edit_dashboard(db, user, dashboard):
        raise PermissionError("Dashboard edit access denied")

    # Legacy API-path graphs are import-only; new widgets must use the semantic builder.
    widget_type = payload.widget_type or (
        "floor_plan_playback"
        if payload.playback_config
        else ("custom_chart" if payload.query_config else "legacy_api")
    )
    if widget_type == "custom_chart" and not (
        isinstance(payload.query_config, dict) and payload.query_config.get("dataset")
    ):
        raise ValueError("Semantic charts require a query dataset.")
    if widget_type == "floor_plan_playback" and not (
        payload.playback_config
        or _playback_from_legacy(payload.legacy_config)
    ):
        raise ValueError("Floor-plan playback widgets require playback configuration.")
    if widget_type not in {"custom_chart", "floor_plan_playback"}:
        raise ValueError(
            "Only semantic charts and floor-plan playback widgets can be created."
        )
    external_id = payload.external_id or _new_external_id()
    legacy_config = _merge_playback_into_legacy(payload.legacy_config, payload.playback_config)

    widget = DashboardWidget(
        dashboard_id=dashboard.id,
        external_id=external_id,
        title=payload.title,
        widget_type=widget_type,
        visualization=payload.visualization,
        query_config=None if payload.playback_config else payload.query_config,
        chart_config=None if payload.playback_config else payload.chart_config,
        legacy_config=legacy_config,
        layout=payload.layout,
        sort_order=payload.sort_order if payload.sort_order is not None else _next_sort_order(db, dashboard.id),
        refresh_interval_seconds=payload.refresh_interval_seconds
        or resolve_default_refresh_interval(
            widget_type=widget_type,
            page=dashboard.dashboard_type,
            query_config=payload.query_config,
        ),
        enabled=True,
    )
    db.add(widget)
    db.commit()
    db.refresh(widget)
    log_widget_modified(
        db,
        user_id=user.id,
        dashboard_id=dashboard.id,
        widget_id=widget.external_id or widget.id,
        action="create",
    )
    return widget_to_response(widget, page=dashboard.dashboard_type)


def _widget_variant_rank(dashboard, widget):
    """Prefer the Customized definition, which is the canonical graph editor.

    Legacy rows can have newer timestamps in Basic/Advanced because they were
    imported or touched independently. Timestamp therefore must not override an
    available Customized definition. If no Customized copy exists, the newest
    remaining row wins.
    """
    variant = str(getattr(dashboard, "variant_slug", "") or "").strip().lower()
    variant_priority = {"basic": 0, "advanced": 1, "customized": 2}
    changed_at = widget.updated_at or widget.created_at
    try:
        changed_timestamp = changed_at.timestamp() if changed_at else 0
    except (AttributeError, OSError, OverflowError, ValueError):
        changed_timestamp = 0
    return (
        int(variant == "customized"),
        changed_timestamp,
        variant_priority.get(variant, -1),
        int(widget.id or 0),
    )


def _normalized_widget_title(widget) -> str:
    """Return the case/whitespace-insensitive identity used by the graph editor."""
    title = str(getattr(widget, "title", None) or "").strip().casefold()
    return " ".join(title.split())


def _logical_widget_key(dashboard, widget):
    """Identify legacy cross-variant copies even when their external IDs differ.

    System/catalog widgets are intentionally excluded: their identity is managed
    by the catalog, not by a user-facing title. The slug and page keep separate
    user dashboards independent.
    """
    if bool(getattr(widget, "is_system", False)):
        return None
    title = _normalized_widget_title(widget)
    if not title:
        return None
    return (
        getattr(dashboard, "owner_user_id", None),
        str(getattr(dashboard, "dashboard_type", "") or "").strip().lower(),
        str(getattr(dashboard, "slug", "default") or "default").strip().lower(),
        title,
    )


def _disable_logical_widget_aliases(
    db: Session,
    user: User,
    dashboard: Dashboard,
    widget: DashboardWidget,
    *,
    include_selected: bool = False,
) -> None:
    """Retire stale cross-variant copies of a graph before updating/deleting it.

    Without this cleanup, deleting or renaming the canonical Customized row could
    make an older Basic/Advanced row with a different external ID reappear.
    """
    target_key = _logical_widget_key(dashboard, widget)
    if target_key is None:
        if include_selected:
            widget.enabled = False
        return

    candidates = (
        db.query(DashboardWidget, Dashboard)
        .join(Dashboard, Dashboard.id == DashboardWidget.dashboard_id)
        .filter(
            Dashboard.owner_user_id == user.id,
            Dashboard.is_template.is_(False),
            Dashboard.dashboard_type == dashboard.dashboard_type,
            Dashboard.slug == dashboard.slug,
            Dashboard.enabled.is_(True),
            Dashboard.deleted_at.is_(None),
            DashboardWidget.enabled.is_(True),
        )
        .all()
    )
    for candidate, candidate_dashboard in candidates:
        if _logical_widget_key(candidate_dashboard, candidate) != target_key:
            continue
        is_selected = candidate.id == widget.id
        if is_selected and not include_selected:
            continue
        if not can_edit_dashboard(db, user, candidate_dashboard):
            raise PermissionError("Dashboard edit access denied")
        candidate.enabled = False


def _resolve_widget(db: Session, user: User, widget_ref: str | int) -> DashboardWidget:
    widget: DashboardWidget | None = None
    if isinstance(widget_ref, int) or str(widget_ref).isdigit():
        widget = (
            db.query(DashboardWidget)
            .filter(DashboardWidget.id == int(widget_ref))
            .one_or_none()
        )
    if widget is not None:
        dashboard = db.query(Dashboard).filter(Dashboard.id == widget.dashboard_id).one()
        if not can_view_dashboard(db, user, dashboard):
            raise LookupError("Widget not found")
        if not can_edit_dashboard(db, user, dashboard):
            raise PermissionError("Dashboard edit access denied")
        return widget

    # A migrated graph may have the same external_id in multiple variant
    # dashboards. `.one_or_none()` raises MultipleResultsFound in that case.
    candidates = (
        db.query(DashboardWidget, Dashboard)
        .join(Dashboard, Dashboard.id == DashboardWidget.dashboard_id)
        .filter(
            DashboardWidget.external_id == str(widget_ref),
            DashboardWidget.enabled.is_(True),
        )
        .all()
    )
    accessible = []
    for candidate, dashboard in candidates:
        if not can_view_dashboard(db, user, dashboard):
            continue
        if not can_edit_dashboard(db, user, dashboard):
            continue
        accessible.append((dashboard, candidate))

    if not accessible:
        if candidates:
            raise PermissionError("Dashboard edit access denied")
        raise LookupError("Widget not found")

    dashboard, widget = max(
        accessible,
        key=lambda pair: _widget_variant_rank(pair[0], pair[1]),
    )

    # A legacy alias may have a different external_id from the canonical graph.
    # Resolve that alias to the same logical graph before an edit is applied, so
    # an older Basic/Advanced row cannot be edited while the Customized copy is
    # retired as a side effect.
    logical_key = _logical_widget_key(dashboard, widget)
    if logical_key is not None:
        logical_candidates = (
            db.query(DashboardWidget, Dashboard)
            .join(Dashboard, Dashboard.id == DashboardWidget.dashboard_id)
            .filter(
                Dashboard.owner_user_id == user.id,
                Dashboard.is_template.is_(False),
                Dashboard.dashboard_type == dashboard.dashboard_type,
                Dashboard.slug == dashboard.slug,
                DashboardWidget.enabled.is_(True),
            )
            .all()
        )
        accessible_logical = []
        for candidate, candidate_dashboard in logical_candidates:
            if _logical_widget_key(candidate_dashboard, candidate) != logical_key:
                continue
            if not can_view_dashboard(db, user, candidate_dashboard):
                continue
            if not can_edit_dashboard(db, user, candidate_dashboard):
                continue
            accessible_logical.append((candidate_dashboard, candidate))
        if accessible_logical:
            dashboard, widget = max(
                accessible_logical,
                key=lambda pair: _widget_variant_rank(pair[0], pair[1]),
            )
    return widget


def update_widget(
    db: Session,
    user: User,
    widget_ref: str | int,
    payload: WidgetUpdateRequest,
) -> WidgetResponse:
    widget = _resolve_widget(db, user, widget_ref)
    dashboard = db.query(Dashboard).filter(Dashboard.id == widget.dashboard_id).one()

    # Customized owns graph edits. Retire old variant aliases before applying a
    # possible title/config change so they cannot reappear under a different ID.
    _disable_logical_widget_aliases(db, user, dashboard, widget)

    before_state = {
        "title": widget.title,
        "layout": widget.layout,
        "query_config": widget.query_config,
    }

    if payload.title is not None:
        widget.title = payload.title
    if payload.visualization is not None:
        widget.visualization = payload.visualization
    if payload.query_config is not None:
        widget.query_config = payload.query_config
    if payload.chart_config is not None:
        widget.chart_config = payload.chart_config
    if payload.playback_config is not None:
        widget.legacy_config = _merge_playback_into_legacy(
            payload.legacy_config if payload.legacy_config is not None else widget.legacy_config,
            payload.playback_config,
        )
        widget.query_config = None
        widget.chart_config = None
        widget.widget_type = "floor_plan_playback"
        if payload.visualization is None:
            widget.visualization = "floor_plan_playback"
    elif payload.legacy_config is not None:
        widget.legacy_config = payload.legacy_config
    if payload.layout is not None:
        widget.layout = payload.layout
    if payload.sort_order is not None:
        widget.sort_order = payload.sort_order
    if payload.refresh_interval_seconds is not None:
        widget.refresh_interval_seconds = payload.refresh_interval_seconds
    if payload.enabled is not None:
        widget.enabled = payload.enabled

    db.commit()
    db.refresh(widget)
    log_widget_modified(
        db,
        user_id=user.id,
        dashboard_id=dashboard.id,
        widget_id=widget.external_id or widget.id,
        action="update",
        before_state=before_state,
        after_state={
            "title": widget.title,
            "layout": widget.layout,
            "query_config": widget.query_config,
        },
    )
    return widget_to_response(widget, page=dashboard.dashboard_type)


def soft_delete_widget(db: Session, user: User, widget_ref: str | int) -> WidgetResponse:
    widget = _resolve_widget(db, user, widget_ref)
    dashboard = db.query(Dashboard).filter(Dashboard.id == widget.dashboard_id).one()
    _disable_logical_widget_aliases(
        db, user, dashboard, widget, include_selected=True
    )
    db.commit()
    db.refresh(widget)
    return widget_to_response(widget, page=dashboard.dashboard_type)


def touch_widget_refreshed(db: Session, user: User, widget_ref: str) -> None:
    widget = (
        db.query(DashboardWidget)
        .join(Dashboard, Dashboard.id == DashboardWidget.dashboard_id)
        .filter(
            DashboardWidget.external_id == str(widget_ref),
            Dashboard.owner_user_id == user.id,
        )
        .one_or_none()
    )
    if widget is None:
        raise LookupError("Widget not found")
    dashboard = db.query(Dashboard).filter(Dashboard.id == widget.dashboard_id).one()
    if not can_view_dashboard(db, user, dashboard):
        raise PermissionError("Dashboard view access denied")
    widget.last_refreshed_at = func.now()
    db.commit()


def list_widgets_for_variant(db: Session, user: User, variant_slug: str) -> list[WidgetResponse]:
    """
    Return enabled widgets for the user across *all* UI variants.

    ``variant_slug`` is kept for API compatibility but is intentionally ignored so a
    widget created in basic, advanced, or customized appears in every variant.

    Ensures built-in catalog widgets exist (Phase 8) before listing.
    """
    from app.custom_dashboard.catalog_seeder import ensure_catalog_widgets_for_user

    try:
        ensure_catalog_widgets_for_user(
            db,
            user,
            variant_slug=variant_slug or "customized",
        )
    except Exception:
        import logging

        logging.getLogger(__name__).exception(
            "Widget catalog seed failed for user_id=%s",
            getattr(user, "id", None),
        )

    dashboards = (
        db.query(Dashboard)
        .options(joinedload(Dashboard.widgets))
        .filter(
            Dashboard.owner_user_id == user.id,
            Dashboard.is_template.is_(False),
            Dashboard.enabled.is_(True),
            Dashboard.deleted_at.is_(None),
        )
        .all()
    )
    return _select_latest_variant_widget_copies(dashboards)


def _select_latest_variant_widget_copies(dashboards):
    """Select one authoritative graph across legacy variant-specific rows.

    First collapse exact external-ID copies. Then collapse legacy aliases with
    different IDs but the same normalized title inside the same user's logical
    dashboard (page + slug). Customized wins whenever present because it is the
    only supported graph-authoring surface; timestamps resolve remaining ties.
    """
    selected_by_external_id = {}
    unique_widgets_without_external_id = []
    for dashboard in dashboards:
        for widget in dashboard.widgets:
            if not widget.enabled:
                continue
            external_id = str(getattr(widget, "external_id", None) or "").strip()
            candidate = (dashboard, widget)
            if not external_id:
                unique_widgets_without_external_id.append(candidate)
                continue
            current = selected_by_external_id.get(external_id)
            if current is None or _widget_variant_rank(*candidate) > _widget_variant_rank(*current):
                selected_by_external_id[external_id] = candidate

    candidates = [
        *unique_widgets_without_external_id,
        *selected_by_external_id.values(),
    ]
    selected_by_logical_key = {}
    unique_widgets = []
    for candidate in candidates:
        dashboard, widget = candidate
        logical_key = _logical_widget_key(dashboard, widget)
        if logical_key is None:
            unique_widgets.append(candidate)
            continue
        current = selected_by_logical_key.get(logical_key)
        if current is None or _widget_variant_rank(*candidate) > _widget_variant_rank(*current):
            selected_by_logical_key[logical_key] = candidate

    unique_widgets.extend(selected_by_logical_key.values())
    unique_widgets.sort(
        key=lambda pair: (
            str(pair[0].dashboard_type or ""),
            int(pair[1].sort_order or 0),
            int(pair[1].id or 0),
        )
    )
    return [
        widget_to_response(widget, page=dashboard.dashboard_type)
        for dashboard, widget in unique_widgets
    ]



def import_local_graphs(
    db: Session,
    user: User,
    payload: ImportLocalRequest,
) -> ImportLocalResponse:
    variant_slug = payload.variant_slug or "customized"
    imported = 0
    skipped = 0
    touched_dashboard_ids: set[int] = set()

    for graph in payload.graphs:
        graph_dict = graph.model_dump(exclude_none=True)
        page = _normalize_page(graph_dict.get("page"))
        dashboard = get_or_create_dashboard(
            db,
            user,
            dashboard_type=page,
            variant_slug=variant_slug,
        )

        external_id = str(graph_dict.get("id") or "").strip() or None
        if external_id:
            existing = (
                db.query(DashboardWidget)
                .filter(
                    DashboardWidget.dashboard_id == dashboard.id,
                    DashboardWidget.external_id == external_id,
                )
                .one_or_none()
            )
            if existing:
                skipped += 1
                continue

        create_payload = _graph_to_widget_create(graph_dict, page=page)
        widget = DashboardWidget(
            dashboard_id=dashboard.id,
            external_id=create_payload.external_id,
            title=create_payload.title,
            widget_type=create_payload.widget_type or "legacy_api",
            visualization=create_payload.visualization,
            query_config=create_payload.query_config,
            chart_config=create_payload.chart_config,
            legacy_config=create_payload.legacy_config,
            layout=create_payload.layout,
            sort_order=_next_sort_order(db, dashboard.id),
            refresh_interval_seconds=resolve_default_refresh_interval(
                widget_type=create_payload.widget_type or "legacy_api",
                page=page,
                query_config=create_payload.query_config,
            ),
            enabled=True,
        )
        db.add(widget)
        imported += 1
        touched_dashboard_ids.add(dashboard.id)

    import_state = (
        db.query(CustomDashboardImportState)
        .filter(
            CustomDashboardImportState.owner_user_id == user.id,
            CustomDashboardImportState.variant_slug == variant_slug,
        )
        .one_or_none()
    )
    if import_state is None:
        import_state = CustomDashboardImportState(
            owner_user_id=user.id,
            variant_slug=variant_slug,
            widget_count=imported,
        )
        db.add(import_state)
    else:
        import_state.widget_count = (import_state.widget_count or 0) + imported

    db.commit()

    dashboards = (
        db.query(Dashboard)
        .filter(Dashboard.id.in_(touched_dashboard_ids))
        .all()
        if touched_dashboard_ids
        else db.query(Dashboard)
        .filter(
            Dashboard.owner_user_id == user.id,
            Dashboard.variant_slug == variant_slug,
        )
        .all()
    )

    return ImportLocalResponse(
        imported_count=imported,
        skipped_count=skipped,
        variant_slug=variant_slug,
        dashboards=[_dashboard_summary(db, row) for row in dashboards],
    )
