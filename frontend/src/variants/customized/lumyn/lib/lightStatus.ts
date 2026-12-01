/**
 * Pure light-reading helpers (no browser/Vite dependencies so they are unit-testable).
 * A missing or unparseable reading is `null` — never 0, which would read as "OFF".
 */

export function parseLightLevel(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, value)
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return Math.max(0, parsed)
  }
  return null
}

export function normalizeLightStatus(
  lightStatus: unknown,
  lightLevel?: number | null,
): "on" | "off" | null {
  const level = parseLightLevel(lightLevel)

  if (typeof lightStatus === "boolean") {
    return lightStatus ? "on" : "off"
  }

  if (typeof lightStatus === "number") {
    if (lightStatus > 0) return "on"
    if (lightStatus === 0) return "off"
    return null
  }

  if (typeof lightStatus === "string") {
    const value = lightStatus.trim().toLowerCase()
    if (value === "on" || value === "true") return "on"
    if (value === "off" || value === "false") return "off"
  }

  if (level != null && level > 0) return "on"

  return null
}

export function normalizeOccupancyStatus(value: unknown): string | null {
  if (value == null) return null
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  if (!trimmed || trimmed.toLowerCase() === "unknown") return null

  const lower = trimmed.toLowerCase()
  if (lower.includes("unoccupied") || lower === "vacant" || lower === "empty") {
    return "Unoccupied"
  }
  if (lower.includes("occupied")) return "Occupied"
  return trimmed
}
