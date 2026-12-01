import type { MonitoringOpsOverview } from "../../api/monitoring"

interface LiveStateOpsPanelProps {
  overview: MonitoringOpsOverview | null
  isLoading: boolean
  error: string | null
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "—"
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function formatAge(value: number | null | undefined): string {
  if (value == null) return "No event recorded"
  if (value < 60) return `${value.toFixed(1)}s`
  return `${Math.floor(value / 60)}m ${Math.round(value % 60)}s`
}

function statusClass(status: string): string {
  const value = status.toLowerCase()
  if (["healthy", "success", "complete", "ok"].includes(value)) {
    return "app-monitoring__badge app-monitoring__badge--on"
  }
  if (value === "idle") return "app-monitoring__badge app-monitoring__badge--muted"
  if (["warning", "running", "delayed"].includes(value)) {
    return "app-monitoring__badge app-monitoring__badge--warning"
  }
  return "app-monitoring__badge app-monitoring__badge--off"
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return <div><dt>{label}</dt><dd>{value}</dd></div>
}

export function LiveStateOpsPanel({ overview, isLoading, error }: LiveStateOpsPanelProps) {
  if (!overview && isLoading) {
    return (
      <section className="app-monitoring__section">
        <h3 className="app-monitoring__section-title">Live State operations</h3>
        <p className="settings-floor__status">Loading operational diagnostics...</p>
      </section>
    )
  }

  return (
    <section className="app-monitoring__section">
      <div className="app-monitoring__section-header">
        <h3 className="app-monitoring__section-title">Live State operations</h3>
        <p className="app-monitoring__section-subtitle">
          Snapshot and gap-fill job results, processor event freshness, bootstrap completeness, and database activity.
        </p>
      </div>
      {error ? <p className="settings-about__error" role="alert">{error}</p> : null}
      {!overview ? (
        <p className="settings-floor__status">Operational diagnostics are unavailable.</p>
      ) : (
        <>
          <div className="app-monitoring__ops-grid">
            <article className="app-monitoring__ops-card">
              <div className="app-monitoring__processor-card-head">
                <h4 className="app-monitoring__processor-name">Snapshot job</h4>
                <span className={statusClass(
                  overview.snapshot.running
                    ? "running"
                    : overview.snapshot.last_snapshot_ok === true
                      ? "success"
                      : overview.snapshot.last_snapshot_ok === false
                        ? "failed"
                        : "unknown",
                )}>
                  {overview.snapshot.running
                    ? "Running"
                    : overview.snapshot.last_snapshot_ok == null
                      ? "No result reported"
                      : overview.snapshot.last_snapshot_ok ? "Last run succeeded" : "Last run failed"}
                </span>
              </div>
              <dl className="app-monitoring__ops-metrics">
                <Metric label="Last successful snapshot" value={formatDate(overview.snapshot.last_successful_snapshot)} />
                <Metric label="Last run rows" value={overview.snapshot.last_snapshot_rows ?? "—"} />
                <Metric label="Last duration" value={overview.snapshot.last_snapshot_duration_ms != null ? `${overview.snapshot.last_snapshot_duration_ms}ms` : "—"} />
                <Metric label="Missed snapshots" value={overview.snapshot.missed_snapshots} />
                <Metric label="Success rate" value={overview.snapshot.success_rate_pct != null ? `${overview.snapshot.success_rate_pct}%` : "—"} />
                <Metric label="Next expected" value={formatDate(overview.snapshot.next_expected_snapshot)} />
              </dl>
              {overview.snapshot.delayed ? <p className="app-monitoring__ops-alert">Snapshot is delayed.</p> : null}
            </article>

            <article className="app-monitoring__ops-card">
              <div className="app-monitoring__processor-card-head">
                <h4 className="app-monitoring__processor-name">Bootstrap</h4>
                <span className={statusClass(overview.bootstrap.complete ? "complete" : "incomplete")}>
                  {overview.bootstrap.complete ? "Complete" : "Incomplete"}
                </span>
              </div>
              <dl className="app-monitoring__ops-metrics">
                <Metric label="Mapped / expected zones" value={`${overview.bootstrap.mapped_zones ?? "—"} / ${overview.bootstrap.expected_zones ?? "—"}`} />
                <Metric label="Completeness" value={overview.bootstrap.completeness_pct != null ? `${overview.bootstrap.completeness_pct}%` : "—"} />
                <Metric label="Missing zones" value={overview.bootstrap.missing_zones ?? "—"} />
                <Metric label="Orphan rows" value={overview.bootstrap.orphans ?? "—"} />
              </dl>
              {overview.bootstrap.error ? <p className="app-monitoring__ops-alert">{overview.bootstrap.error}</p> : null}
            </article>

            <article className="app-monitoring__ops-card">
              <div className="app-monitoring__processor-card-head">
                <h4 className="app-monitoring__processor-name">Gap-fill job</h4>
                <span className={statusClass(
                  overview.gapfill.running
                    ? "running"
                    : overview.gapfill.last_ok === true
                      ? "success"
                      : overview.gapfill.last_ok === false
                        ? "failed"
                        : overview.gapfill.status,
                )}>
                  {overview.gapfill.running
                    ? "Running"
                    : overview.gapfill.last_ok == null
                      ? "No result reported"
                      : overview.gapfill.last_ok ? "Last run succeeded" : "Last run failed"}
                </span>
              </div>
              <dl className="app-monitoring__ops-metrics">
                <Metric label="Last gap-fill" value={formatDate(overview.gapfill.last_gapfill_at)} />
                <Metric label="Last checkpoint" value={formatDate(overview.gapfill.last_checkpoint)} />
                <Metric label="Rows repaired" value={overview.gapfill.rows_repaired ?? "—"} />
                <Metric label="Backlog" value={overview.gapfill.backlog_hours != null ? `${overview.gapfill.backlog_hours}h` : "—"} />
                <Metric label="Duration" value={overview.gapfill.duration_ms != null ? `${overview.gapfill.duration_ms}ms` : "—"} />
              </dl>
              {overview.gapfill.error ? <p className="app-monitoring__ops-alert">{overview.gapfill.error}</p> : null}
            </article>

            <article className="app-monitoring__ops-card">
              <h4 className="app-monitoring__processor-name">Database diagnostics</h4>
              <dl className="app-monitoring__ops-metrics">
                <Metric label="Connections" value={overview.database.connection_count ?? "—"} />
                <Metric label="Blocked queries" value={overview.database.blocked_queries ?? "—"} />
                <Metric label="Longest transaction" value={overview.database.longest_transaction_age_s != null ? `${overview.database.longest_transaction_age_s}s` : "—"} />
                <Metric label="Snapshot transaction" value={overview.database.active_logger_transaction ? `Active · ${formatAge(overview.database.snapshot_transaction_age_s)}` : "Inactive"} />
                <Metric label="Gap-fill transaction" value={overview.database.active_gapfill_transaction ? `Active · ${formatAge(overview.database.gapfill_transaction_age_s)}` : "Inactive"} />
              </dl>
              {overview.database.error ? <p className="app-monitoring__ops-alert">{overview.database.error}</p> : null}
            </article>
          </div>

          <div className="app-monitoring__section-header app-monitoring__ops-subheader">
            <h4 className="app-monitoring__section-title">Processor event freshness</h4>
            <p className="app-monitoring__section-subtitle">
              Event age comes from Live State; connectivity state is shown in the separate processor panel.
            </p>
          </div>
          {overview.processors.processors.length === 0 ? (
            <p className="settings-floor__status">No processor event-age data reported.</p>
          ) : (
            <div className="app-monitoring__table-wrap">
              <table className="app-monitoring__table">
                <thead>
                  <tr>
                    <th>Processor</th><th>Health</th><th>Zone event age</th><th>Area event age</th><th>Listener packet age</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.processors.processors.map((processor) => (
                    <tr key={processor.processor_id}>
                      <td>#{processor.processor_id}</td>
                      <td><span className={statusClass(processor.health ?? "unknown")}>{processor.health ?? "Not reported"}</span></td>
                      <td>{formatAge(processor.zone_event_age_s)}</td>
                      <td>{formatAge(processor.area_event_age_s)}</td>
                      <td>{formatAge(processor.packet_age_s)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="app-monitoring__metric-footnote">
            Overview generated: {formatDate(overview.generated_at)}
          </p>
        </>
      )}
    </section>
  )
}
