def classify_alert_severity(
    alert_type: str,
    *,
    source: str,
    device_kind: str | None = None,
    device_type: str | None = None,
    verified_severity: str | None = None,
) -> str:
    if verified_severity:
        return verified_severity

    normalized_type = (alert_type or "").casefold()
    normalized_kind = (device_kind or "").strip().casefold()
    normalized_device_type = (device_type or "").strip().casefold()

    if source == "processor" or "processor not responding" in normalized_type:
        return "Critical"
    if (
        "dali" in normalized_type
        or "dali" in normalized_device_type
        or normalized_kind == "module"
        or "module" in normalized_device_type
        or normalized_device_type == "athenawirelessnode"
    ):
        return "High"
    if source == "driver" or normalized_kind == "driver":
        return "Low"
    if (
        normalized_kind == "sensor"
        or "sensor" in normalized_device_type
        or "occupancy" in normalized_device_type
        or "daylight" in normalized_device_type
        or "sensor fault" in normalized_type
    ):
        return "Low"
    return "Unclassified"