import type { FloorPlanArea, FloorPlanCoordinate } from "../../types/floorPlan"
import type { Point, Ring } from "./pointInPolygon"

export type AreaRingsMap = Map<number, Ring[]>

function toRing(points: FloorPlanCoordinate[]): Ring {
  return points.map((point) => ({ x: Number(point.x), y: Number(point.y) }))
}

export function getRingsFromArea(area: {
  coordinates?: FloorPlanCoordinate[] | FloorPlanCoordinate[][]
  ["co-ordinates"]?: FloorPlanCoordinate[] | FloorPlanCoordinate[][]
}): Ring[] {
  const raw = area["co-ordinates"] ?? area.coordinates
  if (!raw?.length) return []

  const first = raw[0]
  if (Array.isArray(first)) {
    return raw
      .filter(
        (ring): ring is FloorPlanCoordinate[] =>
          Array.isArray(ring) &&
          ring.length >= 3 &&
          ring.every((point) => typeof point === "object" && point !== null && "x" in point && "y" in point),
      )
      .map(toRing)
  }

  if (first && typeof first === "object" && "x" in first && raw.length >= 3) {
    const ring = raw.filter(
      (point): point is FloorPlanCoordinate =>
        typeof point === "object" && point !== null && "x" in point && "y" in point,
    )
    return ring.length === raw.length ? [toRing(ring)] : []
  }

  return []
}

export function buildAreaRingsById(areas: FloorPlanArea[] | undefined | null): AreaRingsMap {
  const map: AreaRingsMap = new Map()

  for (const area of areas ?? []) {
    const rings = getRingsFromArea(area)
    if (rings.length > 0) {
      map.set(area.id, rings)
    }
  }

  return map
}

export function ringCentroid(ring: Ring): Point | null {
  if (!ring.length) return null
  let x = 0
  let y = 0
  for (const point of ring) {
    x += point.x
    y += point.y
  }
  return { x: x / ring.length, y: y / ring.length }
}
