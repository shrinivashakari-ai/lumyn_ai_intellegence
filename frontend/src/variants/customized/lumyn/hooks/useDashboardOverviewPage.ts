import { useEffect, useState } from "react"
import {
  fetchDashboardOverviewBundle,
  getCachedDashboardOverviewData,
  type DashboardOverviewData,
} from "../api/dashboardOverview"

export function useDashboardOverviewPage() {
  const [data, setData] = useState<DashboardOverviewData | null>(() =>
    getCachedDashboardOverviewData(),
  )
  const [isLoading, setIsLoading] = useState(() => getCachedDashboardOverviewData() === null)

  useEffect(() => {
    let cancelled = false

    if (!getCachedDashboardOverviewData()) {
      // eslint-disable-next-line 
      setIsLoading(true)
    }

    fetchDashboardOverviewBundle()
      .then((result) => {
        if (!cancelled) setData(result)
      })
      .catch(() => {
        if (!cancelled) {
          setData((previous) =>
            previous ?? {
              greeting: { floorCount: 0, sqftLabel: "—", connectedLoadLabel: "—" },
              instantaneousEnergy: null,
              todaySeries: null,
              todayEnergy: null,
              spacePercent: null,
              alerts: [],
              todayAlerts: [],
              todayAlertsUnavailable: true,
              occupiedCount: null,
              schedules: [],
            },
          )
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [])

  return {
    data,
    isLoading,
    greeting: data?.greeting ?? null,
    instantaneousEnergy: data?.instantaneousEnergy ?? null,
    todaySeries: data?.todaySeries ?? null,
    todayEnergy: data?.todayEnergy ?? null,
    spacePercent: data?.spacePercent ?? null,
    alerts: data?.alerts ?? [],
    todayAlerts: data?.todayAlerts ?? [],
    todayAlertsUnavailable: data?.todayAlertsUnavailable ?? false,
    occupiedCount: data?.occupiedCount ?? null,
    schedules: data?.schedules ?? [],
  }
}
