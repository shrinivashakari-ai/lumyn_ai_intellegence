from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Path, Request
from sqlalchemy.exc import IntegrityError
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.api.routes.alert import get_active_alerts
from app.core.rate_limit import enforce_mutation_rate_limit
from app.crud.alert import update_alert_timestamps
from app.crud import email_settings as email_crud
from app.crud.installation_settings import (
    SETTING_KEY_INTELLIGENCE_COMPLAINT_RECIPIENT,
    get_setting,
)
from app.database.session import get_db
from app.dependencies.auth import get_current_user
from app.dependencies.permissions import (
    require_area_floor_permissions,
    require_admin_or_superadmin,
    require_operator_permission_for_scope,
)
from app.models.alert_workflow import (
    AlertAcknowledgement,
    AlertComplaint,
    AlertUserAction,
    AlertWorkflowEvent,
)
from app.models.area import Area
from app.models.drivers import Driver
from app.models.floor_proc_mapping import FloorProcMapping
from app.models.email_settings import EmailServerSettings
from app.models.processor import Processor
from app.models.sensors_and_modules import SensorAndModule
from app.utils.utc import iso_utc
from app.models.user_model import User
from app.schemas.alert_workflow import (
    AlertResolveRequest,
    ComplaintCreate,
    ComplaintUpdate,
)
from app.utils.local_only import reject_email_delivery
from app.utils.alert_identity import alert_reference
from app.crud.alert_reconciliation import clear_driver_alert

router = APIRouter()
logger = logging.getLogger("lumyn.alert_workflow")
_ALERT_HIDE_DURATION = timedelta(hours=1)

_TROUBLESHOOTING = {
    "probable_causes": [
        "A temporary communication interruption between the device and its controller.",
        "The device or controller may be unavailable or may have lost power.",
        "The stored device or area mapping may need verification.",
    ],
    "safe_steps": [
        "Verify the device and controller have power using the approved site procedure.",
        "Check the controller's local communication and event status.",
        "Confirm the device is assigned to the expected area in the application.",
    ],
}


def _visible_alert(db: Session, user: User, alert_ref: str) -> dict:
    response = get_active_alerts(types=None, db=db, current_user=user)
    if response.get("status") != "success":
        raise HTTPException(status_code=403, detail="Alert access denied.")
    for item in response.get("alerts", []):
        if item.get("alert_id") == alert_ref:
            return item
    raise HTTPException(status_code=404, detail="Active alert not found.")


def _event(
    db: Session,
    alert_ref: str,
    user_id: int,
    event_type: str,
    details: dict | None = None,
) -> None:
    db.add(
        AlertWorkflowEvent(
            alert_ref=alert_ref,
            user_id=user_id,
            event_type=event_type,
            details=details or {},
        )
    )


def _hidden_until(action: AlertUserAction | None) -> datetime | None:
    if action is None or action.created_at is None:
        return None
    created_at = action.created_at
    if created_at.tzinfo is None:
        created_at = created_at.replace(tzinfo=timezone.utc)
    return created_at + _ALERT_HIDE_DURATION


def _resolve_floor_id(db: Session, alert: dict) -> int | None:
    if alert.get("area_id"):
        return db.query(Area.floor_id).filter(Area.id == alert["area_id"]).scalar()
    if alert.get("processor_id"):
        return (
            db.query(FloorProcMapping.floor_id)
            .filter(FloorProcMapping.processor_id == alert["processor_id"])
            .order_by(FloorProcMapping.floor_id)
            .first()
            or (None,)
        )[0]
    return None


@router.get("/action-center")
def get_alert_action_center(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    response = get_active_alerts(types=None, db=db, current_user=current_user)
    if response.get("status") != "success":
        raise HTTPException(status_code=403, detail="Alert access denied.")

    alerts = []
    now = datetime.now(timezone.utc)
    for item in response.get("alerts", []):
        alert_ref = item["alert_id"]
        acknowledgement = db.get(AlertAcknowledgement, alert_ref)
        hide_action = (
            db.query(AlertUserAction)
            .filter(
                AlertUserAction.alert_ref == alert_ref,
                AlertUserAction.user_id == current_user.id,
                AlertUserAction.action == "hide",
            )
            .first()
        )
        hide_until = _hidden_until(hide_action)
        hidden = bool(hide_until and hide_until > now)
        alerts.append(
            {
                **item,
                "acknowledged": acknowledgement is not None,
                "acknowledged_by": acknowledgement.user_id if acknowledgement else None,
                "acknowledged_at": (
                    iso_utc(acknowledgement.acknowledged_at)
                    if acknowledgement
                    else None
                ),
                "hidden_for_current_user": hidden,
                "hidden_until": hide_until.isoformat() if hidden and hide_until else None,
            }
        )
    return {"alerts": alerts}


@router.post("/{alert_ref}/acknowledge")
def acknowledge_alert(
    request: Request,
    alert_ref: str = Path(..., min_length=1, max_length=160),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    enforce_mutation_rate_limit(request)
    _visible_alert(db, current_user, alert_ref)
    acknowledgement = db.get(AlertAcknowledgement, alert_ref)
    if acknowledgement is None:
        acknowledgement = AlertAcknowledgement(
            alert_ref=alert_ref,
            user_id=current_user.id,
            acknowledged_at=datetime.now(timezone.utc),
        )
        db.add(acknowledgement)
        _event(db, alert_ref, current_user.id, "acknowledged")
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            acknowledgement = db.get(AlertAcknowledgement, alert_ref)
            if acknowledgement is None:
                raise HTTPException(status_code=409, detail="Unable to acknowledge alert.")
    return {
        "alert_id": alert_ref,
        "acknowledged": True,
        "acknowledged_by": acknowledgement.user_id,
        "acknowledged_at": iso_utc(acknowledgement.acknowledged_at),
    }


@router.post("/{alert_ref}/resolve")
def resolve_alert(
    payload: AlertResolveRequest,
    request: Request,
    alert_ref: str = Path(..., min_length=1, max_length=160),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin_or_superadmin),
):
    enforce_mutation_rate_limit(request)
    item = _visible_alert(db, current_user, alert_ref)
    parts = alert_ref.split(":")
    if len(parts) != 3 or parts[0] not in {"processor", "device", "driver"}:
        raise HTTPException(status_code=404, detail="Active alert not found.")
    try:
        record_id = int(parts[1])
    except ValueError:
        raise HTTPException(status_code=404, detail="Active alert not found.") from None

    source_models = {
        "processor": Processor,
        "device": SensorAndModule,
        "driver": Driver,
    }
    source = parts[0]
    record = (
        db.query(source_models[source])
        .filter(source_models[source].id == record_id)
        .with_for_update()
        .first()
    )
    if record is None or alert_reference(source, record_id, record.reported_time) != alert_ref:
        raise HTTPException(
            status_code=409,
            detail="This alert episode changed; refresh the alert before resolving it.",
        )

    if source == "processor":
        active = record.ping_status == "not_ok" and record.solved_time is None
    else:
        active = (
            (record.alert_status or "").strip().casefold() in {"not_ok", "not_okay"}
            and record.solved_time is None
        )
    if not active:
        raise HTTPException(
            status_code=409,
            detail="This alert is already resolved or is no longer active.",
        )

    if source == "driver":
        clear_driver_alert(record)
    else:
        update_alert_timestamps(record, "ok")
    _event(
        db,
        alert_ref,
        current_user.id,
        "resolved",
        {
            "source": source,
            "record_id": record_id,
            "confirmed_resolved": payload.confirmed_resolved,
        },
    )
    try:
        db.commit()
    except SQLAlchemyError as error:
        db.rollback()
        logger.error(
            "Alert resolution failed user_id=%s alert_ref=%s error_type=%s",
            current_user.id,
            alert_ref,
            type(error).__name__,
        )
        raise HTTPException(
            status_code=503,
            detail="The alert could not be resolved in its source lifecycle.",
        ) from None
    return {
        "alert_id": alert_ref,
        "resolved": True,
        "confirmed_resolved": payload.confirmed_resolved,
        "solved_at": iso_utc(record.solved_time),
    }


@router.post("/{alert_ref}/hide")
def hide_alert_popup(
    request: Request,
    alert_ref: str = Path(..., min_length=1, max_length=160),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    enforce_mutation_rate_limit(request)
    _visible_alert(db, current_user, alert_ref)
    hide_action = (
        db.query(AlertUserAction)
        .filter(
            AlertUserAction.alert_ref == alert_ref,
            AlertUserAction.user_id == current_user.id,
            AlertUserAction.action == "hide",
        )
        .first()
    )
    now = datetime.now(timezone.utc)
    hide_until = _hidden_until(hide_action)
    if hide_action is None:
        db.add(
            AlertUserAction(
                alert_ref=alert_ref,
                user_id=current_user.id,
                action="hide",
                created_at=now,
            )
        )
    elif hide_until is not None and hide_until > now:
        return {
            "alert_id": alert_ref,
            "hidden": True,
            "hidden_until": hide_until.isoformat(),
        }
    else:
        hide_action.created_at = now

    _event(db, alert_ref, current_user.id, "hidden")
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Unable to hide alert.") from None
    return {
        "alert_id": alert_ref,
        "hidden": True,
        "hidden_until": (now + _ALERT_HIDE_DURATION).isoformat(),
    }


@router.get("/{alert_ref}/troubleshooting")
def troubleshoot_alert(
    alert_ref: str = Path(..., min_length=1, max_length=160),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    item = _visible_alert(db, current_user, alert_ref)
    return {
        "alert_id": alert_ref,
        "probable_causes": _TROUBLESHOOTING["probable_causes"],
        "safe_steps": _TROUBLESHOOTING["safe_steps"],
        "communication": {
            "status": "not_responding"
            if "not responding" in item.get("alert_type", "").lower()
            else "warning",
            "last_updated": item.get("last_updated_time"),
            "description": item.get("description"),
        },
        "suggested_action": "Escalate to an authorized technician if the issue persists.",
        "device_control_available": False,
    }


@router.post("/{alert_ref}/escalate")
def escalate_alert(
    request: Request,
    alert_ref: str = Path(..., min_length=1, max_length=160),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin_or_superadmin),
):
    enforce_mutation_rate_limit(request)
    _visible_alert(db, current_user, alert_ref)
    exists = (
        db.query(AlertUserAction.id)
        .filter(
            AlertUserAction.alert_ref == alert_ref,
            AlertUserAction.user_id == current_user.id,
            AlertUserAction.action == "escalate",
        )
        .first()
    )
    if not exists:
        db.add(
            AlertUserAction(
                alert_ref=alert_ref,
                user_id=current_user.id,
                action="escalate",
            )
        )
        _event(db, alert_ref, current_user.id, "escalated")
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            exists = (
                db.query(AlertUserAction.id)
                .filter(
                    AlertUserAction.alert_ref == alert_ref,
                    AlertUserAction.user_id == current_user.id,
                    AlertUserAction.action == "escalate",
                )
                .first()
            )
            if not exists:
                raise HTTPException(status_code=409, detail="Unable to record alert escalation.")
    return {"alert_id": alert_ref, "escalated": True, "delivery": "recorded"}


@router.post("/{alert_ref}/complaints")
def create_alert_complaint(
    payload: ComplaintCreate,
    request: Request,
    alert_ref: str = Path(..., min_length=1, max_length=160),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    enforce_mutation_rate_limit(request)
    item = _visible_alert(db, current_user, alert_ref)
    floor_id = _resolve_floor_id(db, item)
    if current_user.role not in ("Admin", "Superadmin"):
        if floor_id is None:
            raise HTTPException(
                status_code=403,
                detail="Complaint creation requires a verified floor assignment.",
            )
        require_area_floor_permissions(db, current_user, [item["area_id"]], 1) if item.get(
            "area_id"
        ) else require_operator_permission_for_scope(
            required_level=1,
            floor_ids=[floor_id],
            enforce_on_empty_scope=True,
            db=db,
            current_user=current_user,
        )

    recipient_setting = get_setting(db, SETTING_KEY_INTELLIGENCE_COMPLAINT_RECIPIENT)
    recipient = (
        recipient_setting.setting_value.strip()
        if recipient_setting and isinstance(recipient_setting.setting_value, str)
        else ""
    )
    if not recipient:
        raise HTTPException(
            status_code=503,
            detail="Configure the site support recipient in Settings before lodging a complaint.",
        )
    if db.query(EmailServerSettings.id).first() is None:
        raise HTTPException(
            status_code=503,
            detail="Configure SMTP in Settings before lodging a complaint.",
        )
    reject_email_delivery()

    reference = f"LUM-CMP-{datetime.now(timezone.utc):%Y%m%d}-{uuid4().hex[:8].upper()}"
    complaint = AlertComplaint(
        reference=reference,
        alert_ref=alert_ref,
        created_by=current_user.id,
        floor_id=floor_id,
        area_id=item.get("area_id"),
        alert_snapshot={
            key: item.get(key)
            for key in (
                "alert_id",
                "alert_type",
                "severity",
                "location",
                "area_id",
                "floor_id",
                "device_name",
                "description",
                "reported_time",
            )
        },
        description=payload.description.strip(),
        priority=payload.priority,
        status="open",
    )
    email_body = "\n".join(
        (
            f"Reference: {reference}",
            f"Alert: {item.get('alert_type') or alert_ref}",
            f"Floor: {item.get('floor_name') or 'Unknown'}",
            f"Area/device: {item.get('location') or item.get('device_name') or 'Unknown'}",
            f"Severity: {item.get('severity') or 'Unknown'}",
            f"Priority: {payload.priority}",
            f"Description: {payload.description.strip()}",
        )
    )
    if not email_crud.send_email(
        db=db,
        to_email=recipient,
        subject=f"Lumyn alert complaint {reference}",
        body=email_body,
        is_html=False,
    ):
        raise HTTPException(
            status_code=502,
            detail="The complaint email could not be delivered; no complaint was recorded.",
        )
    db.add(complaint)
    _event(db, alert_ref, current_user.id, "complaint_created", {"reference": reference})
    db.commit()
    db.refresh(complaint)
    return {
        "reference": complaint.reference,
        "alert_id": complaint.alert_ref,
        "email_delivery": "sent",
        "description": complaint.description,
        "priority": complaint.priority,
        "status": complaint.status,
        "assigned_technician": complaint.assigned_technician,
        "created_at": iso_utc(complaint.created_at),
        "alert": complaint.alert_snapshot,
    }


@router.get("/complaints/{reference}")
def get_alert_complaint(
    reference: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    complaint = (
        db.query(AlertComplaint)
        .filter(AlertComplaint.reference == reference)
        .first()
    )
    if complaint is None:
        raise HTTPException(status_code=404, detail="Complaint not found.")
    if current_user.role not in ("Admin", "Superadmin"):
        if complaint.created_by != current_user.id:
            raise HTTPException(status_code=404, detail="Complaint not found.")
        if complaint.floor_id is None:
            raise HTTPException(status_code=403, detail="Complaint floor scope is unavailable.")
        require_operator_permission_for_scope(
            required_level=1,
            floor_ids=[complaint.floor_id],
            enforce_on_empty_scope=True,
            db=db,
            current_user=current_user,
        )
    return {
        "reference": complaint.reference,
        "alert_id": complaint.alert_ref,
        "alert": complaint.alert_snapshot,
        "description": complaint.description,
        "priority": complaint.priority,
        "status": complaint.status,
        "assigned_technician": complaint.assigned_technician,
        "created_at": iso_utc(complaint.created_at),
        "updated_at": iso_utc(complaint.updated_at),
    }


@router.patch("/complaints/{reference}")
def update_alert_complaint(
    payload: ComplaintUpdate,
    request: Request,
    reference: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin_or_superadmin),
):
    enforce_mutation_rate_limit(request)
    complaint = (
        db.query(AlertComplaint)
        .filter(AlertComplaint.reference == reference)
        .with_for_update()
        .first()
    )
    if complaint is None:
        raise HTTPException(status_code=404, detail="Complaint not found.")
    changes = payload.model_dump(exclude_unset=True)
    if "assigned_technician" in changes and changes["assigned_technician"] is not None:
        changes["assigned_technician"] = changes["assigned_technician"].strip() or None
    for key, value in changes.items():
        setattr(complaint, key, value)
    _event(
        db,
        complaint.alert_ref,
        current_user.id,
        "complaint_updated",
        {"reference": reference, **changes},
    )
    db.commit()
    db.refresh(complaint)
    return {
        "reference": complaint.reference,
        "alert_id": complaint.alert_ref,
        "priority": complaint.priority,
        "status": complaint.status,
        "assigned_technician": complaint.assigned_technician,
        "updated_at": iso_utc(complaint.updated_at),
    }
