/** Prefer recent live=1 / user-confirmed light over stale cache, with TTL so external WS updates can apply. */

export type PreferredLightStatus = "on" | "off"

export type PreferredLightEntry = {
  status: PreferredLightStatus
  expiresAt: number
}

/** Long enough to cover WS subscribe snapshot after live=1; short enough for external keypad updates. */
export const PREFERRED_LIGHT_TTL_MS = 4000

export function setPreferredLight(
  preferred: Map<number, PreferredLightEntry>,
  areaId: number,
  status: PreferredLightStatus,
  ttlMs: number = PREFERRED_LIGHT_TTL_MS,
): void {
  preferred.set(areaId, { status, expiresAt: Date.now() + ttlMs })
}

export function getActivePreferredLight(
  preferred: Map<number, PreferredLightEntry> | undefined,
  areaId: number,
): PreferredLightStatus | null {
  if (!preferred) return null
  const entry = preferred.get(areaId)
  if (!entry) return null
  if (Date.now() > entry.expiresAt) {
    preferred.delete(areaId)
    return null
  }
  return entry.status
}

export function clearPreferredLight(
  preferred: Map<number, PreferredLightEntry>,
  areaId: number,
): void {
  preferred.delete(areaId)
}
