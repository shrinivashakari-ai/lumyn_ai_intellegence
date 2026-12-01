from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.custom_dashboard.feature_flags import is_custom_dashboard_enabled

from app.custom_dashboard.metadata_service import build_metadata_response
from app.custom_dashboard.persistence_schemas import (
    DashboardCreateRequest,
    DashboardDetailResponse,
    DashboardListResponse,
    DashboardManagerResponse,
    DashboardShareCreateRequest,
    DashboardShareResponse,
    DashboardSummary,
    ImportLocalRequest,
    ImportLocalResponse,
    SaveAsTemplateRequest,
    TemplateCloneRequest,
    WidgetCreateRequest,
    WidgetResponse,
    WidgetUpdateRequest,
)
from app.custom_dashboard.persistence_service import (
    create_dashboard,
    create_widget,
    get_dashboard_detail,
    import_local_graphs,
    list_dashboards,
    list_widgets_for_variant,
    soft_delete_widget,
    update_widget,
)
from app.custom_dashboard.governance_service import (
    add_dashboard_share,
    clone_template,
    delete_dashboard,
    duplicate_dashboard,
    get_dashboard_manager,
    list_accessible_templates,
    list_dashboard_shares,
    list_writable_dashboards,
    remove_dashboard_share,
    restore_dashboard,
    save_dashboard_as_template,
)
from app.custom_dashboard.observability_service import (
    build_observability_report,
    require_observability_access,
)
from app.custom_dashboard.floor_playback_frames import build_floor_playback_frames
from app.custom_dashboard.floor_playback_schemas import (
    FloorPlaybackFramesRequest,
    FloorPlaybackFramesResponse,
)
from app.custom_dashboard.query_engine import (
    execute_dashboard_query,
    execute_dashboard_query_batch as run_dashboard_query_batch,
)
from app.custom_dashboard.query_guardrails import QueryTooLargeError
from app.custom_dashboard.schemas import (
    BatchQueryRequest,
    BatchQueryResponse,
    CustomDashboardMetadataResponse,
    DashboardQueryRequest,
    DashboardQueryResult,
    QueryValidationError,
)
from app.database.session import get_db
from app.dependencies.auth import get_current_user
from app.models.user_model import User

def require_custom_dashboard_enabled() -> None:
    if not is_custom_dashboard_enabled():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Custom dashboard is temporarily disabled",
        )


router = APIRouter(dependencies=[Depends(require_custom_dashboard_enabled)])


@router.get("/metadata", response_model=CustomDashboardMetadataResponse)
def get_custom_dashboard_metadata(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return semantic datasets, measures, and dimensions for the field picker."""
    return build_metadata_response(db)


@router.get("/observability")
def get_custom_dashboard_observability(
    hours: int = Query(24, ge=1, le=168),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Internal admin analytics over dashboard_query_log."""
    try:
        require_observability_access(current_user)
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    return build_observability_report(db, hours=hours)


@router.post("/floor-playback/frames", response_model=FloorPlaybackFramesResponse)
def execute_floor_playback_frames(
    payload: FloorPlaybackFramesRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return normalized floor playback frames (energy / occupancy). No lighting."""
    from app.custom_dashboard.query_permissions import resolve_query_access

    access = resolve_query_access(db, current_user)
    if access.allowed_floor_ids is not None and payload.floor_id not in access.allowed_floor_ids:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Floor access denied",
        )
    try:
        return build_floor_playback_frames(
            db,
            floor_id=payload.floor_id,
            playback_type=payload.playback_type,
            metric=payload.metric,
            interval=payload.interval,
            start=payload.start,
            end=payload.end,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/query", response_model=DashboardQueryResult)
def execute_custom_dashboard_query(
    payload: DashboardQueryRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Execute a validated semantic dashboard query against analytics facts."""
    try:
        return execute_dashboard_query(db, payload, current_user)
    except QueryValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=[error.model_dump() for error in exc.errors],
        ) from exc
    except QueryTooLargeError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"error": exc.message, "estimated_points": exc.estimated_points},
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc


@router.post("/query/batch", response_model=BatchQueryResponse)
def execute_custom_dashboard_query_batch(
    payload: BatchQueryRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Execute multiple semantic dashboard queries in one request."""
    try:
        return run_dashboard_query_batch(db, payload, current_user)
    except QueryValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=[error.model_dump() for error in exc.errors],
        ) from exc


@router.get("/dashboard-manager", response_model=DashboardManagerResponse)
def get_dashboard_manager_view(
    variant_slug: str | None = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return get_dashboard_manager(db, current_user, variant_slug=variant_slug)


@router.get("/templates", response_model=list[DashboardSummary])
def get_accessible_templates(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return list_accessible_templates(db, current_user)


@router.post("/templates/{template_id}/clone", response_model=DashboardDetailResponse)
def clone_dashboard_template(
    template_id: int,
    payload: TemplateCloneRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        return clone_template(db, current_user, template_id, payload)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc


@router.post("/dashboards/{dashboard_id}/save-as-template", response_model=DashboardSummary)
def save_dashboard_template(
    dashboard_id: int,
    payload: SaveAsTemplateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        return save_dashboard_as_template(db, current_user, dashboard_id, payload)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc


@router.post("/dashboards/{dashboard_id}/duplicate", response_model=DashboardDetailResponse)
def duplicate_user_dashboard(
    dashboard_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        return duplicate_dashboard(db, current_user, dashboard_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc


@router.delete("/dashboards/{dashboard_id}", response_model=DashboardSummary)
def delete_user_dashboard(
    dashboard_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        return delete_dashboard(db, current_user, dashboard_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc


@router.get("/dashboards/{dashboard_id}/shares", response_model=list[DashboardShareResponse])
def get_dashboard_share_list(
    dashboard_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        return list_dashboard_shares(db, current_user, dashboard_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc


@router.post("/dashboards/{dashboard_id}/shares", response_model=DashboardShareResponse)
def create_dashboard_share(
    dashboard_id: int,
    payload: DashboardShareCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        return add_dashboard_share(db, current_user, dashboard_id, payload)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.delete("/dashboards/{dashboard_id}/shares/{share_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_dashboard_share(
    dashboard_id: int,
    share_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        remove_dashboard_share(db, current_user, dashboard_id, share_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc


@router.get("/writable-dashboards", response_model=list[DashboardSummary])
def get_writable_dashboard_targets(
    variant_slug: str = Query(default="customized"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return list_writable_dashboards(db, current_user, variant_slug=variant_slug)


@router.post("/dashboards/{dashboard_id}/restore", response_model=DashboardSummary)
def restore_user_dashboard(
    dashboard_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        return restore_dashboard(db, current_user, dashboard_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc


@router.get("/dashboards", response_model=DashboardListResponse)
def get_user_dashboards(
    variant_slug: str | None = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return list_dashboards(db, current_user, variant_slug=variant_slug)


@router.post("/dashboards", response_model=DashboardSummary)
def create_user_dashboard(
    payload: DashboardCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return create_dashboard(db, current_user, payload)


@router.get("/dashboards/{dashboard_id}", response_model=DashboardDetailResponse)
def get_user_dashboard(
    dashboard_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        return get_dashboard_detail(db, current_user, dashboard_id)
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.get("/widgets", response_model=list[WidgetResponse])
def get_user_widgets(
    variant_slug: str = Query(default="customized"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """List enabled widgets for the user across all UI variants (variant_slug ignored)."""
    return list_widgets_for_variant(db, current_user, variant_slug)


@router.post("/dashboards/{dashboard_id}/widgets", response_model=WidgetResponse)
def create_dashboard_widget(
    dashboard_id: int,
    payload: WidgetCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        return create_widget(db, current_user, dashboard_id, payload)
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.put("/widgets/{widget_id}", response_model=WidgetResponse)
def update_dashboard_widget(
    widget_id: str,
    payload: WidgetUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        return update_widget(db, current_user, widget_id, payload)
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.delete("/widgets/{widget_id}", response_model=WidgetResponse)
def delete_dashboard_widget(
    widget_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        return soft_delete_widget(db, current_user, widget_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/import-local", response_model=ImportLocalResponse)
def import_local_custom_graphs(
    payload: ImportLocalRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return import_local_graphs(db, current_user, payload)
