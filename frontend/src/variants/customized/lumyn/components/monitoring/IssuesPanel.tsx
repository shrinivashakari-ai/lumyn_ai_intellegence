import { useEffect, useMemo, useRef, useState } from "react"
import { ChevronDown } from "lucide-react"
import type { MonitoringIssue, MonitoringIssueSeverity, MonitoringIssueStatus } from "../../api/monitoring"

interface IssuesPanelProps {
  issues: MonitoringIssue[]
  isLoading: boolean
  error: string | null
  statusFilter: MonitoringIssueStatus
  severityFilter: MonitoringIssueSeverity | ""
  onStatusFilterChange: (value: MonitoringIssueStatus) => void
  onSeverityFilterChange: (value: MonitoringIssueSeverity | "") => void
}

const STATUS_TABS: MonitoringIssueStatus[] = ["open", "acknowledged", "resolved"]
const SEVERITY_OPTIONS: Array<MonitoringIssueSeverity | ""> = ["", "critical", "warning", "info"]

function severityClass(severity: string): string {
  const lower = severity.toLowerCase()
  if (lower === "critical") return "app-monitoring__badge app-monitoring__badge--critical"
  if (lower === "warning") return "app-monitoring__badge app-monitoring__badge--warning"
  return "app-monitoring__badge app-monitoring__badge--info"
}

function statusClass(status: string): string {
  const lower = status.toLowerCase()
  if (lower === "open") return "app-monitoring__badge app-monitoring__badge--off"
  if (lower === "acknowledged") return "app-monitoring__badge app-monitoring__badge--warning"
  return "app-monitoring__badge app-monitoring__badge--muted"
}

function formatWhen(value: string | null | undefined): string {
  if (!value) return "—"
  return new Date(value).toLocaleString()
}

function errorTypeFromIssue(issue: MonitoringIssue): string {
  const key = (issue.rule_key ?? "").toLowerCase()
  if (key.includes("leap") || key.includes("handshake")) return "Processor Connection"
  if (key.includes("ping")) return "Processor Ping"
  if (key.includes("memory")) return "Host Resource"
  if (key.includes("stream")) return "LEAP Stream"
  if (key.includes("component")) return "Component Status"
  return issue.component?.startsWith("processor:") ? "Processor" : "Application"
}

export function IssuesPanel({
  issues,
  isLoading,
  error,
  statusFilter,
  severityFilter,
  onStatusFilterChange,
  onSeverityFilterChange,
}: IssuesPanelProps) {
  const [severityMenuOpen, setSeverityMenuOpen] = useState(false)
  const severityMenuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!severityMenuOpen) return undefined

    function handlePointerDown(event: MouseEvent) {
      if (severityMenuRef.current && !severityMenuRef.current.contains(event.target as Node)) {
        setSeverityMenuOpen(false)
      }
    }

    document.addEventListener("mousedown", handlePointerDown)
    return () => document.removeEventListener("mousedown", handlePointerDown)
  }, [severityMenuOpen])

  const counts = useMemo(() => {
    const next = { open: 0, acknowledged: 0, resolved: 0 }
    for (const issue of issues) {
      const status = String(issue.status).toLowerCase()
      if (status === "open") next.open += 1
      else if (status === "acknowledged") next.acknowledged += 1
      else if (status === "resolved") next.resolved += 1
    }
    return next
  }, [issues])

  const visibleIssues = useMemo(() => {
    return issues.filter((issue) => {
      if (String(issue.status).toLowerCase() !== statusFilter) return false
      if (severityFilter && String(issue.severity).toLowerCase() !== severityFilter) return false
      return true
    })
  }, [issues, severityFilter, statusFilter])

  return (
    <section className="app-monitoring__section">
      <div className="app-monitoring__section-header">
        <h3 className="app-monitoring__section-title">Application Issues</h3>
        <p className="app-monitoring__section-subtitle">
          LMS platform alerts (open, acknowledged, resolved). Not Lutron device alerts.
        </p>
      </div>

      <div className="app-monitoring__filters">
        <div className="app-monitoring__issue-tabs" role="tablist" aria-label="Issue status">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={statusFilter === tab}
              className={`app-monitoring__issue-tab${
                statusFilter === tab ? " app-monitoring__issue-tab--active" : ""
              }`}
              onClick={() => onStatusFilterChange(tab)}
            >
              {tab.toUpperCase()} ({counts[tab]})
            </button>
          ))}
        </div>
        <div className="app-monitoring__filter">
          <span className="app-monitoring__filter-label">Severity</span>
          <div ref={severityMenuRef} className="app-monitoring__select-wrap">
            <button
              type="button"
              className="app-monitoring__select-trigger"
              data-open={severityMenuOpen}
              aria-haspopup="listbox"
              aria-expanded={severityMenuOpen}
              onClick={() => setSeverityMenuOpen((prev) => !prev)}
            >
              <span className="app-monitoring__select-trigger-value">
                {severityFilter ? severityFilter : "All"}
              </span>
              <ChevronDown size={14} className="app-monitoring__select-chevron" />
            </button>
            {severityMenuOpen ? (
              <div className="app-monitoring__select-menu" role="listbox" aria-label="Severity">
                {SEVERITY_OPTIONS.map((option) => {
                  const isSelected = severityFilter === option
                  return (
                    <button
                      key={option || "all"}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className="app-monitoring__select-option"
                      data-selected={isSelected}
                      onClick={() => {
                        onSeverityFilterChange(option)
                        setSeverityMenuOpen(false)
                      }}
                    >
                      {option ? option : "All"}
                    </button>
                  )
                })}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {error ? <p className="settings-about__error" role="alert">{error}</p> : null}
      {isLoading ? (
        <p className="settings-floor__status">Loading issues...</p>
      ) : error && issues.length === 0 ? (
        <p className="settings-floor__status">Application issues are unavailable.</p>
      ) : visibleIssues.length === 0 ? (
        <p className="settings-floor__status">
          {statusFilter === "open"
            ? "No open issues."
            : statusFilter === "acknowledged"
              ? "No acknowledged issues."
              : "No resolved issues."}
        </p>
      ) : (
        <div className="app-monitoring__issue-list">
          {visibleIssues.map((issue) => (
            <article key={issue.id} className="app-monitoring__issue-card">
              <div className="app-monitoring__issue-card-head">
                <span className={statusClass(String(issue.status))}>{issue.status}</span>
                <span className={severityClass(String(issue.severity))}>{issue.severity}</span>
              </div>
              <h4 className="app-monitoring__issue-title">{issue.title}</h4>
              <dl className="app-monitoring__issue-meta">
                <div>
                  <dt>Detected</dt>
                  <dd>{formatWhen(issue.opened_at)}</dd>
                </div>
                <div>
                  <dt>What happened</dt>
                  <dd>{issue.message ?? issue.title}</dd>
                </div>
                <div>
                  <dt>Why / details</dt>
                  <dd>{issue.error_detail ?? issue.message ?? "—"}</dd>
                </div>
                <div>
                  <dt>Source</dt>
                  <dd>
                    {issue.component?.startsWith("processor:") ? "PROCESSOR" : "APPLICATION"}
                  </dd>
                </div>
                <div>
                  <dt>Where</dt>
                  <dd>{issue.component ?? "—"}</dd>
                </div>
                <div>
                  <dt>Error type</dt>
                  <dd>{errorTypeFromIssue(issue)}</dd>
                </div>
                <div>
                  <dt>Error message</dt>
                  <dd>{issue.message ?? "—"}</dd>
                </div>
                {issue.resolved_at ? (
                  <div>
                    <dt>Resolved</dt>
                    <dd>{formatWhen(issue.resolved_at)}</dd>
                  </div>
                ) : null}
                {issue.recovery_hint ? (
                  <div>
                    <dt>Recovery hint</dt>
                    <dd>{issue.recovery_hint}</dd>
                  </div>
                ) : null}
              </dl>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}
