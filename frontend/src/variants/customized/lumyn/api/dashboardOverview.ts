import type { ActiveAlertsResponse, AlertItem } from "../types/alert"
import type { DashboardHomeResponse, EnergyChartSeries, TodayEnergyMetric } from "../types/energy"
import type { ScheduleItem } from "../types/schedule"
import { getDefaultPeriod } from "../lib/energyPeriod"
import { getCached, setCached } from "../lib/apiCache"
import { isSameLocalDay } from "../lib/dailyOverview"
import {
  fetchActiveAlertsResponse,
  mapActiveAlertsResponse,
  parseIstAlertTime,
} from "./alerts"
import {
  fetchDashboardGreetingInputs,
  mapDashboardGreetingStats,
  mapDashboardSpaceUtilizationPercent,
  type DashboardGreetingStats,
} from "./dashboard"
import { fetchUnifiedEnergyData, mapUnifiedEnergyToTodayMetric } from "./energy"

const OVERVIEW_CACHE_KEY = "dashboard-overview"
const OVERVIEW_CACHE_TTL_MS = 90_000

export interface DashboardOverviewData {
  greeting: DashboardGreetingStats
  instantaneousEnergy: DashboardHomeResponse["energy"]
  todaySeries: EnergyChartSeries | null
  todayEnergy: TodayEnergyMetric | null
  spacePercent: number | null
  alerts: AlertItem[]
  todayAlerts?: AlertItem[]
  todayAlertsUnavailable?: boolean
  occupiedCount?: number | null
  schedules: ScheduleItem[]
}

export function getCachedDashboardOverviewData(): DashboardOverviewData | null {
  return getCached<DashboardOverviewData>(OVERVIEW_CACHE_KEY)
}

function mapHomeTopAlertsToOverviewItems(alerts: ActiveAlertsResponse["alerts"]): AlertItem[] {
  return mapActiveAlertsResponse({
    status: "success",
    alerts: alerts ?? [],
  })
}

function mapHomeNextScheduleToOverviewItems(
  schedule: { next?: { name?: string; time?: string; date?: string } | null } | undefined,
): ScheduleItem[] {
  const next = schedule?.next
  if (!next?.name) return []

  return [
    {
      id: "dashboard-next-schedule",
      title: next.name,
      description: next.date ? `Next run · ${next.date}` : "Upcoming schedule",
      time: next.time ?? "—",
    },
  ]
}

export async function fetchDashboardOverviewBundle(): Promise<DashboardOverviewData> {
  const cached = getCachedDashboardOverviewData()
  if (cached) return cached

  const period = getDefaultPeriod("this_day")

  const [greetingInputs, energySeries, alertResult] = await Promise.all([
    fetchDashboardGreetingInputs(),
    fetchUnifiedEnergyData(period).catch(() => null),
    fetchActiveAlertsResponse()
      .then((response) => {
        if (response.status !== "success") {
          throw new Error(response.message || "Unable to load current alerts")
        }
        return { items: response.alerts ?? [], unavailable: false }
      })
      .catch(() => ({ items: [], unavailable: true })),
  ])

  const { home, sizeAndLoad, floors, sqftFallback } = greetingInputs
  const greeting = mapDashboardGreetingStats(home, sizeAndLoad, floors.length, sqftFallback)

  const spacePercent = home ? mapDashboardSpaceUtilizationPercent(home) : null
  const alerts = mapHomeTopAlertsToOverviewItems(home?.alerts?.top_5)
  const now = new Date()
  const alertsReportedToday = alertResult.items.filter((alert) => {
    const timestamp =
      parseIstAlertTime(alert.reported_time) ??
      parseIstAlertTime(alert.last_updated_time) ??
      parseIstAlertTime(alert.time)
    return timestamp !== null && isSameLocalDay(timestamp, now)
  })
  const todayAlerts = mapActiveAlertsResponse({
    status: "success",
    alerts: alertsReportedToday,
  })
  const schedules = mapHomeNextScheduleToOverviewItems(home?.schedule)

  const data: DashboardOverviewData = {
    greeting,
    instantaneousEnergy: home?.energy ?? null,
    todaySeries: energySeries,
    todayEnergy: energySeries ? mapUnifiedEnergyToTodayMetric(energySeries) : null,
    spacePercent,
    alerts,
    todayAlerts,
    todayAlertsUnavailable: alertResult.unavailable,
    occupiedCount: home?.space_utilization?.occupied_count ?? null,
    schedules,
  }

  setCached(OVERVIEW_CACHE_KEY, data, OVERVIEW_CACHE_TTL_MS)
  return data
}
