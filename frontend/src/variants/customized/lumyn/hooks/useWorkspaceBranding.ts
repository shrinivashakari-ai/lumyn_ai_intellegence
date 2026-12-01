import { useEffect, useState } from "react"
import {
  fetchClientWorkspaceContent,
  fetchProjectWorkspaceContent,
} from "../api/workspaceContent"
import { getStoredToken } from "../lib/authSession"
import {
  resolveWorkspaceBranding,
  resolveWorkspaceBrandingFromCache,
} from "../lib/workspaceBranding"
import {
  applyWorkspaceFavicon,
  hasWorkspaceBrandingSessionCache,
  markWorkspaceBrandingSessionCache,
  readWorkspaceBrandingCache,
  syncWorkspaceBrandingCache,
  WORKSPACE_BRANDING_UPDATED_EVENT,
} from "../lib/workspaceBrandingCache"

type WorkspaceBrandingPayload = {
  clientName?: string | null
  projectName?: string | null
  logoImage?: string | null
  faviconImage?: string | null
}

const BRANDING_CACHE_MS = 30 * 60 * 1000

let inflightBrandingRequest: Promise<WorkspaceBrandingPayload> | null = null
let cachedBrandingPayload: WorkspaceBrandingPayload | null = null
let cachedBrandingUntil = 0

function payloadFromPersistedCache(): WorkspaceBrandingPayload | null {
  const persisted = readWorkspaceBrandingCache()
  if (!persisted) return null
  if (
    !persisted.clientName &&
    !persisted.projectName &&
    !persisted.logoImage &&
    !persisted.faviconImage
  ) return null
  return {
    clientName: persisted.clientName,
    projectName: persisted.projectName,
    logoImage: persisted.logoImage,
    faviconImage: persisted.faviconImage,
  }
}

function loadWorkspaceBrandingPayload(): Promise<WorkspaceBrandingPayload> {
  if (cachedBrandingPayload && Date.now() < cachedBrandingUntil) {
    return Promise.resolve(cachedBrandingPayload)
  }

  const persisted = payloadFromPersistedCache()
  if (persisted && hasWorkspaceBrandingSessionCache()) {
    cachedBrandingPayload = persisted
    cachedBrandingUntil = Date.now() + BRANDING_CACHE_MS
    return Promise.resolve(persisted)
  }

  if (inflightBrandingRequest) return inflightBrandingRequest

  inflightBrandingRequest = Promise.allSettled([
    fetchClientWorkspaceContent(),
    fetchProjectWorkspaceContent(),
  ])
    .then(([clientResult, projectResult]) => {
      const client = clientResult.status === "fulfilled" ? clientResult.value : null
      const project = projectResult.status === "fulfilled" ? projectResult.value : null
      const payload = {
        clientName: client?.name,
        projectName: project?.name,
        logoImage: client?.logo_image,
        faviconImage: client?.favicon_image,
      }
      cachedBrandingPayload = payload
      cachedBrandingUntil = Date.now() + BRANDING_CACHE_MS
      markWorkspaceBrandingSessionCache()
      return payload
    })
    .finally(() => {
      inflightBrandingRequest = null
    })

  return inflightBrandingRequest
}

export function useWorkspaceBranding() {
  const [branding, setBranding] = useState(resolveWorkspaceBrandingFromCache)
  const [logoFailed, setLogoFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    const handleBrandingUpdated = () => {
      const payload = payloadFromPersistedCache()
      if (!payload) return
      cachedBrandingPayload = payload
      cachedBrandingUntil = Date.now() + BRANDING_CACHE_MS
      applyWorkspaceFavicon(payload.faviconImage)
      setBranding(resolveWorkspaceBranding(payload))
      setLogoFailed(false)
    }

    window.addEventListener(WORKSPACE_BRANDING_UPDATED_EVENT, handleBrandingUpdated)

    async function loadBranding() {
      if (!getStoredToken()) return

      const payload = await loadWorkspaceBrandingPayload()
      if (cancelled) return

      syncWorkspaceBrandingCache(payload)
      applyWorkspaceFavicon(payload.faviconImage)
      setBranding(resolveWorkspaceBranding(payload))
      setLogoFailed(false)
    }

    void loadBranding()

    return () => {
      cancelled = true
      window.removeEventListener(WORKSPACE_BRANDING_UPDATED_EVENT, handleBrandingUpdated)
    }
  }, [])

  return {
    label: branding.label,
    clientName: branding.clientName,
    logoUrl: branding.logoUrl,
    logoAlt: branding.logoAlt,
    logoInitials: branding.logoInitials,
    logoFailed,
    setLogoFailed,
  }
}
