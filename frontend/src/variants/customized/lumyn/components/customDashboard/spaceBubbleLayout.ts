import type { CustomChartResult, CustomGranularity } from "../../api/customDashboard"
import type { FloorPlanBoundary, FloorPlanCoordinate } from "../../types/floorPlan"

export const SPACE_BUBBLE_QUADRANTS = [
  { label: "Quadrant I", x: 400, y: 0, width: 400, height: 230 },
  { label: "Quadrant II", x: 0, y: 0, width: 400, height: 230 },
  { label: "Quadrant III", x: 0, y: 230, width: 400, height: 230 },
  { label: "Quadrant IV", x: 400, y: 230, width: 400, height: 230 },
] as const

export interface SpaceBubblePoint {
  areaId: number
  areaName: string
  floorName: string
  row: Record<string, string | number | null>
  quadrantIndex: number
  x: number
  y: number
  radius: number
}

export interface SpaceBubbleFloorGeometry {
  floorId: number
  floorName: string
  boundary: FloorPlanBoundary
  areas: Array<{
    id: number
    coordinates: FloorPlanCoordinate[][]
    name?: string
    altName?: string | null
  }>
}

const normalizeLabel = (value: unknown) =>
  typeof value === "string" ? value.trim().toLocaleLowerCase() : ""

/**
 * Energy results group by area name and floor name without returning area IDs, so each row is
 * matched to its floor-plan area by those names. Repeated names on one floor take distinct areas in order.
 */
export function assignAreaIdsByName(
  result: CustomChartResult,
  floorGeometries: SpaceBubbleFloorGeometry[],
): CustomChartResult {
  if (result.columns.some((column) => column.key === "area_id")) return result
  const usedAreaIds = new Set<number>()
  const rows = result.rows.map((row) => {
    const floorName = normalizeLabel(row.floor)
    const areaName = normalizeLabel(row.area)
    if (!floorName || !areaName) return row
    const match = floorGeometries
      .filter((floor) => normalizeLabel(floor.floorName) === floorName)
      .flatMap((floor) => floor.areas)
      .find((area) =>
        !usedAreaIds.has(area.id) &&
        (normalizeLabel(area.name) === areaName || normalizeLabel(area.altName) === areaName),
      )
    if (!match) return row
    usedAreaIds.add(match.id)
    return { ...row, area_id: match.id }
  })
  return {
    columns: [{ key: "area_id", label: "Area ID" }, ...result.columns],
    rows,
  }
}

const MIN_RADIUS = 2
const MAX_RADIUS = 16
const DEFAULT_RADIUS = 10

export function spaceBubbleGranularityForRange(
  start: string,
  end: string,
  now: Date = new Date(),
): CustomGranularity {
  const today = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-")
  return start === today && end === today ? "hour" : "day"
}

export function spaceBubbleAreaColor(areaId: number): string {
  const hue = ((areaId * 137.508) % 360 + 360) % 360
  return `hsl(${hue} 68% 50%)`
}

function polygonArea(ring: FloorPlanCoordinate[]): number {
  if (ring.length < 3) return 0
  let sum = 0
  for (let index = 0; index < ring.length; index += 1) {
    const next = (index + 1) % ring.length
    sum += ring[index].x * ring[next].y - ring[next].x * ring[index].y
  }
  return Math.abs(sum) / 2
}

function polygonCentroid(ring: FloorPlanCoordinate[]): FloorPlanCoordinate | null {
  if (ring.length < 3 || ring.some((point) =>
    !Number.isFinite(point.x) || !Number.isFinite(point.y),
  )) return null

  let twiceArea = 0
  let xSum = 0
  let ySum = 0
  for (let index = 0; index < ring.length; index += 1) {
    const current = ring[index]
    const next = ring[(index + 1) % ring.length]
    const cross = current.x * next.y - next.x * current.y
    twiceArea += cross
    xSum += (current.x + next.x) * cross
    ySum += (current.y + next.y) * cross
  }
  if (twiceArea === 0) return null
  return {
    x: xSum / (3 * twiceArea),
    y: ySum / (3 * twiceArea),
  }
}

export function layoutSpaceBubbleAreas(
  result: CustomChartResult,
  floorGeometries: SpaceBubbleFloorGeometry[],
  sizeKey?: string,
): SpaceBubblePoint[] {
  if (!result.columns.some((column) => column.key === "area_id")) return []

  const areaGeometry = new Map<number, {
    floorName: string
    boundary: FloorPlanBoundary
    coordinates: FloorPlanCoordinate[][]
  }>()
  for (const floor of floorGeometries) {
    for (const area of floor.areas) {
      if (!areaGeometry.has(area.id)) {
        areaGeometry.set(area.id, {
          floorName: floor.floorName,
          boundary: floor.boundary,
          coordinates: area.coordinates,
        })
      }
    }
  }

  const uniqueAreas = new Map<number, Record<string, string | number | null>>()
  for (const row of result.rows) {
    const areaId = row.area_id
    if (typeof areaId !== "number" || !Number.isInteger(areaId) || areaId < 0) continue
    if (!uniqueAreas.has(areaId)) uniqueAreas.set(areaId, row)
  }

  const entries = [...uniqueAreas.entries()].flatMap(([areaId, row]) => {
    const geometry = areaGeometry.get(areaId)
    if (!geometry) return []
    const { boundary } = geometry
    if (
      !Number.isFinite(boundary.xLeft) ||
      !Number.isFinite(boundary.xRight) ||
      !Number.isFinite(boundary.yTop) ||
      !Number.isFinite(boundary.yBottom) ||
      boundary.xRight <= boundary.xLeft ||
      boundary.yBottom <= boundary.yTop
    ) return []
    const largestRing = geometry.coordinates
      .filter((ring) => ring.length >= 3)
      .sort((left, right) => polygonArea(right) - polygonArea(left))[0]
    const centroid = largestRing ? polygonCentroid(largestRing) : null
    if (!centroid) return []

    const normalizedX = Math.max(0, Math.min(1,
      (centroid.x - boundary.xLeft) / (boundary.xRight - boundary.xLeft),
    ))
    const normalizedY = Math.max(0, Math.min(1,
      (centroid.y - boundary.yTop) / (boundary.yBottom - boundary.yTop),
    ))
    const x = normalizedX * 800
    const y = normalizedY * 460
    const quadrantIndex = normalizedY < 0.5
      ? normalizedX >= 0.5 ? 0 : 1
      : normalizedX >= 0.5 ? 3 : 2

    return [{
      areaId,
      row,
      floorName: geometry.floorName,
      x,
      y,
      quadrantIndex,
      size: sizeKey && typeof row[sizeKey] === "number" && Number.isFinite(row[sizeKey])
        ? Math.max(0, row[sizeKey] as number)
        : null,
    }]
  })
  const maxSize = Math.max(0, ...entries.map((entry) => entry.size ?? 0))
  return entries.map((entry) => {
    const radius = entry.size === null
      ? DEFAULT_RADIUS
      : Math.max(
        MIN_RADIUS,
        Math.min(
          MAX_RADIUS,
          7 + Math.sqrt(entry.size / (maxSize || 1)) * 9,
        ),
      )
    const areaName = typeof entry.row.area === "string" && entry.row.area.trim()
      ? entry.row.area.trim()
      : `Area ${entry.areaId}`

    return {
      areaId: entry.areaId,
      areaName,
      floorName: entry.floorName,
      row: entry.row,
      quadrantIndex: entry.quadrantIndex,
      x: entry.x,
      y: entry.y,
      radius,
    }
  })
}
