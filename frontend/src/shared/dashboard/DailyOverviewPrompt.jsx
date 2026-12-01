import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Activity, CheckCircle2, Clock3, X } from 'lucide-react'
import {
  getDailyOverviewKind,
  getDailyOverviewStorageKey,
} from './dailyOverviewUtils'

function getTokenUserId() {
  const token = localStorage.getItem('lutron') || localStorage.getItem('access_token')
  const payload = token?.split('.')[1]
  if (!payload) return 'default'

  try {
    const normalizedPayload = payload.replace(/-/g, '+').replace(/_/g, '/')
    const decoded = JSON.parse(atob(normalizedPayload))
    return String(decoded.sub ?? decoded.user_id ?? decoded.id ?? 'default')
  } catch {
    return 'default'
  }
}

function getUnseenPrompt() {
  const now = new Date()
  const kind = getDailyOverviewKind(now)
  if (!kind) return null

  const key = getDailyOverviewStorageKey(getTokenUserId(), kind, now)
  return localStorage.getItem(key) ? null : { kind, now, key }
}

function displayValue(value, suffix = '') {
  return value == null || !Number.isFinite(Number(value))
    ? 'Unavailable'
    : `${Math.round(Number(value) * 10) / 10}${suffix}`
}

function SummaryMetric({ icon, label, value, detail }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
      <div className="flex items-center gap-2 text-slate-500">
        {icon}
        <span className="text-xs font-medium uppercase tracking-wide">{label}</span>
      </div>
      <p className="mt-3 text-lg font-semibold text-slate-800">{value}</p>
      {detail ? <p className="mt-1 text-xs leading-relaxed text-slate-500">{detail}</p> : null}
    </div>
  )
}

function getStoredRole() {
  return String(localStorage.getItem('role') ?? '').toLowerCase()
}

function isAlertFromDay(alert, day) {
  const [d, m, y] = String(alert?.time ?? '').split(/[\s-./]+/).map(Number)
  return d === day.getDate() && m === day.getMonth() + 1 && y === day.getFullYear()
}

function useSystemHealth(BaseUrl) {
  const [health, setHealth] = useState('unavailable')

  useEffect(() => {
    if (!BaseUrl) return undefined
    let cancelled = false
    BaseUrl.get('/monitoring/status')
      .then((response) => {
        const status = response?.data
        if (!cancelled) {
          setHealth(status?.enabled && status?.service_running ? 'healthy' : 'attention')
        }
      })
      .catch(() => {
        if (!cancelled) setHealth('unavailable')
      })
    return () => {
      cancelled = true
    }
  }, [BaseUrl])

  return health
}

const HEALTH_LABELS = {
  healthy: 'Monitoring service is running',
  attention: 'Monitoring service needs attention',
  unavailable: 'Monitoring health unavailable',
}

function DailyOverviewDialog({ kind, now, data, loading, systemHealth, onClose }) {
  const isMorning = kind === 'morning'
  const occupancy = data?.space_utilization
  const alertCount = data?.alerts?.total
  const todayAlerts = (data?.alerts?.top_5 ?? []).filter((alert) => isAlertFromDay(alert, now))

  return createPortal(
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      role="presentation"
      onClick={onClose}
    >
      <section
        className="w-full max-w-2xl overflow-hidden rounded-2xl border border-white/15 bg-white p-6 shadow-2xl sm:p-8"
        role="dialog"
        aria-modal="true"
        aria-labelledby="daily-overview-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-slate-500">
              {new Intl.DateTimeFormat(undefined, {
                weekday: 'long',
                year: 'numeric',
                month: 'long',
                day: 'numeric',
              }).format(now)}
            </p>
            <h2 id="daily-overview-title" className="mt-1 text-2xl font-semibold text-slate-900">
              {isMorning ? 'Good morning' : 'Good night'}
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              {isMorning
                ? 'Here’s your building outlook to start the day.'
                : 'Here’s the building wrap-up for today.'}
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
              value={HEALTH_LABELS[systemHealth]}
            />
            <SummaryMetric
              icon={<Clock3 size={18} />}
              label="Tentative occupancy"
              value={
                loading
                  ? 'Loading…'
                  : occupancy?.occupied_count == null
                    ? 'Unavailable'
                    : `${occupancy.occupied_count} areas${
                      occupancy.occupied_percent == null
                        ? ''
                        : ` · ${displayValue(occupancy.occupied_percent, '%')}`
                    }`
              }
            />
            <SummaryMetric
              icon={<Activity size={18} />}
              label="Expected power demand"
              value={loading ? 'Loading…' : displayValue(data?.energy?.consumption_kw, ' kW')}
              detail="Latest live reading; indicative, not a forecast."
            />
          </div>
        ) : (
          <>
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              <SummaryMetric
                icon={<Clock3 size={18} />}
                label="Actual occupancy"
                value={
                  loading
                    ? 'Loading…'
                    : occupancy?.occupied_count == null
                      ? 'Unavailable'
                      : `${occupancy.occupied_count} occupied areas`
                }
              />
              <SummaryMetric
                icon={<Activity size={18} />}
                label="Building utilization"
                value={loading ? 'Loading…' : displayValue(occupancy?.occupied_percent, '%')}
              />
            </div>
            <div className="mt-6">
              <h3 className="text-sm font-semibold text-slate-900">
                Alerts generated today
                {!loading && alertCount != null ? ` (${alertCount} active in total)` : ''}
              </h3>
              {loading ? (
                <p className="mt-3 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
                  Loading alerts…
                </p>
              ) : todayAlerts.length > 0 ? (
                <ul className="mt-3 max-h-48 divide-y divide-slate-200 overflow-y-auto rounded-xl border border-slate-200">
                  {todayAlerts.map((alert, index) => (
                    <li key={alert.id ?? index} className="p-3">
                      <p className="text-sm font-medium text-slate-900">{alert.title ?? alert.name}</p>
                      <p className="mt-0.5 truncate text-xs text-slate-600">{alert.location}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
                  No active alerts among the latest ones were reported today.
                </p>
              )}
            </div>
          </>
        )}

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-slate-700"
            onClick={onClose}
          >
            <CheckCircle2 size={17} />
            {isMorning ? 'Start the day' : 'End the day'}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  )
}

export default function DailyOverviewPrompt({ data, loading, BaseUrl }) {
  const [prompt, setPrompt] = useState(getUnseenPrompt)
  const isAdmin = ['admin', 'superadmin'].includes(getStoredRole())
  const systemHealth = useSystemHealth(isAdmin ? BaseUrl : null)

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setPrompt((current) => current ?? getUnseenPrompt())
    }, 60_000)
    return () => window.clearInterval(intervalId)
  }, [])

  if (!prompt) return null

  const closePrompt = () => {
    localStorage.setItem(prompt.key, 'dismissed')
    setPrompt(null)
  }

  return (
    <DailyOverviewDialog
      kind={prompt.kind}
      now={prompt.now}
      data={data}
      loading={loading}
      systemHealth={systemHealth}
      onClose={closePrompt}
    />
  )
}
