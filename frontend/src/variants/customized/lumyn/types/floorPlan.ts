export type FloorPlanViewMode = "light" | "occupancy" | "energy"

export interface FloorPlanFloorOption {
  id: number
  name: string
  imagePath: string | null
  areaIds?: number[]
}

export interface FloorPlanCoordinate {
  x: number
  y: number
}

export interface FloorPlanArea {
  id: number
  name: string
  area_name?: string | null
  code: string
  coordinates: FloorPlanCoordinate[][]
  lightStatus: "on" | "off" | null
  /** null = no confirmed reading (never coerce to 0). */
  lightLevel: number | null
  loadPercentage: number | null
  hasLightZones?: boolean | null
  /** Present when API/WS reports processor reachability; optional for older payloads. */
  processorReachable?: boolean | null
}

export interface FloorPlanBoundary {
  xLeft: number
  xRight: number
  yTop: number
  yBottom: number
}

export interface FofpConfigSnapshot {
  shape: string
  marker_size: number
  marker_color: string
}

export interface FofpLivePosition {
  zone_id: number
  area_id: number
  zone_name?: string | null
  x: number
  y: number
  marker_shape?: string | null
  shape_size: number
  shape_size_x?: number | null
  shape_size_y?: number | null
  placement_source?: string
  light_level?: number | null
  light_status?: boolean | string | null
  driver_alert?: boolean
  driver_alert_type?: string | null
}

/** Page 1 visible box in PDF points ([x1, y1, x2, y2]) and /Rotate, as reported by the backend. */
export interface FloorPlanPageMeta {
  view: [number, number, number, number]
  rotate: number
}

/** Backend pre-rendered WebP of the floor plan PDF plus the page box it was drawn from. */
export interface FloorPlanImageSource {
  url: string
  page: FloorPlanPageMeta
}

export interface FloorPlanData {
  floorPlanPath: string | null
  floorPlanImage?: FloorPlanImageSource | null
  boundary: FloorPlanBoundary
  areas: FloorPlanArea[]
  notice?: string | null
  fofpEnabled?: boolean
  fofpConfig?: FofpConfigSnapshot | null
  fofpPositions?: FofpLivePosition[]
}

export const DEFAULT_FLOOR_PLAN_BOUNDARY: FloorPlanBoundary = {
  xLeft: 0,
  xRight: 1000,
  yTop: 0,
  yBottom: 1000,
}
