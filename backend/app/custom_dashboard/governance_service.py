"""Templates, sharing, cloning, and dashboard manager (Phase 6)."""

from __future__ import annotations

import copy
import re
from typing import Any

from sqlalchemy.orm import Session, joinedload
from sqlalchemy.sql import func

from app.custom_dashboard.dashboard_access_service import (
    can_clone_template,
    can_edit_dashboard,
    can_view_dashboard,
    is_dashboard_active,
    resolve_dashboard_access,
)
from app.custom_dashboard.dashboard_audit import log_dashboard_audit
from app.custom_dashboard.governance_constants import (
    ADMIN_ROLES,
    AUDIT_DASHBOARD_CREATED,
    AUDIT_DASHBOARD_DELETED,
    AUDIT_DASHBOARD_RESTORED,
    AUDIT_SHARE_CREATED,
    AUDIT_TEMPLATE_CLONED,
    AUDIT_TEMPLATE_CREATED,
    PERMISSION_EDIT,
    PERMISSION_VIEW,
    SHARE_TYPE_ROLE,
    SCOPE_ORGANIZATION,
    VISIBILITY_PRIVATE,
    VISIBILITY_SHARED,
    VISIBILITY_TEMPLATE,
)
from app.custom_dashboard.persistence_models import (
    Dashboard,
    DashboardShare,
    DashboardWidget,
    UserDashboardInitState,
)
from app.custom_dashboard.persistence_schemas import (
    DashboardCreateRequest,
    DashboardDetailResponse,
    DashboardManagerResponse,
    DashboardShareCreateRequest,
    DashboardShareResponse,
    DashboardSummary,
    SaveAsTemplateRequest,
    TemplateCloneRequest,
)
from app.custom_dashboard.persistence_service import (
    DEFAULT_DASHBOARD_NAMES,
    _dashboard_summary,
    _new_external_id,
    _normalize_page,
    widget_to_response,
)
from app.models.user_model import User

_SLUG_RE = re.compile(r"[^a-z0-9]+")


def _active_dashboards(query):
    return query.filter(Dashboard.enabled.is_(True), Dashboard.deleted_at.is_(None))


def _normalize_share_target(payload: DashboardShareCreateRequest) -> tuple[int, str | None]:
    if payload.share_type == SHARE_TYPE_ROLE:
        return 0, payload.share_target_key
    if payload.share_target_id is None:
        raise ValueError("share_target_id is required for this share_type")
    return int(payload.share_target_id), payload.share_target_key


def _slugify(value: str) -> str:
    slug = _SLUG_RE.sub("-", str(value or "").strip().lower()).strip("-")
    return slug[:60] or "dashboard"


def _unique_slug(
    db: Session,
    *,
    owner_user_id: int,
    variant_slug: str,
    base_slug: str,
) -> str:
    slug = base_slug
    counter = 1
    while (
        db.query(Dashboard.id)
        .filter(
            Dashboard.owner_user_id == owner_user_id,
            Dashboard.variant_slug == variant_slug,
            Dashboard.slug == slug,
        )
        .first()
        is not None
    ):
        counter += 1
        slug = f"{base_slug}-{counter}"[:64]
    return slug


def _deep_copy_widget(widget: DashboardWidget, *, dashboard_id: int) -> DashboardWidget:
    # Duplicates of system widgets become user-owned copies (no system_key).
    return DashboardWidget(
        dashboard_id=dashboard_id,
        external_id=_new_external_id(),
        title=widget.title,
        widget_type=widget.widget_type,
        visualization=widget.visualization,
        query_config=copy.deepcopy(widget.query_config),
        chart_config=copy.deepcopy(widget.chart_config),
        legacy_config=copy.deepcopy(widget.legacy_config),
        layout=copy.deepcopy(widget.layout),
        sort_order=widget.sort_order or 0,
        refresh_interval_seconds=widget.refresh_interval_seconds or 300,
        enabled=widget.enabled,
        is_system=False,
        system_key=None,
    )


def _copy_dashboard_with_widgets(
    db: Session,
    source: Dashboard,
    *,
    owner_user_id: int,
    name: str,
    slug: str,
    visibility: str,
    is_template: bool,
    created_by_user_id: int,
    cloned_from_template_id: int | None = None,
    shared_scope_type: str | None = None,
    shared_scope_id: int | None = None,
    is_default_template: bool = False,
) -> Dashboard:
    clone = Dashboard(
        owner_user_id=owner_user_id,
        created_by_user_id=created_by_user_id,
        name=name,
        description=source.description,
        dashboard_type=source.dashboard_type,
        variant_slug=source.variant_slug,
        slug=slug,
        visibility=visibility,
        is_template=is_template,
        is_default_template=is_default_template,
        shared_scope_type=shared_scope_type,
        shared_scope_id=shared_scope_id,
        cloned_from_template_id=cloned_from_template_id,
    )
    db.add(clone)
    db.flush()

    for widget in sorted(source.widgets, key=lambda item: (item.sort_order, item.id)):
        if not widget.enabled:
            continue
        db.add(_deep_copy_widget(widget, dashboard_id=clone.id))

    db.commit()
    db.refresh(clone)
    return clone


def _summary_with_access(
    db: Session,
    user: User,
    dashboard: Dashboard,
    *,
    access_level: str | None = None,
) -> DashboardSummary:
    summary = _dashboard_summary(db, dashboard)
    access = resolve_dashboard_access(db, user, dashboard)
    return summary.model_copy(
        update={
            "visibility": dashboard.visibility,
            "slug": dashboard.slug,
            "created_by_user_id": dashboard.created_by_user_id,
            "shared_scope_type": dashboard.shared_scope_type,
            "shared_scope_id": dashboard.shared_scope_id,
            "is_default_template": dashboard.is_default_template,
            "cloned_from_template_id": dashboard.cloned_from_template_id,
            "access_level": access_level or (access.level if access else None),
            "owner_user_id": dashboard.owner_user_id,
        }
    )


def list_accessible_templates(db: Session, user: User) -> list[DashboardSummary]:
    rows = _active_dashboards(
        db.query(Dashboard).filter(
            Dashboard.is_template.is_(True),
            Dashboard.visibility == VISIBILITY_TEMPLATE,
        )
    ).order_by(Dashboard.name.asc(), Dashboard.id.asc()).all()
    visible = []
    for row in rows:
        access = resolve_dashboard_access(db, user, row)
        if access is not None and access.can_view:
            visible.append(_summary_with_access(db, user, row, access_level=access.level))
    return visible


def get_dashboard_manager(db: Session, user: User, *, variant_slug: str | None = None) -> DashboardManagerResponse:
    variant = variant_slug or "customized"
    if not _user_dashboard_initialized(db, user.id, variant):
        ensure_default_dashboards_for_user(db, user, variant_slug=variant)

    try:
        from app.custom_dashboard.catalog_seeder import ensure_catalog_widgets_for_user

        ensure_catalog_widgets_for_user(db, user, variant_slug=variant)
    except Exception:
        import logging

        logging.getLogger(__name__).exception(
            "Widget catalog seed failed during dashboard manager for user_id=%s",
            getattr(user, "id", None),
        )

    my_query = _active_dashboards(
        db.query(Dashboard).filter(
            Dashboard.owner_user_id == user.id,
            Dashboard.visibility == VISIBILITY_PRIVATE,
            Dashboard.is_template.is_(False),
        )
    )
    if variant_slug:
        my_query = my_query.filter(Dashboard.variant_slug == variant_slug)
    my_dashboards = [
        _summary_with_access(db, user, row)
        for row in my_query.order_by(Dashboard.updated_at.desc()).all()
    ]

    templates = list_accessible_templates(db, user)

    shared_rows = _active_dashboards(
        db.query(Dashboard)
        .options(joinedload(Dashboard.shares))
        .filter(
            Dashboard.owner_user_id != user.id,
            Dashboard.visibility.in_([VISIBILITY_SHARED, VISIBILITY_PRIVATE]),
            Dashboard.is_template.is_(False),
        )
    ).all()
    shared_with_me = []
    for row in shared_rows:
        access = resolve_dashboard_access(db, user, row)
        if access is not None and access.can_view and access.level != "owner":
            if variant_slug and row.variant_slug != variant_slug:
                continue
            shared_with_me.append(_summary_with_access(db, user, row, access_level=access.level))

    return DashboardManagerResponse(
        my_dashboards=my_dashboards,
        templates=templates,
        shared_with_me=shared_with_me,
    )


def save_dashboard_as_template(
    db: Session,
    user: User,
    dashboard_id: int,
    payload: SaveAsTemplateRequest,
) -> DashboardSummary:
    if user.role not in ADMIN_ROLES:
        raise PermissionError("Only admins can save templates")

    source = (
        db.query(Dashboard)
        .options(joinedload(Dashboard.widgets))
        .filter(Dashboard.id == dashboard_id)
        .one_or_none()
    )
    if source is None:
        raise LookupError("Dashboard not found")
    if not can_edit_dashboard(db, user, source) and source.owner_user_id != user.id:
        raise PermissionError("Dashboard edit access denied")

    base_slug = _slugify(payload.name or source.name)
    template = _copy_dashboard_with_widgets(
        db,
        source,
        owner_user_id=user.id,
        name=payload.name or source.name,
        slug=_unique_slug(db, owner_user_id=user.id, variant_slug=source.variant_slug, base_slug=base_slug),
        visibility=VISIBILITY_TEMPLATE,
        is_template=True,
        created_by_user_id=user.id,
        shared_scope_type=payload.shared_scope_type,
        shared_scope_id=payload.shared_scope_id,
        is_default_template=payload.is_default_template,
    )

    log_dashboard_audit(
        db,
        user_id=user.id,
        dashboard_id=template.id,
        action=AUDIT_TEMPLATE_CREATED,
        after_state={"name": template.name, "source_dashboard_id": dashboard_id},
    )
    return _summary_with_access(db, user, template)


def clone_template(
    db: Session,
    user: User,
    template_id: int,
    payload: TemplateCloneRequest,
) -> DashboardDetailResponse:
    template = (
        db.query(Dashboard)
        .options(joinedload(Dashboard.widgets))
        .filter(Dashboard.id == template_id)
        .one_or_none()
    )
    if template is None:
        raise LookupError("Template not found")

    if not can_clone_template(db, user, template):
        raise PermissionError("Template clone access denied")

    variant_slug = payload.variant_slug or template.variant_slug
    base_slug = _slugify(payload.slug or payload.name or template.name)
    slug = _unique_slug(db, owner_user_id=user.id, variant_slug=variant_slug, base_slug=base_slug)

    clone = _copy_dashboard_with_widgets(
        db,
        template,
        owner_user_id=user.id,
        name=payload.name or f"{template.name} (Copy)",
        slug=slug,
        visibility=VISIBILITY_PRIVATE,
        is_template=False,
        created_by_user_id=user.id,
        cloned_from_template_id=template.id,
    )
    clone.variant_slug = variant_slug
    if payload.dashboard_type:
        clone.dashboard_type = _normalize_page(payload.dashboard_type)
    db.commit()
    db.refresh(clone)

    log_dashboard_audit(
        db,
        user_id=user.id,
        dashboard_id=clone.id,
        action=AUDIT_TEMPLATE_CLONED,
        after_state={"template_id": template_id, "name": clone.name},
    )
    return get_dashboard_detail_with_access(db, user, clone.id)


def duplicate_dashboard(
    db: Session,
    user: User,
    dashboard_id: int,
    *,
    name: str | None = None,
) -> DashboardDetailResponse:
    source = (
        db.query(Dashboard)
        .options(joinedload(Dashboard.widgets))
        .filter(Dashboard.id == dashboard_id)
        .one_or_none()
    )
    if source is None:
        raise LookupError("Dashboard not found")
    if not can_edit_dashboard(db, user, source) and source.owner_user_id != user.id:
        raise PermissionError("Dashboard duplicate access denied")

    base_slug = _slugify(name or f"{source.name}-copy")
    clone = _copy_dashboard_with_widgets(
        db,
        source,
        owner_user_id=user.id,
        name=name or f"{source.name} (Copy)",
        slug=_unique_slug(
            db,
            owner_user_id=user.id,
            variant_slug=source.variant_slug,
            base_slug=base_slug,
        ),
        visibility=VISIBILITY_PRIVATE,
        is_template=False,
        created_by_user_id=user.id,
    )

    log_dashboard_audit(
        db,
        user_id=user.id,
        dashboard_id=clone.id,
        action=AUDIT_DASHBOARD_CREATED,
        after_state={"source_dashboard_id": dashboard_id, "duplicated": True},
    )
    return get_dashboard_detail_with_access(db, user, clone.id)


def delete_dashboard(db: Session, user: User, dashboard_id: int) -> DashboardSummary:
    dashboard = db.query(Dashboard).filter(Dashboard.id == dashboard_id).one_or_none()
    if dashboard is None or not is_dashboard_active(dashboard):
        raise LookupError("Dashboard not found")

    access = resolve_dashboard_access(db, user, dashboard)
    if access is None or not access.can_delete:
        raise PermissionError("Dashboard delete access denied")
    if dashboard.is_template and user.role not in ADMIN_ROLES:
        raise PermissionError("Only admins can delete templates")

    summary = _summary_with_access(db, user, dashboard)
    before_state = {"name": dashboard.name, "enabled": dashboard.enabled}
    dashboard.enabled = False
    dashboard.deleted_at = func.now()
    db.commit()

    log_dashboard_audit(
        db,
        user_id=user.id,
        dashboard_id=dashboard_id,
        action=AUDIT_DASHBOARD_DELETED,
        before_state=before_state,
        after_state={"enabled": False, "deleted_at": str(dashboard.deleted_at)},
    )
    return summary


def restore_dashboard(db: Session, user: User, dashboard_id: int) -> DashboardSummary:
    dashboard = db.query(Dashboard).filter(Dashboard.id == dashboard_id).one_or_none()
    if dashboard is None:
        raise LookupError("Dashboard not found")
    if dashboard.owner_user_id != user.id and user.role not in ADMIN_ROLES:
        raise PermissionError("Dashboard restore access denied")
    if dashboard.deleted_at is None and dashboard.enabled:
        return _summary_with_access(db, user, dashboard)

    before_state = {"enabled": dashboard.enabled, "deleted_at": str(dashboard.deleted_at)}
    dashboard.enabled = True
    dashboard.deleted_at = None
    db.commit()
    db.refresh(dashboard)

    log_dashboard_audit(
        db,
        user_id=user.id,
        dashboard_id=dashboard_id,
        action=AUDIT_DASHBOARD_RESTORED,
        before_state=before_state,
        after_state={"enabled": True, "deleted_at": None},
    )
    return _summary_with_access(db, user, dashboard)


def create_personal_dashboard(
    db: Session,
    user: User,
    payload: DashboardCreateRequest,
) -> DashboardSummary:
    dashboard_type = _normalize_page(payload.dashboard_type)
    variant_slug = payload.variant_slug or "customized"
    base_slug = _slugify(payload.slug or payload.name or dashboard_type)

    if not payload.slug and not payload.allow_duplicate:
        existing = (
            db.query(Dashboard)
            .filter(
                Dashboard.owner_user_id == user.id,
                Dashboard.dashboard_type == dashboard_type,
                Dashboard.variant_slug == variant_slug,
                Dashboard.slug == dashboard_type,
                Dashboard.is_template.is_(False),
            )
            .one_or_none()
        )
        if existing:
            return _summary_with_access(db, user, existing)

    row = Dashboard(
        owner_user_id=user.id,
        created_by_user_id=user.id,
        name=payload.name or DEFAULT_DASHBOARD_NAMES.get(dashboard_type, "Custom Dashboard"),
        description=payload.description,
        dashboard_type=dashboard_type,
        variant_slug=variant_slug,
        slug=_unique_slug(
            db,
            owner_user_id=user.id,
            variant_slug=variant_slug,
            base_slug=base_slug if payload.slug or payload.allow_duplicate else dashboard_type,
        ),
        visibility=VISIBILITY_PRIVATE,
        is_template=False,
    )
    db.add(row)
    db.commit()
    db.refresh(row)

    log_dashboard_audit(
        db,
        user_id=user.id,
        dashboard_id=row.id,
        action=AUDIT_DASHBOARD_CREATED,
        after_state={"name": row.name, "variant_slug": row.variant_slug},
    )
    return _summary_with_access(db, user, row)


def add_dashboard_share(
    db: Session,
    user: User,
    dashboard_id: int,
    payload: DashboardShareCreateRequest,
) -> DashboardShareResponse:
    dashboard = (
        db.query(Dashboard)
        .options(joinedload(Dashboard.shares))
        .filter(Dashboard.id == dashboard_id)
        .one_or_none()
    )
    if dashboard is None:
        raise LookupError("Dashboard not found")

    access = resolve_dashboard_access(db, user, dashboard)
    if access is None or not access.can_manage_shares:
        raise PermissionError("Dashboard share access denied")

    permission = payload.permission or PERMISSION_VIEW
    if permission not in {PERMISSION_VIEW, PERMISSION_EDIT}:
        raise ValueError("Invalid share permission")

    target_id, target_key = _normalize_share_target(payload)
    existing = (
        db.query(DashboardShare)
        .filter(
            DashboardShare.dashboard_id == dashboard.id,
            DashboardShare.share_type == payload.share_type,
            DashboardShare.share_target_id == target_id,
        )
        .one_or_none()
    )
    if existing is not None:
        raise ValueError("Share already exists for this target")

    share = DashboardShare(
        dashboard_id=dashboard.id,
        share_type=payload.share_type,
        share_target_id=target_id,
        share_target_key=target_key,
        permission=permission,
        created_by_user_id=user.id,
    )
    db.add(share)
    if dashboard.visibility == VISIBILITY_PRIVATE:
        dashboard.visibility = VISIBILITY_SHARED
    db.commit()
    db.refresh(share)

    log_dashboard_audit(
        db,
        user_id=user.id,
        dashboard_id=dashboard.id,
        action=AUDIT_SHARE_CREATED,
        after_state={
            "share_type": share.share_type,
            "share_target_id": share.share_target_id,
            "share_target_key": share.share_target_key,
            "permission": share.permission,
        },
    )
    return DashboardShareResponse.model_validate(share)


def list_dashboard_shares(db: Session, user: User, dashboard_id: int) -> list[DashboardShareResponse]:
    dashboard = (
        db.query(Dashboard)
        .options(joinedload(Dashboard.shares))
        .filter(Dashboard.id == dashboard_id)
        .one_or_none()
    )
    if dashboard is None:
        raise LookupError("Dashboard not found")

    access = resolve_dashboard_access(db, user, dashboard)
    if access is None or not access.can_manage_shares:
        raise PermissionError("Dashboard share access denied")

    return [DashboardShareResponse.model_validate(share) for share in dashboard.shares]


def remove_dashboard_share(db: Session, user: User, dashboard_id: int, share_id: int) -> None:
    dashboard = db.query(Dashboard).filter(Dashboard.id == dashboard_id).one_or_none()
    if dashboard is None:
        raise LookupError("Dashboard not found")

    access = resolve_dashboard_access(db, user, dashboard)
    if access is None or not access.can_manage_shares:
        raise PermissionError("Dashboard share access denied")

    share = (
        db.query(DashboardShare)
        .filter(DashboardShare.id == share_id, DashboardShare.dashboard_id == dashboard_id)
        .one_or_none()
    )
    if share is None:
        raise LookupError("Share not found")

    db.delete(share)
    db.commit()


def list_writable_dashboards(
    db: Session,
    user: User,
    *,
    variant_slug: str,
) -> list[DashboardSummary]:
    rows = _active_dashboards(
        db.query(Dashboard).filter(
            Dashboard.variant_slug == variant_slug,
            Dashboard.is_template.is_(False),
            Dashboard.visibility.in_([VISIBILITY_PRIVATE, VISIBILITY_SHARED]),
        )
    ).order_by(Dashboard.name.asc()).all()
    writable = []
    for row in rows:
        if can_edit_dashboard(db, user, row):
            writable.append(_summary_with_access(db, user, row))
    return writable


def _user_dashboard_initialized(db: Session, user_id: int, variant_slug: str) -> bool:
    return (
        db.query(UserDashboardInitState.id)
        .filter(
            UserDashboardInitState.owner_user_id == user_id,
            UserDashboardInitState.variant_slug == variant_slug,
        )
        .first()
        is not None
    )


def _mark_user_dashboard_initialized(db: Session, user_id: int, variant_slug: str) -> None:
    if _user_dashboard_initialized(db, user_id, variant_slug):
        return
    db.add(
        UserDashboardInitState(
            owner_user_id=user_id,
            variant_slug=variant_slug,
        )
    )
    db.commit()


def ensure_default_dashboards_for_user(
    db: Session,
    user: User,
    *,
    variant_slug: str = "customized",
) -> int:
    if _user_dashboard_initialized(db, user.id, variant_slug):
        return 0

    templates = _active_dashboards(
        db.query(Dashboard).filter(
            Dashboard.is_template.is_(True),
            Dashboard.is_default_template.is_(True),
            Dashboard.visibility == VISIBILITY_TEMPLATE,
        )
    ).all()
    provisioned = 0
    for template in templates:
        if not can_clone_template(db, user, template):
            continue

        existing = (
            db.query(Dashboard.id)
            .filter(
                Dashboard.owner_user_id == user.id,
                Dashboard.cloned_from_template_id == template.id,
                Dashboard.variant_slug == variant_slug,
            )
            .first()
        )
        if existing:
            continue

        base_slug = _slugify(template.slug or template.name)
        _copy_dashboard_with_widgets(
            db,
            template,
            owner_user_id=user.id,
            name=template.name,
            slug=_unique_slug(
                db,
                owner_user_id=user.id,
                variant_slug=variant_slug,
                base_slug=base_slug,
            ),
            visibility=VISIBILITY_PRIVATE,
            is_template=False,
            created_by_user_id=template.created_by_user_id or template.owner_user_id,
            cloned_from_template_id=template.id,
        )
        provisioned += 1

    _mark_user_dashboard_initialized(db, user.id, variant_slug)

    try:
        from app.custom_dashboard.catalog_seeder import ensure_catalog_widgets_for_user

        ensure_catalog_widgets_for_user(db, user, variant_slug=variant_slug)
    except Exception:
        import logging

        logging.getLogger(__name__).exception(
            "Widget catalog seed failed after default dashboards for user_id=%s",
            getattr(user, "id", None),
        )

    return provisioned


def get_dashboard_detail_with_access(
    db: Session,
    user: User,
    dashboard_id: int,
) -> DashboardDetailResponse:
    dashboard = (
        db.query(Dashboard)
        .options(joinedload(Dashboard.widgets))
        .filter(Dashboard.id == dashboard_id)
        .one_or_none()
    )
    if dashboard is None:
        raise LookupError("Dashboard not found")
    if not can_view_dashboard(db, user, dashboard):
        raise PermissionError("Dashboard access denied")

    widgets = [
        widget_to_response(widget, page=dashboard.dashboard_type)
        for widget in sorted(dashboard.widgets, key=lambda item: (item.sort_order, item.id))
        if widget.enabled
    ]
    access = resolve_dashboard_access(db, user, dashboard)
    return DashboardDetailResponse(
        id=dashboard.id,
        name=dashboard.name,
        description=dashboard.description,
        dashboard_type=dashboard.dashboard_type,
        variant_slug=dashboard.variant_slug,
        is_template=dashboard.is_template,
        visibility=dashboard.visibility,
        slug=dashboard.slug,
        access_level=access.level if access else None,
        widgets=widgets,
    )
