import { useCallback, useEffect, useMemo, useState } from "react"
import {
  CUSTOM_DASHBOARD_UPDATED_EVENT,
  fetchCustomPlaybackFrames,
  fetchCustomDashboardWidgets,
  heatmapGranularityForRange,
  lineGranularityForRange,
  runCustomDashboardQuery,
  runLegacyDashboardApi,
  customPlaybackTimeRange,
  customPlaybackTimePreset,
  type CustomChartResult,
  type CustomDashboardType,
  type CustomDimension,
  type CustomMetric,
  type CustomPlaybackFrames,
  type CustomWidget,
} from "../../api/customDashboard"
import type { CustomQueryOverrides } from "../../api/customDashboard"
import { getCachedFloorOptions } from "../../api/floors"
import {
  getRankingMode,
} from "../../shared/customDashboard/widgetBuilderState"
import { CustomAnalyticsChart } from "./CustomAnalyticsChart"
import { CustomFloorPlayback } from "./CustomFloorPlayback"
import { spaceBubbleGranularityForRange } from "./spaceBubbleLayout"
import { DashboardWidgetOrderControls } from "../dashboard/DashboardWidgetOrderControls"

const METRIC_LABELS: Record<CustomMetric, string> = {
  consumption: "Consumption (Wh)",
  savings: "Savings (Wh)",
  average_power: "Average Power (W)",
  occupancy: "Occupied Samples",
  unoccupied: "Unoccupied Samples",
  utilization_percentage: "Utilization (%)",
  occupied_hours: "Occupied Hours (h)",
  avg_power: "Average Power (W)",
  peak_power: "Peak Power (W)",
  availability_percentage: "Availability (%)",
  unoccupied_hours: "Unoccupied Time (hours)",
  observed_hours: "Observed Time (hours)",
  occupied_samples: "Occupied Samples",
  empty_samples: "Empty Samples",
  occupancy_count: "Occupancy Count",
}

function heatmapScopeLabel(widget: CustomWidget): string | null {
  if (widget.visualization !== "heatmap") return null
  const filters = widget.query_config.filters
  const locationType = filters.location_type
  const floorIds = filters.floor_ids ?? []
  const areaIds = filters.area_ids ?? []
  if (floorIds.length === 0 && areaIds.length === 0) return null

  const floors = getCachedFloorOptions()
  if (!floors) return null

  if (areaIds.length > 0 && (locationType === "areas" || locationType === undefined)) {
    const names: string[] = []
    for (const floor of floors) {
      for (const area of floor.areas) {
        if (areaIds.includes(area.id)) names.push(area.name)
      }
    }
    return names.length > 0 ? names.join(" · ") : null
  }

  if (floorIds.length > 0) {
    const names = floorIds
      .map((id) => floors.find((f) => f.id === id)?.name)
      .filter((name): name is string => Boolean(name))
    return names.length > 0 ? names.join(" · ") : null
  }

  return null
}

function readCustomWidgetOrder(dashboardType: CustomDashboardType, widgetIds: string[]): string[] {
  const storageKey = `dashboard-widget-order:custom:${dashboardType}`
  const saved = window.localStorage.getItem(storageKey)
  if (!saved) return widgetIds

  try {
    const parsed: unknown = JSON.parse(saved)
    if (!Array.isArray(parsed) || parsed.some((key) => typeof key !== "string")) {
      window.localStorage.removeItem(storageKey)
      return widgetIds
    }
    const savedIds = [...new Set(
      parsed
        .filter((key): key is string => typeof key === "string")
        .filter((id) => widgetIds.includes(id)),
    )]
    return [
      ...savedIds,
      ...widgetIds.filter((id) => !savedIds.includes(id)),
    ]
  } catch {
    window.localStorage.removeItem(storageKey)
    return widgetIds
  }
}

function widgetMetricLabel(widget: CustomWidget, result?: CustomChartResult | null): string | null {
  if (widget.playback_config) {
    return widget.playback_config.category === "space" ||
      widget.playback_config.metric === "occupancy"
      ? "Occupancy Status"
      : METRIC_LABELS[widget.playback_config.metric]
  }

  if (widget.visualization === "strategy_api") {
    return "Savings by Strategy (kWh)"
  }

  if (
    widget.visualization === "bubble" &&
    (widget.query_config.dataset === "space_utilization" ||
      widget.query_config.dataset === "energy_usage")
  ) {
    const isKnownMetric = (metric: unknown): metric is CustomMetric =>
      typeof metric === "string" && Object.hasOwn(METRIC_LABELS, metric)
    const { x_metric: xMetric, y_metric: yMetric, size_metric: sizeMetric } = widget.chart_config
    const bubbleSizeMetric = isKnownMetric(sizeMetric)
      ? sizeMetric
      : isKnownMetric(xMetric) ? xMetric : null
    const hoverMetrics = [...new Set([xMetric, yMetric])]
      .filter(isKnownMetric)
      .filter((metric) => metric !== bubbleSizeMetric)
    const parts = [
      bubbleSizeMetric ? `Bubble size: ${METRIC_LABELS[bubbleSizeMetric]}` : null,
      hoverMetrics.length > 0
        ? `On hover: ${hoverMetrics.map((metric) => METRIC_LABELS[metric]).join(", ")}`
        : null,
    ].filter((part): part is string => part !== null)
    if (parts.length > 0) return parts.join(" · ")
  }

  if (result && result.columns.length > 0) {
    const metricCols = result.columns.filter((c) =>
      c.key !== "time" &&
      c.key !== "category_group" &&
      c.key !== "area" &&
      c.key !== "floor" &&
      !c.key.endsWith("_id"),
    )
    if (metricCols.length > 0) {
      return metricCols.map((c) => {
        const base = METRIC_LABELS[c.key as CustomMetric]
        if (c.label) {
          const match = c.label.match(/\(([^)]+)\)/)
          if (match && match[1]) {
            const unit = match[1]
            const name = base ? base.replace(/\s*\([^)]*\)/, "") : c.key.replaceAll("_", " ")
            return `${name} (${unit})`
          }
        }
        return base ?? c.label ?? c.key
      }).join(" · ")
    }
  }

  if (widget.visualization === "bubble") {
    const selectedMetrics = [
      widget.chart_config.x_metric,
      widget.chart_config.y_metric,
      widget.chart_config.size_metric,
    ].filter((metric): metric is CustomMetric =>
      typeof metric === "string" && metric in METRIC_LABELS,
    )
    const uniqueMetrics = [...new Set(selectedMetrics)]
    return uniqueMetrics.length > 0
      ? uniqueMetrics.map((metric) => METRIC_LABELS[metric]).join(" · ")
      : null
  }

  const selectedMetrics = [...new Set(widget.query_config.metrics)]
  return selectedMetrics.length > 0
    ? selectedMetrics.map((metric) => METRIC_LABELS[metric]).join(" · ")
    : null
}

interface WidgetState {
  result: CustomChartResult | null
  playback: CustomPlaybackFrames | null
  error: string | null
  loading: boolean
}

async function loadWidgetData(
  widget: CustomWidget,
  overrides?: CustomQueryOverrides,
): Promise<Pick<WidgetState, "result" | "playback">> {
  if (widget.visualization === "playback") {
    if (!widget.playback_config) {
      throw new Error("This floor playback widget is missing its saved configuration.")
    }
    return {
      result: null,
      playback: await fetchCustomPlaybackFrames(widget.playback_config, overrides),
    }
  }
  if (widget.visualization === "legacy_api" || widget.visualization === "strategy_api") {
    if (!widget.legacy_api_path) {
      throw new Error("This existing API widget is missing its saved endpoint.")
    }
    return {
      result: await runLegacyDashboardApi(widget.legacy_api_path, widget.query_config, overrides),
      playback: null,
    }
  }
  const effectiveTimeRange =
    widget.query_config.filter_sources?.time === "dashboard" && overrides?.time_range
      ? overrides.time_range
      : widget.query_config.time_range
  const isSpaceQuadrantBubble = widget.visualization === "bubble" &&
    (widget.query_config.dataset === "space_utilization" ||
      widget.query_config.dataset === "energy_usage")
  const configuredSpaceBubbleMetrics = isSpaceQuadrantBubble
    ? [
      widget.chart_config.x_metric,
      widget.chart_config.y_metric,
      widget.chart_config.size_metric,
    ].filter((metric): metric is CustomMetric =>
      typeof metric === "string" && Object.hasOwn(METRIC_LABELS, metric),
    )
    : []
  const baseQuery = isSpaceQuadrantBubble
    ? {
      ...widget.query_config,
      metrics: [...new Set([...widget.query_config.metrics, ...configuredSpaceBubbleMetrics])],
      dimensions: (widget.query_config.dataset === "space_utilization"
        ? ["area_id", "area", "floor"]
        : ["area", "floor"]) as CustomDimension[],
      granularity: spaceBubbleGranularityForRange(
        effectiveTimeRange.start,
        effectiveTimeRange.end,
      ),
      period_comparison: null,
    }
    : widget.visualization === "line"
    ? {
      ...widget.query_config,
      granularity: widget.query_config.dataset === "space_utilization" &&
        widget.query_config.metrics.some((metric) =>
          metric === "utilization_percentage" ||
          metric === "availability_percentage" ||
          metric === "occupied_hours",
        )
        ? "day"
        : lineGranularityForRange(
          effectiveTimeRange.start,
          effectiveTimeRange.end,
        ),
    }
    : widget.visualization === "heatmap"
      ? {
        ...widget.query_config,
        combine_groups: true,
        granularity: heatmapGranularityForRange(
          effectiveTimeRange.start,
          effectiveTimeRange.end,
        ),
      }
    : widget.visualization === "kpi" &&
      widget.chart_config.show_location_extremes === true &&
      widget.query_config.filter_sources?.location === "dashboard" &&
      (overrides?.filters?.area_ids.length ?? 0) > 0 &&
      !widget.query_config.dimensions.includes("category_group")
      ? {
        ...widget.query_config,
        dimensions: ["area", "floor"] as CustomDimension[],
      }
    : widget.visualization === "kpi" &&
      widget.chart_config.show_location_extremes === true &&
      widget.query_config.dimensions.includes("area") &&
      !widget.query_config.dimensions.includes("floor")
      ? {
        ...widget.query_config,
        dimensions: ["area", "floor"] as CustomDimension[],
      }
      : widget.query_config
  const hasLocationComparison = baseQuery.dimensions.some((dimension) =>
    dimension === "floor" || dimension === "area" || dimension === "category_group",
  ) && !baseQuery.dimensions.includes("time") && !baseQuery.dimensions.includes("period")
  const rankingMode = getRankingMode(widget.visualization, hasLocationComparison)
  const query = {
    ...baseQuery,
    ranking: isSpaceQuadrantBubble
      ? undefined
      : rankingMode && baseQuery.ranking?.enabled
      ? {
        ...baseQuery.ranking,
        direction: rankingMode === "top_n_only" ? "highest" as const : baseQuery.ranking.direction,
      }
      : undefined,
  }
  return {
    result: await runCustomDashboardQuery(query, overrides),
    playback: null,
  }
}

export function CustomDashboardWidgets({
  dashboardType,
  overrides,
}: {
  dashboardType: CustomDashboardType
  overrides?: CustomQueryOverrides
}) {
  const [widgets, setWidgets] = useState<CustomWidget[]>([])
  const [widgetStates, setWidgetStates] = useState<Record<number, WidgetState>>({})
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [customWidgetOrder, setCustomWidgetOrder] = useState<string[]>([])
  const [isRearranging, setIsRearranging] = useState(false)
  const customWidgetIds = useMemo(
    () => widgets.map((widget) => String(widget.id)),
    [widgets],
  )
  const widgetOrder = customWidgetOrder.length > 0 ? customWidgetOrder : customWidgetIds
  const widgetsById = useMemo(
    () => new Map(widgets.map((widget) => [String(widget.id), widget])),
    [widgets],
  )

  const refresh = useCallback(() => {
    setRefreshVersion((version) => version + 1)
  }, [])

  useEffect(() => {
    window.addEventListener(CUSTOM_DASHBOARD_UPDATED_EVENT, refresh)
    return () => window.removeEventListener(CUSTOM_DASHBOARD_UPDATED_EVENT, refresh)
  }, [refresh])

  useEffect(() => {
    let cancelled = false
    async function load() {
      setIsLoading(true)
      setLoadError(null)
      try {
        const rows = await fetchCustomDashboardWidgets(dashboardType)
        if (cancelled) return
        setWidgets(rows)
        setCustomWidgetOrder(
          readCustomWidgetOrder(dashboardType, rows.map((widget) => String(widget.id))),
        )
        setWidgetStates(Object.fromEntries(rows.map((widget) => [
          widget.id,
          { result: null, playback: null, error: null, loading: true },
        ])))

        await Promise.all(rows.map(async (widget) => {
          try {
            const data = await loadWidgetData(widget, overrides)
            if (cancelled) return
            setWidgetStates((current) => ({
              ...current,
              [widget.id]: { ...data, error: null, loading: false },
            }))
          } catch (queryError) {
            if (cancelled) return
            setWidgetStates((current) => ({
              ...current,
              [widget.id]: {
                result: null,
                playback: null,
                error: queryError instanceof Error ? queryError.message : "Chart data could not be loaded.",
                loading: false,
              },
            }))
          }
        }))
      } catch (error) {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : "Custom charts could not be loaded.")
          setWidgets([])
        }
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [dashboardType, overrides, refreshVersion])

  async function retry(widget: CustomWidget) {
    setWidgetStates((current) => ({
      ...current,
      [widget.id]: { ...current[widget.id], loading: true, error: null },
    }))
    try {
      const data = await loadWidgetData(widget, overrides)
      setWidgetStates((current) => ({
        ...current,
        [widget.id]: { ...data, error: null, loading: false },
      }))
    } catch (error) {
      setWidgetStates((current) => ({
        ...current,
        [widget.id]: {
          result: null,
          playback: null,
          error: error instanceof Error ? error.message : "Chart data could not be loaded.",
          loading: false,
        },
      }))
    }
  }

  function moveCustomWidget(widgetId: string, direction: -1 | 1) {
    const currentIndex = widgetOrder.indexOf(widgetId)
    const nextIndex = currentIndex + direction
    if (currentIndex < 0 || nextIndex < 0 || nextIndex >= widgetOrder.length) return
    const nextOrder = [...widgetOrder]
    nextOrder.splice(nextIndex, 0, nextOrder.splice(currentIndex, 1)[0])
    window.localStorage.setItem(
      `dashboard-widget-order:custom:${dashboardType}`,
      JSON.stringify(nextOrder),
    )
    setCustomWidgetOrder(nextOrder)
  }

  function restoreOriginalCustomWidgetOrder() {
    const originalOrder = [...customWidgetIds]
    window.localStorage.setItem(
      `dashboard-widget-order:custom:${dashboardType}`,
      JSON.stringify(originalOrder),
    )
    setCustomWidgetOrder(originalOrder)
  }

  if (isLoading) {
    return <p className="custom-dashboard-manager__status">Loading custom {dashboardType} charts...</p>
  }
  if (loadError) {
    return <p className="custom-dashboard-error" role="alert">{loadError}</p>
  }
  if (widgets.length === 0) return null

  return (
    <section className="custom-dashboard-widget-section" aria-label={`Custom ${dashboardType} charts`}>
      <div className="dashboard-widget-order-toolbar">
        <span>Rearrange custom widgets independently of built-in widgets.</span>
        <button
          type="button"
          onClick={() => setIsRearranging(!isRearranging)}
          aria-pressed={isRearranging}
        >
          {isRearranging ? "Done rearranging" : "Rearrange widgets"}
        </button>
        {isRearranging && (
          <button
            type="button"
            onClick={restoreOriginalCustomWidgetOrder}
            disabled={widgetOrder.every((id, index) => id === customWidgetIds[index])}
          >
            Restore original order
          </button>
        )}
      </div>
      <div className="custom-dashboard-cards">
      {widgetOrder.flatMap((widgetId, index, orderedIds) => {
        const widget = widgetsById.get(widgetId)
        if (!widget) return []
        const state = widgetStates[widget.id]
        const timeRange =
          widget.query_config.filter_sources?.time === "dashboard" && overrides?.time_range
            ? overrides.time_range
            : widget.query_config.time_range
        const granularity = widget.visualization === "line"
          ? widget.query_config.dataset === "space_utilization" &&
            widget.query_config.metrics.some((metric) =>
              metric === "utilization_percentage" ||
              metric === "availability_percentage" ||
              metric === "occupied_hours",
            )
            ? "day"
            : lineGranularityForRange(timeRange.start, timeRange.end)
          : widget.visualization === "heatmap"
            ? heatmapGranularityForRange(timeRange.start, timeRange.end)
          : widget.query_config.granularity
        const overrideDurationDays = Math.round(
          (Date.parse(`${timeRange.end}T00:00:00Z`) -
            Date.parse(`${timeRange.start}T00:00:00Z`)) / 86_400_000,
        ) + 1
        const overrideIsMonthToDate =
          timeRange.start.slice(0, 7) === timeRange.end.slice(0, 7) &&
          timeRange.start.endsWith("-01")
        const timePreset = widget.query_config.filter_sources?.time === "dashboard" &&
            overrides?.time_range
          ? overrideDurationDays === 1
            ? "this_day"
            : overrideDurationDays >= 6 && overrideDurationDays <= 8
              ? "this_week"
              : overrideIsMonthToDate || (overrideDurationDays >= 25 && overrideDurationDays <= 32)
                ? "this_month"
                : overrideDurationDays >= 180
                  ? "this_year"
                  : "custom"
          : widget.query_config.time_preset
        const rankedMetric = getRankingMode(
          widget.visualization,
          widget.query_config.dimensions.some((dimension) =>
            dimension === "floor" || dimension === "area" || dimension === "category_group",
          ) &&
            !widget.query_config.dimensions.includes("time") &&
            !widget.query_config.dimensions.includes("period"),
        ) && widget.query_config.ranking?.enabled
          ? widget.query_config.ranking.metric
          : null
        const metricLabel = widgetMetricLabel(widget, state?.result)
        return (
          <div className="dashboard-widget-order-item" key={widget.id}>
          <DashboardWidgetOrderControls
            isRearranging={isRearranging}
            onMoveUp={() => moveCustomWidget(widgetId, -1)}
            onMoveDown={() => moveCustomWidget(widgetId, 1)}
            isFirst={index === 0}
            isLast={index === orderedIds.length - 1}
            title={widget.title}
          />
          <article className="custom-dashboard-card">
            <header className="custom-dashboard-card__header">
              <div>
                <h3>{widget.title}</h3>
                {metricLabel ? <p>{metricLabel}</p> : null}
                {rankedMetric ? (
                  <p>Ranked by: {METRIC_LABELS[rankedMetric]}</p>
                ) : null}
                <p>
                  {widget.playback_config
                    ? widget.playback_config.time_source === "dashboard" && overrides?.time_range
                      ? `${overrides.time_range.start} – ${overrides.time_range.end}`
                      : (() => {
                        const range = customPlaybackTimeRange(
                          customPlaybackTimePreset(widget.playback_config),
                          {
                            start: widget.playback_config.start_date,
                            end: widget.playback_config.end_date,
                          },
                        )
                        return `${range.start} – ${range.end}`
                      })()
                    : widget.query_config.filter_sources?.time === "dashboard" && overrides?.time_range
                    ? `${overrides.time_range.start} – ${overrides.time_range.end}`
                    : `${widget.query_config.time_range.start} – ${widget.query_config.time_range.end}`}
                </p>
                {widget.visualization === "heatmap" && heatmapScopeLabel(widget) ? (
                  <p className="custom-dashboard-card__scope">
                    {heatmapScopeLabel(widget)}
                  </p>
                ) : null}
              </div>
            </header>
            {state?.loading ? (
              <p className="custom-dashboard-manager__status">Loading chart data...</p>
            ) : state?.error ? (
              <div>
                <p className="custom-dashboard-error" role="alert">{state.error}</p>
                <button type="button" className="custom-dashboard-link" onClick={() => void retry(widget)}>Retry</button>
              </div>
            ) : state?.result ? (
              <CustomAnalyticsChart
                result={state.result}
                visualization={widget.visualization}
                dataset={widget.query_config.dataset}
                chartConfig={widget.chart_config}
                ranking={widget.query_config.ranking}
                granularity={granularity}
                timePreset={timePreset}
                timeRange={timeRange}
              />
            ) : state?.playback && widget.playback_config ? (
              <CustomFloorPlayback
                key={`${widget.id}:${state.playback.floor_id}:${widget.playback_config.metric}:${widget.playback_config.interval}:${widget.playback_config.speed}:${widget.playback_config.start_date}:${widget.playback_config.end_date}:${overrides?.time_range?.start ?? ""}:${overrides?.time_range?.end ?? ""}`}
                config={widget.playback_config}
                playback={state.playback}
              />
            ) : (
              <p className="custom-dashboard-empty">No data.</p>
            )}
          </article>
          </div>
        )
      })}
      </div>
    </section>
  )
}
