import type { MonitoringOpsOverview } from "../../api/monitoring"

interface RuntimePanelProps {
  runtime: MonitoringOpsOverview["runtime"] | null
}

function statusClass(status: string | null | undefined): string {
  const value = (status ?? "").toLowerCase()
  if (["running", "healthy", "ok"].includes(value)) {
    return "app-monitoring__badge app-monitoring__badge--on"
  }
  if (["warning", "degraded", "unknown"].includes(value)) {
    return "app-monitoring__badge app-monitoring__badge--warning"
  }
  return "app-monitoring__badge app-monitoring__badge--off"
}

function displayStatus(status: string | null | undefined): string {
  return status || "Not reported"
}

export function RuntimePanel({ runtime }: RuntimePanelProps) {
  const health = runtime?.process_health
  const processes = [
    ["Backend API", health?.backend, runtime?.backend],
    ["Listener", health?.listener ?? runtime?.listener.status, runtime?.listener],
    ["Energy logger", health?.energy_logger ?? runtime?.snapshot.status, runtime?.snapshot],
    ["Load controller", health?.loadcontroller ?? runtime?.loadcontroller.status, runtime?.loadcontroller],
  ] as const

  return (
    <section className="app-monitoring__section">
      <div className="app-monitoring__section-header">
        <h3 className="app-monitoring__section-title">Runtime processes</h3>
        <p className="app-monitoring__section-subtitle">
          Backend-managed process state. Job execution and data freshness are reported separately below.
        </p>
      </div>

      {!runtime ? (
        <p className="settings-floor__status">Runtime process status is unavailable.</p>
      ) : (
        <>
          <div className="app-monitoring__ops-grid">
            {processes.map(([name, status, details]) => (
              <article key={name} className="app-monitoring__ops-card">
                <div className="app-monitoring__processor-card-head">
                  <h4 className="app-monitoring__processor-name">{name}</h4>
                  <span className={statusClass(status)}>{displayStatus(status)}</span>
                </div>
                <dl className="app-monitoring__ops-metrics">
                  <div><dt>PID</dt><dd>{details?.pid ?? "—"}</dd></div>
                  <div>
                    <dt>Uptime</dt>
                    <dd>{details?.uptime_s != null ? `${details.uptime_s}s` : "—"}</dd>
                  </div>
                </dl>
              </article>
            ))}
          </div>
          <p className="app-monitoring__metric-footnote">
            Telemetry service: {displayStatus(runtime.monitoring.status)}
            {runtime.monitoring.queue_length != null
              ? ` · Queue: ${runtime.monitoring.queue_length}`
              : ""}
          </p>
        </>
      )}
    </section>
  )
}
