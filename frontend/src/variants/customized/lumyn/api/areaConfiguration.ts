import { authGet, authPost } from "./client"
import type { OccupancyMode, OccupancySettingStatus, SceneAssignment } from "../types/areaConfiguration"
import { isOccupancyMode } from "../types/areaConfiguration"
import { buildSceneEditDetails } from "../lib/sceneEditing"

export {
  assignmentToSceneZoneDraft,
  buildSceneEditDetails,
  mapSceneAssignmentsToDrafts,
} from "../lib/sceneEditing"

interface ApiStatusBody {
  status?: string
  message?: string
}

interface OccupancySettingResponse {
  status: string
  area_id: number
  active_mode: string
}

interface DeviceStatusResponse extends ApiStatusBody {
  devices?: { button_id: number; status: string }[]
}

interface SceneStatusResponse extends ApiStatusBody {
  area_id?: number
  scene_id?: number
  /** Backend `/setting/scene_status` returns zone rows as `details`. */
  details?: SceneAssignment[]
  assignments?: SceneAssignment[]
}

function assertApiSuccess(data: ApiStatusBody | undefined, fallbackMessage: string): void {
  if (!data) throw new Error(fallbackMessage)
  if (data.status === "error" || data.status === "failed") {
    throw new Error(data.message ?? fallbackMessage)
  }
}

export function parseOccupancySetting(value: string | null | undefined): OccupancySettingStatus {
  const trimmed = (value ?? "").trim()
  if (isOccupancyMode(trimmed)) return trimmed
  if (trimmed === "Mixed") return "Mixed"
  return "Unknown"
}

/** Maps a writable occupancy mode for POST. Does not invent Auto for Unknown/empty. */
export function normalizeOccupancyMode(value: string | null | undefined): OccupancyMode {
  if (isOccupancyMode(value)) return value
  throw new Error("Unknown occupancy mode")
}

export async function fetchAreaOccupancySetting(areaId: number): Promise<OccupancySettingStatus> {
  const data = await authGet<OccupancySettingResponse>(`/area/occupancy_setting/${areaId}`)
  assertApiSuccess(data, "Failed to load occupancy setting")
  return parseOccupancySetting(data.active_mode)
}

export async function updateAreaOccupancySetting(
  areaId: number,
  occupancyMode: OccupancyMode,
): Promise<void> {
  const result = await authPost<ApiStatusBody>("/occupancy/update_setting", {
    area_id: areaId,
    occupancy_mode: occupancyMode,
  })
  assertApiSuccess(result, "Failed to update occupancy setting")
}

export async function fetchDeviceLockStatus(areaId: number): Promise<{
  buttonId: number | null
  unlocked: boolean
}> {
  const data = await authPost<DeviceStatusResponse>("/setting/button_status", { area_id: areaId })
  assertApiSuccess(data, "Failed to load device lock status")
  const device = data.devices?.[0]
  if (!device) {
    return { buttonId: null, unlocked: true }
  }
  return {
    buttonId: device.button_id,
    unlocked: device.status !== "Locked",
  }
}

export async function toggleDeviceLock(areaId: number, buttonId: number): Promise<void> {
  const result = await authPost<ApiStatusBody>("/setting/button_update", {
    area_id: areaId,
    buttoncode: buttonId,
  })
  assertApiSuccess(result, "Failed to update device lock")
}

export async function fetchSceneAssignments(
  areaId: number,
  sceneId: number,
): Promise<SceneAssignment[]> {
  const data = await authPost<SceneStatusResponse>("/setting/scene_status", {
    area_id: areaId,
    scene_id: sceneId,
  })
  assertApiSuccess(data, "Failed to load scene configuration")
  return data.details ?? data.assignments ?? []
}

export async function editSceneConfiguration(
  areaId: number,
  sceneId: number,
  drafts: Parameters<typeof buildSceneEditDetails>[0],
): Promise<void> {
  const result = await authPost<ApiStatusBody>("/setting/edit", {
    area_id: areaId,
    scene_id: sceneId,
    details: buildSceneEditDetails(drafts),
  })
  assertApiSuccess(result, "Failed to update scene configuration")
}
