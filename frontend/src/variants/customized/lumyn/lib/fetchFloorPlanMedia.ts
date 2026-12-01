import { getFloorImageUrl } from "../api/floors"
import { apiFetch } from "../api/config"
import { getStoredToken } from "./authSession"

export interface FloorPlanMedia {
  objectUrl: string
  isPdf: boolean
}

async function blobLooksLikePdf(blob: Blob): Promise<boolean> {
  if (blob.type.toLowerCase().includes("pdf")) return true
  try {
    const header = await blob.slice(0, 5).text()
    return header === "%PDF-"
  } catch {
    return false
  }
}

export async function fetchFloorPlanMedia(
  imagePath: string | null | undefined,
): Promise<FloorPlanMedia | null> {
  const url = getFloorImageUrl(imagePath ?? null)
  if (!url) return null

  const token = getStoredToken()
  const response = await apiFetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  // Missing plan file / unauthorized: keep map usable (polygons still render).
  if (response.status === 404 || response.status === 401 || response.status === 403) {
    return null
  }
  if (!response.ok) {
    throw new Error(`Unable to load floor plan (${response.status})`)
  }

  const blob = await response.blob()
  return {
    objectUrl: URL.createObjectURL(blob),
    isPdf: await blobLooksLikePdf(blob),
  }
}
