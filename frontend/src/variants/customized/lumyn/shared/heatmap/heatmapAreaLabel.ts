import { createTwoLineLabel } from "./createTwoLineLabel"

export interface HeatmapLabelPoint {
  x: number
  y: number
}

export interface HeatmapLabelBBox {
  minX: number
  maxX: number
  minY: number
  maxY: number
  width: number
  height: number
}

export function getFloorPlanDisplayName(area: {
  name?: string | null
  area_name?: string | null
}): string {
  const name = area.name?.trim()
  if (name) return name
  return area.area_name?.trim() ?? ""
}

export function flattenAreaCoords(rings: HeatmapLabelPoint[][]): HeatmapLabelPoint[] {
  const points: HeatmapLabelPoint[] = []
  for (const ring of rings) {
    if (ring.length < 3) continue
    for (const point of ring) points.push(point)
  }
  return points
}

export function getAreaLabelBBox(points: HeatmapLabelPoint[]): HeatmapLabelBBox | null {
  if (points.length === 0) return null

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const point of points) {
    minX = Math.min(minX, point.x)
    maxX = Math.max(maxX, point.x)
    minY = Math.min(minY, point.y)
    maxY = Math.max(maxY, point.y)
  }

  return {
    minX,
    maxX,
    minY,
    maxY,
    width: Math.max(maxX - minX, 0),
    height: Math.max(maxY - minY, 0),
  }
}

function median(sorted: number[]): number {
  const middle = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 0) {
    return (sorted[middle - 1] + sorted[middle]) / 2
  }
  return sorted[middle]
}

export function getHeatmapPolygonLabelCenter(
  points: HeatmapLabelPoint[],
  options?: { usePbOs24Fix?: boolean; displayName?: string },
): HeatmapLabelPoint | null {
  if (points.length === 0) return null

  const isPbOs24 =
    Boolean(options?.usePbOs24Fix) &&
    (options?.displayName ?? "").trim().toUpperCase() === "PB OS-24"

  if (isPbOs24) {
    const xs = points.map((point) => point.x).sort((left, right) => left - right)
    const ys = points.map((point) => point.y).sort((left, right) => left - right)
    return { x: median(xs), y: median(ys) }
  }

  let sumX = 0
  let sumY = 0
  for (const point of points) {
    sumX += point.x
    sumY += point.y
  }
  return { x: sumX / points.length, y: sumY / points.length }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function fittedLabelFont(
  bbox: HeatmapLabelBBox,
  lines: string[],
  fillRatio: number,
): number {
  const longest = Math.max(...lines.map((line) => line.length), 1)
  const lineCount = Math.max(lines.length, 1)
  const fitWidth = (bbox.width * fillRatio) / (longest * 0.62)
  const fitHeight = (bbox.height * fillRatio) / (lineCount * 1.2)
  return Math.min(fitWidth, fitHeight)
}

export function pickAreaLabelLines(
  displayName: string,
  bbox: HeatmapLabelBBox,
): string[] {
  const trimmed = displayName.trim()
  if (!trimmed) return []
  const areaSize = Math.min(bbox.width, bbox.height)
  const twoLine = createTwoLineLabel(trimmed, Math.max(areaSize, 80))
  const oneLine = [trimmed.toUpperCase()]
  if (twoLine.length <= 1) return twoLine.length > 0 ? twoLine : oneLine
  return fittedLabelFont(bbox, twoLine, 0.7) > fittedLabelFont(bbox, oneLine, 0.7)
    ? twoLine
    : oneLine
}

/**
 * Fit the name to the room. Cap at 1.4% of the floor so large rooms do not dominate.
 * Shade overlays use only their own box — no page-width minimum (that spilled into other rooms).
 */
export function getAreaNameFontSize(
  bbox: HeatmapLabelBBox,
  lines: string[],
  contentWidth: number,
  options?: { fillArea?: boolean },
): number {
  const floorWidth = contentWidth > 0 ? contentWidth : 1000
  const fillRatio = options?.fillArea ? 0.82 : 0.62
  const fitted = fittedLabelFont(bbox, lines, fillRatio)
  const maxFont = floorWidth * 0.014
  return Math.max(1, Math.min(fitted, maxFont))
}

export function getShadeOverlayFontSize(
  bbox: HeatmapLabelBBox,
  lines: string[],
  contentWidth: number,
): number {
  const floorWidth = contentWidth > 0 ? contentWidth : 1000
  const longest = Math.max(...lines.map((line) => line.length), 1)
  const lineCount = Math.max(lines.length, 1)
  const fromWidth = (bbox.width * 0.88) / (longest * 0.62)
  const fromHeight = (bbox.height * 0.9) / (lineCount * 1.15)
  const fitted = Math.max(fromHeight, fromWidth * 0.7)
  const maxFont = floorWidth * 0.012
  const minFont = Math.min(maxFont, Math.max(bbox.width * 0.11, floorWidth * 0.007))
  return clamp(fitted, minFont, maxFont)
}

export function getNormalizedBaseFont(contentWidth: number): number {
  const width = contentWidth > 0 ? contentWidth : 3000
  return clamp(Math.round(13 * Math.sqrt(3000 / width)), 12, 18)
}

export function getHeatmapLabelFontSize(areaSize: number, base: number): number {
  if (areaSize < 40) return Math.max(10, Math.round(base * 0.75))
  if (areaSize < 80) return Math.max(11, Math.round(base * 0.88))
  return base
}

export function shouldShowHeatmapAreaLabel(
  lines: string[],
  areaSize: number,
  mapScale: number,
  forceShow = false,
): boolean {
  if (lines.length === 0) return false
  if (forceShow) return true
  if (areaSize < 20 && mapScale <= 1.13) return false
  return true
}

export function getHeatmapLabelChipSize(
  lines: string[],
  fontSize: number,
  bbox: HeatmapLabelBBox,
): { width: number; height: number; lineHeight: number } {
  const charWidth = fontSize * 0.55
  const lineHeight = fontSize * 1.15
  const padding = fontSize * 0.18
  const longest = Math.max(...lines.map((line) => line.length), 0)
  return {
    width: Math.min(longest * charWidth + padding * 2, bbox.width * 0.9),
    height: Math.min(lines.length * lineHeight + padding * 2, bbox.height * 0.9),
    lineHeight,
  }
}

export function getHeatmapLabelFill(options: {
  hasAlert: boolean
  isSearchMatch: boolean
}): string {
  if (options.hasAlert) return "#d32f2f"
  if (options.isSearchMatch) return "#b71c1c"
  return "#000"
}
