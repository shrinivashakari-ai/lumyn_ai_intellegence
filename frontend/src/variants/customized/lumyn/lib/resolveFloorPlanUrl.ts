import { getFloorImageUrl } from "../api/floors"

const verifiedUrlCache = new Map<string, string>()

export async function resolveFloorPlanUrl(
  imagePath: string | null,
  // eslint-disable-next-line 
  _floorId?: number | null,
): Promise<string | null> {
  const primary = getFloorImageUrl(imagePath)
  if (!primary) return null

  const cached = verifiedUrlCache.get(primary)
  if (cached) return cached

  verifiedUrlCache.set(primary, primary)
  return primary
}

export function clearFloorPlanUrlCache(): void {
  verifiedUrlCache.clear()
}
