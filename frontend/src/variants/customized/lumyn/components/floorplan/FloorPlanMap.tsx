import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Maximize2, Minus, Plus } from "lucide-react"
import {
  getEnergySavingsPercentage,
  getEnergySavingsTier,
  getOccupancyDisplayStatus,
  normalizeLightStatus,
} from "../../api/floorPlan"
import { fetchFloorPlanMedia } from "../../lib/fetchFloorPlanMedia"
import { renderPdfToDataUrl } from "../../lib/renderPdfToDataUrl"
import { floorPlanImagePageSize, resolveFloorPlanImageUrl } from "../../lib/floorPlanImage"
import { getStoredToken } from "../../lib/authSession"
import { apiFetch } from "../../api/config"
import {
  buildAlertTrianglePoints,
  findAlertForArea,
} from "../../lib/floorPlanAlerts"
import {
  getFloorPlanPlaybackColor,
  getFloorPlanPlaybackStroke,
  type FloorPlanPlaybackMetric,
} from "./floorPlanPlaybackColor"
import type { ActiveAlertApiItem } from "../../types/alert"
import { areaNameMatchesQuery } from "../../shared/heatmap/areaNameSearch"
import { createTwoLineLabel } from "../../shared/heatmap/createTwoLineLabel"
import {
  getAreaLabelBBox,
  getAreaNameFontSize,
  getFloorPlanDisplayName,
  getHeatmapLabelFill,
  getHeatmapPolygonLabelCenter,
  getShadeOverlayFontSize,
  pickAreaLabelLines,
  shouldShowHeatmapAreaLabel,
} from "../../shared/heatmap/heatmapAreaLabel"
import type { FloorPlanArea, FloorPlanBoundary, FloorPlanImageSource, FloorPlanViewMode, FofpConfigSnapshot, FofpLivePosition } from "../../types/floorPlan"
import { FofpOverlay } from "./FofpOverlay"

interface FloorPlanMapProps {
  imagePath: string | null
  /** Backend pre-rendered plan image; when unusable the map falls back to `imagePath`. */
  planImage?: FloorPlanImageSource | null
  boundary: FloorPlanBoundary
  areas: FloorPlanArea[]
  viewMode: FloorPlanViewMode
  searchQuery: string
  selectedAreaId?: number | null
  onAreaSelect?: (area: FloorPlanArea) => void
  areaHighlightMode?: "default" | "area-calculation"
  fofpEnabled?: boolean
  fofpConfig?: FofpConfigSnapshot | null
  fofpPositions?: FofpLivePosition[]
  highlightedFofpZoneId?: number | null
  onFofpZoneClick?: (position: FofpLivePosition) => void
  activeAlerts?: ActiveAlertApiItem[]
  floorName?: string
  onAlertClick?: (area: FloorPlanArea, alert: ActiveAlertApiItem) => void
  playback?:
    | {
        kind: "energy"
        values: ReadonlyMap<number, number>
        min: number
        max: number
        unit: string
        metric: FloorPlanPlaybackMetric
      }
    | {
        kind: "occupancy"
        statuses: ReadonlyMap<number, "occupied" | "unoccupied" | "unknown">
      }
}

// Image URLs the backend could not serve this session; those floors use the PDF path.
const failedPlanImageUrls = new Set<string>()

function isValidBoundary(boundary: FloorPlanBoundary): boolean {
  return boundary.xRight > boundary.xLeft && boundary.yBottom > boundary.yTop
}

function boundaryFromAreas(areas: FloorPlanArea[]): FloorPlanBoundary | null {
  let xLeft = Infinity
  let xRight = -Infinity
  let yTop = Infinity
  let yBottom = -Infinity

  for (const area of areas) {
    for (const ring of area.coordinates) {
      for (const point of ring) {
        xLeft = Math.min(xLeft, point.x)
        xRight = Math.max(xRight, point.x)
        yTop = Math.min(yTop, point.y)
        yBottom = Math.max(yBottom, point.y)
      }
    }
  }

  if (!Number.isFinite(xLeft)) return null
  return { xLeft, xRight, yTop, yBottom }
}

function mergeBoundaries(bounds: FloorPlanBoundary[]): FloorPlanBoundary | null {
  const valid = bounds.filter(isValidBoundary)
  if (valid.length === 0) return null

  return {
    xLeft: Math.min(...valid.map((b) => b.xLeft)),
    xRight: Math.max(...valid.map((b) => b.xRight)),
    yTop: Math.min(...valid.map((b) => b.yTop)),
    yBottom: Math.max(...valid.map((b) => b.yBottom)),
  }
}

function getAreaLightStatus(area: FloorPlanArea): "on" | "off" | null {
  return normalizeLightStatus(area.lightStatus, area.lightLevel)
}

function isShadeNamedArea(area: FloorPlanArea): boolean {
  return /shade/i.test(getFloorPlanDisplayName(area))
}

function getLevelFill(level: number, colorVariable: string): string {
  const normalizedLevel = Math.max(0, Math.min(100, level))
  const strength = 22 + (normalizedLevel / 100) * 63
  return `color-mix(in srgb, var(${colorVariable}) ${strength}%, white)`
}

function getLevelStroke(level: number, colorVariable: string): string {
  const normalizedLevel = Math.max(0, Math.min(100, level))
  const strength = 55 + (normalizedLevel / 100) * 35
  return `color-mix(in srgb, var(${colorVariable}) ${strength}%, #1f2937)`
}

const LIGHT_BRIGHT_MIN_LEVEL = 75

function getLightTierFill(level: number): string {
  const strength = level >= LIGHT_BRIGHT_MIN_LEVEL ? 82 : 54
  return `color-mix(in srgb, var(--floorplan-light-color) ${strength}%, white)`
}

function getLightTierStroke(level: number): string {
  return getLevelStroke(level >= LIGHT_BRIGHT_MIN_LEVEL ? 100 : 50, "--floorplan-light-color")
}

function getAreaFill(
  area: FloorPlanArea,
  mode: FloorPlanViewMode,
  areaHighlightMode: "default" | "area-calculation",
  selectedAreaId: number | null,
  playback?: FloorPlanMapProps["playback"],
  isShadeArea = false,
): string {
  if (!playback && area.processorReachable === false && !isShadeNamedArea(area)) {
    return "transparent"
  }

  if (areaHighlightMode === "area-calculation") {
    if (selectedAreaId === area.id) return "rgba(34, 197, 94, 0.82)"
    return "rgba(239, 68, 68, 0.72)"
  }

  if (playback?.kind === "energy") {
    const value = playback.values.get(area.id)
    return value === undefined
      ? "rgba(148, 163, 184, 0.12)"
      : getFloorPlanPlaybackColor(value, playback.min, playback.max, playback.metric)
  }
  if (playback?.kind === "occupancy") {
    const status = playback.statuses.get(area.id)
    if (status === "occupied") {
      return "color-mix(in srgb, var(--floorplan-occupancy-color, #8b5cf6) 78%, white)"
    }
    if (status === "unoccupied") return "#f1f5f9"
    return "#cbd5e1"
  }

  if (mode === "light") {
    if (isShadeArea || area.hasLightZones === false) return "transparent"
    const lightStatus = getAreaLightStatus(area)
    if (lightStatus === "on") return getLightTierFill(area.lightLevel ?? 0)
    if (lightStatus === "off") return "rgba(214, 218, 226, 0.92)"
    return "rgba(180, 186, 198, 0.42)"
  }

  if (mode === "occupancy") {
    const status = getOccupancyDisplayStatus(area)
    if (status === "occupied") {
      return "color-mix(in srgb, var(--floorplan-occupancy-color, #8b5cf6) 78%, white)"
    }
    if (status === "unoccupied") return "#f1f5f9"
    return "#cbd5e1"
  }

  const savings = getEnergySavingsPercentage(area)
  if (savings != null) {
    return getLevelFill(savings, "--floorplan-energy-color")
  }
  return "rgba(214, 218, 226, 0.92)"
}

function getAreaStroke(
  area: FloorPlanArea,
  mode: FloorPlanViewMode,
  isSearchMatch: boolean,
  areaHighlightMode: "default" | "area-calculation",
  selectedAreaId: number | null,
  playback?: FloorPlanMapProps["playback"],
  isShadeArea = false,
): string {
  if (areaHighlightMode === "area-calculation") {
    if (selectedAreaId === area.id) return "rgba(22, 163, 74, 0.95)"
    return "rgba(185, 28, 28, 0.95)"
  }

  if (isSearchMatch) return "#4fb0b0"

  if (playback?.kind === "energy") {
    const value = playback.values.get(area.id)
    return value === undefined
      ? "rgba(148, 163, 184, 0.55)"
      : getFloorPlanPlaybackStroke(value, playback.min, playback.max, playback.metric)
  }
  if (playback?.kind === "occupancy") {
    const status = playback.statuses.get(area.id)
    if (status === "occupied") {
      return "color-mix(in srgb, var(--floorplan-occupancy-color, #8b5cf6) 90%, #1f2937)"
    }
    if (status === "unoccupied") return "#64748b"
    return "#334155"
  }

  if (mode === "light") {
    if (isShadeArea || area.hasLightZones === false) return "rgba(148, 163, 184, 0.65)"
    const lightStatus = getAreaLightStatus(area)
    if (lightStatus === "on") return getLightTierStroke(area.lightLevel ?? 0)
    if (lightStatus === "off") return "rgba(107, 114, 128, 0.9)"
    return "rgba(148, 163, 184, 0.85)"
  }

  if (mode === "occupancy") {
    const status = getOccupancyDisplayStatus(area)
    if (status === "occupied") {
      return "color-mix(in srgb, var(--floorplan-occupancy-color, #8b5cf6) 90%, #1f2937)"
    }
    if (status === "unoccupied") return "#64748b"
    return "#334155"
  }

  const savings = getEnergySavingsPercentage(area)
  if (savings != null) {
    return getLevelStroke(savings, "--floorplan-energy-color")
  }
  return "rgba(148, 163, 184, 0.85)"
}

function getAreaStatusLabel(
  area: FloorPlanArea,
  mode: FloorPlanViewMode,
  playback?: FloorPlanMapProps["playback"],
  isShadeArea = false,
): string | null {
  if (playback?.kind === "energy") {
    const value = playback.values.get(area.id)
    return value === undefined
      ? "NO DATA"
      : `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value)} ${playback.unit}`
  }
  if (playback?.kind === "occupancy") {
    const status = playback.statuses.get(area.id)
    if (status === "occupied") return "OCCUPIED"
    if (status === "unoccupied") return "UNOCCUPIED"
    return "NO DATA"
  }
  if (mode === "light") {
    if (isShadeArea || area.hasLightZones === false) return null
    const status = getAreaLightStatus(area)
    if (status === "on") return "ON"
    if (status === "off") return "OFF"
    return null
  }

  if (mode === "occupancy") {
    const status = getOccupancyDisplayStatus(area)
    if (status === "occupied") return "OCCUPIED"
    if (status === "unoccupied") return "VACANT"
    return null
  }

  const tier = getEnergySavingsTier(area)
  if (tier === "high") return "HIGH"
  if (tier === "medium") return "MEDIUM"
  if (tier === "low") return "LOW"
  return null
}

function hasUnknownAreaStatus(
  area: FloorPlanArea,
  mode: FloorPlanViewMode,
  playback?: FloorPlanMapProps["playback"],
  isShadeArea = false,
): boolean {
  if (playback?.kind === "energy") return !playback.values.has(area.id)
  if (playback?.kind === "occupancy") {
    const status = playback.statuses.get(area.id)
    return status === undefined || status === "unknown"
  }
  if (mode === "light" && (isShadeArea || area.hasLightZones === false)) return false
  return getAreaStatusLabel(area, mode, playback, isShadeArea) === null
}

function ringPolygonArea(ring: { x: number; y: number }[]): number {
  if (ring.length < 3) return 0
  let sum = 0
  for (let i = 0; i < ring.length; i += 1) {
    const j = (i + 1) % ring.length
    sum += ring[i].x * ring[j].y - ring[j].x * ring[i].y
  }
  return Math.abs(sum) / 2
}

function areaPaintSize(area: FloorPlanArea): number {
  return area.coordinates.reduce((largest, ring) => Math.max(largest, ringPolygonArea(ring)), 0)
}

function polygonCentroid(ring: { x: number; y: number }[]): { x: number; y: number } | null {
  if (ring.length < 3) return null
  let areaSum = 0
  let cx = 0
  let cy = 0
  for (let i = 0; i < ring.length; i += 1) {
    const j = (i + 1) % ring.length
    const cross = ring[i].x * ring[j].y - ring[j].x * ring[i].y
    areaSum += cross
    cx += (ring[i].x + ring[j].x) * cross
    cy += (ring[i].y + ring[j].y) * cross
  }
  if (areaSum === 0) return ring[0]
  const factor = 1 / (3 * areaSum)
  return { x: cx * factor, y: cy * factor }
}

function pointInRing(point: { x: number; y: number }, ring: { x: number; y: number }[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i].x
    const yi = ring[i].y
    const xj = ring[j].x
    const yj = ring[j].y
    const intersects =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi
    if (intersects) inside = !inside
  }
  return inside
}

function isShadeOverlayOnAnotherArea(area: FloorPlanArea, allAreas: FloorPlanArea[]): boolean {
  if (!isShadeNamedArea(area)) return false
  const ring = area.coordinates.find((item) => item.length >= 3)
  if (!ring) return false
  const centroid = polygonCentroid(ring)
  if (!centroid) return false
  const mySize = ringPolygonArea(ring)
  if (mySize <= 0) return false

  return allAreas.some((other) => {
    if (other.id === area.id) return false
    return other.coordinates.some((otherRing) => {
      if (otherRing.length < 3) return false
      if (ringPolygonArea(otherRing) <= mySize * 1.05) return false
      return pointInRing(centroid, otherRing)
    })
  })
}

function largestAreaRing(rings: { x: number; y: number }[][]): { x: number; y: number }[] {
  return rings.reduce((best, ring) =>
    ringPolygonArea(ring) > ringPolygonArea(best) ? ring : best,
  )
}

function getLabelAnchor(
  rings: { x: number; y: number }[][],
  displayName: string,
): { x: number; y: number } | null {
  const ring = largestAreaRing(rings)
  if (ring.length < 3) return null

  const average = getHeatmapPolygonLabelCenter(ring, {
    usePbOs24Fix: true,
    displayName,
  })
  if (average && pointInRing(average, ring)) return average

  const centroid = polygonCentroid(ring)
  if (centroid && pointInRing(centroid, ring)) return centroid

  const bbox = getAreaLabelBBox(ring)
  if (bbox) {
    const boxCenter = {
      x: (bbox.minX + bbox.maxX) / 2,
      y: (bbox.minY + bbox.maxY) / 2,
    }
    if (pointInRing(boxCenter, ring)) return boxCenter
  }

  return centroid ?? average ?? ring[0]
}

function matchesSearch(area: FloorPlanArea, query: string): boolean {
  return areaNameMatchesQuery(getFloorPlanDisplayName(area), query)
}

export function FloorPlanMap({
  imagePath,
  planImage = null,
  boundary,
  areas,
  viewMode,
  searchQuery,
  selectedAreaId = null,
  onAreaSelect,
  areaHighlightMode = "default",
  fofpEnabled = false,
  fofpConfig = null,
  fofpPositions = [],
  highlightedFofpZoneId = null,
  onFofpZoneClick,
  activeAlerts = [],
  floorName = "",
  onAlertClick,
  playback,
}: FloorPlanMapProps) {
  const mapRef = useRef<HTMLDivElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const baseWidthRef = useRef(0)
  const lastAutoFitKeyRef = useRef<string | null>(null)
  const userAdjustedZoomRef = useRef(false)
  const [fitScale, setFitScale] = useState(1)
  const [userZoom, setUserZoom] = useState(1)
  const [backgroundUrl, setBackgroundUrl] = useState<string | null>(null)
  const [pdfPageSize, setPdfPageSize] = useState<{ width: number; height: number } | null>(null)
  const [rasterPageSize, setRasterPageSize] = useState<{ width: number; height: number } | null>(null)
  const [isLoadingBackground, setIsLoadingBackground] = useState(false)

  const minUserZoom = 0.25
  const maxUserZoom = 2.5
  const minFitScale = 0.02
  const viewportPadding = 32

  const mediaPageSize = pdfPageSize ?? rasterPageSize

  // Prefer the uploaded media page as the canvas. Area/stored bounds alone can
  // collapse a full landscape PDF into a tall strip when only a few rooms exist.
  const effectiveBoundary = useMemo(() => {
    const candidates: FloorPlanBoundary[] = []

    if (mediaPageSize && mediaPageSize.width > 0 && mediaPageSize.height > 0) {
      candidates.push({
        xLeft: 0,
        xRight: mediaPageSize.width,
        yTop: 0,
        yBottom: mediaPageSize.height,
      })
    }

    if (isValidBoundary(boundary)) {
      candidates.push(boundary)
    }

    const fromAreas = boundaryFromAreas(areas)
    if (fromAreas) {
      candidates.push(fromAreas)
    }

    const merged = mergeBoundaries(candidates)
    if (merged) return merged

    return { xLeft: 0, xRight: 1000, yTop: 0, yBottom: 1000 }
  }, [boundary, areas, mediaPageSize])

  const backgroundRect = useMemo(() => {
    if (mediaPageSize && mediaPageSize.width > 0 && mediaPageSize.height > 0) {
      return {
        x: 0,
        y: 0,
        width: mediaPageSize.width,
        height: mediaPageSize.height,
      }
    }

    return {
      x: effectiveBoundary.xLeft,
      y: effectiveBoundary.yTop,
      width: Math.max(effectiveBoundary.xRight - effectiveBoundary.xLeft, 1),
      height: Math.max(effectiveBoundary.yBottom - effectiveBoundary.yTop, 1),
    }
  }, [mediaPageSize, effectiveBoundary])

  const viewWidth = Math.max(effectiveBoundary.xRight - effectiveBoundary.xLeft, 1)
  const viewHeight = Math.max(effectiveBoundary.yBottom - effectiveBoundary.yTop, 1)

  const layoutAspectRatio = viewHeight / viewWidth

  const fitToView = useCallback(() => {
    const viewport = viewportRef.current
    if (!viewport) {
      setFitScale(1)
      setUserZoom(1)
      return
    }

    const vpWidth = viewport.clientWidth
    const vpHeight = viewport.clientHeight
    if (vpWidth <= 0 || vpHeight <= 0) return

    const availableWidth = Math.max(vpWidth - viewportPadding, 1)
    const availableHeight = Math.max(vpHeight - viewportPadding, 1)
    const baseWidth = availableWidth
    const contentHeightAtUnitScale = baseWidth * layoutAspectRatio

    baseWidthRef.current = baseWidth

    const scaleToFitWidth = availableWidth / baseWidth
    const scaleToFitHeight = availableHeight / contentHeightAtUnitScale
    const nextFitScale = Math.min(scaleToFitWidth, scaleToFitHeight)
    const clampedFitScale = Math.max(minFitScale, nextFitScale)

    setFitScale(clampedFitScale)
    setUserZoom(1)
  }, [layoutAspectRatio, minFitScale, viewportPadding])

  const scheduleAutoFit = useCallback(() => {
    const fitKey = `${imagePath ?? ""}:${viewWidth}x${viewHeight}:${mediaPageSize?.width ?? 0}x${mediaPageSize?.height ?? 0}`
    if (lastAutoFitKeyRef.current === fitKey) return

    const viewport = viewportRef.current
    if (!viewport || viewport.clientWidth <= 0 || viewport.clientHeight <= 0) return

    lastAutoFitKeyRef.current = fitKey
    userAdjustedZoomRef.current = false
    fitToView()
  }, [fitToView, imagePath, mediaPageSize, viewWidth, viewHeight])

  useEffect(() => {
    lastAutoFitKeyRef.current = null
    userAdjustedZoomRef.current = false
    baseWidthRef.current = 0
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFitScale(1)
    setUserZoom(1)
  }, [imagePath])

  useLayoutEffect(() => {
    if (isLoadingBackground) return
    scheduleAutoFit()

    const viewport = viewportRef.current
    if (!viewport || viewport.clientWidth <= 0 || viewport.clientHeight <= 0) {
      let cancelled = false
      const retryFit = () => {
        if (cancelled) return
        const node = viewportRef.current
        if (!node || node.clientWidth <= 0 || node.clientHeight <= 0) {
          requestAnimationFrame(retryFit)
          return
        }
        lastAutoFitKeyRef.current = null
        scheduleAutoFit()
      }
      requestAnimationFrame(retryFit)
      return () => {
        cancelled = true
      }
    }
    return undefined
  }, [isLoadingBackground, scheduleAutoFit])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return undefined

    let resizeTimer: ReturnType<typeof setTimeout> | undefined
    const observer = new ResizeObserver(() => {
      if (resizeTimer) clearTimeout(resizeTimer)
      resizeTimer = setTimeout(() => {
        if (viewport.clientWidth <= 0 || viewport.clientHeight <= 0) return
        if (!userAdjustedZoomRef.current) {
          fitToView()
        }
      }, 200)
    })

    observer.observe(viewport)
    return () => {
      observer.disconnect()
      if (resizeTimer) clearTimeout(resizeTimer)
    }
  }, [fitToView, viewportPadding])

  // Keyboard arrow-key panning
  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return undefined

    const PAN_STEP = 40

    const handleKeyDown = (e: KeyboardEvent) => {
      switch (e.key) {
        case "ArrowUp":
          viewport.scrollTop -= PAN_STEP
          e.preventDefault()
          break
        case "ArrowDown":
          viewport.scrollTop += PAN_STEP
          e.preventDefault()
          break
        case "ArrowLeft":
          viewport.scrollLeft -= PAN_STEP
          e.preventDefault()
          break
        case "ArrowRight":
          viewport.scrollLeft += PAN_STEP
          e.preventDefault()
          break
        default:
          return // Don't interfere with any other keys
      }
    }

    viewport.addEventListener("keydown", handleKeyDown)
    return () => {
      viewport.removeEventListener("keydown", handleKeyDown)
    }
  }, [])

  const baseWidth =
    // eslint-disable-next-line react-hooks/refs
    baseWidthRef.current > 0
      // eslint-disable-next-line react-hooks/refs
      ? baseWidthRef.current
      // eslint-disable-next-line react-hooks/refs
      : Math.max((viewportRef.current?.clientWidth ?? 0) - viewportPadding, 1)
  const layoutWidth = baseWidth * fitScale
  const layoutHeight = baseWidth * layoutAspectRatio * fitScale
  const scaledWidth = layoutWidth * userZoom
  const scaledHeight = layoutHeight * userZoom

  const viewBox = useMemo(
    () =>
      `${effectiveBoundary.xLeft} ${effectiveBoundary.yTop} ${viewWidth} ${viewHeight}`,
    [effectiveBoundary, viewWidth, viewHeight],
  )

  const labelSize = viewWidth * 0.016
  const strokeWidth = viewWidth * 0.0018
  const hasSearch = searchQuery.trim().length > 0
  const showAreaAlerts = areaHighlightMode === "default" && activeAlerts.length > 0
  const shadeOverlayIds = useMemo(() => {
    const ids = new Set<number>()
    for (const area of areas) {
      if (isShadeNamedArea(area) || isShadeOverlayOnAnotherArea(area, areas)) {
        ids.add(area.id)
      }
    }
    return ids
  }, [areas])

  const paintedAreas = useMemo(() => {
    const hosts: FloorPlanArea[] = []
    const overlays: FloorPlanArea[] = []
    for (const area of areas) {
      if (shadeOverlayIds.has(area.id)) overlays.push(area)
      else hosts.push(area)
    }
    const bySizeDesc = (left: FloorPlanArea, right: FloorPlanArea) =>
      areaPaintSize(right) - areaPaintSize(left)
    hosts.sort(bySizeDesc)
    overlays.sort(bySizeDesc)
    return [...hosts, ...overlays]
  }, [areas, shadeOverlayIds])

  const planImageUrl = planImage?.url ?? null
  const planImageSize = planImage ? floorPlanImagePageSize(planImage.page) : null
  const planImageWidth = planImageSize?.width ?? 0
  const planImageHeight = planImageSize?.height ?? 0

  useEffect(() => {
    if (!imagePath?.trim()) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setBackgroundUrl(null)
      setPdfPageSize(null)
      setRasterPageSize(null)
      setIsLoadingBackground(false)
      return
    }

    let cancelled = false
    let objectUrl: string | null = null

    // Backend WebP: no PDF download and no pdf.js paint on the main thread.
    async function loadPlanImage(): Promise<boolean> {
      if (!planImageUrl || planImageWidth <= 0 || planImageHeight <= 0) return false
      const url = resolveFloorPlanImageUrl(planImageUrl)
      if (failedPlanImageUrls.has(url)) return false
      try {
        const token = getStoredToken()
        const response = await apiFetch(url, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        })
        if (!response.ok) {
          failedPlanImageUrls.add(url)
          return false
        }
        const blob = await response.blob()
        if (cancelled) return true
        objectUrl = URL.createObjectURL(blob)
        setBackgroundUrl(objectUrl)
        setPdfPageSize({ width: planImageWidth, height: planImageHeight })
        return true
      } catch {
        return false
      }
    }

    async function loadBackground() {
      setIsLoadingBackground(true)
      setPdfPageSize(null)
      setRasterPageSize(null)
      try {
        if (await loadPlanImage()) return
        if (cancelled) return
        const media = await fetchFloorPlanMedia(imagePath)
        if (!media) {
          if (!cancelled) setBackgroundUrl(null)
          return
        }
        if (cancelled) {
          URL.revokeObjectURL(media.objectUrl)
          return
        }

        if (media.isPdf) {
          try {
            const rendered = await renderPdfToDataUrl(media.objectUrl)
            if (!cancelled) {
              setBackgroundUrl(rendered.dataUrl)
              setPdfPageSize({ width: rendered.width, height: rendered.height })
            }
          } finally {
            URL.revokeObjectURL(media.objectUrl)
          }
        } else if (!cancelled) {
          objectUrl = media.objectUrl
          setBackgroundUrl(media.objectUrl)
          await new Promise<void>((resolve) => {
            const img = new Image()
            img.onload = () => {
              if (!cancelled && img.naturalWidth > 0 && img.naturalHeight > 0) {
                setRasterPageSize({
                  width: img.naturalWidth,
                  height: img.naturalHeight,
                })
              }
              resolve()
            }
            img.onerror = () => resolve()
            img.src = media.objectUrl
          })
        } else {
          URL.revokeObjectURL(media.objectUrl)
        }
      } catch {
        if (!cancelled) setBackgroundUrl(null)
      } finally {
        if (!cancelled) setIsLoadingBackground(false)
      }
    }

    void loadBackground()
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [imagePath, planImageUrl, planImageWidth, planImageHeight])

  return (
    <div className="floor-plan-map" ref={mapRef}>
      <div className="floor-plan-map__zoom">
        <button
          type="button"
          className="floor-plan-map__zoom-btn"
          onClick={() => {
            userAdjustedZoomRef.current = true
            setUserZoom((value) => Math.min(value + 0.15, maxUserZoom))
          }}
          aria-label="Zoom in"
        >
          <Plus size={16} strokeWidth={2} />
        </button>
        <button
          type="button"
          className="floor-plan-map__zoom-btn"
          onClick={() => {
            userAdjustedZoomRef.current = true
            setUserZoom((value) => Math.max(value - 0.15, minUserZoom))
          }}
          aria-label="Zoom out"
        >
          <Minus size={16} strokeWidth={2} />
        </button>
        <button
          type="button"
          className="floor-plan-map__zoom-btn"
          onClick={() => {
            userAdjustedZoomRef.current = false
            lastAutoFitKeyRef.current = null
            fitToView()
            requestAnimationFrame(() => {
              const viewport = viewportRef.current
              if (viewport) {
                viewport.scrollLeft = 0
                viewport.scrollTop = 0
              }
            })
          }}
          aria-label="Fit floor plan to view"
        >
          <Maximize2 size={15} strokeWidth={2} />
        </button>
      </div>

      {/* tabIndex enables keyboard focus for arrow-key panning */}
      <div ref={viewportRef} className="floor-plan-map__viewport" tabIndex={0}>
        <div
          className="floor-plan-map__scroll-surface"
          style={{
            width: scaledWidth > 0 ? scaledWidth : "100%",
            height: scaledHeight > 0 ? scaledHeight : undefined,
            minWidth: "100%",
            minHeight: "100%",
          }}
        >
          <div
            className="floor-plan-map__stage-shell"
            style={{
              width: scaledWidth > 0 ? scaledWidth : "100%",
              height: scaledHeight > 0 ? scaledHeight : undefined,
              flexShrink: 0,
            }}
          >
            <div
              className="floor-plan-map__stage"
              style={{
                width: layoutWidth > 0 ? layoutWidth : "100%",
                height: layoutHeight > 0 ? layoutHeight : undefined,
                aspectRatio: layoutHeight > 0 ? undefined : `${viewWidth} / ${viewHeight}`,
                transform: `scale(${userZoom})`,
                transformOrigin: "0 0",
              }}
            >
          {isLoadingBackground ? (
            <div className="floor-plan-map__loading">Loading floor plan...</div>
          ) : (
            <svg
              className="floor-plan-map__svg"
              viewBox={viewBox}
              preserveAspectRatio="xMidYMid meet"
              role="img"
              aria-label="Floor plan"
            >
              {backgroundUrl ? (
                <image
                  href={backgroundUrl}
                  x={backgroundRect.x}
                  y={backgroundRect.y}
                  width={backgroundRect.width}
                  height={backgroundRect.height}
                  preserveAspectRatio="xMidYMid meet"
                />
              ) : (
                <rect
                  x={effectiveBoundary.xLeft}
                  y={effectiveBoundary.yTop}
                  width={viewWidth}
                  height={viewHeight}
                  fill="#f9fafb"
                />
              )}

              {paintedAreas.map((area) => {
                const rings = area.coordinates.filter((ring) => ring.length >= 3)
                if (rings.length === 0) return null

                const displayName = getFloorPlanDisplayName(area)
                const labelRing = largestAreaRing(rings)
                const bbox = getAreaLabelBBox(labelRing)
                if (!bbox) return null

                const areaSize = Math.min(bbox.width, bbox.height)
                const isShadeArea =
                  shadeOverlayIds.has(area.id) || isShadeNamedArea(area)
                const lines = isShadeArea
                  ? createTwoLineLabel(displayName, 80)
                  : pickAreaLabelLines(displayName, bbox)
                const center = isShadeArea
                  ? polygonCentroid(labelRing) ?? getLabelAnchor(rings, displayName)
                  : getLabelAnchor(rings, displayName)
                const showLabel =
                  Boolean(center) &&
                  shouldShowHeatmapAreaLabel(lines, areaSize, userZoom, isShadeArea)
                const fontSize = isShadeArea
                  ? getShadeOverlayFontSize(bbox, lines, viewWidth)
                  : getAreaNameFontSize(bbox, lines, viewWidth)
                const lineHeight = fontSize * 1.15
                const isMatch = matchesSearch(area, searchQuery)
                const dimmed = hasSearch && !isMatch
                const isSearchMatch = isMatch && hasSearch
                const isSelected = selectedAreaId === area.id
                const areaAlert = showAreaAlerts
                  ? findAlertForArea(displayName, activeAlerts, floorName, area.id)
                  : null
                const areaHasAlert = areaAlert != null
                const clipId = `floor-plan-area-clip-${area.id}`
                const labelFill = getHeatmapLabelFill({
                  hasAlert: areaHasAlert,
                  isSearchMatch,
                })

                return (
                  <g
                    key={area.id}
                    opacity={dimmed ? 0.28 : 1}
                    style={{ cursor: onAreaSelect ? "pointer" : undefined }}
                    onClick={() => onAreaSelect?.(area)}
                  >
                    <clipPath id={clipId}>
                      {rings.map((ring, ringIndex) => (
                        <polygon
                          key={`${area.id}-clip-${ringIndex}`}
                          points={ring.map((point) => `${point.x},${point.y}`).join(" ")}
                        />
                      ))}
                    </clipPath>
                    {rings.map((ring, ringIndex) => {
                      const points = ring.map((point) => `${point.x},${point.y}`).join(" ")
                      return (
                        <polygon
                          key={`${area.id}-ring-${ringIndex}`}
                          points={points}
                          fill={getAreaFill(
                            area,
                            viewMode,
                            areaHighlightMode,
                            selectedAreaId,
                            playback,
                            isShadeArea,
                          )}
                          stroke={
                            areaHighlightMode === "area-calculation"
                              ? getAreaStroke(
                                  area,
                                  viewMode,
                                  isSearchMatch,
                                  areaHighlightMode,
                                  selectedAreaId,
                                  playback,
                                  isShadeArea,
                                )
                              : isSelected
                                ? viewMode === "occupancy"
                                  ? "var(--lumyn-accent)"
                                  : "#4fb0b0"
                                : getAreaStroke(
                                    area,
                                    viewMode,
                                    isSearchMatch,
                                    areaHighlightMode,
                                    selectedAreaId,
                                    playback,
                                    isShadeArea,
                                  )
                          }
                          strokeWidth={
                            isSelected
                              ? strokeWidth * 2.2
                              : isSearchMatch
                                ? strokeWidth * 1.6
                                : isShadeArea
                                  ? strokeWidth * 1.8
                                  : strokeWidth
                          }
                          strokeDasharray={
                            hasUnknownAreaStatus(area, viewMode, playback, isShadeArea) &&
                            !isSelected &&
                            viewMode !== "occupancy" &&
                            playback?.kind !== "occupancy"
                              ? "6 4"
                              : undefined
                          }
                        >
                          <title>{playback
                            ? `${displayName}: ${getAreaStatusLabel(area, viewMode, playback, isShadeArea)}`
                            : displayName}</title>
                        </polygon>
                      )
                    })}
                    {showLabel && center && lines.length > 0 ? (
                      <g
                        clipPath={isShadeArea ? undefined : `url(#${clipId})`}
                        pointerEvents="none"
                      >
                        {lines.map((line, lineIndex) => (
                          <text
                            key={lineIndex}
                            x={center.x}
                            y={
                              center.y +
                              (lineIndex - (lines.length - 1) / 2) * lineHeight
                            }
                            textAnchor="middle"
                            dominantBaseline="central"
                            fill={labelFill}
                            fontFamily="Inter, sans-serif"
                            fontSize={fontSize}
                            fontWeight="600"
                            stroke="#ffffff"
                            strokeWidth={Math.max(fontSize * 0.08, 0.4)}
                            paintOrder="stroke"
                          >
                            {line}
                          </text>
                        ))}
                      </g>
                    ) : null}
                    {areaHasAlert && center && areaAlert ? (
                      <g
                        className="floor-plan-map__alert-icon"
                        style={{ cursor: onAlertClick ? "pointer" : undefined }}
                        onClick={(event) => {
                          event.stopPropagation()
                          onAlertClick?.(area, areaAlert)
                        }}
                      >
                        <polygon
                          points={buildAlertTrianglePoints(center, labelSize)}
                          fill="#ef4444"
                          stroke="#ffffff"
                          strokeWidth={Math.max(strokeWidth * 1.4, 1.5)}
                        />
                        <text
                          x={center.x + labelSize * 1.8}
                          y={center.y - labelSize * 0.05}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          pointerEvents="none"
                          fill="#ffffff"
                          fontFamily="Inter, sans-serif"
                          fontSize={labelSize * 0.95}
                          fontWeight="700"
                        >
                          !
                        </text>
                        <title>{`${areaAlert.alert_type}${areaAlert.device_name ? ` · ${areaAlert.device_name}` : ""}`}</title>
                      </g>
                    ) : null}
                  </g>
                )
              })}

              {fofpEnabled && fofpConfig && fofpPositions.length > 0 && viewMode === "light" ? (
                <FofpOverlay
                  positions={fofpPositions}
                  config={fofpConfig}
                  strokeWidth={strokeWidth}
                  highlightedZoneId={highlightedFofpZoneId}
                  onZoneClick={onFofpZoneClick}
                />
              ) : null}
            </svg>
          )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
