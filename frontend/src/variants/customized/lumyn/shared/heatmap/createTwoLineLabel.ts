/**
 * Split and place only. Do not wire fitHeatmapAreaLabel or getHeatmapAreaLabelCenter.
 * Floor-plan chips call this helper, then clip the shortened uppercase lines to the room.
 */

const OS_TOKEN = /\bOS[\s-]?\d+(?:\/\d+)?\b/

function clipLimits(areaSize: number): { line1: number; line2: number } {
  if (areaSize < 40) return { line1: 12, line2: 10 }
  if (areaSize < 80) return { line1: 18, line2: 15 }
  return { line1: 30, line2: 20 }
}

function clipLine(value: string, maxLength: number): string {
  if (maxLength <= 0) return ""
  return value.slice(0, maxLength)
}

export function createTwoLineLabel(
  displayAreaName: string | null | undefined,
  areaSize: number,
): string[] {
  if (displayAreaName == null) return []
  const trimmed = String(displayAreaName).trim()
  if (!trimmed) return []

  const upper = trimmed.toUpperCase()
  const size = Number.isFinite(areaSize) ? areaSize : 0
  const limits = clipLimits(size)

  const osMatch = upper.match(OS_TOKEN)
  if (osMatch && osMatch.index != null) {
    const token = osMatch[0].replace(/\s+/g, "-")
    const before = upper.slice(0, osMatch.index).trim()
    if (!before) return [clipLine(token, limits.line1)].filter(Boolean)
    return [clipLine(before, limits.line1), clipLine(token, limits.line2)].filter(Boolean)
  }

  const spaceIndex = upper.indexOf(" ")
  if (spaceIndex < 0) return [clipLine(upper, limits.line1)].filter(Boolean)

  const first = upper.slice(0, spaceIndex)
  const rest = upper.slice(spaceIndex + 1).trim()
  if (!rest) return [clipLine(first, limits.line1)].filter(Boolean)
  return [clipLine(first, limits.line1), clipLine(rest, limits.line2)].filter(Boolean)
}
