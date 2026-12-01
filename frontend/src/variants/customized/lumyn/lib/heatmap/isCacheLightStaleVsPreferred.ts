/** Prefer user-confirmed state over a stale opposite cache push. */
export function isCacheLightStaleVsPreferred(options: {
  preferredLightStatus: "on" | "off" | null
  cacheLightStatus: "on" | "off" | null
}): boolean {
  const preferred = options.preferredLightStatus
  const cache = options.cacheLightStatus
  if (preferred == null || cache == null) return false
  if (preferred === cache) return false
  return true
}
