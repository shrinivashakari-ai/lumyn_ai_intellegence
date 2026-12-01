import type { ProcessorConnectivityRow } from "../../api/monitoring"

interface ProcessorTableProps {
  rows: ProcessorConnectivityRow[]
  isLoading: boolean
  error: string | null
}

function isUp(row: ProcessorConnectivityRow): boolean {
  return ["up", "connected", "ok"].includes(row.status.toLowerCase())
}

function statusLabel(row: ProcessorConnectivityRow): string {
  return row.status || "unknown"
}

export function ProcessorTable({ rows, isLoading, error }: ProcessorTableProps) {
  return (
    <section className="app-monitoring__section">
      <div className="app-monitoring__section-header">
        <h3 className="app-monitoring__section-title">Processors</h3>
        <p className="app-monitoring__section-subtitle">
          Reported processor connectivity and LEAP connection pressure.
        </p>
      </div>

      {error ? <p className="settings-about__error" role="alert">{error}</p> : null}
      {isLoading ? (
        <p className="settings-floor__status">Loading connectivity...</p>
      ) : error && rows.length === 0 ? (
        <p className="settings-floor__status">Processor connectivity is unavailable.</p>
      ) : rows.length === 0 ? (
        <p className="settings-floor__status">No processors configured.</p>
      ) : (
        <div className="app-monitoring__processor-grid">
          {rows.map((row) => {
            const up = isUp(row)
            return (
              <article key={row.processor_id} className="app-monitoring__processor-card">
                <div className="app-monitoring__processor-card-head">
                  <h4 className="app-monitoring__processor-name">
                    Processor #{row.processor_id}
                  </h4>
                  <span
                    className={`app-monitoring__badge${
                      up ? " app-monitoring__badge--on" : " app-monitoring__badge--off"
                    }`}
                  >
                    {statusLabel(row)}
                  </span>
                </div>
                <dl className="app-monitoring__processor-meta">
                  <div>
                    <dt>Status</dt>
                    <dd>{row.status || "—"}</dd>
                  </div>
                  <div>
                    <dt>LEAP clients</dt>
                    <dd>
                      {row.leap.active_estimated} / {row.leap.max_connections}
                      {row.leap.saturated ? " (saturated)" : ""}
                    </dd>
                  </div>
                  <div>
                    <dt>Last update</dt>
                    <dd>{row.updated_at ? new Date(row.updated_at).toLocaleString() : "—"}</dd>
                  </div>
                  <div>
                    <dt>Last OK</dt>
                    <dd>
                      {row.last_ok_at ? new Date(row.last_ok_at).toLocaleString() : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>Last error</dt>
                    <dd>
                      {row.last_error_at ? new Date(row.last_error_at).toLocaleString() : "—"}
                    </dd>
                  </div>
                </dl>
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
