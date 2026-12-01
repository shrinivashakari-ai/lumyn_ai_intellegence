import { getApiBaseUrl } from "../api/config"
import type { FloorPlanImageSource, FloorPlanPageMeta } from "../types/floorPlan"

const STORAGE_KEY = "floor-plan:image-sources"

const remembered = new Map<number, FloorPlanImageSource>()
let storageLoaded = false

/** Parse `floor_plan_image` / `floor_plan_page` from a floor status response. */
export function parseFloorPlanImageSource(
  rawUrl: unknown,
  rawPage: unknown,
): FloorPlanImageSource | null {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return null
  if (!rawPage || typeof rawPage !== "object") return null
  const { view, rotate } = rawPage as { view?: unknown; rotate?: unknown }
  if (!Array.isArray(view) || view.length !== 4) return null
  const box = view.map(Number)
  if (!box.every(Number.isFinite) || box[2] <= box[0] || box[3] <= box[1]) return null
  const page: FloorPlanPageMeta = {
    view: [box[0], box[1], box[2], box[3]],
    rotate: Number(rotate) || 0,
  }
  return { url: rawUrl.trim(), page }
}

/**
 * Absolute URL for the backend's pre-rendered plan image. The path already
 * carries an encoded `?v=` version, so it must not be re-encoded per segment.
 */
export function resolveFloorPlanImageUrl(rawPath: string): string {
  const trimmed = rawPath.trim()
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  const base = getApiBaseUrl().replace(/\/$/, "")
  return `${base}${trimmed.startsWith("/") ? trimmed : `/${trimmed}`}`
}

/**
 * Overlay page size for the image: what pdf.js reports at scale 1 for an
 * unrotated page, so polygons line up exactly as with the PDF render.
 * Rotated pages return null and keep using the PDF path.
 */
export function floorPlanImagePageSize(
  page: FloorPlanPageMeta,
): { width: number; height: number } | null {
  if (page.rotate % 360 !== 0) return null
  const [x1, y1, x2, y2] = page.view
  if (x2 <= x1 || y2 <= y1) return null
  return { width: x2 - x1, height: y2 - y1 }
}

function loadStorage(): void {
  if (storageLoaded) return
  storageLoaded = true
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as Record<string, { url?: unknown; page?: unknown }>
    for (const [floorId, entry] of Object.entries(parsed)) {
      const source = parseFloorPlanImageSource(entry?.url, entry?.page)
      if (source && Number.isFinite(Number(floorId))) remembered.set(Number(floorId), source)
    }
  } catch {
    // Storage unavailable or corrupt: in-memory only.
  }
}

function saveStorage(): void {
  try {
    const out: Record<string, FloorPlanImageSource> = {}
    for (const [floorId, source] of remembered) out[floorId] = source
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(out))
  } catch {
    // Quota or privacy mode: keep the in-memory copy.
  }
}

/**
 * Last image source seen for a floor. Only light status responses carry it,
 * so occupancy/energy views and the first paint of a revisited floor reuse it.
 */
export function getRememberedFloorPlanImage(floorId: number): FloorPlanImageSource | null {
  loadStorage()
  return remembered.get(floorId) ?? null
}

export function rememberFloorPlanImage(floorId: number, source: FloorPlanImageSource): void {
  loadStorage()
  const prior = remembered.get(floorId)
  if (
    prior &&
    prior.url === source.url &&
    prior.page.rotate === source.page.rotate &&
    prior.page.view.every((value, index) => value === source.page.view[index])
  ) {
    return
  }
  remembered.set(floorId, source)
  saveStorage()
}
