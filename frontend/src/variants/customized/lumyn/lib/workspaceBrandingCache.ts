import { resolveApiAssetUrl } from "../../../../shared/utils/resolveMediaUrl"

const CACHE_KEY = "lutron_workspace_branding"
const SESSION_FETCH_KEY = "lutron_workspace_branding_fetched"
export const WORKSPACE_BRANDING_UPDATED_EVENT = "lutron:workspace-branding-updated"

export interface WorkspaceBrandingCache {
  clientName?: string
  projectName?: string
  logoImage?: string
  faviconImage?: string
}

export function readWorkspaceBrandingCache(): WorkspaceBrandingCache | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return null
    return JSON.parse(raw) as WorkspaceBrandingCache
  } catch {
    return null
  }
}

export function writeWorkspaceBrandingCache(data: WorkspaceBrandingCache): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(data))
  } catch {
    // ignore quota / private browsing errors
  }
}

export function syncWorkspaceBrandingCache(input: {
  clientName?: string | null
  projectName?: string | null
  logoImage?: string | null
  faviconImage?: string | null
}): void {
  const cached = readWorkspaceBrandingCache() ?? {}
  writeWorkspaceBrandingCache({
    clientName: input.clientName?.trim() || cached.clientName,
    projectName: input.projectName?.trim() || cached.projectName,
    logoImage: input.logoImage ?? cached.logoImage,
    faviconImage: input.faviconImage ?? cached.faviconImage,
  })
  window.dispatchEvent(new Event(WORKSPACE_BRANDING_UPDATED_EVENT))
}

export function applyWorkspaceFavicon(path: string | null | undefined): void {
  const resolvedUrl = resolveApiAssetUrl(path)
  if (!resolvedUrl) return

  const favicon = document.querySelector<HTMLLinkElement>('link[rel~="icon"]')
  if (favicon) {
    favicon.href = resolvedUrl
    return
  }

  const link = document.createElement("link")
  link.rel = "icon"
  link.href = resolvedUrl
  document.head.append(link)
}

export function hasWorkspaceBrandingSessionCache(): boolean {
  try {
    return sessionStorage.getItem(SESSION_FETCH_KEY) === "1"
  } catch {
    return false
  }
}

export function markWorkspaceBrandingSessionCache(): void {
  try {
    sessionStorage.setItem(SESSION_FETCH_KEY, "1")
  } catch {
    // ignore quota / private browsing errors
  }
}

export function clearWorkspaceBrandingSessionCache(): void {
  try {
    sessionStorage.removeItem(SESSION_FETCH_KEY)
  } catch {
    // ignore
  }
}
