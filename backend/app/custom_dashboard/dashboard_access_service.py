"""Centralized dashboard access resolution (Phase 6 review)."""

from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy.orm import Session

from app.custom_dashboard.governance_constants import (
    ACCESS_CLONE,
    ACCESS_EDIT,
    ACCESS_OWNER,
    ACCESS_VIEW,
    ADMIN_ROLES,
    PERMISSION_EDIT,
    PERMISSION_VIEW,
    SCOPE_ORGANIZATION,
    SCOPE_ROLE,
    SCOPE_SITE,
    SCOPE_USER,
    SHARE_TYPE_ROLE,
    SHARE_TYPE_SITE,
    SHARE_TYPE_USER,
    VISIBILITY_PRIVATE,
    VISIBILITY_SHARED,
    VISIBILITY_TEMPLATE,
)
from app.custom_dashboard.persistence_models import Dashboard, DashboardShare
from app.models.user_model import User, UserPermission


@dataclass(frozen=True)
class DashboardAccess:
    dashboard: Dashboard
    level: str
    can_view: bool
    can_edit: bool
    can_clone: bool
    can_manage_shares: bool
    can_delete: bool


def is_dashboard_active(dashboard: Dashboard) -> bool:
    deleted_at = getattr(dashboard, "deleted_at", None)
    if deleted_at is not None:
        return False
    return bool(getattr(dashboard, "enabled", True))


def _user_floor_ids(db: Session, user: User) -> set[int]:
    rows = db.query(UserPermission.floor_id).filter(UserPermission.user_id == user.id).all()
    return {int(row[0]) for row in rows}


def _scope_matches(
    db: Session,
    user: User,
    *,
    scope_type: str | None,
    scope_id: int | None,
    scope_key: str | None = None,
) -> bool:
    if scope_type is None:
        return True
    if scope_type == SCOPE_ORGANIZATION:
        return True
    if scope_type == SCOPE_ROLE:
        return user.role == (scope_key or "")
    if scope_type == SCOPE_USER:
        return scope_id is not None and user.id == scope_id
    if scope_type == SCOPE_SITE:
        if scope_id is None:
            return False
        if user.role in ADMIN_ROLES:
            return True
        return scope_id in _user_floor_ids(db, user)
    return False


def _share_matches(db: Session, user: User, share: DashboardShare) -> bool:
    if share.share_type == SHARE_TYPE_USER:
        return share.share_target_id == user.id
    if share.share_type == SHARE_TYPE_ROLE:
        return user.role == (share.share_target_key or "")
    if share.share_type == SHARE_TYPE_SITE:
        if share.share_target_id is None:
            return False
        if user.role in ADMIN_ROLES:
            return True
        return share.share_target_id in _user_floor_ids(db, user)
    if share.share_type == SCOPE_ORGANIZATION:
        return True
    return False


def _best_share_permission(db: Session, user: User, dashboard: Dashboard) -> str | None:
    best: str | None = None
    for share in dashboard.shares or []:
        if not _share_matches(db, user, share):
            continue
        if share.permission == PERMISSION_EDIT:
            return PERMISSION_EDIT
        if share.permission == PERMISSION_VIEW:
            best = PERMISSION_VIEW
    return best


def _template_visible(db: Session, user: User, dashboard: Dashboard) -> bool:
    if not dashboard.is_template or dashboard.visibility != VISIBILITY_TEMPLATE:
        return False
    if user.role in ADMIN_ROLES:
        return True
    return _scope_matches(
        db,
        user,
        scope_type=dashboard.shared_scope_type,
        scope_id=dashboard.shared_scope_id,
    )


def resolve_dashboard_access(
    db: Session,
    user: User,
    dashboard: Dashboard,
) -> DashboardAccess | None:
    if not is_dashboard_active(dashboard):
        if dashboard.owner_user_id != user.id or user.role not in ADMIN_ROLES:
            return None

    if dashboard.owner_user_id == user.id:
        return DashboardAccess(
            dashboard=dashboard,
            level=ACCESS_OWNER,
            can_view=True,
            can_edit=dashboard.visibility != VISIBILITY_TEMPLATE or user.role in ADMIN_ROLES,
            can_clone=dashboard.visibility == VISIBILITY_TEMPLATE,
            can_manage_shares=dashboard.visibility in {VISIBILITY_PRIVATE, VISIBILITY_SHARED},
            can_delete=True,
        )

    if dashboard.visibility == VISIBILITY_TEMPLATE:
        if not _template_visible(db, user, dashboard):
            return None
        return DashboardAccess(
            dashboard=dashboard,
            level=ACCESS_CLONE,
            can_view=True,
            can_edit=False,
            can_clone=True,
            can_manage_shares=False,
            can_delete=False,
        )

    share_permission = _best_share_permission(db, user, dashboard)
    if share_permission is not None:
        can_edit = share_permission == PERMISSION_EDIT
        return DashboardAccess(
            dashboard=dashboard,
            level=ACCESS_EDIT if can_edit else ACCESS_VIEW,
            can_view=True,
            can_edit=can_edit,
            can_clone=False,
            can_manage_shares=False,
            can_delete=False,
        )

    if dashboard.visibility == VISIBILITY_SHARED and _scope_matches(
        db,
        user,
        scope_type=dashboard.shared_scope_type,
        scope_id=dashboard.shared_scope_id,
    ):
        return DashboardAccess(
            dashboard=dashboard,
            level=ACCESS_VIEW,
            can_view=True,
            can_edit=False,
            can_clone=False,
            can_manage_shares=False,
            can_delete=False,
        )

    return None


def can_view_dashboard(db: Session, user: User, dashboard: Dashboard) -> bool:
    access = resolve_dashboard_access(db, user, dashboard)
    return access is not None and access.can_view


def can_edit_dashboard(db: Session, user: User, dashboard: Dashboard) -> bool:
    access = resolve_dashboard_access(db, user, dashboard)
    return access is not None and access.can_edit


def can_clone_template(db: Session, user: User, dashboard: Dashboard) -> bool:
    if not dashboard.is_template or dashboard.visibility != VISIBILITY_TEMPLATE:
        return False
    access = resolve_dashboard_access(db, user, dashboard)
    return access is not None and access.can_clone


def require_dashboard_access(
    db: Session,
    user: User,
    dashboard_id: int,
    *,
    min_level: str = ACCESS_VIEW,
) -> DashboardAccess:
    dashboard = db.query(Dashboard).filter(Dashboard.id == dashboard_id).one_or_none()
    if dashboard is None:
        raise LookupError("Dashboard not found")

    access = resolve_dashboard_access(db, user, dashboard)
    if access is None:
        raise PermissionError("Dashboard access denied")

    levels = {ACCESS_VIEW: 1, ACCESS_CLONE: 1, ACCESS_EDIT: 2, ACCESS_OWNER: 3}
    if levels.get(access.level, 0) < levels.get(min_level, 1):
        if min_level == ACCESS_EDIT and not access.can_edit:
            raise PermissionError("Dashboard edit access denied")
        if min_level == ACCESS_VIEW and not access.can_view:
            raise PermissionError("Dashboard view access denied")
    return access
