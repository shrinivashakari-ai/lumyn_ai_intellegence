import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import {
  cacheSpaceTabDataFromParts,
  downloadSpaceAreaGroupsCsv,
  downloadSpaceAreasCsv,
  emailSpaceAreaGroupsCsv,
  emailSpaceAreasCsv,
  EMPTY_CHART,
  EMPTY_PEAK_MIN,
  fetchSpaceAreaGroups,
  fetchSpaceAreas,
  fetchSpaceOccupancyChart,
  fetchSpacePeakMinRaw,
  getCachedSpaceTabData,
  mapPeakMinOccupancyResponse,
} from "../../../api/space"
import { fetchFloorOptions, getCachedFloorOptions } from "../../../api/floors"
import { getDashboardScopeSubtitle } from "../../../lib/dashboardScope"
import {
  fetchWidgetTitleMap,
  getWidgetTitleOrDefault,
  type RenameableWidgetKey,
  type WidgetTitleRecord,
} from "../../../api/widgetTitles"
import {
  fetchWidgetVisibilityMap,
  getCachedWidgetVisibilityMap,
  isWidgetVisible,
  type WidgetVisibilityMap,
} from "../../../api/widgetConfiguration"
import {
  formatPeriodNavigatorLabel,
  getDefaultPeriod,
  getEnergyPeriodSubtitle,
  isCustomPeriodComplete,
} from "../../../lib/energyPeriod"
import type { EnergyPeriodSelection } from "../../../types/energy"
import type { EnergyScopeSelection, FloorOption } from "../../../types/floor"
import type {
  SpaceAreaGroupItem,
  SpaceAreaItem,
  SpaceOccupancyChart,
  SpacePeakMinData,
} from "../../../types/space"
import { EnergyExportButton } from "../energy/EnergyExportButton"
import { ExportFeedbackToast } from "../ExportFeedbackToast"
import { WidgetBodySkeleton } from "../WidgetBodySkeleton"
import {
  EXPORT_FEEDBACK_MESSAGES,
  type ExportFeedbackAction,
} from "../../../lib/exportFeedback"
import { SpaceOccupancyTrendChart } from "./SpaceOccupancyTrendChart"
import { SpacePeakMinWidget } from "./SpacePeakMinWidget"
import { SpaceTabHeader } from "./SpaceTabHeader"
import { SpaceUtilizationByAreaList } from "./SpaceUtilizationByAreaList"
import { SpaceUtilizationByGroupChart } from "./SpaceUtilizationByGroupChart"
import { SpaceWidgetCard } from "./SpaceWidgetCard"
import { CustomDashboardWidgets } from "../../customDashboard/CustomDashboardWidgets"
import "../../customDashboard/customDashboard.css"
import type { CustomQueryOverrides } from "../../../api/customDashboard"
import {
  useDashboardWidgetOrder,
} from "../DashboardWidgetOrder"
import { DashboardWidgetOrderControls } from "../DashboardWidgetOrderControls"

const SPACE_WIDGET_ORDER = [
  "utilization_by_area_group",
  "utilization_by_area",
  "peak_and_minimum_utilization",
  "instant_occupancy_count",
]

function applyCachedSpaceData(cached: ReturnType<typeof getCachedSpaceTabData>) {
  if (!cached) {
    return {
      areaGroups: [] as SpaceAreaGroupItem[],
      areas: [] as SpaceAreaItem[],
      peakMin: EMPTY_PEAK_MIN,
      chart: EMPTY_CHART,
    }
  }

  return {
    areaGroups: cached.areaGroups,
    areas: cached.areas,
    peakMin: cached.peakMin,
    chart: cached.chart,
  }
}

export function DashboardSpaceTab() {
  const widgetOrder = useDashboardWidgetOrder("dashboard-widget-order:space", SPACE_WIDGET_ORDER)
  const [period, setPeriod] = useState<EnergyPeriodSelection>(() => getDefaultPeriod("this_day"))
  const [scope, setScope] = useState<EnergyScopeSelection>({ type: "all" })
  const [floors, setFloors] = useState<FloorOption[]>(() => getCachedFloorOptions() ?? [])
  const [floorsLoading, setFloorsLoading] = useState(() => getCachedFloorOptions() === null)

  const initialCached = getCachedSpaceTabData(getDefaultPeriod("this_day"), { type: "all" })
  const initialData = applyCachedSpaceData(initialCached)

  const [areaGroups, setAreaGroups] = useState<SpaceAreaGroupItem[]>(initialData.areaGroups)
  const [areas, setAreas] = useState<SpaceAreaItem[]>(initialData.areas)
  const [peakMin, setPeakMin] = useState<SpacePeakMinData>(initialData.peakMin)
  const [chart, setChart] = useState<SpaceOccupancyChart>(initialData.chart)

  const [loadingGroups, setLoadingGroups] = useState(false)
  const [loadingAreas, setLoadingAreas] = useState(false)
  const [loadingPeakMin, setLoadingPeakMin] = useState(false)
  const [loadingChart, setLoadingChart] = useState(false)
  const peakMinRawRef = useRef<Awaited<ReturnType<typeof fetchSpacePeakMinRaw>> | null>(null)
  const chartRef = useRef<SpaceOccupancyChart>(initialData.chart)
  const [widgetTitles, setWidgetTitles] = useState<
    Partial<Record<RenameableWidgetKey, WidgetTitleRecord>>
  >({})
  const [widgetVisibility, setWidgetVisibility] = useState<Partial<WidgetVisibilityMap>>(
    () => getCachedWidgetVisibilityMap() ?? {},
  )
  const [error, setError] = useState<string | null>(null)
  const [isAreaGroupExporting, setIsAreaGroupExporting] = useState(false)
  const [isAreaExporting, setIsAreaExporting] = useState(false)
  const [exportToast, setExportToast] = useState<{
    open: boolean
    action: ExportFeedbackAction | null
  }>({ open: false, action: null })

  const canExport = isCustomPeriodComplete(period)
  const customIncomplete = !canExport
  const periodSubtitle = getEnergyPeriodSubtitle(period)
  const showAreaGroups = isWidgetVisible(widgetVisibility, "utilization_by_area_group")
  const showAreas = isWidgetVisible(widgetVisibility, "utilization_by_area")
  const showPeakMin = isWidgetVisible(widgetVisibility, "peak_and_minimum_utilization")
  const showOccupancy = isWidgetVisible(widgetVisibility, "instant_occupancy_count")
  const scopeSubtitle = getDashboardScopeSubtitle(scope, floors.length, null)
  const customDashboardFilters = useMemo(() => {
    if (scope.type === "floor") {
      return { floor_ids: [scope.floorId], area_ids: [] }
    }
    if (scope.type === "area") {
      return { floor_ids: [scope.floorId], area_ids: [scope.areaId] }
    }
    if (scope.type === "multi") {
      return { floor_ids: scope.floorIds, area_ids: scope.areaIds }
    }
    return { floor_ids: [], area_ids: [] }
  }, [scope])
  const customDashboardOverrides = useMemo<CustomQueryOverrides>(() => ({
    time_range: period.startDate && period.endDate
      ? { start: period.startDate, end: period.endDate }
      : undefined,
    filters: customDashboardFilters,
  }), [customDashboardFilters, period.endDate, period.startDate])

  function showExportSuccess(action: ExportFeedbackAction) {
    setExportToast({ open: true, action })
  }

  async function runAreaGroupExport(action: "download" | "email") {
    setIsAreaGroupExporting(true)
    setError(null)
    try {
      if (action === "download") {
        await downloadSpaceAreaGroupsCsv(period, scope)
      } else {
        await emailSpaceAreaGroupsCsv(period, scope)
      }
      showExportSuccess(action)
    } catch (exportError) {
      setError(
        exportError instanceof Error
          ? exportError.message
          : "Failed to export utilisation by area group",
      )
    } finally {
      setIsAreaGroupExporting(false)
    }
  }

  async function runAreaExport(action: "download" | "email") {
    setIsAreaExporting(true)
    setError(null)
    try {
      if (action === "download") {
        await downloadSpaceAreasCsv(period, scope)
      } else {
        await emailSpaceAreasCsv(period, scope)
      }
      showExportSuccess(action)
    } catch (exportError) {
      setError(
        exportError instanceof Error ? exportError.message : "Failed to export utilisation by area",
      )
    } finally {
      setIsAreaExporting(false)
    }
  }

  const builtInWidgets: Record<string, ReactNode> = {
    utilization_by_area_group: showAreaGroups ? (
      <SpaceWidgetCard
        title={getWidgetTitleOrDefault(widgetTitles, "utilization_by_area_group")}
        subtitle={`${periodSubtitle} · share of occupancy across ${areaGroups.length} area groups`}
        action={
          <EnergyExportButton
            disabled={!canExport || areaGroups.length === 0}
            isLoading={isAreaGroupExporting}
            onDownload={() => runAreaGroupExport("download")}
            onEmail={() => runAreaGroupExport("email")}
          />
        }
      >
        {loadingGroups ? (
          <WidgetBodySkeleton className="h-[15.5rem]" />
        ) : (
          <div className="space-utilization-pair__body">
            <SpaceUtilizationByGroupChart groups={areaGroups} />
          </div>
        )}
      </SpaceWidgetCard>
    ) : null,
    utilization_by_area: showAreas ? (
      <SpaceWidgetCard
        title={getWidgetTitleOrDefault(widgetTitles, "utilization_by_area")}
        subtitle={`Top performing areas · most used ${periodSubtitle.toLowerCase()}`}
        action={
          <EnergyExportButton
            disabled={!canExport || areas.length === 0}
            isLoading={isAreaExporting}
            onDownload={() => runAreaExport("download")}
            onEmail={() => runAreaExport("email")}
          />
        }
      >
        {loadingAreas ? (
          <WidgetBodySkeleton className="h-[15.5rem]" />
        ) : (
          <div className="space-utilization-pair__body">
            <SpaceUtilizationByAreaList areas={areas} />
          </div>
        )}
      </SpaceWidgetCard>
    ) : null,
    peak_and_minimum_utilization: showPeakMin ? (
      <SpaceWidgetCard
        compact
        title={getWidgetTitleOrDefault(widgetTitles, "peak_and_minimum_utilization")}
        subtitle={`Highest and lowest occupancy moments · ${formatPeriodNavigatorLabel(period)}`}
      >
        {loadingPeakMin ? (
          <WidgetBodySkeleton className="h-28" />
        ) : (
          <SpacePeakMinWidget data={peakMin} />
        )}
      </SpaceWidgetCard>
    ) : null,
    instant_occupancy_count: showOccupancy ? (
      <div className="dashboard-card p-4">
        {loadingChart ? (
          <WidgetBodySkeleton className="h-72" />
        ) : (
          <SpaceOccupancyTrendChart
            chart={chart}
            title={getWidgetTitleOrDefault(widgetTitles, "instant_occupancy_count")}
            period={period}
            scope={scope}
            canExport={canExport}
            onExportError={setError}
            onExportSuccess={showExportSuccess}
          />
        )}
      </div>
    ) : null,
  }

  useEffect(() => {
    if (!exportToast.open) return
    const timer = window.setTimeout(() => {
      setExportToast({ open: false, action: null })
    }, 5000)
    return () => window.clearTimeout(timer)
  }, [exportToast.open])

  useEffect(() => {
    let cancelled = false

    Promise.all([fetchWidgetTitleMap(), fetchWidgetVisibilityMap()])
      .then(([titles, visibility]) => {
        if (cancelled) return
        setWidgetTitles(titles)
        setWidgetVisibility(visibility)
      })
      .catch(() => {
        if (!cancelled) {
          setWidgetTitles({})
          setWidgetVisibility({})
        }
      })

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    async function loadFloors() {
      if (!getCachedFloorOptions()) {
        setFloorsLoading(true)
      }
      try {
        const result = await fetchFloorOptions()
        if (!cancelled) setFloors(result)
      } catch {
        if (!cancelled) setFloors([])
      } finally {
        if (!cancelled) setFloorsLoading(false)
      }
    }

    loadFloors()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!isCustomPeriodComplete(period)) {
      // eslint-disable-next-line 
      setAreaGroups([])
      setAreas([])
      setPeakMin(EMPTY_PEAK_MIN)
      setChart(EMPTY_CHART)
      setLoadingGroups(false)
      setLoadingAreas(false)
      setLoadingPeakMin(false)
      setLoadingChart(false)
      setError(null)
      return
    }

    let cancelled = false
    peakMinRawRef.current = null
    const cached = getCachedSpaceTabData(period, scope)
    const visibility = getCachedWidgetVisibilityMap() ?? widgetVisibility
    const loadGroups = isWidgetVisible(visibility, "utilization_by_area_group")
    const loadAreas = isWidgetVisible(visibility, "utilization_by_area")
    const loadPeakMin = isWidgetVisible(visibility, "peak_and_minimum_utilization")
    const loadChart = isWidgetVisible(visibility, "instant_occupancy_count")

    if (cached) {
      setAreaGroups(cached.areaGroups)
      setAreas(cached.areas)
      setPeakMin(cached.peakMin)
      setChart(cached.chart)
      chartRef.current = cached.chart
    }

    setError(null)
    setLoadingGroups(loadGroups && !cached)
    setLoadingAreas(loadAreas && !cached)
    setLoadingPeakMin(loadPeakMin && !cached)
    setLoadingChart(loadChart && !cached)

    let latestChart = cached?.chart ?? chartRef.current
    let latestGroups = cached?.areaGroups ?? []
    let latestAreas = cached?.areas ?? []
    let latestPeakMin = cached?.peakMin ?? EMPTY_PEAK_MIN

    const syncCache = () => {
      cacheSpaceTabDataFromParts(period, scope, {
        areaGroups: latestGroups,
        areas: latestAreas,
        peakMin: latestPeakMin,
        chart: latestChart,
      })
    }

    const remapPeakMin = () => {
      if (!peakMinRawRef.current) return
      latestPeakMin = mapPeakMinOccupancyResponse(peakMinRawRef.current, chartRef.current)
      if (!cancelled) setPeakMin(latestPeakMin)
    }

    if (loadGroups) {
      fetchSpaceAreaGroups(period, scope)
        .then((result) => {
          if (cancelled) return
          latestGroups = result
          setAreaGroups(result)
        })
        .catch((loadError) => {
          if (!cancelled && !cached) {
            setError(
              loadError instanceof Error ? loadError.message : "Failed to load space utilisation",
            )
          }
        })
        .finally(() => {
          if (!cancelled) {
            setLoadingGroups(false)
            syncCache()
          }
        })
    } else {
      setLoadingGroups(false)
    }

    if (loadAreas) {
      fetchSpaceAreas(period, scope)
        .then((result) => {
          if (cancelled) return
          latestAreas = result
          setAreas(result)
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) {
            setLoadingAreas(false)
            syncCache()
          }
        })
    } else {
      setLoadingAreas(false)
    }

    if (loadPeakMin) {
      fetchSpacePeakMinRaw(period, scope)
        .then((result) => {
          if (cancelled) return
          peakMinRawRef.current = result
          remapPeakMin()
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) {
            setLoadingPeakMin(false)
            syncCache()
          }
        })
    } else {
      setLoadingPeakMin(false)
    }

    if (loadChart) {
      fetchSpaceOccupancyChart(period, scope)
        .then((result) => {
          if (cancelled) return
          latestChart = result
          chartRef.current = result
          setChart(result)
          remapPeakMin()
        })
        .catch((loadError) => {
          if (!cancelled && !cached) {
            setError(
              loadError instanceof Error ? loadError.message : "Failed to load space utilisation",
            )
          }
        })
        .finally(() => {
          if (!cancelled) {
            setLoadingChart(false)
            syncCache()
          }
        })
    } else {
      setLoadingChart(false)
    }

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, scope])

  return (
    <div className="space-y-6">
      <SpaceTabHeader
        period={period}
        onPeriodChange={setPeriod}
        floors={floors}
        scope={scope}
        onScopeChange={setScope}
        floorsLoading={floorsLoading}
        scopeSubtitle={scopeSubtitle}
      />

      {error && (
        <p className="text-sm text-red-500" role="alert">
          {error}
        </p>
      )}

      {customIncomplete ? (
        <div className="py-16 text-center text-sm text-[#6B7280]">
          Select start and end dates to view space utilisation.
        </div>
      ) : (
        <>
          <div className="dashboard-widget-order-toolbar">
            <span>Keep the default widget order, or rearrange the built-in widgets.</span>
            <button
              type="button"
              onClick={() => widgetOrder.setIsRearranging(!widgetOrder.isRearranging)}
              aria-pressed={widgetOrder.isRearranging}
            >
              {widgetOrder.isRearranging ? "Done rearranging" : "Rearrange widgets"}
            </button>
            {widgetOrder.isRearranging && (
              <button
                type="button"
                onClick={widgetOrder.resetOrder}
                disabled={widgetOrder.order.every((key, index) => key === SPACE_WIDGET_ORDER[index])}
              >
                Restore original order
              </button>
            )}
          </div>
          <div className="dashboard-widget-order-grid dashboard-widget-order-grid--space">
            {widgetOrder.order.filter((key) => builtInWidgets[key]).map((key, index, visibleOrder) => (
              <div
                className={`dashboard-widget-order-item${key === "peak_and_minimum_utilization" || key === "instant_occupancy_count" ? " dashboard-widget-order-item--wide" : ""}`}
                key={key}
              >
                <DashboardWidgetOrderControls
                  isRearranging={widgetOrder.isRearranging}
                  onMoveUp={() => widgetOrder.moveWidget(key, -1)}
                  onMoveDown={() => widgetOrder.moveWidget(key, 1)}
                  isFirst={index === 0}
                  isLast={index === visibleOrder.length - 1}
                  title={key}
                />
                {builtInWidgets[key]}
              </div>
            ))}
          </div>
        </>
      )}

      <CustomDashboardWidgets dashboardType="space" overrides={customDashboardOverrides} />

      {exportToast.action ? (
        <ExportFeedbackToast
          open={exportToast.open}
          title={EXPORT_FEEDBACK_MESSAGES[exportToast.action].title}
          message={EXPORT_FEEDBACK_MESSAGES[exportToast.action].message}
          onClose={() => setExportToast({ open: false, action: null })}
        />
      ) : null}
    </div>
  )
}
