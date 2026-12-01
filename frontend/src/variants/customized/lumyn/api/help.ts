import { getStoredToken } from "../lib/authSession"
import { authGet } from "./client"
import { apiFetch, getApiBaseUrl } from "./config"

export interface HelpFileRecord {
  id: number
  name: string
  file_path: string
  /** False when DB row exists but the file is missing on disk. */
  available?: boolean
}

interface HelpUploadApiResponse {
  status: string
  message: string
  data?: HelpFileRecord
}

export async function fetchHelpFiles(): Promise<HelpFileRecord[]> {
  return authGet<HelpFileRecord[]>("/help/list")
}

export async function downloadHelpFile(
  record: HelpFileRecord,
  downloadName?: string,
): Promise<void> {
  const token = getStoredToken()
  if (!token) {
    throw new Error("Not authenticated")
  }

  if (!record.file_path.startsWith("/help_files/")) {
    throw new Error("Invalid help file path returned by the server")
  }

  const apiBaseUrl = getApiBaseUrl().replace(/\/$/, "")
  const response = await apiFetch(`${apiBaseUrl}${record.file_path}`, {
    headers: { Authorization: `Bearer ${token}` },
  })

  if (!response.ok) {
    let detail = `Download failed (${response.status})`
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

  const blob = await response.blob()
  const disposition = response.headers.get("Content-Disposition") ?? ""
  const filenameMatch = disposition.match(/filename="?([^";]+)"?/)
  const pathFilename = record.file_path.split("/").pop()
  const filename = downloadName ?? filenameMatch?.[1] ?? pathFilename ?? "help-file.pdf"

  const objectUrl = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = objectUrl
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(objectUrl)
}

export async function uploadHelpFile(
  name: string,
  file: File,
): Promise<HelpUploadApiResponse> {
  const token = getStoredToken()
  if (!token) {
    throw new Error("Not authenticated")
  }

  const formData = new FormData()
  formData.append("name", name)
  formData.append("file", file)

  const response = await apiFetch(`${getApiBaseUrl()}/help/upload`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  })

  if (!response.ok) {
    let detail = `Upload failed (${response.status})`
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

  const data = (await response.json()) as HelpUploadApiResponse
  if (data.status === "failed") {
    throw new Error(data.message || "Upload failed")
  }

  return data
}

/** Map help section keys to uploaded files (trimmed exact name match). */
export function mapHelpFilesByName(records: HelpFileRecord[]): Map<string, HelpFileRecord> {
  const next = new Map<string, HelpFileRecord>()
  for (const record of records) {
    if (record.available === false) continue
    next.set(record.name.trim(), record)
  }
  return next
}
