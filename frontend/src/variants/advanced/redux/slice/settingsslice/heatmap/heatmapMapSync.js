/**
 * Helpers to keep floorplan polygon status in sync with control-panel updates.
 * Advanced variant (includes maxFadeDelayMs for zone Apply timing).
 */

/** @param {unknown} status */
export function normalizeLightStatus(status) {
  if (status == null || status === "") return null;
  const s = String(status).toLowerCase().trim();
  if (s === "on" || s === "true") return "on";
  if (s === "off" || s === "false") return "off";
  return null;
}

/** @param {{ area_id?: number, id?: number }} area @param {number|string} areaId */
export function areaIdsMatch(area, areaId) {
  if (areaId == null) return false;
  const target = Number(areaId);
  if (!Number.isFinite(target)) return false;
  const aid = area.area_id != null ? Number(area.area_id) : null;
  const id = area.id != null ? Number(area.id) : null;
  return aid === target || id === target;
}

/**
 * Canonical occupancy label for sidebar / API merge.
 * @param {unknown} status
 * @returns {'Occupied'|'Unoccupied'|'Unknown'|null}
 */
export function normalizeOccupancyStatus(status) {
  if (status == null || status === "") return null;
  const o = String(status).toLowerCase().trim();
  if (o === "occupied") return "Occupied";
  if (o === "unoccupied") return "Unoccupied";
  if (o === "unknown") return "Unknown";
  return null;
}

function zoneTypeLower(zone) {
  return String(zone?.zone_type || zone?.type || "").toLowerCase();
}

/** 0–100 zone level, or null when the zone has no reading (processor did not answer). */
function parseZoneBrightnessLevel(zone) {
  if (zone == null) return null;
  if (typeof zone.level === "number" && Number.isFinite(zone.level)) {
    return Math.max(0, Math.min(100, Math.round(zone.level)));
  }
  const raw = zone.brightness ?? zone.level;
  if (raw == null || raw === "") return null;
  const parsed = parseInt(String(raw).replace("%", ""), 10);
  return Number.isFinite(parsed) ? Math.max(0, Math.min(100, parsed)) : null;
}

/** "on" / "off" for a switched zone, or null when it has no reading. */
function switchedZoneState(zone) {
  const st = String(
    zone?.switched_state || zone?.status || zone?.on_off || ""
  ).toLowerCase();
  return st === "" ? null : st === "on" ? "on" : "off";
}

/** 0–100 light level for a non-shade zone, or null when it has no reading. */
function zoneLightLevel(zone) {
  if (zoneTypeLower(zone) === "switched") {
    const st = switchedZoneState(zone);
    return st == null ? null : st === "on" ? 100 : 0;
  }
  return parseZoneBrightnessLevel(zone);
}

function clampLevel0To100(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

/**
 * Infer on/off from zone update commands or full_area_status zone rows.
 * Ignores shade zones. Returns null when no readable non-shade zones.
 */
export function deriveLightStatusFromZoneUpdates(zones) {
  if (!Array.isArray(zones) || zones.length === 0) return null;

  let anyOn = false;
  let anyReadable = false;

  for (const z of zones) {
    const type = zoneTypeLower(z);
    if (type === "shade") continue;

    const level = zoneLightLevel(z);
    if (level == null) continue;
    anyReadable = true;
    if (level > 0) anyOn = true;
  }

  if (!anyReadable) return null;
  return anyOn ? "on" : "off";
}

/**
 * Max wait (ms) before re-reading processor status after a fade command.
 * fade_time is typically "02" meaning 2 seconds in Lutron LEAP.
 * @param {Array<{ fade_time?: string, delay_time?: string }>} zones
 */
export function maxFadeDelayMs(zones) {
  if (!Array.isArray(zones) || zones.length === 0) return 300;
  let maxSec = 0;
  for (const z of zones) {
    const fade = parseInt(String(z.fade_time ?? "0"), 10);
    const delay = parseInt(String(z.delay_time ?? "0"), 10);
    const total =
      (Number.isNaN(fade) ? 0 : fade) + (Number.isNaN(delay) ? 0 : delay);
    if (total > maxSec) maxSec = total;
  }
  const ms = maxSec > 0 ? maxSec * 1000 + 200 : 300;
  return Math.min(ms, 5000);
}

/**
 * Map light_level (0-100) for one sidebar area from zones + status.
 */
export function lightLevelFromSidebarPayload(payload) {
  const zones = payload?.zones;
  let maxLevel = null;

  if (Array.isArray(zones) && zones.length > 0) {
    for (const z of zones) {
      const type = zoneTypeLower(z);
      if (type === "shade") continue;

      const lv = zoneLightLevel(z);
      if (lv == null) continue;
      maxLevel = maxLevel == null ? lv : Math.max(maxLevel, lv);
    }
  }

  if (maxLevel != null) return maxLevel;

  const directLevel = payload?.light_level;
  if (directLevel !== undefined && directLevel !== null && directLevel !== "") {
    const parsed = Number(directLevel);
    return Number.isFinite(parsed)
      ? Math.max(0, Math.min(100, Math.round(parsed)))
      : null;
  }

  const derived = deriveLightStatusFromZoneUpdates(
    Array.isArray(zones) ? zones : []
  );
  const normalized = derived ?? normalizeLightStatus(payload?.light_status);

  if (normalized === "off") return 0;
  if (normalized === "on") return 100;
  return null;
}

/** Toggle-friendly On/Off label for areaStatus from payload + zones. */
export function sidebarLightStatusFromPayload(payload) {
  const zones = payload?.zones;
  if (Array.isArray(zones) && zones.length > 0) {
    const derived = deriveLightStatusFromZoneUpdates(zones);
    if (derived === "on") return "On";
    if (derived === "off") return "Off";
  }
  const normalized = normalizeLightStatus(payload?.light_status);
  if (normalized === "on") return "On";
  if (normalized === "off") return "Off";
  return payload?.light_status;
}

/**
 * Patch light_status + light_level for one area on the floor map.
 */
export function patchAreasLightFromSidebar(areas, areaId, payload) {
  if (!areas?.length || areaId == null || !payload) return areas;

  return areas.map((area) => {
    if (!areaIdsMatch(area, areaId)) return area;

    const zones = payload.zones;
    let lightStatusNorm = null;
    if (Array.isArray(zones) && zones.length > 0) {
      lightStatusNorm = deriveLightStatusFromZoneUpdates(zones);
    }
    if (lightStatusNorm == null) {
      lightStatusNorm = normalizeLightStatus(payload.light_status);
    }

    const light_level = lightLevelFromSidebarPayload(payload);

    return {
      ...area,
      light_status: lightStatusNorm,
      light_level,
    };
  });
}

/**
 * @param {Array<Record<string, unknown>>} areas
 * @param {number} areaId
 * @param {string|null} lightStatus normalized on/off or raw On/Off
 */
export function patchAreasLightStatus(areas, areaId, lightStatus) {
  if (!areas?.length || lightStatus == null) return areas;

  const norm =
    normalizeLightStatus(lightStatus) ?? String(lightStatus).toLowerCase();

  return areas.map((area) => {
    if (!areaIdsMatch(area, areaId)) return area;

    const existingClamped = clampLevel0To100(area.light_level);
    let light_level = existingClamped;
    if (norm === "off") {
      light_level = 0;
    } else if (norm === "on") {
      light_level = existingClamped > 0 ? existingClamped : 100;
    }

    return {
      ...area,
      light_status: norm,
      light_level,
    };
  });
}
