import type { SceneAssignment, SceneZoneDraft } from "../types/areaConfiguration"

export function assignmentToSceneZoneDraft(assignment: SceneAssignment): SceneZoneDraft {
  const zoneId = assignment.zone_id
  if (typeof zoneId !== "number" || !Number.isInteger(zoneId)) {
    throw new Error(
      `Scene assignment ${assignment.assignment_href} is missing a valid zone ID`,
    )
  }

  const zoneType = assignment.zone_type.toLowerCase()
  const fadeTime = normalizeTimingValue(assignment.FadeTime, "02")
  const delayTime = normalizeTimingValue(assignment.DelayTime, "02")

  if (zoneType === "switched") {
    const isOn = (assignment.SwitchedLevel ?? "").toLowerCase() === "on"
    return {
      zoneId,
      assignmentHref: assignment.assignment_href,
      zoneType,
      zoneName: assignment.zone_name,
      level: isOn ? 100 : 0,
      fadeTime,
      delayTime,
      switchedLevel: isOn ? "On" : "Off",
    }
  }

  const level =
    typeof assignment.Level === "number" && Number.isFinite(assignment.Level)
      ? Math.max(0, Math.min(100, Math.round(assignment.Level)))
      : 0

  return {
    zoneId,
    assignmentHref: assignment.assignment_href,
    zoneType,
    zoneName: assignment.zone_name,
    level,
    fadeTime,
    delayTime,
    kelvin: assignment.WhiteTuningLevel?.Kelvin ?? undefined,
  }
}

export function mapSceneAssignmentsToDrafts(assignments: SceneAssignment[]): SceneZoneDraft[] {
  const drafts = assignments.map(assignmentToSceneZoneDraft)
  const zoneIds = new Set<number>()
  for (const draft of drafts) {
    if (zoneIds.has(draft.zoneId)) {
      throw new Error(`Scene contains duplicate zone ID ${draft.zoneId}`)
    }
    zoneIds.add(draft.zoneId)
  }
  return drafts
}

export function getChangedSceneDrafts(
  current: SceneZoneDraft[],
  baseline: SceneZoneDraft[],
): SceneZoneDraft[] {
  const baselineByZoneId = new Map(baseline.map((zone) => [zone.zoneId, zone]))
  return current.filter((zone) => {
    const saved = baselineByZoneId.get(zone.zoneId)
    return (
      !saved ||
      zone.level !== saved.level ||
      zone.fadeTime !== saved.fadeTime ||
      zone.delayTime !== saved.delayTime ||
      zone.kelvin !== saved.kelvin
    )
  })
}

export function sceneZoneMatches(zone: SceneZoneDraft, zoneId: number): boolean {
  return zone.zoneId === zoneId
}

export function buildSceneEditDetails(drafts: SceneZoneDraft[]) {
  return drafts.map((draft) => {
    const zoneType = draft.zoneType.toLowerCase()
    const detail: Record<string, unknown> = {
      zone_type: zoneType,
      assignment_href: draft.assignmentHref,
    }

    if (zoneType === "switched") {
      detail.SwitchedLevel = draft.level > 0 ? "On" : "Off"
      return detail
    }

    detail.Level = draft.level
    detail.FadeTime = draft.fadeTime.includes("s") ? draft.fadeTime : `${draft.fadeTime} s`
    detail.DelayTime = draft.delayTime.includes("s") ? draft.delayTime : `${draft.delayTime} s`

    if (zoneType === "whitetune" && draft.kelvin != null) {
      detail.WhiteTuningLevel = { Kelvin: draft.kelvin }
    }

    return detail
  })
}

function normalizeTimingValue(value: string | null | undefined, fallback: string): string {
  if (!value) return fallback
  const digits = value.replace(/\D/g, "")
  if (!digits) return fallback
  return digits.padStart(2, "0").slice(-2)
}
