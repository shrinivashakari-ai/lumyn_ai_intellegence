import { useEffect, useState } from "react"
import { ActiveAlertsCard } from "./ActiveAlertsCard"
import { DashboardGreeting } from "./DashboardGreeting"
import type { DashboardOverviewCustomizeOption } from "./DashboardGreeting"
import { DashboardMetricsRow } from "./DashboardMetricsRow"
import { RealtimeEnergyChart } from "./RealtimeEnergyChart"
import { SchedulesCard } from "./SchedulesCard"
import { useDashboardOverviewPage } from "../../hooks/useDashboardOverviewPage"
import { getStoredSession } from "../../lib/authSession"
import { normalizeRole } from "../../lib/permissions"
import {
  getDailyOverviewKind,
  getDailyOverviewStorageKey,
  type DailyOverviewKind,
} from "../../lib/dailyOverview"
import { fetchMonitoringStatus } from "../../api/monitoring"
import { DailyOverviewDialog } from "./DailyOverviewDialog"

const OVERVIEW_WIDGET_OPTIONS = [
  { key: "energy", label: "Energy Saved" },
  { key: "carbon", label: "Carbon Saved" },
  { key: "space", label: "Space Utilisation" },
  { key: "alerts", label: "Active Alerts" },
  { key: "schedules", label: "Schedules" },
  { key: "realtime_energy", label: "Real-time Energy" },
] as const

type OverviewWidgetKey = (typeof OVERVIEW_WIDGET_OPTIONS)[number]["key"]
type OverviewWidgetVisibility = Record<OverviewWidgetKey, boolean>
type DailyOverviewPrompt = { kind: DailyOverviewKind; now: Date } | null

function getUnseenDailyOverview(userName: string | null | undefined): DailyOverviewPrompt {
  const now = new Date()
  const kind = getDailyOverviewKind(now)
  if (!kind) return null

  const key = getDailyOverviewStorageKey(userName, kind, now)
  return window.localStorage.getItem(key) ? null : { kind, now }
}

function isOverviewWidgetKey(key: string): key is OverviewWidgetKey {
  return OVERVIEW_WIDGET_OPTIONS.some((option) => option.key === key)
}

const DEFAULT_OVERVIEW_WIDGET_VISIBILITY: OverviewWidgetVisibility = {
  energy: true,
  carbon: true,
  space: true,
  alerts: true,
  schedules: true,
  realtime_energy: true,
}

function getOverviewVisibilityStorageKey(): string {
  const username = getStoredSession()?.name.trim().toLowerCase() || "default"
  return `dashboard-overview:visibility:${encodeURIComponent(username)}`
}

function readOverviewWidgetVisibility(storageKey: string): OverviewWidgetVisibility {
  const stored = window.localStorage.getItem(storageKey)
  if (!stored) return DEFAULT_OVERVIEW_WIDGET_VISIBILITY

  try {
    const parsed: unknown = JSON.parse(stored)
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      window.localStorage.removeItem(storageKey)
      return DEFAULT_OVERVIEW_WIDGET_VISIBILITY
    }
    return Object.fromEntries(
      OVERVIEW_WIDGET_OPTIONS.map(({ key }) => [
        key,
        (parsed as Partial<OverviewWidgetVisibility>)[key] !== false,
      ]),
    ) as OverviewWidgetVisibility
  } catch (error) {
    window.localStorage.removeItem(storageKey)
    if (error instanceof SyntaxError) return DEFAULT_OVERVIEW_WIDGET_VISIBILITY
    throw error
  }
}

export function DashboardOverviewTab() {
  const session = getStoredSession()
  const visibilityStorageKey = getOverviewVisibilityStorageKey()
  const [widgetVisibility, setWidgetVisibility] = useState(() =>
    readOverviewWidgetVisibility(visibilityStorageKey),
  )
  const [dailyOverview, setDailyOverview] = useState<DailyOverviewPrompt>(() =>
    getUnseenDailyOverview(session?.name),
  )
  const [systemHealth, setSystemHealth] = useState<"healthy" | "attention" | "unavailable">(
    "unavailable",
  )
  const {
    greeting,
    instantaneousEnergy,
    todaySeries,
    todayEnergy,
    spacePercent,
    alerts,
    todayAlerts,
    todayAlertsUnavailable,
    occupiedCount,
    schedules,
    isLoading,
  } = useDashboardOverviewPage()
  const customizeOptions: DashboardOverviewCustomizeOption[] =
    OVERVIEW_WIDGET_OPTIONS.map(({ key, label }) => ({
      key,
      label,
      visible: widgetVisibility[key],
    }))

  useEffect(() => {
    window.localStorage.setItem(visibilityStorageKey, JSON.stringify(widgetVisibility))
  }, [visibilityStorageKey, widgetVisibility])

  useEffect(() => {
    const role = normalizeRole(session?.role ?? "")
    if (role !== "Admin" && role !== "Superadmin") return

    let cancelled = false
    fetchMonitoringStatus()
      .then((status) => {
        if (!cancelled) {
          setSystemHealth(
            status.enabled && status.service_running ? "healthy" : "attention",
          )
        }
      })
      .catch(() => {
        if (!cancelled) setSystemHealth("unavailable")
      })

    return () => {
      cancelled = true
    }
  }, [session?.role])

  useEffect(() => {
    const interval = window.setInterval(() => {
      setDailyOverview((current) => current ?? getUnseenDailyOverview(session?.name))
    }, 60_000)
    return () => window.clearInterval(interval)
  }, [session?.name])

  function closeDailyOverview() {
    if (dailyOverview) {
      const key = getDailyOverviewStorageKey(
        session?.name,
        dailyOverview.kind,
        dailyOverview.now,
      )
      window.localStorage.setItem(key, "dismissed")
    }
    setDailyOverview(null)
  }

  function toggleWidget(key: string, visible: boolean) {
    if (!isOverviewWidgetKey(key)) return
    setWidgetVisibility((current) => ({
      ...current,
      [key]: visible,
    }))
  }

  const showAlerts = widgetVisibility.alerts
  const showSideWidgets = widgetVisibility.schedules || widgetVisibility.realtime_energy
  const hasOverviewPanels = showAlerts || showSideWidgets

  return (
    <>
      {dailyOverview ? (
        <DailyOverviewDialog
          kind={dailyOverview.kind}
          now={dailyOverview.now}
          isLoading={isLoading}
          systemHealth={systemHealth}
          demandKw={instantaneousEnergy?.consumption_kw ?? null}
          occupiedCount={occupiedCount}
          utilizationPercent={spacePercent}
          alerts={todayAlerts}
          alertsUnavailable={todayAlertsUnavailable}
          onClose={closeDailyOverview}
        />
      ) : null}
      <DashboardGreeting
        stats={greeting}
        isLoading={isLoading}
        customizeOptions={customizeOptions}
        onCustomizeOptionToggle={toggleWidget}
      />
      <DashboardMetricsRow
        visibleMetrics={{
          energy: widgetVisibility.energy,
          carbon: widgetVisibility.carbon,
          space: widgetVisibility.space,
        }}
        useExternalEnergy
        useExternalSpace
        externalTodayEnergy={todayEnergy}
        externalSpacePercent={spacePercent}
        externalCarbonEnergy={instantaneousEnergy}
        externalEnergyLoading={isLoading}
        externalSpaceLoading={isLoading}
        externalCarbonLoading={isLoading}
      />

      {hasOverviewPanels ? (
        <div className={`dashboard-overview-panels${!showAlerts || !showSideWidgets ? " dashboard-overview-panels--single" : ""}`}>
          {showAlerts ? (
            <div className="dashboard-overview-panels__main">
              <div className="dashboard-overview-stack">
                <ActiveAlertsCard
                  embedded
                  alerts={alerts}
                  isLoading={isLoading}
                />
              </div>
            </div>
          ) : null}
          {showSideWidgets ? (
            <div className="dashboard-overview-panels__side">
              {widgetVisibility.schedules
                ? <SchedulesCard schedules={schedules} isLoading={isLoading} />
                : null}
              {widgetVisibility.realtime_energy ? (
                <div className="dashboard-overview-stack">
                  <RealtimeEnergyChart
                    embedded
                    usePrefetchedToday
                    prefetchedTodaySeries={todaySeries}
                    prefetchedTodayLoading={isLoading}
                  />
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  )
}
