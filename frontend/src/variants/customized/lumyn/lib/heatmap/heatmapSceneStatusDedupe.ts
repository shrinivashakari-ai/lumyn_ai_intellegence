import { fetchSceneAssignments } from "../../api/areaConfiguration"
import { getSceneStatusDedupeKey } from "./floorPlanLiveHelpers"

const inflightByKey = new Map<string, Promise<unknown>>()
const completedKeys = new Set<string>()

/** One scene_status per area+scene per session unless explicitly refreshed. */
export async function fetchSceneStatusDeduped(
  areaId: number,
  sceneId: number,
  options?: { force?: boolean },
): Promise<void> {
  const key = getSceneStatusDedupeKey(areaId, sceneId)
  if (!options?.force && completedKeys.has(key)) return

  const inflight = inflightByKey.get(key)
  if (inflight) {
    await inflight
    return
  }

  const request = fetchSceneAssignments(areaId, sceneId)
    .then(() => {
      completedKeys.add(key)
    })
    .finally(() => {
      inflightByKey.delete(key)
    })

  inflightByKey.set(key, request)
  await request
}

export function clearSceneStatusDedupeForArea(areaId: number): void {
  const prefix = `${areaId}:`
  for (const key of completedKeys) {
    if (key.startsWith(prefix)) completedKeys.delete(key)
  }
}
