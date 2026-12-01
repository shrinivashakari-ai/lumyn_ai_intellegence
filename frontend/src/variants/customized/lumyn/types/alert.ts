export interface AlertItem {
  id: string
  title: string
  location: string
  timeAgo: string
}

export interface ActiveAlertApiItem {
  alert_id?: string
  processor_id?: number | null
  floor_id?: number | null
  severity?: "critical" | "high" | "medium" | "low" | null
  acknowledged?: boolean
  acknowledged_by?: number | null
  acknowledged_at?: string | null
  hidden_for_current_user?: boolean
  location: string | null
  area_id?: number | null
  alert_type: string
  device_name: string | null
  device_id?: string | null
  serial_no: string | null
  serial_number?: string | null
  model_number: string | null
  description: string
  time: string | null
  reported_at?: string | null
  reported_time: string | null
  solved_time: string | null
  last_updated_time: string | null
}

export interface ActiveAlertsResponse {
  status: string
  alerts?: ActiveAlertApiItem[]
  message?: string
}

export const ALERT_TYPE_OPTIONS = [
  "Lamp Failure",
  "Ballast Failure",
  "Device Not Responding",
  "Processor Not Responding",
  "Other Warnings",
] as const

export type AlertTypeOption = (typeof ALERT_TYPE_OPTIONS)[number]

export interface SystemAlertRow {
  id: string
  location: string | null
  locationPrimary: string
  locationSecondary: string
  alertType: string
  deviceName: string | null
  serialNo: string | null
  modelNumber: string | null
  description: string
  reportedAtRaw: string | null
  reportedAtDate: Date | null
  searchText: string
}

export type AlertSortField = "location" | "alertType" | "reportedAt"
export type AlertSortDirection = "asc" | "desc"

export interface AlertFocusState {
  areaName: string
  location: string | null
  alertType: string | null
  deviceName: string | null
  serialNo: string | null
  reportedTime: string | null
  time?: string | null
}
