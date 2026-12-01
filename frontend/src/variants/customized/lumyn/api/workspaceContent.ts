import { getStoredToken } from "../lib/authSession"
import { clearCached, getCached, setCached } from "../lib/apiCache"
import { authGet } from "./client"
import { apiFetch, getApiBaseUrl } from "./config"

const LUMYN_CACHE_KEY = "workspace:lumyn"
const LUTRON_CACHE_KEY = "workspace:lutron"
const CLIENT_CACHE_KEY = "workspace:client"
const PROJECT_CACHE_KEY = "workspace:project"
const WORKSPACE_CACHE_TTL_MS = 30 * 60 * 1000

type CachedWorkspaceValue<T> = { data: T }

const workspaceInflight = new Map<string, Promise<unknown>>()

function readWorkspaceCache<T>(key: string): T | undefined {
  const cached = getCached<CachedWorkspaceValue<T>>(key)
  return cached ? cached.data : undefined
}

function writeWorkspaceCache<T>(key: string, data: T): void {
  setCached(key, { data } satisfies CachedWorkspaceValue<T>, WORKSPACE_CACHE_TTL_MS)
}

function fetchWorkspaceCached<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const cached = readWorkspaceCache<T>(key)
  if (cached !== undefined) return Promise.resolve(cached)

  const inflight = workspaceInflight.get(key)
  if (inflight) return inflight as Promise<T>

  const request = loader()
    .then((data) => {
      writeWorkspaceCache(key, data)
      return data
    })
    .finally(() => {
      workspaceInflight.delete(key)
    })

  workspaceInflight.set(key, request)
  return request
}

export interface ClientWorkspaceApiResponse {
  name?: string
  description?: string
  background_image?: string
  logo_image?: string
  favicon_image?: string
}

export interface LumynWorkspaceApiResponse {
  description?: string
  background_image?: string
}

export interface LutronWorkspaceApiResponse {
  description?: string
  background_image?: string
}

export interface ProjectWorkspaceApiResponse {
  name?: string
  description?: string
  address?: string
  location_link?: string
  overall_area_size?: string | number
  installed_solutions?: Array<{ solution?: string }> | string[]
}

async function authFormRequest<T>(path: string, formData: FormData): Promise<T> {
  const token = getStoredToken()
  if (!token) {
    throw new Error("Not authenticated")
  }

  const response = await apiFetch(`${getApiBaseUrl()}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  })

  if (!response.ok) {
    let detail = `Request failed (${response.status})`
    try {
      const body = (await response.json()) as { detail?: string | { msg?: string }[] }
      if (typeof body.detail === "string") {
        detail = body.detail
      } else if (Array.isArray(body.detail) && body.detail[0]?.msg) {
        detail = body.detail[0].msg
      }
    } catch {
      // ignore non-JSON error bodies
    }
    throw new Error(detail)
  }

  const text = await response.text()
  if (!text) return undefined as T
  return JSON.parse(text) as T
}

function normaliseOptionalText(value: string): string | null {
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

function toFileLabel(path?: string): string {
  if (!path) return ""
  const segments = path.split("/")
  return segments[segments.length - 1] ?? ""
}

export async function fetchLumynWorkspaceContent(): Promise<LumynWorkspaceApiResponse | null> {
  return fetchWorkspaceCached(LUMYN_CACHE_KEY, async () => {
    try {
      const data = await authGet<LumynWorkspaceApiResponse>("/home/lumyn")
      // Backend returns {} when no content saved yet — treat as null
      if (!data || Object.keys(data).length === 0) return null
      return data
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message.includes("(404)") || error.message.toLowerCase().includes("not found"))
      ) {
        return null
      }
      throw error
    }
  })
}

export async function fetchLutronWorkspaceContent(): Promise<LutronWorkspaceApiResponse | null> {
  return fetchWorkspaceCached(LUTRON_CACHE_KEY, async () => {
    try {
      const data = await authGet<LutronWorkspaceApiResponse>("/home/lutron")
      if (!data || Object.keys(data).length === 0) return null
      return data
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message.includes("(404)") || error.message.toLowerCase().includes("not found"))
      ) {
        return null
      }
      throw error
    }
  })
}

export async function fetchClientWorkspaceContent(): Promise<ClientWorkspaceApiResponse | null> {
  return fetchWorkspaceCached(CLIENT_CACHE_KEY, async () => {
    try {
      const data = await authGet<ClientWorkspaceApiResponse>("/home/client")
      if (!data || Object.keys(data).length === 0) return null
      return data
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message.includes("(404)") || error.message.toLowerCase().includes("not found"))
      ) {
        return null
      }
      throw error
    }
  })
}

export async function fetchProjectWorkspaceContent(): Promise<ProjectWorkspaceApiResponse | null> {
  return fetchWorkspaceCached(PROJECT_CACHE_KEY, async () => {
    try {
      const data = await authGet<ProjectWorkspaceApiResponse>("/home/project")
      if (!data || Object.keys(data).length === 0) return null
      return data
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message.includes("(404)") || error.message.toLowerCase().includes("not found"))
      ) {
        return null
      }
      throw error
    }
  })
}

export async function saveLumynWorkspaceContent(input: {
  description: string
  backgroundImageFile?: File | null
}): Promise<LumynWorkspaceApiResponse> {
  const formData = new FormData()
  formData.append("description", input.description.trim())
  formData.append("description_supplied", "true")
  if (input.backgroundImageFile) {
    formData.append("background_image", input.backgroundImageFile)
  }
  const result = await authFormRequest<LumynWorkspaceApiResponse>("/home/lumyn", formData)
  const previous = readWorkspaceCache<LumynWorkspaceApiResponse>(LUMYN_CACHE_KEY)
  const merged = { ...(previous ?? {}), ...(result ?? {}) }
  writeWorkspaceCache(LUMYN_CACHE_KEY, merged)
  return merged
}

export async function saveLutronWorkspaceContent(input: {
  description: string
  backgroundImageFile?: File | null
}): Promise<LutronWorkspaceApiResponse> {
  const formData = new FormData()
  const description = normaliseOptionalText(input.description)
  if (description) {
    formData.append("description", description)
  }
  if (input.backgroundImageFile) {
    formData.append("background_image", input.backgroundImageFile)
  }
  const result = await authFormRequest<LutronWorkspaceApiResponse>("/home/lutron", formData)
  const previous = readWorkspaceCache<LutronWorkspaceApiResponse>(LUTRON_CACHE_KEY)
  const merged = { ...(previous ?? {}), ...(result ?? {}) }
  writeWorkspaceCache(LUTRON_CACHE_KEY, merged)
  return merged
}

export async function saveClientWorkspaceContent(input: {
  name: string
  description: string
  backgroundImageFile?: File | null
  companyLogoFile?: File | null
  faviconLogoFile?: File | null
}): Promise<ClientWorkspaceApiResponse> {
  const formData = new FormData()
  const name = normaliseOptionalText(input.name)
  const description = normaliseOptionalText(input.description)

  if (name) {
    formData.append("name", name)
  }
  if (description) {
    formData.append("description", description)
  }
  if (input.backgroundImageFile) {
    formData.append("background_image", input.backgroundImageFile)
  }
  if (input.companyLogoFile) {
    formData.append("logo_image", input.companyLogoFile)
  }
  if (input.faviconLogoFile) {
    formData.append("favicon_image", input.faviconLogoFile)
  }

  const result = await authFormRequest<ClientWorkspaceApiResponse>("/home/client", formData)
  if (result) writeWorkspaceCache(CLIENT_CACHE_KEY, result)
  else clearCached(CLIENT_CACHE_KEY)
  return result
}

export async function saveProjectWorkspaceContent(input: {
  name: string
  description: string
  address: string
  locationLink: string
  overallAreaSize: string
  installedSolutions: string[]
}): Promise<ProjectWorkspaceApiResponse> {
  const formData = new FormData()
  const name = normaliseOptionalText(input.name)
  const description = normaliseOptionalText(input.description)
  const address = normaliseOptionalText(input.address)
  const locationLink = normaliseOptionalText(input.locationLink)
  const overallAreaSize = normaliseOptionalText(input.overallAreaSize)

  if (name) {
    formData.append("name", name)
  }
  if (description) {
    formData.append("description", description)
  }
  if (address) {
    formData.append("address", address)
  }
  if (locationLink) {
    formData.append("location_link", locationLink)
  }
  if (overallAreaSize) {
    formData.append("overall_area_size", overallAreaSize)
  }
  if (input.installedSolutions.length > 0) {
    formData.append("installed_solutions", input.installedSolutions.join(", "))
  }

  const result = await authFormRequest<ProjectWorkspaceApiResponse>("/home/project", formData)
  if (result) writeWorkspaceCache(PROJECT_CACHE_KEY, result)
  else clearCached(PROJECT_CACHE_KEY)
  return result
}

export function extractInstalledSolutions(
  value?: Array<{ solution?: string }> | string[],
): string[] {
  if (!value) return []
  return value
    .map((item) => {
      if (typeof item === "string") return item.trim()
      return item.solution?.trim() ?? ""
    })
    .filter(Boolean)
}

export function getUploadedFileLabel(path?: string): string {
  return toFileLabel(path)
}

export function getWorkspaceAssetUrl(path?: string): string | null {
  if (!path) return null
  if (path.startsWith("http")) return path
  const baseUrl = getApiBaseUrl().replace(/\/$/, "")
  const normalisedPath = path.startsWith("/") ? path : `/${path}`
  return `${baseUrl}${normalisedPath}`
}
