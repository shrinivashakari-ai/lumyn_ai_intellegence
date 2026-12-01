import type { FloorOption } from "../types/floor"
import { clearCached, getCached, setCached } from "../lib/apiCache"
import { getStoredToken } from "../lib/authSession"
import { authDelete, authGet, authPost, authPut } from "./client"
import { apiFetch, getApiBaseUrl } from "./config"
import { isLoopbackHost } from "../../../../shared/localApiUrl"

export interface FloorListApiItem {
  id: number
  floor_name: string
  floor_image: string | null
  processors?: {
    processor_id: number
    server: string
    areas: { area_id?: number; id?: number; name: string }[]
  }[]
  sort_order?: number | null
}

export interface FloorListApiResponse {
  manual_sort_enabled?: boolean
  floors?: FloorListApiItem[]
}

export function normalizeFloorListResponse(
  payload: FloorListApiItem[] | FloorListApiResponse | null | undefined,
): { floors: FloorListApiItem[]; manualSortEnabled: boolean } {
  if (Array.isArray(payload)) {
    return { floors: payload, manualSortEnabled: false }
  }
  if (payload && Array.isArray(payload.floors)) {
    return {
      floors: payload.floors,
      manualSortEnabled: Boolean(payload.manual_sort_enabled),
    }
  }
  return { floors: [], manualSortEnabled: false }
}

interface FloorAreaTreeNode {
  area_code?: number
  area_id?: number
  name?: string
  children?: FloorAreaTreeNode[]
}

interface FloorLightStatusResponse {
  status?: string
  areas?: { id?: number; area_id?: number; name?: string }[]
}

function normalizeFloorArea(area: { area_id?: number; id?: number; name?: string }): {
  id: number
  name: string
} | null {
  const id = area.area_id ?? area.id
  const name = area.name?.trim()
  if (id == null || !name) return null
  return { id, name }
}

function mapProcessorAreas(processors: FloorListApiItem["processors"]): FloorOption["areas"] {
  const areaMap = new Map<number, string>()
  for (const processor of processors ?? []) {
    for (const area of processor.areas ?? []) {
      const normalized = normalizeFloorArea(area)
      if (normalized) areaMap.set(normalized.id, normalized.name)
    }
  }

  return [...areaMap.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

function mapAreasFromStatusResponse(
  areas: { id?: number; area_id?: number; name?: string }[] | undefined,
): FloorOption["areas"] {
  const areaMap = new Map<number, string>()
  for (const area of areas ?? []) {
    const normalized = normalizeFloorArea(area)
    if (normalized) areaMap.set(normalized.id, normalized.name)
  }

  return [...areaMap.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

function normalizeAreaTreeRoots(tree: unknown): FloorAreaTreeNode[] {
  if (!tree) return []
  if (Array.isArray(tree)) return tree
  if (typeof tree === "object") return [tree as FloorAreaTreeNode]
  return []
}

function collectLeafAreasFromTree(nodes: FloorAreaTreeNode[]): FloorOption["areas"] {
  const areaMap = new Map<number, string>()

  function walk(node: FloorAreaTreeNode) {
    const children = node.children ?? []
    if (children.length === 0) {
      const normalized = normalizeFloorArea({
        area_id: node.area_id,
        name: node.name,
      })
      if (normalized) areaMap.set(normalized.id, normalized.name)
      return
    }

    for (const child of children) walk(child)
  }

  for (const node of nodes) walk(node)

  return [...areaMap.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

async function fetchAreasFromFloorStatus(
  path: "/floor/light_status" | "/floor/occupancy_status",
  floorId: number,
): Promise<FloorOption["areas"]> {
  const data = await authGet<FloorLightStatusResponse>(path, { floor_id: floorId })
  if (data.status !== "success") return []
  return mapAreasFromStatusResponse(data.areas)
}

export interface SettingsFloorProcessorBadge {
  id: number
  label: string
}

export interface SettingsFloorRow {
  id: number
  name: string
  processors: SettingsFloorProcessorBadge[]
  sortOrder?: number | null
}

export interface SettingsFloorListResult {
  floors: SettingsFloorRow[]
  manualSortEnabled: boolean
}

export interface FloorZoneSyncResult {
  status: "success" | "partial" | "error"
  floor_id: number
  areas_total: number
  areas_synced: number
  areas_skipped: number
  areas_renamed: number
  zones_created: number
  zones_updated: number
  zones_deleted: number
  errors: Array<{ area_id: number | null; reason: string }>
}

export interface FloorProcessorMapping {
  processor_id: number
  area_ids: number[]
}

export interface FloorDetails {
  id: number
  name: string
  imagePath: string | null
  processors: {
    id: number
    label: string
    areaIds: number[]
  }[]
}

function encodeUriPath(path: string): string {
  return path
    .split("/")
    .map((segment) => {
      if (!segment) return ""
      try {
        return encodeURIComponent(decodeURIComponent(segment))
      } catch {
        return encodeURIComponent(segment)
      }
    })
    .join("/")
}

export function getFloorImageUrl(imagePath: string | null): string | null {
  if (!imagePath?.trim()) return null
  const trimmedPath = imagePath.trim()
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmedPath) || trimmedPath.startsWith("//")) {
    try {
      const imageUrl = new URL(trimmedPath)
      if (
        imageUrl.protocol !== "http:"
        || !isLoopbackHost(imageUrl.hostname)
        || imageUrl.username
        || imageUrl.password
      ) {
        return null
      }
      if (imageUrl.hostname === "localhost") imageUrl.hostname = "127.0.0.1"
      return imageUrl.toString()
    } catch {
      return null
    }
  }

  const base = getApiBaseUrl().replace(/\/$/, "")
  const normalizedPath = trimmedPath.startsWith("/") ? trimmedPath : `/${trimmedPath}`

  return `${base}${encodeUriPath(normalizedPath)}`
}

async function parseFloorError(response: Response): Promise<string> {
  let detail = `Request failed (${response.status})`
  try {
    const body = (await response.json()) as { detail?: string }
    if (typeof body.detail === "string") detail = body.detail
  } catch {
    // ignore non-JSON error bodies
  }
  return detail
}

function toProcessorMappings(
  processors: { id: number; areaIds?: number[] }[],
): FloorProcessorMapping[] {
  return processors.map((processor) => ({
    processor_id: processor.id,
    area_ids: processor.areaIds ?? [],
  }))
}

function mapSettingsFloorRow(floor: FloorListApiItem): SettingsFloorRow {
  const processors = (floor.processors ?? []).map((processor) => ({
    id: processor.processor_id,
    label: `PR ${processor.processor_id}`,
  }))
  return {
    id: floor.id,
    name: floor.floor_name,
    processors,
    sortOrder: floor.sort_order ?? null,
  }
}

export async function fetchSettingsFloors(): Promise<SettingsFloorListResult> {
  const payload = await authGet<FloorListApiItem[] | FloorListApiResponse>("/floor/list")
  const { floors, manualSortEnabled } = normalizeFloorListResponse(payload)
  return {
    floors: floors.map(mapSettingsFloorRow),
    manualSortEnabled,
  }
}

export async function setFloorSortMode(manualSortEnabled: boolean): Promise<SettingsFloorListResult> {
  const payload = await authPut<FloorListApiResponse>("/floor/sort-settings", {
    manual_sort_enabled: manualSortEnabled,
  })
  invalidateFloorListCaches()
  const normalized = normalizeFloorListResponse(payload)
  return {
    floors: normalized.floors.map(mapSettingsFloorRow),
    manualSortEnabled: normalized.manualSortEnabled,
  }
}

export async function reorderFloors(floorIds: number[]): Promise<SettingsFloorListResult> {
  const payload = await authPut<FloorListApiResponse>("/floor/reorder", {
    floor_ids: floorIds,
  })
  invalidateFloorListCaches()
  const normalized = normalizeFloorListResponse(payload)
  return {
    floors: normalized.floors.map(mapSettingsFloorRow),
    manualSortEnabled: normalized.manualSortEnabled,
  }
}

export async function syncFloorZones(floorId: number): Promise<FloorZoneSyncResult> {
  return authPost<FloorZoneSyncResult>(`/floor/${floorId}/sync-zones`)
}

const FLOOR_OPTIONS_CACHE_KEY = "floor-options"

export function getCachedFloorOptions(): FloorOption[] | null {
  return getCached<FloorOption[]>(FLOOR_OPTIONS_CACHE_KEY)
}

export function invalidateFloorListCaches(): void {
  clearCached(FLOOR_OPTIONS_CACHE_KEY)
  clearCached("floor-plan:floors")
}

export async function fetchFloorOptions(): Promise<FloorOption[]> {
  const cached = getCachedFloorOptions()
  if (cached) return cached

  const payload = await authGet<FloorListApiItem[] | FloorListApiResponse>("/floor/list")
  const { floors } = normalizeFloorListResponse(payload)

  const result = floors.map((floor) => ({
    id: floor.id,
    name: floor.floor_name,
    areas: mapProcessorAreas(floor.processors ?? []),
  }))

  setCached(FLOOR_OPTIONS_CACHE_KEY, result, 120_000)
  return result
}

export async function fetchAreasByFloorId(
  floorId: number,
  knownAreas?: FloorOption["areas"],
): Promise<FloorOption["areas"]> {
  if (knownAreas?.length) return knownAreas

  const loaders = [
    async () => {
      const floor = await authGet<FloorListApiItem>(`/floor/get/${floorId}`)
      return mapProcessorAreas(floor.processors)
    },
    () => fetchAreasFromFloorStatus("/floor/light_status", floorId),
    () => fetchAreasFromFloorStatus("/floor/occupancy_status", floorId),
    async () => {
      const treeResponse = await authGet<{ status?: string; tree?: unknown }>(
        `/floor/area_tree/${floorId}`,
      )
      if (treeResponse.status === "failed") return []
      return collectLeafAreasFromTree(normalizeAreaTreeRoots(treeResponse.tree))
    },
  ]

  for (const load of loaders) {
    try {
      const areas = await load()
      if (areas.length > 0) return areas
    } catch {
      // Try the next mapped endpoint.
    }
  }

  return knownAreas ?? []
}

export async function fetchFloorDetails(floorId: number): Promise<FloorDetails> {
  const floor = await authGet<FloorListApiItem>(`/floor/get/${floorId}`)

  return {
    id: floor.id,
    name: floor.floor_name,
    imagePath: floor.floor_image,
    processors: (floor.processors ?? []).map((processor) => ({
      id: processor.processor_id,
      label: processor.server?.trim() || `PR ${processor.processor_id}`,
      areaIds: (processor.areas ?? [])
        .map((area) => area.area_id ?? area.id)
        .filter((id): id is number => id != null),
    })),
  }
}

export async function createFloor(payload: {
  floorName: string
  floorPlan: File
  processors: { id: number; areaIds?: number[] }[]
}): Promise<void> {
  const token = getStoredToken()
  if (!token) throw new Error("Not authenticated")

  const formData = new FormData()
  formData.append(
    "json_data",
    JSON.stringify({
      floor_name: payload.floorName,
      processors: toProcessorMappings(payload.processors),
    }),
  )
  formData.append("floor_plan", payload.floorPlan)

  const response = await apiFetch(`${getApiBaseUrl()}/floor/create`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  })

  if (!response.ok) {
    throw new Error(await parseFloorError(response))
  }
  invalidateFloorListCaches()
}

export async function deleteFloor(floorId: number): Promise<void> {
  await authDelete(`/floor/delete/${floorId}`)
  invalidateFloorListCaches()
}

export async function updateFloor(
  floorId: number,
  payload: {
    floorName: string
    processors: { id: number; areaIds?: number[] }[]
    floorPlan?: File | null
  },
): Promise<void> {
  const token = getStoredToken()
  if (!token) throw new Error("Not authenticated")

  const formData = new FormData()
  formData.append("floor_name", payload.floorName)
  formData.append("processors", JSON.stringify(toProcessorMappings(payload.processors)))
  if (payload.floorPlan) {
    formData.append("floor_plan", payload.floorPlan)
  }

  const response = await apiFetch(`${getApiBaseUrl()}/floor/update/${floorId}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  })

  if (!response.ok) {
    throw new Error(await parseFloorError(response))
  }
  invalidateFloorListCaches()
}
