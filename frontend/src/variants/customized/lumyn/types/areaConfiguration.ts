export type OccupancyMode = "Auto" | "Disabled" | "Vacancy"

export type OccupancySettingStatus = OccupancyMode | "Mixed" | "Unknown"

export function isOccupancyMode(value: string | null | undefined): value is OccupancyMode {
  return value === "Auto" || value === "Disabled" || value === "Vacancy"
}

export interface DeviceLockInfo {
  buttonId: number
  status: "Locked" | "Unlocked" | "Unknown"
}

export interface SceneAssignment {
  assignment_href: string
  zone_id?: number | null
  zone_type: string
  zone_name: string
  SwitchedLevel?: string | null
  Level?: number | null
  FadeTime?: string | null
  DelayTime?: string | null
  WhiteTuningLevel?: { Kelvin: number } | null
}

export interface SceneZoneDraft {
  zoneId: number
  assignmentHref: string
  zoneType: string
  zoneName: string
  level: number
  fadeTime: string
  delayTime: string
  switchedLevel?: string
  kelvin?: number
}
