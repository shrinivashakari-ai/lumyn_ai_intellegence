import type { FofpLivePosition } from "../../types/floorPlan"
import type { FofpConfigSnapshot } from "../../types/floorPlan"
import { normalizeLightStatus, parseLightLevel } from "../lightStatus"
import { FOFP_DRIVER_ALERT_COLOR, FOFP_OFF_COLOR } from "./fofpColorUtils"
import { readStoredThemeDraft } from "../theme"

export interface FofpMarkerVisualStyle {
  fill: string
  fillOpacity: number
  showGlow: boolean
  glowOpacity: number
  /** True when there is no confirmed light reading (neither ON nor OFF). */
  unknown: boolean
}

export function getFofpMarkerVisualStyle(
  position: FofpLivePosition,
  config: FofpConfigSnapshot,
): FofpMarkerVisualStyle {
  if (position.driver_alert) {
    return {
      fill: FOFP_DRIVER_ALERT_COLOR,
      fillOpacity: 0.95,
      showGlow: false,
      glowOpacity: 0,
      unknown: false,
    }
  }

  const level = parseLightLevel(position.light_level)
  const status = normalizeLightStatus(position.light_status, level)
  const theme = typeof window !== "undefined" ? readStoredThemeDraft() : null
  const baseColor = config.marker_color || theme?.fofpMarkerColor || "#FDD835"

  // No confirmed reading: hollow marker (same as shared variants), never the OFF colour.
  if (status == null) {
    return {
      fill: "transparent",
      fillOpacity: 0.6,
      showGlow: false,
      glowOpacity: 0,
      unknown: true,
    }
  }

  if (status === "off") {
    return {
      fill: FOFP_OFF_COLOR,
      fillOpacity: 0.88,
      showGlow: false,
      glowOpacity: 0,
      unknown: false,
    }
  }

  return {
    fill: baseColor,
    fillOpacity: 1,
    showGlow: true,
    glowOpacity: Math.min(0.45, 0.12 + (level ?? 0) / 220),
    unknown: false,
  }
}
