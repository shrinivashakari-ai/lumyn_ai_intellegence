"""Audit logging for dashboard governance (Phase 6)."""

from __future__ import annotations

from typing import Any

from sqlalchemy.orm import Session

from app.custom_dashboard.governance_constants import AUDIT_WIDGET_UPDATED
from app.custom_dashboard.persistence_models import DashboardAuditLog


def log_dashboard_audit(
    db: Session,
    *,
    user_id: int | None,
    dashboard_id: int | None,
    action: str,
    widget_id: str | None = None,
    before_state: dict[str, Any] | None = None,
    after_state: dict[str, Any] | None = None,
    details: dict[str, Any] | None = None,
) -> None:
    row = DashboardAuditLog(
        user_id=user_id,
        dashboard_id=dashboard_id,
        widget_id=widget_id,
        action=action,
        before_state=before_state,
        after_state=after_state,
        details=details,
    )
    db.add(row)
    db.commit()


def log_widget_modified(
    db: Session,
    *,
    user_id: int,
    dashboard_id: int,
    widget_id: str | int,
    action: str,
    before_state: dict[str, Any] | None = None,
    after_state: dict[str, Any] | None = None,
) -> None:
    log_dashboard_audit(
        db,
        user_id=user_id,
        dashboard_id=dashboard_id,
        widget_id=str(widget_id),
        action=AUDIT_WIDGET_UPDATED,
        before_state=before_state,
        after_state=after_state,
        details={"operation": action},
    )
