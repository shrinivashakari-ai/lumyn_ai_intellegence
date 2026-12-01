import type {
  ActiveAlertApiItem,
  ActiveAlertsResponse,
  AlertItem,
  SystemAlertRow,
} from "../types/alert"
import {
  collectAlertApiSearchTerms,
  matchesSystemAlertRowSearch,
  normalizeApiLocation,
  toSearchableString,
} from "../lib/alertSearch"
import { fetchUserProfile } from "./auth"
import { authGet, authPost } from "./client"
import { getStoredToken } from "../lib/authSession"
import { apiFetch, getApiBaseUrl } from "./config"

export function formatAlertTitle(alertType: string): string {
  const normalized = alertType.trim().toLowerCase()
  if (normalized === "processor not responding") {
    return "Processor Not Responding"
  }
  if (normalized === "device not responding") {
    return "Device Not Responding"
  }

  return alertType
    .split(" ")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ")
}

/**
 * Prepends a leading "0" to serial numbers that are exactly 7 hex characters
 * (digits 0–9 or letters A–F), e.g. "A235040" → "0A235040".
 * All other values (null, "—", already 8 chars, etc.) are returned unchanged.
 */
export function formatAlertSerialNo(serialNo: string | null | undefined): string | null {
  if (serialNo == null) return null
  const trimmed = serialNo.trim()
  if (/^[0-9A-Fa-f]{7}$/.test(trimmed)) return `0${trimmed}`
  return serialNo
}

export function parseIstAlertTime(value: string | null | undefined): Date | null {
  if (!value) return null

  const match = value.match(/^(\d{2})-(\d{2})-(\d{4}) (\d{2})\.(\d{2})$/)
  if (!match) return null

  const [, day, month, year, hour, minute] = match
  const parsed = new Date(`${year}-${month}-${day}T${hour}:${minute}:00+05:30`)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function getAlertTimestamp(alert: ActiveAlertApiItem): Date | null {
  return (
    parseIstAlertTime(alert.reported_time) ??
    parseIstAlertTime(alert.last_updated_time) ??
    parseIstAlertTime(alert.time)
  )
}

export function formatAlertTimeAgo(value: string | null | undefined): string {
  const timestamp = parseIstAlertTime(value)
  if (!timestamp) return "—"

  const diffMs = Date.now() - timestamp.getTime()
  if (diffMs < 60_000) return "just now"

  const totalMinutes = Math.floor(diffMs / 60_000)
  if (totalMinutes < 60) return `${totalMinutes}m ago`

  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours < 24) {
    return minutes > 0 ? `${hours}h ${minutes}m ago` : `${hours}h ago`
  }

  const days = Math.floor(hours / 24)
  return days === 1 ? "1d ago" : `${days}d ago`
}

export function formatLastUpdatedLabel(updatedAt: Date | null): string {
  if (!updatedAt) return "—"
  const diffMs = Date.now() - updatedAt.getTime()
  if (diffMs < 5_000) return "just now"
  const seconds = Math.floor(diffMs / 1000)
  if (seconds < 60) return `${seconds}s ago`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ago`
}

export function formatAlertReportedAt(value: string | null | undefined): string {
  const timestamp = parseIstAlertTime(value)
  if (!timestamp) return "—"

  const month = String(timestamp.getMonth() + 1).padStart(2, "0")
  const day = String(timestamp.getDate()).padStart(2, "0")
  const year = timestamp.getFullYear()
  const hours24 = timestamp.getHours()
  const minutes = String(timestamp.getMinutes()).padStart(2, "0")
  const ampm = hours24 >= 12 ? "PM" : "AM"
  const hours12 = hours24 % 12 || 12

  return `${month}/${day}/${year} ${String(hours12).padStart(2, "0")}:${minutes} ${ampm}`
}

export { matchesSystemAlertRowSearch }

export function buildAlertSearchText(alert: ActiveAlertApiItem): string {
  return collectAlertApiSearchTerms(alert).join(" ")
}

export function parseAlertLocation(location: string | null): {
  primary: string
  secondary: string
} {
  if (!location?.trim()) {
    return { primary: "—", secondary: "" }
  }

  const parts = location.split("/").filter(Boolean)
  if (parts.length === 1) {
    return { primary: parts[0], secondary: "" }
  }

  return {
    primary: parts.slice(1).join("/"),
    secondary: parts[0],
  }
}

function buildAlertLocation(alert: ActiveAlertApiItem): string {
  const parts: string[] = []

  if (alert.location) {
    parts.push(alert.location.replace(/\//g, " - "))
  }

  if (alert.device_name) {
    parts.push(alert.device_name)
  }

  const serial =
    formatAlertSerialNo(toSearchableString(alert.serial_no) ?? toSearchableString(alert.serial_number)) ??
    alert.serial_no ??
    alert.serial_number
  if (serial) {
    parts.push(serial)
  } else if (alert.model_number) {
    parts.push(alert.model_number)
  }

  const description = alert.description?.trim()
  if (
    description &&
    description.toLowerCase() !== "not pingable" &&
    !parts.some((part) => part.toLowerCase() === description.toLowerCase())
  ) {
    parts.push(description)
  }

  return parts.join(" - ") || "—"
}

function buildAlertId(alert: ActiveAlertApiItem, index: number): string {
  if (alert.alert_id) return alert.alert_id
  return [
    alert.alert_type,
    alert.serial_no ?? alert.device_name ?? "alert",
    alert.reported_time ?? alert.time ?? "time",
    alert.location ?? alert.device_id ?? "loc",
    String(index),
  ]
    .join("-")
    .replace(/\s+/g, "_")
}

export function mapActiveAlertsResponse(response: ActiveAlertsResponse): AlertItem[] {
  const alerts = response.alerts ?? []
  if (response.status !== "success" || alerts.length === 0) {
    return []
  }

  return [...alerts]
    .sort((left, right) => {
      const leftTime = getAlertTimestamp(left)?.getTime() ?? 0
      const rightTime = getAlertTimestamp(right)?.getTime() ?? 0
      return rightTime - leftTime
    })
    .map((alert, index) => {
      const timestamp =
        alert.reported_time ?? alert.last_updated_time ?? alert.time

      return {
        id: buildAlertId(alert, index),
        title: formatAlertTitle(alert.alert_type),
        location: buildAlertLocation(alert),
        timeAgo: formatAlertTimeAgo(timestamp),
      }
    })
}

export function mapSystemAlertRows(response: ActiveAlertsResponse): SystemAlertRow[] {
  const alerts = response.alerts ?? []
  if (response.status !== "success") {
    return []
  }

  return alerts.map((alert, index) => {
    const location = normalizeApiLocation(alert.location)
    const { primary, secondary } = parseAlertLocation(location)
    const reportedAtRaw =
      alert.reported_time ?? alert.last_updated_time ?? alert.time

    return {
      id: buildAlertId(alert, index),
      location,
      locationPrimary: primary,
      locationSecondary: secondary,
      alertType: formatAlertTitle(alert.alert_type),
      deviceName:
        toSearchableString(alert.device_name) ?? toSearchableString(alert.device_id),
      serialNo:
        formatAlertSerialNo(toSearchableString(alert.serial_no) ?? toSearchableString(alert.serial_number)),
      modelNumber: toSearchableString(alert.model_number),
      description: alert.description?.trim() || "—",
      reportedAtRaw,
      reportedAtDate: getAlertTimestamp(alert),
      searchText: buildAlertSearchText(alert),
    }
  })
}

let inflightUnfilteredActiveAlerts: Promise<ActiveAlertsResponse> | null = null

function fetchUnfilteredActiveAlerts(): Promise<ActiveAlertsResponse> {
  if (inflightUnfilteredActiveAlerts) return inflightUnfilteredActiveAlerts

  inflightUnfilteredActiveAlerts = authGet<ActiveAlertsResponse>("/alert/active_alerts").finally(
    () => {
      inflightUnfilteredActiveAlerts = null
    },
  )

  return inflightUnfilteredActiveAlerts
}

export function fetchActiveAlertsResponse(): Promise<ActiveAlertsResponse> {
  return fetchUnfilteredActiveAlerts()
}

export async function fetchActiveAlerts(): Promise<AlertItem[]> {
  const response = await fetchUnfilteredActiveAlerts()
  return mapActiveAlertsResponse(response)
}

export async function fetchActiveAlertItems(): Promise<ActiveAlertApiItem[]> {
  const response = await fetchUnfilteredActiveAlerts()
  if (response.status !== "success") return []
  return response.alerts ?? []
}

export interface AlertActionCenterItem extends ActiveAlertApiItem {
  alert_id: string
  acknowledged: boolean
  hidden_for_current_user: boolean
  hidden_until?: string | null
}

export function fetchAlertActionCenter(): Promise<{ alerts: AlertActionCenterItem[] }> {
  return authGet<{ alerts: AlertActionCenterItem[] }>("/alert/action-center")
}

export function acknowledgeAlert(alertId: string): Promise<{ acknowledged: boolean }> {
  return authPost<{ acknowledged: boolean }>(`/alert/${encodeURIComponent(alertId)}/acknowledge`)
}

export function hideAlertPopup(alertId: string): Promise<{ hidden: boolean }> {
  return authPost<{ hidden: boolean }>(`/alert/${encodeURIComponent(alertId)}/hide`)
}

export function resolveAlert(alertId: string): Promise<{
  resolved: boolean
  confirmed_resolved: boolean
  solved_at: string | null
}> {
  return authPost<{
    resolved: boolean
    confirmed_resolved: boolean
    solved_at: string | null
  }>(`/alert/${encodeURIComponent(alertId)}/resolve`, {
    confirmed_resolved: true,
  })
}

export function fetchAlertTroubleshooting(alertId: string): Promise<{
  probable_causes: string[]
  safe_steps: string[]
  communication: { status: string; last_updated: string | null; description: string | null }
  suggested_action: string
  device_control_available: false
}> {
  return authGet<{
    probable_causes: string[]
    safe_steps: string[]
    communication: { status: string; last_updated: string | null; description: string | null }
    suggested_action: string
    device_control_available: false
  }>(`/alert/${encodeURIComponent(alertId)}/troubleshooting`)
}

export function createAlertComplaint(
  alertId: string,
  payload: {
    description: string
    priority: "critical" | "high" | "medium" | "low"
    confirmed: true
  },
): Promise<{ reference: string; status: string; email_delivery: "sent" }> {
  return authPost<{ reference: string; status: string; email_delivery: "sent" }>(
    `/alert/${encodeURIComponent(alertId)}/complaints`,
    payload,
  )
}

export function escalateAlert(alertId: string): Promise<{ escalated: boolean; delivery: string }> {
  return authPost<{ escalated: boolean; delivery: string }>(
    `/alert/${encodeURIComponent(alertId)}/escalate`,
  )
}

export function fetchAlertComplaint(reference: string): Promise<{
  reference: string
  status: string
  assigned_technician: string | null
}> {
  return authGet<{
    reference: string
    status: string
    assigned_technician: string | null
  }>(`/alert/complaints/${encodeURIComponent(reference)}`)
}

export async function fetchAlertTypes(): Promise<string[]> {
  const response = await authGet<{ status: string; alert_types?: string[] }>(
    "/alert/alerts_types",
  )
  if (response.status !== "success") return []
  return response.alert_types ?? []
}

export async function fetchSystemAlerts(): Promise<SystemAlertRow[]> {
  const response = await fetchUnfilteredActiveAlerts()
  return mapSystemAlertRows(response)
}

function buildAlertTypesSearchParams(types?: string[]): URLSearchParams {
  const searchParams = new URLSearchParams()
  if (types && types.length > 0) {
    types.forEach((type) => searchParams.append("types", type))
  }
  return searchParams
}

async function parseAlertExportError(response: Response): Promise<string> {
  let detail = `Export failed (${response.status})`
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
  return detail
}

export async function downloadActiveAlertsCsv(types?: string[]): Promise<void> {
  const token = getStoredToken()
  if (!token) {
    throw new Error("Not authenticated")
  }

  const query = buildAlertTypesSearchParams(types).toString()
  const response = await apiFetch(
    `${getApiBaseUrl()}/alert/active_alerts/download${query ? `?${query}` : ""}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  )

  if (!response.ok) {
    throw new Error(await parseAlertExportError(response))
  }

  const blob = await response.blob()
  const disposition = response.headers.get("Content-Disposition") ?? ""
  const filenameMatch = disposition.match(/filename="?([^";]+)"?/)
  const filename = filenameMatch?.[1] ?? "active_alerts.csv"

  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

export async function emailActiveAlertsCsv(types?: string[]): Promise<void> {
  const profile = await fetchUserProfile()
  const toEmail = profile.email?.trim()
  if (!toEmail) {
    throw new Error("No email address found for your account")
  }

  const params: Record<string, string | string[]> = { to_email: toEmail }
  if (types && types.length > 0) {
    params.types = types
  }

  const response = await authPost<{ status?: string; message?: string }>(
    "/alert/active_alerts/send_by_email",
    undefined,
    params,
  )

  if (response?.status === "error") {
    throw new Error(response.message || "Email sending failed")
  }
}
