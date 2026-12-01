/** Patch light/occ/reachable only — keep coordinates, energy, FOFP, names. */

import type { FloorPlanArea } from "../../types/floorPlan"
import { normalizeLightStatus, normalizeOccupancyStatus, parseLightLevel } from "../lightStatus"

export interface LiveAreaPatch {
  id: number
  light_status?: boolean | string | null
  light_level?: number | null
  has_light_zones?: boolean | null
  occupancy_status?: string | null
  processor_reachable?: boolean | null
}

export function mergeLiveLightIntoAreas(
  areas: FloorPlanArea[],
  patches: LiveAreaPatch[],
): FloorPlanArea[] {
  if (!patches.length) {
    return areas.map((area) => ({
      ...area,
      lightStatus: null,
      lightLevel: null,
      processorReachable: null,
    }))
  }
  const byId = new Map(patches.map((p) => [p.id, p]))
  return areas.map((area) => {
    const patch = byId.get(area.id)
    if (!patch) return area
    return patchAreaLiveFields(area, patch)
  })
}

export function mergeLiveOccupancyIntoAreas(
  areas: FloorPlanArea[],
  patches: LiveAreaPatch[],
): FloorPlanArea[] {
  if (!patches.length) {
    return areas.map((area) => ({
      ...area,
      occupancyStatus: null,
      processorReachable: null,
    }))
  }
  const byId = new Map(patches.map((p) => [p.id, p]))
  return areas.map((area) => {
    const patch = byId.get(area.id)
    if (!patch) return area
    return {
      ...area,
      occupancyStatus: normalizeOccupancyStatus(
        patch.occupancy_status ?? area.occupancyStatus,
      ),
      processorReachable:
        patch.processor_reachable === undefined
          ? area.processorReachable
          : patch.processor_reachable,
    }
  })
}

export function patchAreaLiveFields(
  area: FloorPlanArea,
  patch: LiveAreaPatch,
): FloorPlanArea {
  // A light patch carries its own reading: null/missing stays unknown and must not
  // inherit the previous level (that could turn "unavailable" into ON).
  const lightLevel =
    patch.light_status !== undefined ? parseLightLevel(patch.light_level) : area.lightLevel
  return {
    ...area,
    lightStatus:
      patch.light_status !== undefined
        ? normalizeLightStatus(patch.light_status, lightLevel)
        : area.lightStatus,
    lightLevel,
    hasLightZones:
      patch.has_light_zones === undefined ? area.hasLightZones : patch.has_light_zones,
    occupancyStatus:
      patch.occupancy_status !== undefined
        ? normalizeOccupancyStatus(patch.occupancy_status)
        : area.occupancyStatus,
    processorReachable:
      patch.processor_reachable === undefined
        ? area.processorReachable
        : patch.processor_reachable,
  }
}
