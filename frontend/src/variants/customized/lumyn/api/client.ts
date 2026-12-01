import { clearAuthSession, getStoredToken } from "../lib/authSession"
import { apiFetch, getApiBaseUrl } from "./config"

type QueryParamValue = string | number | (string | number)[]

const inflightGets = new Map<string, Promise<unknown>>()

export interface AuthRequestOptions {
  signal?: AbortSignal
}

export function readHttpErrorDetail(body: unknown, fallback: string): string {
  if (!body || typeof body !== "object") return fallback
  const errorBody = body as { detail?: unknown; message?: unknown }
  if (typeof errorBody.message === "string" && errorBody.message.trim()) {
    return errorBody.message
  }
  const detail = errorBody.detail
  if (typeof detail === "string" && detail.trim()) return detail
  if (Array.isArray(detail) && detail[0] && typeof detail[0] === "object") {
    const first = detail[0] as { msg?: unknown; message?: unknown }
    if (typeof first.msg === "string" && first.msg.trim()) return first.msg
    if (typeof first.message === "string" && first.message.trim()) return first.message
  }
  if (detail && typeof detail === "object") {
    const nested = detail as { message?: unknown; error?: unknown }
    if (typeof nested.message === "string" && nested.message.trim()) {
      return nested.message
    }
    if (typeof nested.error === "string" && nested.error.trim()) {
      return nested.error
    }
  }
  return fallback
}

async function throwResponseError(response: Response): Promise<never> {
  if (response.status === 401) {
    clearAuthSession()
    if (typeof window !== "undefined" && window.location.pathname !== "/login") {
      window.location.assign("/login")
    }
    throw new Error("Your session has expired. Please sign in again.")
  }

  let detail = `Request failed (${response.status})`
  try {
    detail = readHttpErrorDetail(await response.json(), detail)
  } catch {
    // ignore non-JSON error bodies
  }
  throw new Error(detail)
}

export async function authGet<T>(
  path: string,
  params?: Record<string, QueryParamValue>,
  options: AuthRequestOptions = {},
): Promise<T> {
  const token = getStoredToken()
  if (!token) {
    throw new Error("Not authenticated")
  }

  let query = ""
  if (params) {
    const searchParams = new URLSearchParams()
    for (const [key, value] of Object.entries(params)) {
      if (Array.isArray(value)) {
        value.forEach((item) => searchParams.append(key, String(item)))
      } else {
        searchParams.append(key, String(value))
      }
    }
    query = `?${searchParams.toString()}`
  }

  const key = `${token}:${path}${query}`
  if (!options.signal) {
    const existing = inflightGets.get(key)
    if (existing) return existing as Promise<T>
  }

  const request = (async () => {
    const response = await apiFetch(`${getApiBaseUrl()}${path}${query}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: options.signal,
    })

    if (!response.ok) {
      await throwResponseError(response)
    }

    return response.json() as Promise<T>
  })()

  if (options.signal) return request

  const dedupedRequest = request.finally(() => {
    inflightGets.delete(key)
  })
  inflightGets.set(key, dedupedRequest)
  return dedupedRequest
}

export async function authPost<T>(
  path: string,
  body?: unknown,
  params?: Record<string, QueryParamValue>,
  options: AuthRequestOptions = {},
): Promise<T> {
  const token = getStoredToken()
  if (!token) {
    throw new Error("Not authenticated")
  }

  let query = ""
  if (params) {
    const searchParams = new URLSearchParams()
    for (const [key, value] of Object.entries(params)) {
      if (Array.isArray(value)) {
        value.forEach((item) => searchParams.append(key, String(item)))
      } else {
        searchParams.append(key, String(value))
      }
    }
    query = `?${searchParams.toString()}`
  }

  const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
  let payload: string | undefined
  if (body !== undefined) {
    headers["Content-Type"] = "application/json"
    payload = JSON.stringify(body)
  }

  const response = await apiFetch(`${getApiBaseUrl()}${path}${query}`, {
    method: "POST",
    headers,
    body: payload,
    signal: options.signal,
  })

  if (!response.ok) {
    await throwResponseError(response)
  }

  const text = await response.text()
  if (!text) return undefined as T
  return JSON.parse(text) as T
}

export async function authPatch<T>(
  path: string,
  body?: unknown,
  params?: Record<string, QueryParamValue>,
): Promise<T> {
  const token = getStoredToken()
  if (!token) {
    throw new Error("Not authenticated")
  }

  let query = ""
  if (params) {
    const searchParams = new URLSearchParams()
    for (const [key, value] of Object.entries(params)) {
      if (Array.isArray(value)) {
        value.forEach((item) => searchParams.append(key, String(item)))
      } else {
        searchParams.append(key, String(value))
      }
    }
    query = `?${searchParams.toString()}`
  }

  const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
  let payload: string | undefined
  if (body !== undefined) {
    headers["Content-Type"] = "application/json"
    payload = JSON.stringify(body)
  }

  const response = await apiFetch(`${getApiBaseUrl()}${path}${query}`, {
    method: "PATCH",
    headers,
    body: payload,
  })

  if (!response.ok) {
    await throwResponseError(response)
  }

  const text = await response.text()
  if (!text) return undefined as T
  return JSON.parse(text) as T
}

export async function authPut<T>(path: string, body?: unknown): Promise<T> {
  const token = getStoredToken()
  if (!token) {
    throw new Error("Not authenticated")
  }

  const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
  let payload: string | undefined
  if (body !== undefined) {
    headers["Content-Type"] = "application/json"
    payload = JSON.stringify(body)
  }

  const response = await apiFetch(`${getApiBaseUrl()}${path}`, {
    method: "PUT",
    headers,
    body: payload,
  })

  if (!response.ok) {
    await throwResponseError(response)
  }

  const text = await response.text()
  if (!text) return undefined as T
  return JSON.parse(text) as T
}

export async function authDelete(path: string): Promise<void> {
  const token = getStoredToken()
  if (!token) {
    throw new Error("Not authenticated")
  }

  const response = await apiFetch(`${getApiBaseUrl()}${path}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  })

  if (!response.ok) {
    await throwResponseError(response)
  }
}
