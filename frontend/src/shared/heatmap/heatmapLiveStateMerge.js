import { resolveFloorPlanMediaUrl } from "../pdf/floorPlanPdf";
import { patchOpenAreaLiveLightOccupancy } from "./patchOpenAreaLiveStatus";

function normalizeLightStatus(status) {
  if (status == null || status === "") return null;
  const s = String(status).toLowerCase().trim();
  if (s === "on" || s === "true") return "on";
  if (s === "off" || s === "false") return "off";
  return s;
}

function areaIdsMatch(area, areaId) {
  if (areaId == null) return false;
  const target = Number(areaId);
  const aid = area.area_id != null ? Number(area.area_id) : null;
  const id = area.id != null ? Number(area.id) : null;
  return aid === target || id === target;
}

function normalizeFloorLightAreas(rawAreas) {
  return (rawAreas || []).map((area) => {
    const rawLevel = area.light_level;
    let light_level = null;
    if (rawLevel !== null && rawLevel !== undefined && rawLevel !== "") {
      const levelRaw = Number(rawLevel);
      if (Number.isFinite(levelRaw)) {
        light_level = Math.max(0, Math.min(100, Math.round(levelRaw)));
      }
    }
    return {
      ...area,
      coordinates: area["co-ordinates"] || area.coordinates || [],
      area_id: area.id,
      id: area.id,
      light_status: (area.light_status || "").toLowerCase().trim(),
      light_level,
      processor_reachable:
        typeof area.processor_reachable === "boolean"
          ? area.processor_reachable
          : null,
    };
  });
}

function clearZoneLiveReadings(zone) {
  return {
    ...zone,
    level: null,
    brightness: null,
    status: null,
    temperature: null,
    color_temp: null,
    cct: null,
    on_off: null,
    switched_state: null,
  };
}

/** True when both area lists belong to the same floor (by floor_id). */
function sameFloor(currentAreas, incomingAreas) {
  const current = currentAreas?.[0]?.floor_id;
  const incoming = incomingAreas?.[0]?.floor_id;
  return current != null && incoming != null && String(current) === String(incoming);
}

/** First incoming area per numeric id (same matching as areaIdsMatch). */
function indexIncomingAreas(areas, idOf) {
  const byId = new Map();
  for (const a of areas) {
    const key = idOf(a);
    if (key == null) continue;
    const id = Number(key);
    if (!byId.has(id)) byId.set(id, a);
  }
  return byId;
}

function findIncomingArea(byId, area) {
  if (area.area_id != null && byId.has(Number(area.area_id))) {
    return byId.get(Number(area.area_id));
  }
  if (area.id != null && byId.has(Number(area.id))) return byId.get(Number(area.id));
  return null;
}

/**
 * Apply per-area changes; unchanged areas (and the array itself when nothing
 * changed) keep their identity so memoized map shapes and effects skip work.
 */
function patchMapAreas(state, byId, patchArea) {
  let changed = false;
  const next = state.heatmapData.areas.map((area) => {
    const updated = findIncomingArea(byId, area);
    if (!updated) return area;
    const patched = patchArea(area, updated);
    if (patched !== area) changed = true;
    return patched;
  });
  if (changed) state.heatmapData.areas = next;
}

/** Merge live floor light payload into heatmap state. */
export function mergeHeatmapFloorLightLive(state, payload) {
  if (!payload?.areas) return;

  const areas = normalizeFloorLightAreas(payload.areas);
  const hasExisting = Boolean(state.heatmapData?.areas?.length);

  if (hasExisting) {
    const byId = indexIncomingAreas(areas, (a) => a.area_id ?? a.id);
    patchMapAreas(state, byId, (area, updated) => {
      const processor_reachable = updated.processor_reachable;
      if (
        area.light_status === updated.light_status &&
        area.light_level === updated.light_level &&
        area.processor_reachable === processor_reachable
      ) {
        return area;
      }
      return {
        ...area,
        light_status: updated.light_status,
        light_level: updated.light_level,
        processor_reachable,
      };
    });
    if (
      Array.isArray(payload.fofp_positions) &&
      sameFloor(state.heatmapData.areas, areas)
    ) {
      state.heatmapData.fofp_positions = payload.fofp_positions;
    }
    patchOpenAreaLiveLightOccupancy(state, areas);
    return;
  }

  state.heatmapData = { ...payload, areas };
  patchOpenAreaLiveLightOccupancy(state, areas);
  const rawPath = payload.floor_plan || payload.floor_image || "";
  if (rawPath) {
    state.pdfUrl = resolveFloorPlanMediaUrl(rawPath);
  }
}

/** Merge live floor occupancy payload into heatmap state. */
export function mergeHeatmapFloorOccupancyLive(state, payload) {
  const updatedAreas = (payload?.areas || []).map((a) => ({
    ...a,
    area_id: a.area_id || a.id,
  }));
  if (!state.heatmapData?.areas?.length || !updatedAreas.length) return;

  const byId = indexIncomingAreas(updatedAreas, (a) => a.area_id);
  patchMapAreas(state, byId, (area, updated) => {
    const processor_reachable =
      typeof updated.processor_reachable === "boolean"
        ? updated.processor_reachable
        : null;
    if (
      area.occupancy_status === updated.occupancy_status &&
      area.processor_reachable === processor_reachable
    ) {
      return area;
    }
    return {
      ...area,
      occupancy_status: updated.occupancy_status,
      processor_reachable,
    };
  });
  patchOpenAreaLiveLightOccupancy(state, updatedAreas);
}

/** Preserve zone metadata for an empty live result, but never preserve old readings. */
export function keepSidebarZonesIfIncomingEmpty(previous, incoming) {
  if (!previous || !incoming || typeof incoming !== "object") return incoming;
  if (String(previous.area_id) !== String(incoming.area_id)) return incoming;
  const incomingZones = Array.isArray(incoming.zones) ? incoming.zones : [];
  const previousZones = Array.isArray(previous.zones) ? previous.zones : [];
  if (incomingZones.length > 0 || previousZones.length === 0) return incoming;
  return { ...incoming, zones: previousZones.map(clearZoneLiveReadings) };
}

/** Merge live area sidebar payload; preserve energy like silent poll. */
export function mergeHeatmapAreaStatusLive(state, payload) {
  if (!payload?.area_id) return;

  const previousAreaStatus = state.areaStatus;
  const sameArea =
    previousAreaStatus &&
    String(previousAreaStatus.area_id) === String(payload.area_id);

  const mergedPayload = keepSidebarZonesIfIncomingEmpty(
    previousAreaStatus,
    payload
  );

  state.areaStatus = sameArea
    ? {
        ...mergedPayload,
        consumption:
          payload?.consumption !== undefined
            ? payload.consumption
            : previousAreaStatus?.consumption,
        savings:
          payload?.savings !== undefined
            ? payload.savings
            : previousAreaStatus?.savings,
      }
    : mergedPayload;

  const payloadAreaId = payload.area_id;
  const mapLight = normalizeLightStatus(payload.light_status);
  const rawLevel = payload.light_level;
  const numericLevel = rawLevel == null || rawLevel === "" ? null : Number(rawLevel);
  const mapLightLevel = Number.isFinite(numericLevel)
    ? Math.max(0, Math.min(100, Math.round(numericLevel)))
    : null;
  if (payloadAreaId != null && state.heatmapData?.areas) {
    state.heatmapData.areas = state.heatmapData.areas.map((area) =>
      areaIdsMatch(area, payloadAreaId)
        ? {
            ...area,
            occupancy_status: (payload.occupancy_status || "")
              .toLowerCase()
              .trim(),
            light_status: mapLight ?? "",
            light_level: mapLightLevel,
            processor_reachable:
              typeof payload.processor_reachable === "boolean"
                ? payload.processor_reachable
                : null,
          }
        : area
    );
  }
}
