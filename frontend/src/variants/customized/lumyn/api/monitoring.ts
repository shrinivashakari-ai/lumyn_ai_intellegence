import { authGet, authPatch } from "./client"

export type MonitoringIssueStatus = "open" | "acknowledged" | "resolved"
export type MonitoringIssueSeverity = "critical" | "warning" | "info"

export interface MonitoringStatus {
  enabled: boolean
  writable: boolean
  environment_enabled: boolean
  service_running: boolean
}

export interface ProcessorConnectivityRow {
  processor_id: number
  status: string
  observer_component_id: string | null
  last_ok_at: string | null
  last_error_at: string | null
  updated_at: string | null
  detail: Record<string, unknown>
  leap: {
    max_connections: number
    active_estimated: number
    pressure_ratio: number
    saturated: boolean
    last_connect_reason: string | null
  }
}

export interface MonitoringIssue {
  id: number
  title: string
  severity: MonitoringIssueSeverity | string
  status: MonitoringIssueStatus | string
  component: string | null
  message: string | null
  error_detail: string | null
  recovery_hint: string | null
  rule_key?: string | null
  opened_at: string | null
  updated_at: string | null
  resolved_at?: string | null
  acknowledged_at?: string | null
}

interface MonitoringIssueApiItem {
  id: number
  title: string
  severity: string
  status: string
  message?: string | null
  source?: { type?: string | null } | null
  component?: { code?: string | null; name?: string | null } | null
  processor?: { id?: number | null } | null
  error?: { type?: string | null; message?: string | null } | null
  timestamps?: {
    detected_at?: string | null
    resolved_at?: string | null
  } | null
  rule?: { code?: string | null } | null
}

export interface MonitoringProcess {
  name: string
  status: "RUNNING" | "STOPPED" | string
  pid: number | null
  ram_mb: number | null
  ram_percent: number | null
}

export interface MonitoringResources {
  available: boolean
  reason: string | null
  host_total_ram_mb?: number | null
  processes?: MonitoringProcess[]
  recorded_at?: string | null
}

export interface MonitoringOpsProcessor {
  processor_id: number
  health: string | null
  bootstrap_complete: boolean | null
  db_zones: number | null
  czs: number | null
  missing: number | null
  orphans: number | null
  zone_event_age_s: number | null
  area_event_age_s: number | null
  packet_age_s: number | null
}

export interface MonitoringOpsOverview {
  generated_at: string | null
  snapshot: {
    running: boolean
    last_successful_snapshot: string | null
    last_snapshot_ok: boolean | null
    last_snapshot_rows: number | null
    last_snapshot_duration_ms: number | null
    next_expected_snapshot: string | null
    missed_snapshots: number
    success_rate_pct: number | null
    delayed: boolean
  }
  bootstrap: {
    expected_zones: number | null
    mapped_zones: number | null
    missing_zones: number | null
    orphans: number | null
    completeness_pct: number | null
    complete: boolean
    error: string | null
  }
  processors: {
    processors: MonitoringOpsProcessor[]
    stale_count: number
    warning_count: number
    healthy_count: number
  }
  gapfill: {
    running: boolean
    status: string
    last_checkpoint: string | null
    last_gapfill_at: string | null
    rows_repaired: number | null
    duration_ms: number | null
    backlog_hours: number | null
    last_ok: boolean | null
    error: string | null
  }
  runtime: {
    process_health: {
      status: string | null
      backend: string | null
      listener: string | null
      energy_logger: string | null
      loadcontroller: string | null
    }
    listener: { status?: string | null; pid?: number | null; uptime_s?: number | null }
    snapshot: { status?: string | null; job_running?: boolean; pid?: number | null; uptime_s?: number | null }
    gapfill: { status?: string | null; job_running?: boolean; pid?: number | null; uptime_s?: number | null }
    loadcontroller: { status?: string | null; pid?: number | null; uptime_s?: number | null }
    monitoring: { status: string | null; uptime_s: number | null; queue_length: number | null }
    backend: { status: string | null; pid: number | null; uptime_s: number | null }
  }
  database: {
    connection_count: number | null
    active_logger_transaction: boolean
    active_gapfill_transaction: boolean
    snapshot_transaction_age_s: number | null
    gapfill_transaction_age_s: number | null
    longest_transaction_age_s: number | null
    blocked_queries: number | null
    error?: string | null
  }
}

export class MonitoringApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export async function parseMonitoringError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: string }
    if (typeof body.detail === "string") return body.detail
  } catch {
    // ignore
  }
  return `Request failed (${response.status})`
}

export async function fetchMonitoringStatus(): Promise<MonitoringStatus> {
  const response = await authGet<{
    enabled: boolean
    writable: boolean
    environment_enabled: boolean
    service?: { running?: boolean }
  }>("/monitoring/status")
  return {
    enabled: Boolean(response.enabled),
    writable: Boolean(response.writable),
    environment_enabled: Boolean(response.environment_enabled),
    service_running: Boolean(response.service?.running),
  }
}

export async function patchMonitoringStatus(enabled: boolean): Promise<MonitoringStatus> {
  const response = await authPatch<{
    enabled: boolean
    writable: boolean
    environment_enabled: boolean
    service?: { running?: boolean }
  }>(
    "/monitoring/status",
    { enabled },
  )
  return {
    enabled: Boolean(response.enabled),
    writable: Boolean(response.writable),
    environment_enabled: Boolean(response.environment_enabled),
    service_running: Boolean(response.service?.running),
  }
}

export async function fetchProcessorConnectivity(): Promise<ProcessorConnectivityRow[]> {
  const response = await authGet<{ processors?: ProcessorConnectivityRow[] }>(
    "/monitoring/processors/connectivity",
  )
  return response.processors ?? []
}

export async function fetchMonitoringIssues(options?: {
  status?: MonitoringIssueStatus
  severity?: MonitoringIssueSeverity
  limit?: number
  offset?: number
}): Promise<MonitoringIssue[]> {
  const params: Record<string, string | number> = {
    limit: options?.limit ?? 100,
    offset: options?.offset ?? 0,
  }
  if (options?.status) params.status = options.status
  if (options?.severity) params.severity = options.severity

  const response = await authGet<{ items?: MonitoringIssueApiItem[] }>("/monitoring/issues", params)
  return (response.items ?? []).map((issue) => {
    const processorId = issue.processor?.id
    const componentName =
      issue.component?.name ??
      issue.component?.code ??
      (processorId != null ? `processor:${processorId}` : null)

    return {
      id: issue.id,
      title: issue.title,
      severity: issue.severity,
      status: issue.status,
      component: componentName,
      message: issue.message ?? issue.error?.message ?? null,
      error_detail: issue.error?.message ?? issue.error?.type ?? null,
      recovery_hint: null,
      rule_key: issue.rule?.code ?? undefined,
      opened_at: issue.timestamps?.detected_at ?? null,
      updated_at: issue.timestamps?.detected_at ?? null,
      resolved_at: issue.timestamps?.resolved_at ?? null,
    }
  })
}

export async function fetchMonitoringResources(): Promise<MonitoringResources> {
  const response = await authGet<{
    available?: boolean
    reason?: string | null
    host?: { total_ram_mb?: number | null } | null
    processes?: MonitoringProcess[]
  }>("/monitoring/resources")
  return {
    available: Boolean(response.available),
    reason: response.reason ?? null,
    host_total_ram_mb: response.host?.total_ram_mb ?? null,
    processes: response.processes ?? [],
    recorded_at: null,
  }
}

export async function fetchMonitoringOpsOverview(): Promise<MonitoringOpsOverview> {
  return authGet<MonitoringOpsOverview>("/monitoring/internal")
}

export function isMonitoringDisabledError(error: unknown): boolean {
  return error instanceof MonitoringApiError && error.status === 503
}

export function isMonitoringUnauthorizedError(error: unknown): boolean {
  return (
    error instanceof MonitoringApiError &&
    (error.status === 401 || error.status === 403)
  )
}
