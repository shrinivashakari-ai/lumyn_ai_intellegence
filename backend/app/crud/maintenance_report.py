import csv
import io
import json
from datetime import datetime, timezone, timedelta
from typing import Dict, List, Optional, Set, Any
from sqlalchemy.orm import Session, joinedload
from sqlalchemy import func, or_

from app.models.processor import Processor
from app.models.sensors_and_modules import SensorAndModule
from app.models.drivers import Driver
from app.models.area import Area
from app.models.floor import Floor
from app.models.area_occupancy_stats import AreaOccupancyStat
from app.models.user_model import User, UserPermission
from app.utils.csv_security import sanitize_csv_value
from app.intelligence.provider import explain_evidence

DEVICE_CSV_HEADERS = [
    "Category",
    "Floor",
    "Area",
    "DeviceName",
    "Model",
    "Serial",
    "Processor",
    "Status",
    "LastObservation",
    "Faults",
    "TelemetryStatus"
]

OCCUPANCY_CSV_HEADERS = [
    "Floor",
    "Area",
    "AreaID",
    "OccupancyStatus",
    "LastObservation",
    "SensorCoverage",
    "StaleSensors",
    "Diagnostics"
]

OCCUPANCY_MODE_TYPE = "occupancy_mode"
DEVICES_TYPE = "devices"
KEYPAD_TYPE = "keypad"
SENSORS_TYPE = "sensors"
DRIVERS_TYPE = "drivers"
OTHERS_TYPE = "others"
AWN_RF_TYPE = "awn_rf"
AWN_OCC_TYPE = "awn_occ"

DEVICE_TYPE_MAPPING = {
    DEVICES_TYPE: "Device",
    KEYPAD_TYPE: "Keypad",
    SENSORS_TYPE: "Sensor",
    DRIVERS_TYPE: "Driver",
    AWN_RF_TYPE: "AWN RF",
    AWN_OCC_TYPE: "AWN OCC",
    OTHERS_TYPE: "Other"
}

def _normalized_model(model: Optional[str]) -> str:
    return (model or "").lower().replace("-", "").replace("_", "")

def classify_device_type(model: Optional[str]) -> str:
    model_lower = (model or "").lower()
    normalized = _normalized_model(model)
    if "awn" in normalized and "rf" in model_lower:
        return AWN_RF_TYPE
    if "awn" in normalized and "occ" in model_lower:
        return AWN_OCC_TYPE
    if "lrf" in model_lower:
        return SENSORS_TYPE
    if "dali" in model_lower or "ballast" in model_lower:
        return DRIVERS_TYPE
    if "pn" in model_lower or "pj" in model_lower or "pm" in model_lower:
        return KEYPAD_TYPE
    if "qs" in model_lower or "qw" in model_lower:
        return DEVICES_TYPE
    return OTHERS_TYPE

def format_serial(serial_number) -> str:
    if serial_number is None or serial_number == "":
        return ""
    if isinstance(serial_number, int):
        return f"0{serial_number:X}"
    text = str(serial_number).strip()
    if text.lower().startswith("0x"):
        return "0" + text[2:].upper()
    return text

def serial_for_maintenance_csv(serial_number) -> str:
    serial = format_serial(serial_number)
    if not serial:
        return ""
    # Serials are 8 hex characters; pad with leading zeros, no Excel formula wrapper.
    return serial.upper().zfill(8) if len(serial) < 8 else serial

def _build_filename(types: List[str], now: Optional[datetime] = None) -> str:
    timestamp = now or datetime.now()
    type_part = "_".join(sorted(types))
    return f"maintenance_{type_part}_{timestamp.strftime('%d-%m-%Y_%H-%M')}.csv"

async def generate_maintenance_report(db: Session, types: List[str], current_user: User) -> dict:
    now = datetime.now(timezone.utc)
    stale_threshold = now - timedelta(hours=24)
    
    requested_types = set(types)
    occupancy_requested = OCCUPANCY_MODE_TYPE in requested_types
    device_types = requested_types - {OCCUPANCY_MODE_TYPE}
    
    # 1. Resolve Authorized Floors
    authorized_floor_ids = None
    if current_user.role == "Operator":
        perms = db.query(UserPermission.floor_id).filter(UserPermission.user_id == current_user.id).all()
        authorized_floor_ids = {p.floor_id for p in perms if p.floor_id is not None}
        if not authorized_floor_ids:
            return {
                "status": "success",
                "processors_not_responding": [],
                "filename": _build_filename(types),
                "csv": "No authorized floors found for this user.",
            }

    all_rows = []
    summary_stats = {
        "report_timestamp": now.isoformat(),
        "selected_categories": list(requested_types),
        "authorized_scope": "Full Building" if authorized_floor_ids is None else f"{len(authorized_floor_ids)} Floors",
        "total_devices": 0,
        "faulty_devices": 0,
        "stale_devices": 0,
        "total_areas": 0,
        "occupied_areas": 0,
        "unoccupied_areas": 0,
        "unknown_occupancy": 0,
        "stale_occupancy": 0
    }
    
    evidence = []

    # 2. Device Report Logic
    if device_types:
        # Fetch SensorAndModule records
        sm_query = db.query(SensorAndModule).options(joinedload(SensorAndModule.area), joinedload(SensorAndModule.processor))
        if authorized_floor_ids is not None:
            sm_query = sm_query.join(Area).filter(Area.floor_id.in_(authorized_floor_ids))
        
        sm_devices = sm_query.all()
        for dev in sm_devices:
            dev_type = classify_device_type(dev.device_model)
            if dev_type not in device_types:
                continue
            
            summary_stats["total_devices"] += 1
            is_stale = dev.reported_time and dev.reported_time < stale_threshold
            if is_stale: summary_stats["stale_devices"] += 1
            if dev.alert_status == "not_ok": summary_stats["faulty_devices"] += 1
            
            row = {
                "Category": DEVICE_TYPE_MAPPING.get(dev_type, "Other"),
                "Floor": dev.area.floor.name if dev.area and dev.area.floor else "Unknown",
                "Area": dev.area.name if dev.area else "Unknown",
                "DeviceName": dev.device_name or "Unknown",
                "Model": dev.device_model or "Unknown",
                "Serial": serial_for_maintenance_csv(dev.serial_number),
                "Processor": dev.processor.ipv4 if dev.processor else "Unknown",
                "Status": dev.availability or "Unknown",
                "LastObservation": dev.reported_time.isoformat() if dev.reported_time else "Never",
                "Faults": dev.alert_status if dev.alert_status != "ok" else "None",
                "TelemetryStatus": "Stale" if is_stale else "Current"
            }
            all_rows.append(row)
            if is_stale or dev.alert_status == "not_ok":
                evidence.append({"type": "device_fault", "name": dev.device_name, "status": dev.availability, "fault": dev.alert_status})

        # Fetch Driver records
        dr_query = db.query(Driver).options(joinedload(Driver.processor))
        if authorized_floor_ids is not None:
            # Join through Area if possible, but Driver.area_id is optional
            # We'll use the area_id if it exists
            dr_query = dr_query.filter(or_(Driver.area_id.is_(None), Driver.area_id.in_(db.query(Area.id).filter(Area.floor_id.in_(authorized_floor_ids)))))
        
        dr_devices = dr_query.all()
        for dev in dr_devices:
            # Drivers are usually 'drivers' type
            if DRIVERS_TYPE not in device_types:
                continue
            
            summary_stats["total_devices"] += 1
            is_stale = dev.reported_time and dev.reported_time < stale_threshold
            if is_stale: summary_stats["stale_devices"] += 1
            if dev.alert_status == "not_ok": summary_stats["faulty_devices"] += 1
            
            area = db.query(Area).filter(Area.id == dev.area_id).first() if dev.area_id else None
            
            row = {
                "Category": "Driver",
                "Floor": area.floor.name if area and area.floor else "Unknown",
                "Area": area.name if area else "Unknown",
                "DeviceName": dev.device_name or "Unknown",
                "Model": "Driver", # Drivers don't have explicit model in this model
                "Serial": "Unknown",
                "Processor": dev.processor.ipv4 if dev.processor else "Unknown",
                "Status": "Available" if dev.alert_status == "ok" else "Error",
                "LastObservation": dev.reported_time.isoformat() if dev.reported_time else "Never",
                "Faults": f"{dev.error_code}: {dev.description}" if dev.error_code else "None",
                "TelemetryStatus": "Stale" if is_stale else "Current"
            }
            all_rows.append(row)
            if is_stale or dev.alert_status == "not_ok":
                evidence.append({"type": "driver_fault", "name": dev.device_name, "error": dev.error_code, "desc": dev.description})

    # 3. Occupancy Report Logic
    if occupancy_requested:
        area_query = db.query(Area).options(joinedload(Area.floor), joinedload(Area.processor))
        if authorized_floor_ids is not None:
            area_query = area_query.filter(Area.floor_id.in_(authorized_floor_ids))
        
        areas = area_query.all()
        for area in areas:
            summary_stats["total_areas"] += 1
            
            # Get latest occupancy stat
            latest_stat = db.query(AreaOccupancyStat).filter(AreaOccupancyStat.area_id == area.id).order_by(AreaOccupancyStat.created_at.desc()).first()
            
            # Get sensor coverage
            sensors = db.query(SensorAndModule).filter(SensorAndModule.area_id == area.id, SensorAndModule.device_kind == "sensor").all()
            sensor_count = len(sensors)
            stale_sensors = [s.device_name for s in sensors if s.reported_time and s.reported_time < stale_threshold]
            
            status = latest_stat.occupancy_status if latest_stat else "Unknown"
            is_stale = latest_stat and latest_stat.created_at < stale_threshold.replace(tzinfo=None)
            
            if status == "Occupied": summary_stats["occupied_areas"] += 1
            elif status == "Unoccupied": summary_stats["unoccupied_areas"] += 1
            else: summary_stats["unknown_occupancy"] += 1
            if is_stale: summary_stats["stale_occupancy"] += 1
            
            diagnostics = []
            if sensor_count == 0: diagnostics.append("No sensor coverage")
            if stale_sensors: diagnostics.append(f"{len(stale_sensors)} stale sensors")
            if is_stale: diagnostics.append("Stale occupancy telemetry")
            if status == "Unknown": diagnostics.append("No recent occupancy readings")
            
            row = {
                "Floor": area.floor.name if area.floor else "Unknown",
                "Area": area.name,
                "AreaID": area.id,
                "OccupancyStatus": status,
                "LastObservation": latest_stat.created_at.isoformat() if latest_stat else "Never",
                "SensorCoverage": f"{sensor_count} Sensors",
                "StaleSensors": ", ".join(stale_sensors) if stale_sensors else "None",
                "Diagnostics": "; ".join(diagnostics) if diagnostics else "Verified"
            }
            all_rows.append(row)
            if diagnostics:
                evidence.append({"type": "occupancy_issue", "area": area.name, "status": status, "issues": diagnostics})

    # 4. AI Integration
    ai_summary = "AI Summary unavailable."
    try:
        question = "Summarize the key maintenance and occupancy issues found in this report."
        verified_answer = json.dumps(summary_stats)
        ai_resp = await explain_evidence(question, verified_answer, evidence[:20]) # Limit evidence to stay within context
        if ai_resp["status"] == "ready":
            ai_summary = ai_resp["explanation"]
    except Exception as e:
        ai_summary = f"AI Summary error: {str(e)}"

    # 5. CSV Generation
    output = io.StringIO()
    writer = csv.writer(output)
    
    # Summary Section
    writer.writerow(["--- REPORT SUMMARY ---"])
    writer.writerow(["Generated At", summary_stats["report_timestamp"]])
    writer.writerow(["Authorized Scope", summary_stats["authorized_scope"]])
    writer.writerow(["Categories", ", ".join(summary_stats["selected_categories"])])
    writer.writerow([])
    writer.writerow(["AI ANALYSIS"])
    writer.writerow([ai_summary])
    writer.writerow([])
    
    if device_types:
        writer.writerow(["--- DEVICE MAINTENANCE DETAILS ---"])
        writer.writerow(DEVICE_CSV_HEADERS)
        device_rows = [r for r in all_rows if "Category" in r]
        for r in device_rows:
            writer.writerow([sanitize_csv_value(r.get(h, "")) for h in DEVICE_CSV_HEADERS])
        writer.writerow([])
        
    if occupancy_requested:
        writer.writerow(["--- OCCUPANCY MAINTENANCE DETAILS ---"])
        writer.writerow(OCCUPANCY_CSV_HEADERS)
        occupancy_rows = [r for r in all_rows if "OccupancyStatus" in r]
        for r in occupancy_rows:
            writer.writerow([sanitize_csv_value(r.get(h, "")) for h in OCCUPANCY_CSV_HEADERS])

    return {
        "status": "success",
        "processors_not_responding": [],
        "filename": _build_filename(types),
        "csv": output.getvalue(),
    }
