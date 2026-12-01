import { authGet, authPatch, authPost } from "./client"

export type PpmRecurrence = "once" | "quarterly"
export type MaintenanceStatus = "planned" | "overdue" | "completed" | "cancelled"

export interface PpmMaintenanceSchedule {
  id: number
  series_id: string
  occurrence_number: number
  site_name: string
  site_details: string | null
  service_provider: string
  service_provider_contact_name: string | null
  service_provider_contact_email: string
  scheduled_date: string
  maintenance_type: string
  site_timezone: string
  recurrence: PpmRecurrence
  status: MaintenanceStatus
  confirmation_status: "pending" | "confirmed"
  confirmed_at: string | null
  last_completed_at: string | null
}

export interface PpmReminder {
  id: number
  schedule: PpmMaintenanceSchedule
  reminder_date: string
  generated_at: string
  dismissed_at: string | null
  is_today: boolean
}

export interface PpmScheduleInput {
  site_name: string
  site_details?: string
  service_provider: string
  service_provider_contact_name?: string
  service_provider_contact_email: string
  scheduled_date: string
  maintenance_type: string
  site_timezone: string
  recurrence: PpmRecurrence
}

export const listPpmSchedules = () =>
  authGet<{ schedules: PpmMaintenanceSchedule[] }>("/maintenance/schedules")

export const createPpmSchedule = (payload: PpmScheduleInput) =>
  authPost<PpmMaintenanceSchedule>("/maintenance/schedules", payload)

export const updatePpmSchedule = (
  scheduleId: number,
  payload: Partial<Pick<PpmMaintenanceSchedule, "scheduled_date">>,
) => authPatch<PpmMaintenanceSchedule>(`/maintenance/schedules/${scheduleId}`, payload)

export const cancelPpmSchedule = (scheduleId: number) =>
  authPost<{ schedule_id: number; status: string }>(`/maintenance/schedules/${scheduleId}/cancel`)

export const completePpmSchedule = (scheduleId: number) =>
  authPost<{
    schedule: PpmMaintenanceSchedule
    next_schedule: PpmMaintenanceSchedule | null
  }>(`/maintenance/schedules/${scheduleId}/complete`)

export const setPpmConfirmation = (scheduleId: number, confirmed: boolean) =>
  authPost<{ confirmation_status: string }>(
    `/maintenance/schedules/${scheduleId}/confirmation`,
    { confirmed },
  )

export const listPpmReminders = () =>
  authGet<{ reminders: PpmReminder[] }>("/maintenance/reminders")

export const hidePpmReminder = (reminderId: number) =>
  authPost<{ reminder_id: number; hidden: boolean }>(
    `/maintenance/reminders/${reminderId}/hide`,
  )

export const getPpmEmailDraft = (scheduleId: number) =>
  authGet<{
    to: string
    subject: string
    body: string
    schedule_id: number
    delivery_enabled: boolean
  }>(`/maintenance/schedules/${scheduleId}/email-draft`)

export const sendPpmEmail = (scheduleId: number) =>
  authPost<{ status: string; recipient: string; duplicate_prevented?: boolean }>(
    `/maintenance/schedules/${scheduleId}/send-email`,
  )

export const getPpmNotificationHistory = () =>
  authGet<{
    deliveries: Array<{
      schedule_id: number
      site_name: string
      recipient: string
      status: string
      attempted_at: string
      error_detail: string | null
      confirmation_status: string
    }>
  }>("/maintenance/notification-history")
