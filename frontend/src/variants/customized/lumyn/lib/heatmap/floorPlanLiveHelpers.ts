import type { ZoneDraft } from "../../types/areaControl"

const DEFAULT_FADE_MS = 2000
const MAX_FADE_MS = 5000

export function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

/** Max fade seconds from zone drafts (default 2s, cap 5s) before live=1 refetch. */
export function fadeWaitMsFromZones(zones: ZoneDraft[]): number {
  let maxSec = 2
  for (const zone of zones) {
    const digits = zone.fadeTime.replace(/\D/g, "")
    const parsed = Number.parseInt(digits, 10)
    if (Number.isFinite(parsed) && parsed > 0) {
      maxSec = Math.max(maxSec, Math.min(5, parsed))
    }
  }
  return maxSec * 1000
}

export function getSceneStatusDedupeKey(areaId: number, sceneId: number): string {
  return `${areaId}:${sceneId}`
}

export async function waitForZoneCommandFade(zones: ZoneDraft[]): Promise<void> {
  await waitMs(Math.max(DEFAULT_FADE_MS, Math.min(MAX_FADE_MS, fadeWaitMsFromZones(zones))))
}
