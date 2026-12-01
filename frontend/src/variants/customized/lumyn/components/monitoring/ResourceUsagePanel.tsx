import type { MonitoringResources } from "../../api/monitoring"

interface ResourceUsagePanelProps {
  resources: MonitoringResources | null
  isLoading: boolean
  error: string | null
}

export function ResourceUsagePanel({ resources, isLoading, error }: ResourceUsagePanelProps) {
  const processes = resources?.processes ?? []
  const hostTotalRam = resources?.host_total_ram_mb

  function processLabel(name: string): string {
    if (name === "api") return "API"
    if (name === "energy_logger") return "Energy Logger"
    if (name === "loadcontroller_listener") return "Load Controller"
    if (name === "listener") return "Listener"
    return name
  }

  return (
    <section className="app-monitoring__section">
      <div className="app-monitoring__section-header">
        <h3 className="app-monitoring__section-title">Resource Usage</h3>
      </div>

      {error ? <p className="settings-about__error" role="alert">{error}</p> : null}
      {isLoading && !resources ? (
        <p className="settings-floor__status">Loading resource metrics...</p>
      ) : error && !resources ? (
        <p className="settings-floor__status">Resource metrics are unavailable.</p>
      ) : !resources?.available ? (
        <p className="settings-floor__status">
          {resources?.reason ?? "Resource metrics are unavailable."}
        </p>
      ) : (
        <div className="app-monitoring__process-table-wrap">
          <table className="app-monitoring__process-table">
            <thead>
              <tr>
                <th className="app-monitoring__th-process">Process</th>
                <th className="app-monitoring__th-status">Status</th>
                <th className="app-monitoring__th-pid">PID</th>
                <th className="app-monitoring__th-ram">RAM</th>
                <th className="app-monitoring__th-ram-pct">RAM %</th>
              </tr>
            </thead>
            <tbody>
              {processes.map((proc) => {
                const isRunning = (proc.status ?? "").toUpperCase() === "RUNNING"
                return (
                  <tr key={proc.name}>
                    <td className="app-monitoring__td-process">{processLabel(proc.name)}</td>
                    <td className="app-monitoring__td-status">
                      <span
                        className={`app-monitoring__process-status${
                          isRunning
                            ? " app-monitoring__process-status--running"
                            : " app-monitoring__process-status--stopped"
                        }`}
                      >
                        {proc.status ?? (isRunning ? "RUNNING" : "STOPPED")}
                      </span>
                    </td>
                    <td className="app-monitoring__td-pid">{proc.pid ?? "—"}</td>
                    <td className="app-monitoring__td-ram">
                      {proc.ram_mb != null ? `${proc.ram_mb} MB` : "—"}
                    </td>
                    <td className="app-monitoring__td-ram-pct">
                      {proc.ram_percent != null ? `${proc.ram_percent}%` : "—"}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          <div className="app-monitoring__host-ram">
            Host total RAM: {hostTotalRam != null ? `${hostTotalRam.toFixed(1)} MB` : "—"}
          </div>
        </div>
      )}

      {resources?.recorded_at ? (
        <p className="app-monitoring__metric-footnote">
          Last snapshot: {new Date(resources.recorded_at).toLocaleString()}
        </p>
      ) : null}
    </section>
  )
}
