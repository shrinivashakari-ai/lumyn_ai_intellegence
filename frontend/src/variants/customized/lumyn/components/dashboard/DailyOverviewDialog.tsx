import { Activity, AlertTriangle, CheckCircle2, Clock3, X } from "lucide-react"
import { createPortal } from "react-dom"
import type { ReactNode } from "react"
import type { AlertItem } from "../../types/alert"
import type { DailyOverviewKind } from "../../lib/dailyOverview"

interface DailyOverviewDialogProps {
  kind: DailyOverviewKind
  now: Date
  isLoading: boolean
  systemHealth: "healthy" | "attention" | "unavailable"
  demandKw: number | null
  occupiedCount: number | null
  utilizationPercent: number | null
  alerts: AlertItem[]
  alertsUnavailable: boolean
  onClose: () => void
}

function formatValue(value: number | null, suffix = ""): string {
  return value == null || !Number.isFinite(value)
    ? "Unavailable"
    : `${Math.round(value * 10) / 10}${suffix}`
}

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(date)
}

export function DailyOverviewDialog({
  kind,
  now,
  isLoading,
  systemHealth,
  demandKw,
  occupiedCount,
  utilizationPercent,
  alerts,
  alertsUnavailable,
  onClose,
}: DailyOverviewDialogProps) {
  const isMorning = kind === "morning"
  const healthLabel =
    systemHealth === "healthy"
      ? "Monitoring service is running"
      : systemHealth === "attention"
        ? "Monitoring service needs attention"
        : "Monitoring health unavailable"

  return createPortal(
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      role="presentation"
      onClick={onClose}
    >
      <section
        className="dashboard-card w-full max-w-2xl overflow-hidden rounded-2xl border border-white/15 bg-white p-6 shadow-2xl sm:p-8"
        role="dialog"
        aria-modal="true"
        aria-labelledby="daily-overview-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-slate-500">{formatDate(now)}</p>
            <h2 id="daily-overview-title" className="mt-1 text-2xl font-semibold text-slate-900">
              {isMorning ? "Good morning" : "Good night"}
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              {isMorning
                ? "Here’s your building outlook to start the day."
                : "Here’s the building wrap-up for today."}
            </p>
          </div>
          <button
            type="button"
            className="rounded-full p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
            onClick={onClose}
            aria-label="Close daily overview"
          >
            <X size={20} />
          </button>
        </div>

        {isMorning ? (
          <div className="mt-6 grid gap-3 sm:grid-cols-3">
            <SummaryMetric
              icon={<Activity size={18} />}
              label="System health"
              value={healthLabel}
              tone={systemHealth}
            />
            <SummaryMetric
              icon={<Clock3 size={18} />}
              label="Tentative occupancy"
              value={
                isLoading
                  ? "Loading…"
                  : occupiedCount == null
                    ? "Unavailable"
                    : `${occupiedCount} areas${utilizationPercent == null ? "" : ` · ${formatValue(utilizationPercent, "%")}`}`
              }
            />
            <SummaryMetric
              icon={<Activity size={18} />}
              label="Expected power demand"
              value={isLoading ? "Loading…" : formatValue(demandKw, " kW")}
              detail="Latest live reading; indicative, not a forecast."
            />
          </div>
        ) : (
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <SummaryMetric
              icon={<Activity size={18} />}
              label="Actual occupancy"
              value={
                isLoading
                  ? "Loading…"
                  : occupiedCount == null
                    ? "Unavailable"
                    : `${occupiedCount} occupied areas`
              }
              detail="Current occupancy snapshot."
            />
            <SummaryMetric
              icon={<Activity size={18} />}
              label="Building utilization"
              value={isLoading ? "Loading…" : formatValue(utilizationPercent, "%")}
            />
          </div>
        )}

        {!isMorning ? (
          <div className="mt-6">
            <h3 className="text-sm font-semibold text-slate-900">Alerts reported today</h3>
            <p className="mt-1 text-xs text-slate-500">
              Current active alerts first reported today; resolved alerts are not included.
            </p>
            {isLoading ? (
              <p className="mt-3 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
                Loading alerts…
              </p>
            ) : alertsUnavailable ? (
              <p className="mt-3 rounded-xl bg-amber-50 p-4 text-sm text-amber-800">
                Alerts could not be loaded. Please check the Alerts dashboard.
              </p>
            ) : alerts.length > 0 ? (
              <ul className="mt-3 max-h-48 divide-y divide-slate-200 overflow-y-auto rounded-xl border border-slate-200">
                {alerts.map((alert) => (
                  <li key={alert.id} className="flex items-start gap-3 p-3">
                    <AlertTriangle className="mt-0.5 shrink-0 text-amber-600" size={17} />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900">{alert.title}</p>
                      <p className="mt-0.5 truncate text-xs text-slate-600">{alert.location}</p>
                    </div>
                    <span className="ml-auto shrink-0 text-xs text-slate-500">{alert.timeAgo}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
                No current active alerts were first reported today.
              </p>
            )}
          </div>
        ) : null}

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-slate-700"
            onClick={onClose}
          >
            <CheckCircle2 size={17} />
            {isMorning ? "Start the day" : "End the day"}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  )
}

function SummaryMetric({
  icon,
  label,
  value,
  detail,
  tone,
}: {
  icon: ReactNode
  label: string
  value: string
  detail?: string
  tone?: "healthy" | "attention" | "unavailable"
}) {
  const valueColor =
    tone === "healthy"
      ? "text-emerald-700"
      : tone === "attention"
        ? "text-amber-700"
        : "text-slate-800"

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
      <div className="flex items-center gap-2 text-slate-500">
        {icon}
        <span className="text-xs font-medium uppercase tracking-wide">{label}</span>
      </div>
      <p className={`mt-3 text-lg font-semibold ${valueColor}`}>{value}</p>
      {detail ? <p className="mt-1 text-xs leading-relaxed text-slate-500">{detail}</p> : null}
    </div>
  )
}
