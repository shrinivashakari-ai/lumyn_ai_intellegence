"""Idempotent custom dashboard persistence tables (Phase 5 + 5.5 + 6)."""

from __future__ import annotations

from sqlalchemy import inspect, text
from sqlalchemy.engine import Engine

from app.custom_dashboard.persistence_models import (
    CustomDashboardImportState,
    Dashboard,
    DashboardAuditLog,
    DashboardShare,
    DashboardWidget,
    UserDashboardInitState,
)
from app.custom_dashboard.query_logging import DashboardQueryLog

_PERSISTENCE_MODELS = (
    Dashboard,
    DashboardWidget,
    CustomDashboardImportState,
    DashboardQueryLog,
    DashboardShare,
    DashboardAuditLog,
    UserDashboardInitState,
)

_WIDGET_REFRESH_COLUMNS = (
    ("refresh_interval_seconds", "INTEGER NOT NULL DEFAULT 300"),
    ("last_refreshed_at", "TIMESTAMP"),
    ("is_system", "BOOLEAN NOT NULL DEFAULT false"),
    ("system_key", "VARCHAR(128)"),
)

_DASHBOARD_PHASE6_COLUMNS = (
    ("slug", "VARCHAR(64) NOT NULL DEFAULT 'default'"),
    ("visibility", "VARCHAR(16) NOT NULL DEFAULT 'private'"),
    ("created_by_user_id", "INTEGER"),
    ("shared_scope_type", "VARCHAR(32)"),
    ("shared_scope_id", "INTEGER"),
    ("is_default_template", "BOOLEAN NOT NULL DEFAULT false"),
    ("cloned_from_template_id", "INTEGER"),
    ("enabled", "BOOLEAN NOT NULL DEFAULT true"),
    ("deleted_at", "TIMESTAMP"),
)

_SHARE_PHASE6_COLUMNS = (
    ("created_by_user_id", "INTEGER"),
    ("updated_at", "TIMESTAMP"),
)

_AUDIT_PHASE6_COLUMNS = (
    ("widget_id", "VARCHAR(64)"),
    ("before_state", "JSON"),
    ("after_state", "JSON"),
)


def _table_exists(engine: Engine, table_name: str) -> bool:
    insp = inspect(engine)
    try:
        return table_name in insp.get_table_names()
    except Exception:
        return False


def _column_names(engine: Engine, table_name: str) -> set[str]:
    insp = inspect(engine)
    try:
        return {column["name"] for column in insp.get_columns(table_name)}
    except Exception:
        return set()


def _ensure_columns(engine: Engine, table_name: str, columns: tuple[tuple[str, str], ...]) -> None:
    if not _table_exists(engine, table_name):
        return

    existing = _column_names(engine, table_name)
    dialect = engine.dialect.name

    for column_name, column_def in columns:
        if column_name in existing:
            continue
        if dialect == "sqlite":
            ddl = f"ALTER TABLE {table_name} ADD COLUMN {column_name} {column_def}"
        else:
            ddl = f"ALTER TABLE {table_name} ADD COLUMN IF NOT EXISTS {column_name} {column_def}"
        with engine.begin() as connection:
            connection.execute(text(ddl))


def _backfill_dashboard_slug(engine: Engine) -> None:
    if not _table_exists(engine, Dashboard.__tablename__):
        return
    columns = _column_names(engine, Dashboard.__tablename__)
    if "slug" not in columns:
        return
    with engine.begin() as connection:
        connection.execute(
            text(
                f"UPDATE {Dashboard.__tablename__} "
                "SET slug = dashboard_type "
                "WHERE slug IS NULL OR slug = '' OR slug = 'default'"
            )
        )
        connection.execute(
            text(
                f"UPDATE {Dashboard.__tablename__} "
                "SET created_by_user_id = owner_user_id "
                "WHERE created_by_user_id IS NULL"
            )
        )
        connection.execute(
            text(
                f"UPDATE {Dashboard.__tablename__} "
                "SET visibility = 'private' "
                "WHERE visibility IS NULL OR visibility = ''"
            )
        )
        if "enabled" in columns:
            connection.execute(
                text(
                    f"UPDATE {Dashboard.__tablename__} "
                    "SET enabled = true "
                    "WHERE enabled IS NULL"
                )
            )


def ensure_custom_dashboard_persistence_tables(engine: Engine) -> None:
    for model in _PERSISTENCE_MODELS:
        model.__table__.create(engine, checkfirst=True)
    _ensure_columns(engine, DashboardWidget.__tablename__, _WIDGET_REFRESH_COLUMNS)
    _ensure_columns(engine, Dashboard.__tablename__, _DASHBOARD_PHASE6_COLUMNS)
    _ensure_columns(engine, DashboardShare.__tablename__, _SHARE_PHASE6_COLUMNS)
    _ensure_columns(engine, DashboardAuditLog.__tablename__, _AUDIT_PHASE6_COLUMNS)
    _backfill_dashboard_slug(engine)


def custom_dashboard_persistence_tables_present(engine: Engine) -> bool:
    return all(_table_exists(engine, model.__tablename__) for model in _PERSISTENCE_MODELS)
