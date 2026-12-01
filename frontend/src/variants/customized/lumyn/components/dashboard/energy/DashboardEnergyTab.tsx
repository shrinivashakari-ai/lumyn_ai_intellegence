import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import {
  formatPeriodNavigatorLabel,
  getDefaultPeriod,
  getEnergyPeriodSubtitle,
  isCustomPeriodComplete,
} from "../../../lib/energyPeriod"
import {
  cacheEnergyTabDataFromParts,
  downloadAreaGroupConsumptionCsv,
  emailAreaGroupConsumptionCsv,
  EMPTY_ENERGY_CHART,
  fetchEnergyAreaGroups,
  fetchEnergyLightPowerDensity,
  fetchEnergyPeakMinRaw,
  fetchEnergyStrategy,
  fetchEnergyTrendChartData,
  getCachedEnergyTabData,
  mapPeakMinConsumption,
} from "../../../api/energy"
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
import { fetchFloorOptions, getCachedFloorOptions } from "../../../api/floors"
import { formatScopeSqftLabel, getDashboardScopeSubtitle } from "../../../lib/dashboardScope"
import { dashboardTokens } from "../../../styles/dashboardTokens"
import {
  type EnergyChartSeries,
  type EnergyPeriodSelection,
  type EnergyTabData,
  type PeakMinConsumptionResponse,
} from "../../../types/energy"
import type { EnergyScopeSelection, FloorOption } from "../../../types/floor"
import { DonutChart } from "./DonutChart"
import { EnergyExportButton } from "./EnergyExportButton"
import { EnergyTabHeader } from "./EnergyTabHeader"
import { EnergyTrendChart } from "./EnergyTrendChart"
import { CustomDashboardWidgets } from "../../customDashboard/CustomDashboardWidgets"
import "../../customDashboard/customDashboard.css"
import type { CustomQueryOverrides } from "../../../api/customDashboard"

const ENERGY_WIDGET_ORDER = [
  "savings_by_strategy",
  "consumption_by_area_groups",
  "light_power_density",
  "peak_and_minimum_consumption",
  "energy_trend",
]
import { ExportFeedbackToast } from "../ExportFeedbackToast"
import { WidgetBodySkeleton } from "../WidgetBodySkeleton"
import {
  useDashboardWidgetOrder,
} from "../DashboardWidgetOrder"
import { DashboardWidgetOrderControls } from "../DashboardWidgetOrderControls"
import {
  EXPORT_FEEDBACK_MESSAGES,
  type ExportFeedbackAction,
} from "../../../lib/exportFeedback"

function toDisplayNumber(value: number | string | undefined): number | undefined {
  if (value === undefined || value === null) return undefined
  const amount = typeof value === "number" ? value : Number(value)
  return Number.isFinite(amount) ? amount : undefined
}

function formatPeakMinValue(value: number | string | undefined): string {
  const amount = toDisplayNumber(value) ?? 0
  if (amount % 1 === 0) return String(amount)
  return amount.toFixed(2).replace(/\.?0+$/, "")
}

function PeakMinLoadBox({
  label,
  value,
  time,
}: {
  label: string
  value: number | string | undefined
  time: string | null | undefined
}) {
  return (
    <div className="flex min-h-[3.75rem] flex-col justify-center gap-1 rounded-xl border border-[#E5E7EB] bg-white px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[0.625rem] font-semibold uppercase tracking-[0.06em] text-[#9CA3AF]">
          {label}
        </p>
        <p className="shrink-0 text-[0.6875rem] font-medium tabular-nums text-[#6B7280]">
          At {time ?? "—"}
        </p>
      </div>
      <div className="flex items-baseline gap-1.5">
        <span className="text-[1.375rem] font-semibold leading-none tabular-nums text-[#111827]">
          {formatPeakMinValue(value)}
        </span>
        <span className="text-xs font-medium leading-none text-[#6B7280]">kWh</span>
      </div>
    </div>
  )
}

function WidgetCard({
  title,
  subtitle,
  action,
  children,
  compact = false,
}: {
  title: string
  subtitle?: string
  action?: React.ReactNode
  children: ReactNode
  compact?: boolean
}) {
  const { colors } = dashboardTokens

  return (
    <div className={`dashboard-card ${compact ? "p-4" : "p-5"}`}>
      <div className={`flex items-start justify-between gap-3 ${compact ? "mb-3" : "mb-4"}`}>
        <div>
          <h2 className="text-base font-semibold" style={{ color: colors.heading }}>
            {title}
          </h2>
          {subtitle && (
            <p className="mt-1 text-xs" style={{ color: colors.subtitle }}>
              {subtitle}
            </p>
          )}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {children}
    </div>
  )
}

export function DashboardEnergyTab() {
  const widgetOrder = useDashboardWidgetOrder("dashboard-widget-order:energy", ENERGY_WIDGET_ORDER)
  const [period, setPeriod] = useState<EnergyPeriodSelection>(() => getDefaultPeriod("this_day"))
  const [scope, setScope] = useState<EnergyScopeSelection>({ type: "all" })
  const [floors, setFloors] = useState<FloorOption[]>(() => getCachedFloorOptions() ?? [])
  const [floorsLoading, setFloorsLoading] = useState(() => getCachedFloorOptions() === null)
  const [data, setData] = useState<EnergyTabData | null>(() =>
    getCachedEnergyTabData(getDefaultPeriod("this_day"), { type: "all" }),
  )
  const [loadingStrategy, setLoadingStrategy] = useState(false)
  const [loadingAreaGroups, setLoadingAreaGroups] = useState(false)
  const [loadingLpd, setLoadingLpd] = useState(false)
  const [loadingPeakMin, setLoadingPeakMin] = useState(false)
  const [loadingChart, setLoadingChart] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [densityUnit, setDensityUnit] = useState<"sqft" | "sqm">("sqm")
  const [isAreaGroupExporting, setIsAreaGroupExporting] = useState(false)
  const [widgetTitles, setWidgetTitles] = useState<
    Partial<Record<RenameableWidgetKey, WidgetTitleRecord>>
  >({})
  const [widgetVisibility, setWidgetVisibility] = useState<Partial<WidgetVisibilityMap>>(
    () => getCachedWidgetVisibilityMap() ?? {},
  )
  const [exportToast, setExportToast] = useState<{
    open: boolean
    action: ExportFeedbackAction | null
  }>({ open: false, action: null })
  const canExport = isCustomPeriodComplete(period)
  const peakMinRawRef = useRef<PeakMinConsumptionResponse | null>(null)
  const chartRef = useRef<EnergyChartSeries>(EMPTY_ENERGY_CHART)

  function showExportSuccess(action: ExportFeedbackAction) {
    setExportToast({ open: true, action })
  }

  async function runAreaGroupExport(action: "download" | "email") {
    setIsAreaGroupExporting(true)
    setError(null)
    try {
      if (action === "download") {
        await downloadAreaGroupConsumptionCsv(period, scope)
      } else {
        await emailAreaGroupConsumptionCsv(period, scope)
      }
      showExportSuccess(action)
    } catch (exportError) {
      setError(
        exportError instanceof Error
          ? exportError.message
          : "Failed to export area group consumption",
      )
    } finally {
      setIsAreaGroupExporting(false)
    }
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
      setData(null)
      setLoadingStrategy(false)
      setLoadingAreaGroups(false)
      setLoadingLpd(false)
      setLoadingPeakMin(false)
      setLoadingChart(false)
      setError(null)
      return
    }

    let cancelled = false
    peakMinRawRef.current = null
    const cached = getCachedEnergyTabData(period, scope)
    const visibility = getCachedWidgetVisibilityMap() ?? widgetVisibility
    const showStrategy = isWidgetVisible(visibility, "savings_by_strategy")
    const showAreaGroups = isWidgetVisible(visibility, "consumption_by_area_groups")
    const showLpd = isWidgetVisible(visibility, "light_power_density")
    const showPeakMin = isWidgetVisible(visibility, "peak_and_minimum_consumption")
    const showTrendChart =
      isWidgetVisible(visibility, "consumption") || isWidgetVisible(visibility, "savings")

    if (cached) {
      setData(cached)
      chartRef.current = cached.chart
    }

    setError(null)
    setLoadingStrategy(showStrategy && !cached)
    setLoadingAreaGroups(showAreaGroups && !cached)
    setLoadingLpd(showLpd && !cached)
    setLoadingPeakMin(showPeakMin && !cached)
    setLoadingChart(showTrendChart && !cached)

    const syncCache = (next: EnergyTabData) => {
      cacheEnergyTabDataFromParts(period, scope, next)
    }

    const merge = (patch: Partial<EnergyTabData>) => {
      if (cancelled) return
      setData((previous) => {
        const base: EnergyTabData = previous ?? {
          strategySegments: [],
          strategyCenterPercent: 0,
          areaGroupSegments: [],
          areaGroupTotalLabel: "0.0 kWh used across 0 area groups",
          lightPowerDensity: null,
          peakMin: null,
          chart: EMPTY_ENERGY_CHART,
          floorCount: 0,
        }
        const next = { ...base, ...patch }
        syncCache(next)
        return next
      })
    }

    const remapPeakMin = () => {
      if (!peakMinRawRef.current) return
      merge({
        peakMin: mapPeakMinConsumption(peakMinRawRef.current, chartRef.current, period),
      })
    }

    if (showStrategy) {
      fetchEnergyStrategy(period, scope)
        .then((result) => {
          merge({
            strategySegments: result.segments,
            strategyCenterPercent: result.centerPercent,
          })
        })
        .catch((loadError) => {
          if (!cancelled && !cached) {
            setError(loadError instanceof Error ? loadError.message : "Failed to load energy data")
          }
        })
        .finally(() => {
          if (!cancelled) setLoadingStrategy(false)
        })
    } else {
      setLoadingStrategy(false)
    }

    if (showAreaGroups) {
      fetchEnergyAreaGroups(period)
        .then((result) => {
          merge({
            areaGroupSegments: result.segments,
            areaGroupTotalLabel: result.totalLabel,
          })
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setLoadingAreaGroups(false)
        })
    } else {
      setLoadingAreaGroups(false)
    }

    if (showLpd) {
      fetchEnergyLightPowerDensity(scope)
        .then((result) => {
          merge({ lightPowerDensity: result })
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setLoadingLpd(false)
        })
    } else {
      setLoadingLpd(false)
    }

    if (showPeakMin) {
      fetchEnergyPeakMinRaw(period, scope)
        .then((result) => {
          if (cancelled) return
          peakMinRawRef.current = result
          remapPeakMin()
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setLoadingPeakMin(false)
        })
    } else {
      setLoadingPeakMin(false)
    }

    if (showTrendChart) {
      fetchEnergyTrendChartData(period, scope)
        .then((result) => {
          if (cancelled) return
          chartRef.current = result
          merge({ chart: result })
          remapPeakMin()
        })
        .catch((loadError) => {
          if (!cancelled && !cached) {
            setError(loadError instanceof Error ? loadError.message : "Failed to load energy data")
          }
        })
        .finally(() => {
          if (!cancelled) setLoadingChart(false)
        })
    } else {
      setLoadingChart(false)
    }

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, scope])

  const densityValue =
    densityUnit === "sqm"
      ? data?.lightPowerDensity?.watt_per_sqm
      : data?.lightPowerDensity?.watt_per_sqft
  const densityNumber = toDisplayNumber(densityValue)
  const showStrategy = isWidgetVisible(widgetVisibility, "savings_by_strategy")
  const showAreaGroups = isWidgetVisible(widgetVisibility, "consumption_by_area_groups")
  const showLpd = isWidgetVisible(widgetVisibility, "light_power_density")
  const showPeakMin = isWidgetVisible(widgetVisibility, "peak_and_minimum_consumption")
  const showConsumption = isWidgetVisible(widgetVisibility, "consumption")
  const showSavings = isWidgetVisible(widgetVisibility, "savings")
  const showTrendChart = showConsumption || showSavings
  const scopeSubtitle = getDashboardScopeSubtitle(
    scope,
    floors.length,
    formatScopeSqftLabel(data?.lightPowerDensity?.total_area_sqft),
  )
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
  const builtInWidgets: Record<string, ReactNode> = {
    savings_by_strategy: showStrategy ? (
      <WidgetCard
        title={getWidgetTitleOrDefault(widgetTitles, "savings_by_strategy")}
        subtitle="How today's reductions were achieved"
      >
        {loadingStrategy ? (
          <WidgetBodySkeleton />
        ) : data && data.strategySegments.length > 0 ? (
          <DonutChart
            variant="strategy"
            segments={data.strategySegments}
            centerLabel={`${data.strategyCenterPercent}%`}
          />
        ) : (
          <p className="py-8 text-center text-sm text-[#9CA3AF]">No strategy data available</p>
        )}
      </WidgetCard>
    ) : null,
    consumption_by_area_groups: showAreaGroups ? (
      <WidgetCard
        title={getWidgetTitleOrDefault(widgetTitles, "consumption_by_area_groups")}
        subtitle={
          data
            ? `${getEnergyPeriodSubtitle(period)} · ${data.areaGroupTotalLabel}`
            : getEnergyPeriodSubtitle(period)
        }
        action={
          <EnergyExportButton
            disabled={!canExport || !data || data.areaGroupSegments.length === 0}
            isLoading={isAreaGroupExporting}
            onDownload={() => runAreaGroupExport("download")}
            onEmail={() => runAreaGroupExport("email")}
          />
        }
      >
        {loadingAreaGroups ? (
          <WidgetBodySkeleton />
        ) : data && data.areaGroupSegments.length > 0 ? (
          <DonutChart
            variant="areaGroups"
            segments={data.areaGroupSegments}
            centerLabel="100%"
          />
        ) : (
          <p className="py-8 text-center text-sm text-[#9CA3AF]">
            No area group data available
          </p>
        )}
      </WidgetCard>
    ) : null,
    light_power_density: showLpd ? (
      <WidgetCard
        compact
        title={getWidgetTitleOrDefault(widgetTitles, "light_power_density")}
        subtitle="Connected load per usable area"
      >
        {loadingLpd ? (
          <WidgetBodySkeleton className="h-20" />
        ) : (
          <div className="flex items-center justify-between gap-3">
            <p className="font-bold leading-none text-[#111827] text-[2.75rem]">
              {densityNumber?.toFixed(4) ?? "0.0000"}
            </p>
            <div className="inline-flex shrink-0 rounded-full border border-[#E5E7EB] bg-[#F3F4F6] p-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => setDensityUnit("sqft")}
                className={`rounded-full px-2.5 py-1 transition-colors ${
                  densityUnit === "sqft"
                    ? "border border-[#E5E7EB] bg-white text-[#111827] shadow-sm"
                    : "border border-transparent bg-transparent text-[#6B7280]"
                }`}
              >
                W/sqft
              </button>
              <button
                type="button"
                onClick={() => setDensityUnit("sqm")}
                className={`rounded-full px-2.5 py-1 transition-colors ${
                  densityUnit === "sqm"
                    ? "border border-[#E5E7EB] bg-white text-[#111827] shadow-sm"
                    : "border border-transparent bg-transparent text-[#6B7280]"
                }`}
              >
                W/m²
              </button>
            </div>
          </div>
        )}
      </WidgetCard>
    ) : null,
    peak_and_minimum_consumption: showPeakMin ? (
      <WidgetCard
        compact
        title={getWidgetTitleOrDefault(widgetTitles, "peak_and_minimum_consumption")}
        subtitle={`Across the day · ${getEnergyPeriodSubtitle(period)} · ${formatPeriodNavigatorLabel(period)}`}
      >
        {loadingPeakMin ? (
          <WidgetBodySkeleton className="h-16" />
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <PeakMinLoadBox
              label="Peak Load"
              value={data?.peakMin?.peak.value}
              time={data?.peakMin?.peak.time}
            />
            <PeakMinLoadBox
              label="Min Load"
              value={data?.peakMin?.min.value}
              time={data?.peakMin?.min.time}
            />
          </div>
        )}
      </WidgetCard>
    ) : null,
    energy_trend: showTrendChart ? (
      loadingChart ? (
        <WidgetBodySkeleton className="h-72" />
      ) : data ? (
        <EnergyTrendChart
          chart={data.chart}
          widgetTitles={widgetTitles}
          showConsumption={showConsumption}
          showSavings={showSavings}
          period={period}
          scope={scope}
          canExport={canExport}
          onExportError={setError}
          onExportSuccess={showExportSuccess}
        />
      ) : null
    ) : null,
  }

  return (
    <div className="space-y-6">
      <EnergyTabHeader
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

      {!isCustomPeriodComplete(period) ? null : (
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
                disabled={widgetOrder.order.every((key, index) => key === ENERGY_WIDGET_ORDER[index])}
              >
                Restore original order
              </button>
            )}
          </div>
          <div className="dashboard-widget-order-grid dashboard-widget-order-grid--energy">
            {widgetOrder.order.filter((key) => builtInWidgets[key]).map((key, index, visibleOrder) => (
              <div
                className={`dashboard-widget-order-item${key === "energy_trend" ? " dashboard-widget-order-item--wide" : ""}${key === "light_power_density" || key === "peak_and_minimum_consumption" ? " dashboard-widget-order-item--energy-matched-height" : ""}`}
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

      <CustomDashboardWidgets dashboardType="energy" overrides={customDashboardOverrides} />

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
