import logging
import os
import tempfile
import csv
from io import StringIO
from datetime import datetime, timezone, timedelta
from typing import Optional, List

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.core.rate_limit import enforce_mutation_rate_limit
from app.database.session import get_db
from app.crud import alert, email_settings as email_crud
from app.crud.active_alerts import get_active_alerts_for_user
from app.models.processor import Processor
from app.models.drivers import Driver
from app.models.user_model import User
from app.models.floor_proc_mapping import FloorProcMapping
from app.models.area import Area
from app.models.sensors_and_modules import SensorAndModule
from app.crud.widget_title import get_title_of_widget
from app.models.alert_type_display_settings import AlertTypeDisplaySetting
from app.utils.json_connection import connect_to_processor, send_json, recv_json
from app.utils.csv_security import SafeCSVWriter
from app.dependencies.auth import get_current_user
from app.dependencies.permissions import require_operator_permission_for_scope
from app.crud.alert_reconciliation import (
    active_device_filter_clauses,
    active_driver_filter_clauses,
    active_processor_filter_clauses,
    heal_active_driver_alerts_for_read,
    heal_unmapped_active_device_areas,
    partition_active_driver_alert_duplicates,
    reconcile_all_processors_from_leap,
)
from app.utils.alert_area_path import AreaPathResolver, sanitize_stored_path, area_alert_scope
from app.utils.alert_list_dedupe import dedupe_active_alert_dicts
from app.utils.alert_identity import alert_reference
from app.utils.local_only import reject_email_delivery

router = APIRouter()


def require_admin_or_superadmin(user: User = Depends(get_current_user)) -> User:
    """Admin or Superadmin may force a live LEAP driver-alert reconcile."""
    if user.role not in ("Admin", "Superadmin"):
        raise HTTPException(
            status_code=403,
            detail="This action is restricted to Admin or Superadmin.",
        )
    return user


# ------------------- Helper ------------------- #
def format_datetime_to_ist(dt: Optional[datetime]) -> Optional[str]:
    """
    Convert UTC datetime to IST (UTC+5:30) and format as string.
    NOTE: This function only converts for display purposes - database storage remains unchanged.
    
    Args:
        dt: Datetime object from database (UTC, timezone-aware or naive)
    
    Returns:
        Formatted string in IST timezone (DD-MM-YYYY HH.MM) or None if dt is None
    """
    if dt is None:
        return None
    
    # IST timezone (UTC+5:30)
    ist_timezone = timezone(timedelta(hours=5, minutes=30))
    
    # Handle both timezone-aware and naive datetimes
    # TIMESTAMP(timezone=True) returns timezone-aware, DateTime returns naive
    if dt.tzinfo is None:
        # Naive datetime - assume it's UTC (as stored in database)
        dt = dt.replace(tzinfo=timezone.utc)
    
    # Convert to IST (astimezone handles conversion correctly)
    ist_dt = dt.astimezone(ist_timezone)
    
    # Format as "DD-MM-YYYY HH.MM" (same format as before, just timezone converted)
    return ist_dt.strftime("%d-%m-%Y %H.%M")

def format_alert_type_for_csv(alert_type: str) -> str:
    """Format alert type for CSV output with proper capitalization."""
    alert_type_lower = alert_type.lower()
    if alert_type_lower == "processor not responding":
        return "Processor Not Responding"
    elif alert_type_lower == "device not responding":
        return "Device Not Responding"
    return alert_type


def format_alert_serial(serial_number) -> Optional[str]:
    """Format serial number: prepend '0' if exactly 7 characters."""
    if serial_number is None or serial_number == "":
        return None
    s = str(serial_number).strip()
    return f"0{s}" if len(s) == 7 else s


_DEFAULT_ALERT_TYPE_DISPLAY = {
    "Processor Not Responding": True,
    "Device Not Responding": True,
    "Ballast Failure": True,
    "Lamp Failure": True,
    "Other Warnings": True,
}


def _get_alert_type_display_map(db: Session):
    """
    Global alert visibility per alert type.
    Used to ensure disabling keeps working for alerts that arrive after the change.
    """
    type_map = dict(_DEFAULT_ALERT_TYPE_DISPLAY)
    rows = db.query(AlertTypeDisplaySetting).all()
    for r in rows:
        type_map[r.alert_type] = bool(r.display)
    return type_map


def get_area_full_path_from_processor(ip: str, mac: str, system: str, area_code: str) -> Optional[str]:
    """Resolve full area path from processor via LEAP traversal."""
    if not area_code:
        return None
    sock = None
    try:
        sock = connect_to_processor(ip=ip, mac=mac, system=system, processor_ipv4=ip)
        if not sock:
            return None
        path_parts = []
        current_href = f"/area/{area_code}"
        while current_href:
            send_json(sock, {"CommuniqueType": "ReadRequest", "Header": {"Url": current_href}})
            resp = recv_json(sock)
            area = resp.get("Body", {}).get("Area")
            if not area:
                break
            name = area.get("Name")
            if name:
                path_parts.insert(0, name)
            parent_href = area.get("Parent", {}).get("href")
            current_href = parent_href if parent_href else None
        return "/".join(path_parts)
    except Exception:
        return None
    finally:
        if sock:
            try:
                sock.close()
            except Exception:
                pass


# ------------------- Device Discovery ------------------- #
@router.post("/discover_devices")
def discover_devices(
    request: Request,
    processor_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Discover all devices (sensors + modules) from the given processor and upsert into DB."""
    enforce_mutation_rate_limit(request)
    processor = db.query(Processor).filter(Processor.id == processor_id).first()
    if not processor:
        raise HTTPException(status_code=404, detail="Processor not found")

    devices = alert.discover_and_upsert_all_devices(
        db,
        ip=processor.ipv4,
        mac=processor.mac,
        system=processor.system,
    )
    return {"status": "success", "count": len(devices), "devices": devices}


# ------------------- Active Alerts ------------------- #
@router.get("/active_alerts")
def get_active_alerts(
    types: Optional[List[str]] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Fetch all active alerts (processors, devices, drivers)."""
    try:
        require_operator_permission_for_scope(
            required_level=1,
            area_ids=None,
            floor_ids=None,
            enforce_on_empty_scope=False,
            db=db,
            current_user=current_user,
        )
    except HTTPException as e:
        if e.status_code == 403:
            return {"status": "failed", "message": "You don’t have permission to view alerts."}
        raise

    try:
        results = get_active_alerts_for_user(
            db,
            current_user,
            types=types,
        )
        return {"status": "success", "count": len(results), "alerts": results}
    except Exception as e:
        logging.getLogger(__name__).exception("Request failed")
        raise HTTPException(status_code=500, detail="Internal Server Error")


# ------------------- Alert Types ------------------- #
@router.get("/alerts_types")
def get_alert_types(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Return alert types enabled in Settings (display=true).

    The Alerts page filter must list every type the operator opted to monitor,
    not only types that currently have an active row — otherwise the dropdown
    shrinks to whatever is failing right now (e.g. only Device Not Responding).
    """
    try:
        require_operator_permission_for_scope(
            required_level=1,
            area_ids=None,
            floor_ids=None,
            enforce_on_empty_scope=False,
            db=db,
            current_user=current_user,
        )
    except HTTPException as e:
        if e.status_code == 403:
            return {"status": "failed", "message": "You don’t have permission to view alert types."}
        raise

    try:
        type_display_map = _get_alert_type_display_map(db)
        ordered_types = [
            "Processor Not Responding",
            "Device Not Responding",
            "Ballast Failure",
            "Lamp Failure",
            "Other Warnings",
        ]
        alert_types = [t for t in ordered_types if type_display_map.get(t, True)]
        return {"status": "success", "alert_types": alert_types}
    except Exception as e:
        logging.getLogger(__name__).exception("Request failed")
        raise HTTPException(status_code=500, detail="Internal Server Error")


@router.post("/reconcile_live")
def reconcile_live_alerts(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin_or_superadmin),
):
    """
    Force a full LEAP /loadcontroller/status inventory reconcile for all
    handshake processors. Idempotent; clears orphan/stale driver alerts only.
    """
    try:
        summary = reconcile_all_processors_from_leap(db)
        return {"status": "success", "summary": summary}
    except Exception as e:
        logging.getLogger(__name__).exception("Request failed")
        raise HTTPException(status_code=500, detail="Internal Server Error")


# ------------------- Download Alerts as CSV ------------------- #
@router.get("/active_alerts/download")
def download_active_alerts_csv(
    types: Optional[List[str]] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Download active alerts as CSV file."""
    try:
        data = get_active_alerts(types=types, db=db, current_user=current_user)
        if data.get("status") != "success":
            raise HTTPException(status_code=400, detail="Failed to fetch alerts")

        alerts = data.get("alerts", [])
        output = StringIO()
        writer = SafeCSVWriter(output)

        widget_key = "active_alerts"
        widget_title = get_title_of_widget(db, widget_key) or "System Alerts"

        writer.writerow(["Title", widget_title])
        writer.writerow([f"{len(alerts)} active alerts requiring attention"])
        writer.writerow([])
        writer.writerow(["Location", "Alert Type", "Device Name", "Serial No", "Model Number", "Description", "Date/Time"])

        for alert in alerts:
            writer.writerow([
                alert["location"] or "",
                format_alert_type_for_csv(alert["alert_type"]),
                alert["device_name"] or "",
                format_alert_serial(alert.get("serial_no")) or "",
                alert.get("model_number") or "",
                alert["description"] or "",
                alert.get("reported_time") or alert.get("time") or "",
            ])

        output.seek(0)
        filename = "active_alerts.csv"
        return StreamingResponse(
            output,
            media_type="text/csv",
            headers={"Content-Disposition": f"attachment; filename={filename}"},
        )
    except Exception as e:
        logging.getLogger(__name__).exception("Request failed")
        raise HTTPException(status_code=500, detail="Internal Server Error")


# ------------------- Send Alerts by Email ------------------- #
@router.post("/active_alerts/send_by_email")
def send_active_alerts_email(
    to_email: str = Query(...),
    types: Optional[List[str]] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Send active alerts as CSV attachment by email."""
    try:
        data = get_active_alerts(types=types, db=db, current_user=current_user)
        if data.get("status") != "success":
            raise HTTPException(status_code=400, detail="Failed to fetch alerts")

        alerts = data.get("alerts", [])
        reject_email_delivery()
        fd, temp_path = tempfile.mkstemp(suffix=".csv")
        os.close(fd)

        widget_key = "active_alerts"
        widget_title = get_title_of_widget(db, widget_key) or "System Alerts"

        with open(temp_path, "w", newline="") as f:
            writer = SafeCSVWriter(f)
            writer.writerow(["Title", widget_title])
            writer.writerow([f"{len(alerts)} active alerts requiring attention"])
            writer.writerow([])
            writer.writerow(["Location", "Alert Type", "Device Name", "Serial No", "Model Number", "Description", "Date/Time"])

            for alert in alerts:
                writer.writerow([
                    alert["location"] or "",
                    format_alert_type_for_csv(alert["alert_type"]),
                    alert["device_name"] or "",
                    format_alert_serial(alert.get("serial_no")) or "",
                    alert.get("model_number") or "",
                    alert["description"] or "",
                    alert.get("reported_time") or alert.get("time") or "",
                ])

        success = email_crud.send_email(
            db=db,
            to_email=to_email,
            subject=f"{widget_title} Report",
            body=f"Please find attached the {widget_title} report with {len(alerts)} active alerts.",
            is_html=False,
            attachment_path=temp_path,
        )

        os.remove(temp_path)
        if not success:
            raise HTTPException(status_code=500, detail="CSV generated but email sending failed.")
        return {"status": "success", "message": "Email sent successfully with CSV report."}
    except HTTPException:
        raise
    except Exception:
        logging.getLogger(__name__).exception("Request failed")
        return {"status": "error", "message": "Internal Server Error"}
