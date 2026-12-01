import type { FloorPlanArea } from "../../types/floorPlan"
import {
  getActivePreferredLight,
  setPreferredLight,
  type PreferredLightEntry,
} from "./preferredLight"

/** Record live=1 floor/area reads so stale cache cannot overwrite them briefly (TTL). */
export function seedPreferredLightFromAreas(
  preferred: Map<number, PreferredLightEntry>,
  areas: FloorPlanArea[],
): void {
  for (const area of areas) {
    if (area.lightStatus === "on" || area.lightStatus === "off") {
      setPreferredLight(preferred, area.id, area.lightStatus)
    }
  }
}

export function filterCacheLightAreasAgainstPreferred(
  areas: FloorPlanArea[],
  preferred: Map<number, PreferredLightEntry>,
): FloorPlanArea[] {
  return areas.filter((area) => {
    const want = getActivePreferredLight(preferred, area.id)
    if (want == null) return true
    if (want === area.lightStatus) return true
    return false
  })
}
