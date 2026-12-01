"""
Idempotent built-in widget catalog seeder.

Materializes Custom Builder matrix presets into persisted ``dashboard_widget`` rows
(``is_system=True``, stable ``system_key``) using the existing widget model.
Retires obsolete system widgets whose keys are no longer in the seed catalog.
"""

from __future__ import annotations

import logging
from typing import Any

from sqlalchemy.orm import Session

from app.custom_dashboard.catalog_curated_layout import curated_sort_order
from app.custom_dashboard.catalog_scope_resolver import (
    ProjectScope,
    load_project_scope,
    resolve_bubble_location_scope,
    resolve_location_scope,
    scope_to_legacy,
    scope_to_query_filters,
)
from app.custom_dashboard.catalog_seed_data import (
    CATEGORY_DATASET,
    WIDGET_CATALOG_SEED_PRESETS,
    catalog_system_keys,
)
from app.custom_dashboard.persistence_models import Dashboard, DashboardWidget
from app.custom_dashboard.persistence_service import (
    get_or_create_dashboard,
    resolve_default_refresh_interval,
)
from app.models.user_model import User

logger = logging.getLogger(__name__)

DEFAULT_LAYOUT = {"x": 0, "y": 0, "w": 6, "h": 4}


def _supports_ranking(visualization: str, comparison_type: str) -> bool:
    if comparison_type != "location":
        return False
    return visualization in {"bar", "table", "pie"}


def _ranking_for_preset(preset: dict[str, Any]) -> dict[str, Any] | None:
    ranking = preset.get("ranking")
    if not ranking or not ranking.get("enabled"):
        return None
    visualization = preset["visualization"]
    comparison_type = (preset.get("comparison") or {}).get("type") or "time"
    if not _supports_ranking(visualization, comparison_type):
        return None
    direction = ranking.get("direction") or "desc"
    if visualization == "pie":
        direction = "desc"
    metrics = preset.get("metrics") or []
    metric_key = ranking.get("metric_key") or (metrics[0]["key"] if metrics else None)
    return {
        "enabled": True,
        "direction": direction,
        "limit": ranking.get("limit", None),
        "metric_key": metric_key,
    }


def _build_query_config(
    preset: dict[str, Any],
    *,
    scope: ProjectScope,
    db: Session,
) -> dict[str, Any] | None:
    metrics = preset.get("metrics") or []
    if not metrics:
        return None
    page = preset["page"]
    dataset = CATEGORY_DATASET.get(page)
    if not dataset:
        return None

    comparison = preset.get("comparison") or {}
    comparison_type = comparison.get("type") or "time"
    dimensions: list[str] = []
    filters: dict[str, list[int]] = {}
    granularity = "day"

    if comparison_type == "time":
        dimensions.append("time")
    else:
        visualization = preset.get("visualization") or ""
        if visualization == "bubble":
            location = resolve_bubble_location_scope(
                db,
                scope,
                comparison,
            )
        else:
            location = resolve_location_scope(db, scope, comparison)
        dimensions.append(location.dimension)
        filters.update(scope_to_query_filters(location))

    query_config: dict[str, Any] = {
        "dataset": dataset,
        "metrics": [
            {
                "key": m["key"],
                "aggregation": str(m.get("aggregation") or "SUM").upper(),
            }
            for m in metrics
            if m.get("key")
        ],
        "dimensions": dimensions,
        "granularity": granularity,
    }
    if filters:
        query_config["filters"] = filters

    # Duration (time_range.preset) applies to Trend Over Time AND Compare Locations.
    # Location presets historically omitted it; only granularity was stored, which the
    # UI Duration control does not read — Edit then defaulted to This Month.
    if comparison_type in ("time", "location"):
        time_range = comparison.get("time_range") or "this-month"
        if time_range != "custom":
            query_config["time_range"] = {
                "preset": str(time_range).lower().replace("_", "-"),
            }

    ranking = _ranking_for_preset(preset)
    if ranking:
        query_config["ranking"] = ranking

    return query_config


def _build_chart_config(
    query_config: dict[str, Any],
    visualization: str,
    bubble: dict[str, Any] | None = None,
) -> dict[str, Any]:
    metrics = query_config.get("metrics") or []
    series = [m["key"] for m in metrics if isinstance(m, dict) and m.get("key")]
    dimensions = query_config.get("dimensions") or []
    metric_key = series[0] if series else ""
    time_dimension = "time" if "time" in dimensions else (dimensions[0] if dimensions else "")
    category_dimension = next((d for d in dimensions if d != "time"), dimensions[0] if dimensions else "")

    if visualization == "bubble":
        bubble = bubble or {}
        x_axis = bubble.get("bubbleX") or (series[0] if series else "")
        y_axis = bubble.get("bubbleY") or (series[1] if len(series) > 1 else series[0] if series else "")
        size_key = bubble.get("bubbleSize")
        category_key = bubble.get("bubbleCategory") or (
            "time" if "time" in dimensions else (dimensions[0] if dimensions else "floor")
        )
        series_out = [k for k in (x_axis, y_axis, size_key) if k]
        cfg: dict[str, Any] = {
            "xAxis": x_axis,
            "yAxis": y_axis,
            "categoryKey": category_key,
            "series": series_out,
        }
        if size_key:
            cfg["sizeKey"] = size_key
        return cfg

    base: dict[str, Any] = {"yAxis": metric_key}
    if series:
        base["series"] = series
    if visualization == "line":
        base["xAxis"] = time_dimension or category_dimension
    elif visualization in {"pie", "kpi"}:
        base["xAxis"] = category_dimension
    else:
        base["xAxis"] = category_dimension or time_dimension
    return base


def _build_scope_legacy(
    preset: dict[str, Any],
    *,
    scope: ProjectScope,
    db: Session,
) -> dict[str, Any] | None:
    """Location scope fields surfaced via widget_to_response (group hydrate / runtime)."""
    comparison = preset.get("comparison") or {}
    if comparison.get("type") != "location":
        return None
    visualization = preset.get("visualization") or ""
    if visualization == "bubble":
        location = resolve_bubble_location_scope(db, scope, comparison)
    else:
        location = resolve_location_scope(db, scope, comparison)
    return scope_to_legacy(location)


def _resolve_bubble_category(preset: dict[str, Any], location_dimension: str) -> str:
    bubble = preset.get("bubble") or {}
    preferred = bubble.get("bubbleCategory")
    if preferred in {"floor", "area", "time"}:
        if preferred == "area" and location_dimension == "area":
            return "area"
        if preferred == "floor" and location_dimension == "floor":
            return "floor"
    return location_dimension if location_dimension in {"floor", "area"} else "floor"


def _build_playback_config(preset: dict[str, Any], *, scope: ProjectScope) -> dict[str, Any]:
    playback = preset.get("playback") or {}
    filter_sources = preset.get("filter_sources") or {}
    time_source = filter_sources.get("time") or "custom"
    floor_id = scope.first_floor_id
    if floor_id is None:
        floor_id = playback.get("floor_id")
    cfg: dict[str, Any] = {
        "floor_id": int(floor_id) if floor_id is not None else None,
        "playback_type": playback.get("playback_type") or "energy",
        "metric": playback.get("metric") or "energy_savings",
        "time_source": time_source,
        "interval": playback.get("interval") or "15min",
        "speed": 1,
        "loop": False,
        "auto_play": False,
    }
    if time_source == "custom":
        cfg["time_range"] = {"preset": "this-month"}
    else:
        cfg["time_range"] = None
    return cfg


def materialize_catalog_preset(
    preset: dict[str, Any],
    *,
    scope: ProjectScope,
    db: Session,
) -> dict[str, Any]:
    """
    Build persistence fields for a catalog preset (mirrors FE materializeCatalogPreset).
    """
    visualization = preset["visualization"]
    page = preset["page"]
    title = preset["name"]
    system_key = preset["system_key"]

    if visualization == "floor_plan_playback":
        playback_config = _build_playback_config(preset, scope=scope)
        return {
            "title": title,
            "widget_type": "floor_plan_playback",
            "visualization": "floor_plan_playback",
            "query_config": None,
            "chart_config": None,
            "legacy_config": {
                "playback_config": playback_config,
                "graph_type": "floor_plan_playback",
            },
            "layout": dict(DEFAULT_LAYOUT),
            "is_system": True,
            "system_key": system_key,
            "page": page,
        }

    query_config = _build_query_config(preset, scope=scope, db=db)
    if not query_config:
        raise ValueError(f"Catalog preset {system_key} has no query_config")

    location_dimension = "floor"
    if (preset.get("comparison") or {}).get("type") == "location":
        if visualization == "bubble":
            loc = resolve_bubble_location_scope(db, scope, preset.get("comparison") or {})
        else:
            loc = resolve_location_scope(db, scope, preset.get("comparison") or {})
        location_dimension = loc.dimension

    bubble_cfg = preset.get("bubble")
    if visualization == "bubble" and bubble_cfg:
        bubble_cfg = {
            **bubble_cfg,
            "bubbleCategory": _resolve_bubble_category(preset, location_dimension),
        }

    chart_config = _build_chart_config(
        query_config,
        visualization,
        bubble=bubble_cfg,
    )
    legacy = _build_scope_legacy(preset, scope=scope, db=db)

    return {
        "title": title,
        "widget_type": "custom_chart",
        "visualization": visualization,
        "query_config": query_config,
        "chart_config": chart_config,
        "legacy_config": legacy,
        "layout": dict(DEFAULT_LAYOUT),
        "is_system": True,
        "system_key": system_key,
        "page": page,
    }


def _system_external_id(user_id: int, system_key: str) -> str:
    """Per-user external id — catalog ids are stable per user, not globally."""
    return f"sys:{user_id}:{system_key}"[:64]


def backfill_catalog_widget_external_ids(
    db: Session,
    *,
    user: User | None = None,
    commit: bool = True,
) -> int:
    """
    Rewrite legacy shared ``sys:<system_key>`` ids to per-user ids.

    This keeps existing deployments working after the Phase 8 identity fix.
    """
    query = (
        db.query(DashboardWidget, Dashboard.owner_user_id)
        .join(Dashboard, Dashboard.id == DashboardWidget.dashboard_id)
        .filter(
            DashboardWidget.is_system.is_(True),
            DashboardWidget.system_key.isnot(None),
        )
    )
    if user is not None:
        query = query.filter(Dashboard.owner_user_id == user.id)

    updated = 0
    for widget, owner_user_id in query.all():
        system_key = str(widget.system_key or "").strip()
        if not system_key:
            continue
        desired = _system_external_id(int(owner_user_id), system_key)
        if widget.external_id == desired:
            continue
        widget.external_id = desired
        updated += 1

    if updated:
        if commit:
            db.commit()
        else:
            db.flush()
    elif commit:
        db.commit()

    return updated


def _existing_system_keys_for_user(db: Session, user_id: int) -> set[str]:
    rows = (
        db.query(DashboardWidget.system_key)
        .join(Dashboard, Dashboard.id == DashboardWidget.dashboard_id)
        .filter(
            Dashboard.owner_user_id == user_id,
            DashboardWidget.system_key.isnot(None),
        )
        .all()
    )
    return {str(key) for (key,) in rows if key}


def reconcile_system_widget_defaults(
    db: Session,
    user: User,
    *,
    scope: ProjectScope | None = None,
    commit: bool = True,
) -> int:
    """Refresh persisted configs for existing system widgets from live project scope."""
    project_scope = scope or load_project_scope(db)
    preset_by_key = {p["system_key"]: p for p in WIDGET_CATALOG_SEED_PRESETS}
    widgets = (
        db.query(DashboardWidget)
        .join(Dashboard, Dashboard.id == DashboardWidget.dashboard_id)
        .filter(
            Dashboard.owner_user_id == user.id,
            DashboardWidget.is_system.is_(True),
            DashboardWidget.system_key.isnot(None),
        )
        .all()
    )
    updated = 0
    fallback = 0
    for widget in widgets:
        preset = preset_by_key.get(str(widget.system_key))
        if not preset:
            continue
        materialized = materialize_catalog_preset(preset, scope=project_scope, db=db)
        system_key = str(widget.system_key)
        widget.title = materialized["title"]
        widget.widget_type = materialized["widget_type"]
        widget.visualization = materialized["visualization"]
        widget.query_config = materialized["query_config"]
        widget.chart_config = materialized["chart_config"]
        widget.legacy_config = materialized["legacy_config"]
        widget.sort_order = curated_sort_order(system_key, fallback)
        fallback += 1
        updated += 1

    if updated and commit:
        db.commit()
    elif commit:
        db.flush()
    return updated


def retire_obsolete_widgets_for_user(
    db: Session,
    user: User,
    *,
    commit: bool = True,
) -> dict[str, int]:
    """
    Remove obsolete system catalog widgets whose ``system_key`` is no longer seeded.

    User custom graphs (``is_system=False``) are left intact.
    """
    allowed = catalog_system_keys()
    widgets = (
        db.query(DashboardWidget)
        .join(Dashboard, Dashboard.id == DashboardWidget.dashboard_id)
        .filter(
            Dashboard.owner_user_id == user.id,
            Dashboard.is_template.is_(False),
            DashboardWidget.is_system.is_(True),
        )
        .all()
    )
    retired_system = 0
    for widget in widgets:
        key = str(widget.system_key or "").strip()
        if key and key in allowed:
            continue
        retired_system += 1
        db.delete(widget)

    if retired_system:
        if commit:
            db.commit()
        else:
            db.flush()
    return {"retired_system": retired_system, "retired_custom": 0}


def ensure_catalog_widgets_for_user(
    db: Session,
    user: User,
    *,
    variant_slug: str = "customized",
    commit: bool = True,
) -> dict[str, int]:
    """
    Idempotently create built-in catalog widgets for a user.

    Identity is ``system_key`` (including soft-deleted rows) so re-runs never duplicate.
    Retires obsolete system widgets whose keys are no longer in the seed catalog.
    """
    backfill_catalog_widget_external_ids(db, user=user, commit=False)
    retired = retire_obsolete_widgets_for_user(db, user, commit=False)
    project_scope = load_project_scope(db)
    reconcile_system_widget_defaults(db, user, scope=project_scope, commit=False)
    existing_keys = _existing_system_keys_for_user(db, user.id)
    energy_dash = get_or_create_dashboard(
        db,
        user,
        dashboard_type="energy",
        variant_slug=variant_slug,
    )
    space_dash = get_or_create_dashboard(
        db,
        user,
        dashboard_type="space",
        variant_slug=variant_slug,
    )
    db.flush()

    created = 0
    skipped = 0
    fallback_sort = 0

    for preset in WIDGET_CATALOG_SEED_PRESETS:
        system_key = preset["system_key"]
        if system_key in existing_keys:
            skipped += 1
            continue

        materialized = materialize_catalog_preset(preset, scope=project_scope, db=db)
        page = materialized["page"]
        dashboard = energy_dash if page == "energy" else space_dash
        sort_order = curated_sort_order(system_key, fallback_sort)
        fallback_sort += 1

        widget = DashboardWidget(
            dashboard_id=dashboard.id,
            external_id=_system_external_id(user.id, system_key),
            title=materialized["title"],
            widget_type=materialized["widget_type"],
            visualization=materialized["visualization"],
            query_config=materialized["query_config"],
            chart_config=materialized["chart_config"],
            legacy_config=materialized["legacy_config"],
            layout=materialized["layout"],
            sort_order=sort_order,
            refresh_interval_seconds=resolve_default_refresh_interval(
                widget_type=materialized["widget_type"],
                page=page,
                query_config=materialized["query_config"],
            ),
            enabled=True,
            is_system=True,
            system_key=system_key,
        )
        db.add(widget)
        existing_keys.add(system_key)
        created += 1

    if commit:
        db.commit()
    else:
        db.flush()

    return {
        "created": created,
        "skipped": skipped,
        "retired_system": retired["retired_system"],
        "retired_custom": retired["retired_custom"],
    }


def ensure_catalog_widgets_for_all_users(db: Session) -> dict[str, int]:
    """Seed catalog widgets for every active user (startup bootstrap)."""
    users = db.query(User).filter(User.is_active.is_(True)).all()
    total_created = 0
    total_skipped = 0
    total_backfilled = 0
    total_reconciled = 0
    for user in users:
        try:
            total_backfilled += backfill_catalog_widget_external_ids(db, user=user, commit=True)
            scope = load_project_scope(db)
            total_reconciled += reconcile_system_widget_defaults(db, user, scope=scope, commit=True)
            result = ensure_catalog_widgets_for_user(db, user, commit=True)
            total_created += result["created"]
            total_skipped += result["skipped"]
        except Exception:
            logger.exception(
                "Failed to seed widget catalog for user_id=%s",
                getattr(user, "id", None),
            )
            db.rollback()
    return {
        "created": total_created,
        "skipped": total_skipped,
        "backfilled": total_backfilled,
        "reconciled": total_reconciled,
        "users": len(users),
    }
