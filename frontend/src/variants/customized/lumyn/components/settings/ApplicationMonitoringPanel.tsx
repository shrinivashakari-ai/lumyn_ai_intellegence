import { RefreshCw } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import {
  fetchMonitoringIssues,
  fetchMonitoringOpsOverview,
  fetchMonitoringResources,
  fetchMonitoringStatus,
  fetchProcessorConnectivity,
  patchMonitoringStatus,
  type MonitoringIssue,
  type MonitoringIssueSeverity,
  type MonitoringIssueStatus,
  type MonitoringOpsOverview,
  type MonitoringResources,
  type MonitoringStatus,
  type ProcessorConnectivityRow,
} from "../../api/monitoring"
import { usePermissions } from "../../contexts/AuthProfileContext"
import { isSuperadmin } from "../../lib/permissions"
import { IssuesPanel } from "../monitoring/IssuesPanel"
import { LiveStateOpsPanel } from "../monitoring/LiveStateOpsPanel"
import { ProcessorTable } from "../monitoring/ProcessorTable"
import { ResourceUsagePanel } from "../monitoring/ResourceUsagePanel"
import { RuntimePanel } from "../monitoring/RuntimePanel"

const REFRESH_MS = 30_000

type MonitoringSection = "status" | "processors" | "issues" | "resources" | "operations"
type MonitoringSectionErrors = Partial<Record<MonitoringSection, string>>

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

function formatRequestError(error: unknown, fallback: string): string {
  const message = getErrorMessage(error, fallback)
  if (
    /\b(401|403)\b/.test(message) ||
    /unauthori[sz]ed|permission|forbidden|admin access required/i.test(message)
  ) {
    return `Authorization error: ${message}`
  }
  return message
}

export function ApplicationMonitoringPanel() {
  const { role } = usePermissions()
  const [status, setStatus] = useState<MonitoringStatus | null>(null)
  const [processors, setProcessors] = useState<ProcessorConnectivityRow[]>([])
  const [issues, setIssues] = useState<MonitoringIssue[]>([])
  const [resources, setResources] = useState<MonitoringResources | null>(null)
  const [operations, setOperations] = useState<MonitoringOpsOverview | null>(null)
  const [sectionErrors, setSectionErrors] = useState<MonitoringSectionErrors>({})
  const [statusFilter, setStatusFilter] = useState<MonitoringIssueStatus>("open")
  const [severityFilter, setSeverityFilter] = useState<MonitoringIssueSeverity | "">("")
  const [autoRefresh, setAutoRefresh] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [isToggling, setIsToggling] = useState(false)
  const [toggleError, setToggleError] = useState<string | null>(null)

  const loadAll = useCallback(
    async (showSpinner: boolean) => {
      if (showSpinner) setIsLoading(true)
      else setIsRefreshing(true)
      const [statusResult, connectivityResult, issuesResult, resourcesResult, operationsResult] =
        await Promise.allSettled([
          fetchMonitoringStatus(),
          fetchProcessorConnectivity(),
          fetchMonitoringIssues({
            limit: 100,
            offset: 0,
            severity: severityFilter || undefined,
          }),
          fetchMonitoringResources(),
          fetchMonitoringOpsOverview(),
        ])

      const nextErrors: MonitoringSectionErrors = {}
      if (statusResult.status === "fulfilled") {
        setStatus(statusResult.value)
      } else {
        nextErrors.status = formatRequestError(statusResult.reason, "Failed to load monitoring status")
      }
      if (connectivityResult.status === "fulfilled") {
        setProcessors(connectivityResult.value)
      } else {
        nextErrors.processors = formatRequestError(connectivityResult.reason, "Failed to load processor connectivity")
      }
      if (issuesResult.status === "fulfilled") {
        setIssues(issuesResult.value)
      } else {
        nextErrors.issues = formatRequestError(issuesResult.reason, "Failed to load application issues")
      }
      if (resourcesResult.status === "fulfilled") {
        setResources(resourcesResult.value)
      } else {
        nextErrors.resources = formatRequestError(resourcesResult.reason, "Failed to load resource metrics")
      }
      if (operationsResult.status === "fulfilled") {
        setOperations(operationsResult.value)
      } else {
        nextErrors.operations = formatRequestError(operationsResult.reason, "Failed to load Live State diagnostics")
      }
      setSectionErrors(nextErrors)
      setIsLoading(false)
      setIsRefreshing(false)
    },
    [severityFilter],
  )

  useEffect(() => {
    if (!isSuperadmin(role)) return
    // eslint-disable-next-line
    void loadAll(true)
  }, [loadAll, role])

  useEffect(() => {
    if (!isSuperadmin(role) || !autoRefresh) return
    const timer = window.setInterval(() => {
      void loadAll(false)
    }, REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [autoRefresh, loadAll, role])

  const handleToggle = async () => {
    if (!status || !status.writable) return
    setIsToggling(true)
    setToggleError(null)
    try {
      const next = await patchMonitoringStatus(!status.enabled)
      setStatus(next)
      await loadAll(false)
    } catch (error) {
      setToggleError(formatRequestError(error, "Failed to update monitoring status"))
    } finally {
      setIsToggling(false)
    }
  }

  if (!isSuperadmin(role)) {
    return null
  }

  const monitoringOn = status?.enabled

  return (
    <section className="app-monitoring settings-alerts">
      <div className="settings-alerts__header app-monitoring__header">
        <div>
          <h2 className="settings-about__title">Application Monitoring</h2>
          <p className="settings-about__description">
            LMS process and platform health — telemetry collection, runtime processes, Live State jobs,
            processor events, and host resources. Not Lutron device alerts.
          </p>
        </div>
        <div className="app-monitoring__header-actions">
          <label className="app-monitoring__auto-refresh">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(event) => setAutoRefresh(event.target.checked)}
            />
            <span>Auto refresh (30s)</span>
          </label>
          <button
            type="button"
            className="app-monitoring__refresh-btn"
            onClick={() => void loadAll(false)}
            disabled={isRefreshing}
            aria-label="Refresh monitoring data"
          >
            <RefreshCw size={16} className={isRefreshing ? "app-monitoring__refresh-spin" : undefined} />
            Refresh
          </button>
        </div>
      </div>

      {status?.enabled === false ? (
        <p className="app-monitoring__banner" role="status">
          Telemetry monitoring is disabled. Monitoring data endpoints may return errors; Live State
          operational diagnostics are loaded separately.
        </p>
      ) : null}

      <section className="app-monitoring__status-card">
        <div className="app-monitoring__status-card-head">
          <h3 className="app-monitoring__section-title">Monitoring status</h3>
          <span
            className={`app-monitoring__badge${
              monitoringOn === true
                ? " app-monitoring__badge--on"
                : monitoringOn === false
                  ? " app-monitoring__badge--off"
                  : " app-monitoring__badge--muted"
            }`}
          >
            {monitoringOn == null ? "UNKNOWN" : monitoringOn ? "ON" : "OFF"}
          </span>
        </div>
        {sectionErrors.status ? (
          <p className="settings-about__error" role="alert">{sectionErrors.status}</p>
        ) : null}
        <label className="settings-alerts__toggle app-monitoring__toggle">
          <span className="settings-alerts__label">Enable monitoring</span>
          <input
            type="checkbox"
            className="settings-alerts__toggle-input"
            checked={Boolean(status?.enabled)}
            disabled={!status || isToggling || !status.writable || isLoading}
            onChange={() => void handleToggle()}
          />
          <span className="settings-alerts__toggle-track" />
        </label>
        <p className="app-monitoring__status-hint">
          Controls backend telemetry collection only. Separate from Auto refresh, process state, and logger job results.
        </p>
        {status && !status.writable ? (
          <p className="app-monitoring__env-note">
            {status.environment_enabled
              ? "Monitoring settings are currently unavailable."
              : "Controlled by environment variable MONITORING_ENABLED=false."}
          </p>
        ) : null}
        {toggleError ? <p className="settings-about__error" role="alert">{toggleError}</p> : null}
      </section>

      <div className="app-monitoring__sections">
        <RuntimePanel runtime={operations?.runtime ?? null} />
        <LiveStateOpsPanel
          overview={operations}
          isLoading={isLoading && !operations}
          error={sectionErrors.operations ?? null}
        />
        <ProcessorTable
          rows={processors}
          isLoading={isLoading && processors.length === 0}
          error={sectionErrors.processors ?? null}
        />
        <IssuesPanel
          issues={issues}
          isLoading={isLoading && issues.length === 0}
          error={sectionErrors.issues ?? null}
          statusFilter={statusFilter}
          severityFilter={severityFilter}
          onStatusFilterChange={setStatusFilter}
          onSeverityFilterChange={setSeverityFilter}
        />
        <ResourceUsagePanel
          resources={resources}
          isLoading={isLoading && !resources}
          error={sectionErrors.resources ?? null}
        />
      </div>
    </section>
  )
}
