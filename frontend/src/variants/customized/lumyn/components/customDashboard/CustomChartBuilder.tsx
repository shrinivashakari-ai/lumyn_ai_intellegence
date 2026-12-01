import { useEffect, useMemo, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import {
  createCustomDashboard,
  createCustomWidget,
  fetchCustomPlaybackFrames,
  fetchCustomDashboardMetadata,
  fetchCustomDashboards,
  runCustomDashboardQuery,
  runLegacyDashboardApi,
  updateCustomWidget,
  type CustomChartResult,
  type CustomAggregation,
  type CustomDashboard,
  type CustomDatasetMetadata,
  type CustomDashboardType,
  type CustomDimension,
  type CustomGranularity,
  type CustomMetric,
  type CustomLocationType,
  type CustomLegacyApiPath,
  type CustomPlaybackConfig,
  type CustomPlaybackTimePreset,
  type CustomPlaybackTimeSource,
  type CustomPlaybackFrames,
  type CustomPlaybackSpeed,
  type CustomQueryConfig,
  type CustomVisualization,
  type CustomWidget,
  type CustomWidgetInput,
  type CustomTimePreset,
  customPlaybackTimeRange,
  heatmapGranularityForRange,
  lineGranularityForRange,
} from "../../api/customDashboard"
import { fetchFloorOptions } from "../../api/floors"
import { fetchAreaGroupsForSettings, type AreaGroupSummary } from "../../api/areaGroups"
import type { FloorOption } from "../../types/floor"
import {
  allowsSpaceAverage,
  findUnsupportedAggregationMetric,
  getAggregationLabel,
  getAllowedAggregations,
  getComparisonModeOptions,
  getLockedComparisonMode,
  getRankingMode,
  getSelectableMetricOptions,
  resolveAggregation,
  supportsMultipleMetrics,
  type CustomComparisonMode,
  type SpaceAverageScope,
} from "../../shared/customDashboard/widgetBuilderState"
import { CustomAnalyticsChart } from "./CustomAnalyticsChart"
import { CustomFloorPlayback } from "./CustomFloorPlayback"
import { CustomWidgetSelect } from "./CustomWidgetSelect"
import { spaceBubbleGranularityForRange } from "./spaceBubbleLayout"

interface CustomChartBuilderProps {
  open: boolean
  onClose: () => void
  onSaved: () => void
  dashboardId?: number
  widget?: CustomWidget
  initialCategory?: CustomDashboardType
}

type ComparisonMode = CustomComparisonMode

const COMPARISON_MODE_LABELS: Record<ComparisonMode, string> = {
  time: "Trend over time",
  location: "Compare locations",
  month_over_month: "Month over Month",
}

const VISUALIZATIONS: Array<{ key: CustomVisualization; label: string; description: string }> = [
  { key: "kpi", label: "KPI", description: "Single metric with optional location extremes" },
  { key: "line", label: "Line chart", description: "Trends over time" },
  { key: "bar", label: "Bar chart", description: "Compare categories or time" },
  { key: "pie", label: "Pie chart", description: "Share of a whole across locations" },
  { key: "bubble", label: "Bubble chart", description: "Compare two metrics by category" },
  { key: "heatmap", label: "Heat map", description: "Show metric intensity by time of day or date" },
  { key: "table", label: "Table", description: "Full data grid" },
]
const FLOOR_VISUALIZATIONS: Array<{ key: CustomVisualization; label: string; description: string }> = [
  { key: "playback", label: "Floor Plan Playback", description: "Replay historical values or occupancy status by area" },
]

function isoDate(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

function currentCalendarMonthRange(): { start: string; end: string } {
  const now = new Date()
  return {
    start: isoDate(new Date(now.getFullYear(), now.getMonth(), 1)),
    end: isoDate(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
  }
}

function defaultPlaybackRange() {
  const end = new Date()
  const start = new Date(end)
  start.setDate(start.getDate() - 6)
  return { start: isoDate(start), end: isoDate(end) }
}

function isValidPlaybackRange(range: { start: string; end: string }) {
  return Boolean(range.start && range.end && range.start <= range.end)
}

function playbackRangeDays(range: { start: string; end: string }) {
  return (new Date(`${range.end}T00:00:00`).getTime() -
    new Date(`${range.start}T00:00:00`).getTime()) / 86_400_000 + 1
}

function rangeForPreset(preset: CustomTimePreset): { start: string; end: string } {
  const end = new Date()
  const start = new Date(end)
  if (preset === "this_week") {
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7))
  } else if (preset === "this_month") {
    start.setDate(1)
  } else if (preset === "this_year") {
    start.setMonth(0, 1)
  }
  return { start: isoDate(start), end: isoDate(end) }
}

function shiftTimeRange(
  range: { start: string; end: string },
  preset: Exclude<CustomTimePreset, "custom">,
  direction: -1 | 1,
): { start: string; end: string } {
  const [year, month, day] = range.start.split("-").map(Number)
  const startDate = preset === "this_day"
    ? new Date(year, month - 1, day + direction)
    : preset === "this_week"
      ? new Date(year, month - 1, day + direction * 7)
      : preset === "this_month"
        ? new Date(year, month - 1 + direction, 1)
        : new Date(year + direction, 0, 1)
  const endDate = preset === "this_day"
    ? startDate
    : preset === "this_week"
      ? new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + 6)
      : preset === "this_month"
        ? new Date(startDate.getFullYear(), startDate.getMonth() + 1, 0)
        : new Date(startDate.getFullYear(), 11, 31)
  const today = isoDate(new Date())
  return {
    start: isoDate(startDate),
    end: isoDate(endDate) > today ? today : isoDate(endDate),
  }
}

function formatTimeRangeLabel(
  preset: Exclude<CustomTimePreset, "custom">,
  range: { start: string; end: string },
): string {
  const start = new Date(`${range.start}T00:00:00`)
  const end = new Date(`${range.end}T00:00:00`)
  if (preset === "this_day") {
    return start.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
  }
  if (preset === "this_month") {
    return start.toLocaleDateString("en-US", { month: "long", year: "numeric" })
  }
  if (preset === "this_year") return String(start.getFullYear())
  return `${start.toLocaleDateString("en-US", { month: "short", day: "numeric" })} - ${end.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`
}

function addDays(dateValue: string, days: number): string {
  const [year, month, day] = dateValue.split("-").map(Number)
  const date = new Date(year, month - 1, day)
  date.setDate(date.getDate() + days)
  return isoDate(date)
}

function shiftPlaybackPeriod(
  range: { start: string; end: string },
  preset: Exclude<CustomPlaybackTimePreset, "custom">,
  direction: -1 | 1,
): { start: string; end: string } {
  if (preset === "day") {
    const nextDate = addDays(range.end, direction)
    return { start: nextDate, end: nextDate }
  }

  const [year, month, day] = range.start.split("-").map(Number)
  const startDate = preset === "week"
    ? new Date(year, month - 1, day + direction * 7)
    : preset === "month"
      ? new Date(year, month - 1 + direction, 1)
      : new Date(year + direction, 0, 1)

  const endDate = preset === "week"
    ? new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + 6)
    : preset === "month"
      ? new Date(startDate.getFullYear(), startDate.getMonth() + 1, 0)
      : new Date(startDate.getFullYear(), 11, 31)
  const today = isoDate(new Date())
  const start = isoDate(startDate)
  const end = isoDate(endDate) > today ? today : isoDate(endDate)
  return { start, end }
}

function formatPlaybackPeriodLabel(
  preset: Exclude<CustomPlaybackTimePreset, "custom">,
  range: { start: string; end: string },
): string {
  const start = new Date(`${range.start}T00:00:00`)
  const end = new Date(`${range.end}T00:00:00`)
  if (preset === "day") {
    return start.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
  }
  if (preset === "month") {
    return start.toLocaleDateString("en-US", { month: "long", year: "numeric" })
  }
  if (preset === "year") return String(start.getFullYear())
  return `${start.toLocaleDateString("en-US", { month: "short", day: "numeric" })} - ${end.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`
}

function dashboardTypeFor(widget: CustomWidget | undefined): CustomDashboardType {
  return widget?.query_config.dataset === "space_utilization" ? "space" : "energy"
}

function getDefaultMetric(category: CustomDashboardType): CustomMetric {
  return category === "energy" ? "consumption" : "utilization_percentage"
}

function getDefaultLegacyApiPath(category: CustomDashboardType): CustomLegacyApiPath {
  return category === "energy"
    ? "/dashboard/energy_consumption"
    : "/dashboard/instant_occupancy_count"
}

function isCustomMetric(value: unknown): value is CustomMetric {
  return value === "consumption" ||
    value === "savings" ||
    value === "average_power" ||
    value === "avg_power" ||
    value === "peak_power" ||
    value === "occupancy" ||
    value === "unoccupied" ||
    value === "utilization_percentage" ||
    value === "availability_percentage" ||
    value === "occupied_hours" ||
    value === "unoccupied_hours" ||
    value === "observed_hours" ||
    value === "occupied_samples" ||
    value === "empty_samples" ||
    value === "occupancy_count"
}

export function CustomChartBuilder({
  open,
  onClose,
  onSaved,
  dashboardId,
  widget,
  initialCategory,
}: CustomChartBuilderProps) {
  const [step, setStep] = useState(1)
  const [title, setTitle] = useState(widget?.title ?? "")
  const initialCategoryResolved = widget ? dashboardTypeFor(widget) : (initialCategory ?? "energy")
  const [category, setCategory] = useState<CustomDashboardType>(initialCategoryResolved)
  const [visualization, setVisualization] = useState<CustomVisualization | null>(
    widget?.visualization ?? null,
  )
  const [pickerGroup, setPickerGroup] = useState<"charts" | "floor">(
    widget?.visualization === "playback" ? "floor" : "charts",
  )
  const [legacyApiPath, setLegacyApiPath] = useState<CustomLegacyApiPath>(
    widget?.legacy_api_path ?? getDefaultLegacyApiPath(initialCategoryResolved),
  )
  const [strategyPresentation, setStrategyPresentation] = useState<"pie" | "bar" | "table">(
    widget?.visualization === "strategy_api" &&
      ["pie", "bar", "table"].includes(String(widget.chart_config.presentation))
      ? widget.chart_config.presentation as "pie" | "bar" | "table"
      : "pie",
  )
  const [metric, setMetric] = useState<CustomMetric>(
    widget?.query_config.metrics[0] ?? getDefaultMetric(initialCategoryResolved),
  )
  const [metricSelected, setMetricSelected] = useState(Boolean(widget?.query_config.metrics[0]))
  const [extraMetrics, setExtraMetrics] = useState<CustomMetric[]>(() =>
    widget && supportsMultipleMetrics(dashboardTypeFor(widget), widget.visualization)
      ? widget.query_config.metrics.slice(1)
      : [],
  )
  const [metricAggregations, setMetricAggregations] = useState<
    Partial<Record<CustomMetric, CustomAggregation>>
  >(widget?.query_config.metric_aggregations ?? {})
  const [secondaryMetric, setSecondaryMetric] = useState<CustomMetric>(
    widget?.query_config.metrics[1] ??
      (initialCategoryResolved === "space" ? "occupied_hours" : "savings"),
  )
  const [bubbleXSelected, setBubbleXSelected] = useState(
    widget?.visualization === "bubble" && Boolean(widget.query_config.metrics[0]),
  )
  const [bubbleYSelected, setBubbleYSelected] = useState(
    widget?.visualization === "bubble" && Boolean(widget.query_config.metrics[1]),
  )
  const [sizeMetric, setSizeMetric] = useState<CustomMetric | "">(
    isCustomMetric(widget?.chart_config.size_metric)
      ? widget.chart_config.size_metric
      : "",
  )
  const [showLocationExtremes, setShowLocationExtremes] = useState(
    widget?.chart_config.show_location_extremes === true,
  )
  const [aggregation, setAggregation] = useState<CustomAggregation>(
    widget?.query_config.aggregation ?? "SUM",
  )
  const [granularity, setGranularity] = useState<CustomGranularity>(
    widget?.query_config.granularity ?? "day",
  )
  const [dimensions, setDimensions] = useState<CustomDimension[]>(() => {
    const initialDimensions =
      widget?.query_config.filters.location_type === "special_groups" ||
      widget?.query_config.filters.location_type === "user_groups"
        ? widget?.visualization === "line"
          ? ["time", "category_group"] as CustomDimension[]
          : ["category_group"] as CustomDimension[]
        : widget?.visualization === "line" && widget?.query_config.filters.location_type === "areas"
          ? ["time", "area"] as CustomDimension[]
          : widget?.visualization === "line" && widget?.query_config.filters.location_type === "floors"
            ? ["time", "floor"] as CustomDimension[]
            : widget?.query_config.dimensions ?? ["time"]
    return widget?.query_config.ranking?.enabled
      ? initialDimensions.filter((dimension) => dimension !== "time")
      : initialDimensions
  })
  const [selectedComparisonMode, setComparisonMode] = useState<ComparisonMode>(() => {
    if (widget?.query_config.period_comparison === "month_over_month") return "month_over_month"
    return widget?.query_config.dimensions.some((dimension) =>
      dimension === "floor" || dimension === "area" || dimension === "category_group",
    ) ? "location" : "time"
  })
  const [range, setRange] = useState(
    widget?.query_config.time_preset && widget.query_config.time_preset !== "custom"
      ? rangeForPreset(widget.query_config.time_preset)
      : widget?.query_config.time_range ?? rangeForPreset("this_day"),
  )
  const [timePreset, setTimePreset] = useState<CustomTimePreset>(
    widget?.query_config.time_preset ?? (widget ? "custom" : "this_day"),
  )
  const [playbackRange, setPlaybackRange] = useState({
    start: widget?.playback_config?.start_date ?? defaultPlaybackRange().start,
    end: widget?.playback_config?.end_date ?? defaultPlaybackRange().end,
  })
  const [playbackFloorId, setPlaybackFloorId] = useState(
    widget?.playback_config?.floor_id ? String(widget.playback_config.floor_id) : "",
  )
  const [playbackMetric, setPlaybackMetric] = useState<"consumption" | "savings" | "average_power" | "occupancy">(
    widget?.playback_config?.metric === "average_power"
      ? "consumption"
      : widget?.playback_config?.metric ?? (category === "energy" ? "consumption" : "occupancy"),
  )
  const [playbackMetricSelected, setPlaybackMetricSelected] = useState(Boolean(widget?.playback_config?.metric))
  const [playbackInterval, setPlaybackInterval] = useState<"15m" | "1h" | "1d">(
    widget?.playback_config?.interval ?? "15m",
  )
  const [playbackSpeed, setPlaybackSpeed] = useState<CustomPlaybackSpeed>(
    widget?.playback_config?.speed ?? 1,
  )
  const [playbackTimeSource, setPlaybackTimeSource] = useState<CustomPlaybackTimeSource>(
    widget?.playback_config?.time_source === "dashboard" ? "dashboard" : "custom",
  )
  const [playbackTimePreset, setPlaybackTimePreset] = useState<CustomPlaybackTimePreset>(() => {
    const savedSource = widget?.playback_config?.time_source as string | undefined
    return widget?.playback_config?.time_preset ??
      (savedSource === "day" || savedSource === "week" || savedSource === "month" || savedSource === "year"
        ? savedSource
        : savedSource === "custom" ? "custom" : "day")
  })
  const [playbackAreaSource, setPlaybackAreaSource] = useState<"custom" | "dashboard">(
    widget?.playback_config?.area_source ?? "custom",
  )
  const [timeSource, setTimeSource] = useState<"custom" | "dashboard">(
    widget?.query_config.filter_sources?.time ?? "custom",
  )
  const [locationSource, setLocationSource] = useState<"custom" | "dashboard">(
    widget?.query_config.filter_sources?.location ?? "custom",
  )
  const [selectedFloorIds, setSelectedFloorIds] = useState<number[]>(
    widget?.query_config.filters.floor_ids ?? [],
  )
  const [selectedAreaIds, setSelectedAreaIds] = useState<number[]>(
    widget?.query_config.filters.area_ids ?? [],
  )
  const [locationType, setLocationType] = useState<CustomLocationType>(
    widget?.query_config.filters.location_type ?? "floors",
  )
  const [selectedAreaGroupIds, setSelectedAreaGroupIds] = useState<number[]>(
    widget?.query_config.filters.area_group_ids ?? [],
  )
  const [specialGroups, setSpecialGroups] = useState<AreaGroupSummary[]>([])
  const [userGroups, setUserGroups] = useState<AreaGroupSummary[]>([])
  const [rankingEnabled, setRankingEnabled] = useState(
    widget?.query_config.ranking?.enabled ?? false,
  )
  const [rankingDirection, setRankingDirection] = useState<"highest" | "lowest">(
    widget?.query_config.ranking?.direction ?? "highest",
  )
  const [rankingLimit, setRankingLimit] = useState(
    widget?.query_config.ranking?.limit != null
      ? String(widget.query_config.ranking.limit)
      : "",
  )
  const [rankingMetric, setRankingMetric] = useState<CustomMetric>(
    widget?.query_config.ranking?.metric ?? widget?.query_config.metrics[0] ?? "consumption",
  )
  const [floors, setFloors] = useState<FloorOption[]>([])
  const [metadata, setMetadata] = useState<CustomDatasetMetadata[]>([])
  const [dashboards, setDashboards] = useState<CustomDashboard[]>([])
  const [targetDashboardId, setTargetDashboardId] = useState(
    dashboardId ? String(dashboardId) : "",
  )
  const [preview, setPreview] = useState<CustomChartResult | null>(null)
  const [previewPlayback, setPreviewPlayback] = useState<CustomPlaybackFrames | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const lockedComparisonMode = getLockedComparisonMode(category, visualization)
  const comparisonMode: ComparisonMode = lockedComparisonMode ?? selectedComparisonMode

  const averageScopeFor = (
    scope: Partial<Omit<SpaceAverageScope, "visualization">> = {},
  ) => allowsSpaceAverage({
    locationSource: scope.locationSource ?? locationSource,
    locationType: scope.locationType ?? locationType,
    selectedAreaIds: scope.selectedAreaIds ?? selectedAreaIds,
    visualization,
  })
  const averageAllowed = averageScopeFor()
  const selectedMetricMetadataForAggregation = metadata.find(
    (dataset) => dataset.key === (category === "energy" ? "energy_usage" : "space_utilization"),
  )?.metrics.find((option) => option.key === metric)
  const allowedAggregationOptions = useMemo(
    () => getAllowedAggregations(
      category,
      metric,
      selectedMetricMetadataForAggregation?.aggregations,
      averageAllowed,
    ),
    [
      category,
      metric,
      averageAllowed,
      selectedMetricMetadataForAggregation?.aggregations,
    ],
  )
  const aggregationSelected = metricSelected && allowedAggregationOptions.length > 0

  const categoryDashboards = useMemo(
    () => dashboards.filter(
      (dashboard) => dashboard.dashboard_type === category &&
        (dashboard.is_owner || dashboard.share_permission === "edit"),
    ),
    [category, dashboards],
  )
  const isQuadrantBubble = visualization === "bubble"
  const normalizedTitle = title.trim().toLowerCase()
  const hasDuplicateTitle = normalizedTitle.length > 0 && categoryDashboards.some(
    (dashboard) => dashboard.widgets.some((existingWidget) =>
      existingWidget.id !== widget?.id &&
      existingWidget.title.trim().toLowerCase() === normalizedTitle,
    ),
  )

  useEffect(() => {
    if (!open) return
    let cancelled = false
    async function load() {
      setIsLoading(true)
      setError(null)
      try {
        const [dashboardRows, floorRows, metadataRows, groupRows] = await Promise.all([
          fetchCustomDashboards(),
          fetchFloorOptions(),
          fetchCustomDashboardMetadata(),
          fetchAreaGroupsForSettings(),
        ])
        if (cancelled) return
        setDashboards(dashboardRows)
        setFloors(floorRows)
        setMetadata(metadataRows)
        setSpecialGroups(groupRows.specialGroups)
        setUserGroups(groupRows.userGroups)
        const savedMetric = widget?.query_config.metrics[0]
        if (savedMetric) {
          const savedAverageAllowed = allowsSpaceAverage({
            locationSource: widget?.query_config.filter_sources?.location ?? "custom",
            locationType: widget?.query_config.filters.location_type ?? "floors",
            selectedAreaIds: widget?.query_config.filters.area_ids ?? [],
            visualization: widget?.visualization ?? null,
          })
          const savedMetricMetadata = metadataRows.find(
            (dataset) => dataset.key === widget?.query_config.dataset,
          )?.metrics.find((option) => option.key === savedMetric)
          const savedAllowedAggregations = getAllowedAggregations(
            category,
            savedMetric,
            savedMetricMetadata?.aggregations,
            savedAverageAllowed,
          )
          if (savedAllowedAggregations.length > 0) {
            setAggregation((current) => resolveAggregation(savedAllowedAggregations, current))
          }
        }
        if (dashboardId) {
          setTargetDashboardId(String(dashboardId))
        } else {
          const first = dashboardRows.find((dashboard) =>
            dashboard.dashboard_type === category && dashboard.is_owner,
          )
          setTargetDashboardId(first ? String(first.id) : "")
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "Could not load chart setup data.")
        }
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [
    open,
    dashboardId,
    category,
    widget?.id,
    widget?.playback_config?.floor_id,
    widget?.query_config.dataset,
    widget?.query_config.metrics,
    widget?.query_config.dimensions,
    widget?.query_config.filter_sources?.location,
    widget?.query_config.filters.location_type,
    widget?.query_config.filters.area_ids,
    widget?.visualization,
  ])

  if (!open) return null

  const datasetMetrics = metadata.find(
    (dataset) => dataset.key === (category === "energy" ? "energy_usage" : "space_utilization"),
  )?.metrics ?? []
  const metricOptions = datasetMetrics
  const selectableMetricOptions = getSelectableMetricOptions(category, metricOptions)
  const isDurationSpaceMetric = (candidate: CustomMetric) =>
    candidate === "utilization_percentage" ||
    candidate === "availability_percentage" ||
    candidate === "occupied_hours" ||
    candidate === "unoccupied_hours" ||
    candidate === "observed_hours"
  const isMetricCompatible = (candidate: CustomMetric, reference: CustomMetric) =>
    category !== "space" ||
    isDurationSpaceMetric(candidate) === isDurationSpaceMetric(reference)
  const compatibleMetricOptions = (reference?: CustomMetric) =>
    selectableMetricOptions.filter((option) =>
      !reference || isMetricCompatible(option.key, reference),
    )
  const selectedMetricMetadata = metricOptions.find((option) => option.key === metric)
  const aggregationOptions = getAllowedAggregations(
    category,
    metric,
    selectedMetricMetadata?.aggregations,
    averageAllowed,
  )
  const effectiveAggregation = visualization === "playback"
    ? aggregation
    : resolveAggregation(aggregationOptions, aggregation)
  const usesSemanticQuery = visualization !== "playback" &&
    visualization !== "legacy_api" &&
    visualization !== "strategy_api"
  const multiMetricEnabled = supportsMultipleMetrics(category, visualization)
  const usesPerMetricAggregation = usesSemanticQuery &&
    visualization !== null &&
    visualization !== "bubble"
  const additionalMetrics = multiMetricEnabled && metricSelected
    ? extraMetrics.filter((key, index) => key !== metric && extraMetrics.indexOf(key) === index)
    : []
  const selectedMetricKeys: CustomMetric[] = metricSelected ? [metric, ...additionalMetrics] : []
  const aggregationOptionsFor = (key: CustomMetric) => getAllowedAggregations(
    category,
    key,
    metricOptions.find((option) => option.key === key)?.aggregations,
    averageAllowed,
  )
  const aggregationFor = (key: CustomMetric): CustomAggregation => {
    if (key === metric) return effectiveAggregation
    const allowed = aggregationOptionsFor(key)
    return resolveAggregation(allowed, metricAggregations[key] ?? allowed[0] ?? effectiveAggregation)
  }
  const chartMetrics = [
    metric,
    ...additionalMetrics,
    ...(visualization === "bubble" && (!isQuadrantBubble || bubbleYSelected)
      ? [secondaryMetric]
      : []),
    ...(visualization === "bubble" && sizeMetric ? [sizeMetric] : []),
  ]
  const rankingMetricOptions = compatibleMetricOptions(metric).filter((option) =>
    chartMetrics.includes(option.key) &&
    (usesPerMetricAggregation || getAllowedAggregations(
      category,
      option.key,
      option.aggregations,
      averageAllowed,
    ).includes(effectiveAggregation)),
  )
  const selectedRankingMetric = rankingMetricOptions.some((option) => option.key === rankingMetric)
    ? rankingMetric
    : metric
  const hasGroupLocationType = locationType === "special_groups" || locationType === "user_groups"
  const dashboardLocationCompareAllowed = visualization === "bar" || visualization === "table"
  const isGroupLocation = locationSource === "custom" && hasGroupLocationType
  const hasLocationComparison = comparisonMode === "location" && (
    lockedComparisonMode === "location" ||
    (isGroupLocation && dimensions.includes("category_group")) ||
    dimensions.some((dimension) => dimension === "floor" || dimension === "area")
  )
  const rankingMode = getRankingMode(visualization, hasLocationComparison)
  const rankingControlsVisible = rankingMode !== null
  const rankingIsEnabled = rankingEnabled && rankingControlsVisible
  const availableAreaGroupIds = new Set(
    (locationType === "special_groups" ? specialGroups : userGroups).map((group) => group.id),
  )
  const validSelectedAreaGroupIds = selectedAreaGroupIds.filter((id) =>
    availableAreaGroupIds.has(id),
  )

  function makeQuery(): CustomQueryConfig {
    const viz = visualization!
    const queryMetrics: CustomMetric[] = [...new Set([
      viz === "playback" ? playbackMetric : metric,
      ...additionalMetrics,
      ...(visualization === "bubble" && (!isQuadrantBubble || bubbleYSelected)
        ? [secondaryMetric]
        : []),
      ...(visualization === "bubble" && sizeMetric ? [sizeMetric] : []),
      ...(rankingIsEnabled ? [selectedRankingMetric] : []),
    ])]
    const effectiveLocationType = locationSource === "dashboard" ? "floors" : locationType
    const querySelectionDimensions = locationSource === "dashboard"
      ? dimensions.filter((dimension) => dimension !== "category_group")
      : dimensions
    const lineLocationDimension = effectiveLocationType === "areas"
      ? "area"
      : effectiveLocationType === "floors"
        ? "floor"
        : undefined
    let queryDimensions: CustomDimension[] = visualization === "heatmap"
        ? isGroupLocation ? ["time", "category_group"] : ["time"]
        : visualization === "bubble" && category === "space"
        ? [
            querySelectionDimensions.find((dimension) => !rankingIsEnabled || dimension !== "time") ??
              (isGroupLocation
                ? "category_group"
                : effectiveLocationType === "floors" ? "floor" : "area"),
          ]
        : visualization === "bubble"
          ? querySelectionDimensions.length > 0 ? querySelectionDimensions : ["floor"]
          : rankingIsEnabled
            ? visualization === "kpi"
              ? (effectiveLocationType === "floors" ? ["floor"] : ["area", "floor"])
              : isGroupLocation
                ? ["category_group"]
                : (() => {
                  const locationDimensions = querySelectionDimensions.filter(
                    (dimension) => dimension !== "time",
                  )
                  return locationDimensions.length > 0
                    ? locationDimensions
                    : [effectiveLocationType === "floors" ? "floor" : "area"]
                })()
            : isGroupLocation
              ? querySelectionDimensions.includes("time")
                ? ["time", "category_group"]
                : ["category_group"]
              : visualization === "kpi"
                ? (showLocationExtremes
                  ? (effectiveLocationType === "floors" ? ["floor"] : ["area", "floor"])
                  : [])
                : visualization === "line" && lineLocationDimension
                  ? querySelectionDimensions.includes(lineLocationDimension)
                    ? ["time", lineLocationDimension]
                    : ["time"]
                  : querySelectionDimensions.length > 0
                    ? querySelectionDimensions
                    : [effectiveLocationType === "floors" ? "floor" : "area"]
    if (comparisonMode === "time") {
      queryDimensions = ["time"]
    } else if (comparisonMode === "location" && visualization !== "kpi") {
      const locationDimension: CustomDimension = isGroupLocation
        ? "category_group"
        : effectiveLocationType === "areas" ? "area" : "floor"
      queryDimensions = visualization === "line"
        ? ["time", locationDimension]
        : [locationDimension]
    } else if (comparisonMode === "month_over_month") {
      queryDimensions = ["period"]
    }
    if (isQuadrantBubble) {
      queryDimensions = category === "space" ? ["area_id", "area", "floor"] : ["area", "floor"]
    }
    const queryTimeRange = comparisonMode === "month_over_month" && !isQuadrantBubble
      ? currentCalendarMonthRange()
      : range
    return {
      dataset: category === "energy" ? "energy_usage" : "space_utilization",
      metrics: queryMetrics,
      aggregation: effectiveAggregation,
      metric_aggregations: usesPerMetricAggregation
        ? Object.fromEntries(queryMetrics.map((key) => [key, aggregationFor(key)]))
        : undefined,
      dimensions: queryDimensions,
      period_comparison: comparisonMode === "month_over_month" && !isQuadrantBubble
        ? "month_over_month"
        : null,
      granularity: visualization === "heatmap"
        ? heatmapGranularityForRange(range.start, range.end)
        : isQuadrantBubble
        ? spaceBubbleGranularityForRange(range.start, range.end)
        : category === "space" &&
        (queryMetrics.includes("utilization_percentage") ||
         queryMetrics.includes("availability_percentage") ||
         queryMetrics.includes("occupied_hours") ||
         queryMetrics.includes("unoccupied_hours") ||
         queryMetrics.includes("observed_hours"))
        ? "day"
        : visualization === "line"
          ? lineGranularityForRange(range.start, range.end)
          : granularity,
      time_range: queryTimeRange,
      time_preset: comparisonMode === "month_over_month" && !isQuadrantBubble
        ? "custom"
        : timePreset,
      filters: {
        floor_ids: (comparisonMode !== "month_over_month" || isQuadrantBubble) &&
          locationSource === "custom" && (locationType === "floors" || locationType === "areas")
          ? selectedFloorIds
          : [],
        area_ids: (comparisonMode !== "month_over_month" || isQuadrantBubble) &&
          locationSource === "custom" && locationType === "areas" ? selectedAreaIds : [],
        area_group_ids: (comparisonMode !== "month_over_month" || isQuadrantBubble) &&
          locationSource === "custom" && (locationType === "special_groups" || locationType === "user_groups")
          ? validSelectedAreaGroupIds
          : [],
        location_type: comparisonMode === "month_over_month" && !isQuadrantBubble
          ? undefined
          : locationSource === "custom" ? locationType : "floors",
      },
      filter_sources: {
        time: comparisonMode === "month_over_month" && !isQuadrantBubble ? "custom" : timeSource,
        location: comparisonMode === "month_over_month" && !isQuadrantBubble
          ? "custom"
          : locationSource,
      },
      combine_groups: viz === "heatmap" && isGroupLocation ? true : undefined,
      ranking: {
        enabled: rankingIsEnabled && !isQuadrantBubble,
        direction: visualization === "pie" ? "highest" : rankingDirection,
        limit: rankingLimit ? Number(rankingLimit) : null,
        metric: selectedRankingMetric,
      },
    }
  }

  function makeChartConfig(): Record<string, unknown> {
    const viz = visualization!
    if (
      viz === "playback" ||
      viz === "legacy_api"
    ) return {}
    if (viz === "strategy_api") {
      return { presentation: strategyPresentation }
    }
    if (visualization === "kpi") {
      return {
        show_legend: false,
        aggregation: effectiveAggregation,
        show_location_extremes: showLocationExtremes && hasLocationComparison,
      }
    }
    if (visualization === "bubble") {
      return {
        show_legend: true,
        x_metric: metric,
        y_metric: secondaryMetric,
        size_metric: sizeMetric || null,
      }
    }
    return { show_legend: true }
  }

  function semanticQueryIssue(queryMetrics: CustomMetric[]): string | null {
    if (!usesSemanticQuery) return null
    if (metricOptions.length === 0) {
      return "The metric catalog could not be loaded from the server. Reload the page and try again."
    }
    const missingMetadata = queryMetrics.find((key) =>
      !metricOptions.some((option) => option.key === key),
    )
    if (missingMetadata) {
      return `Aggregation metadata for ${missingMetadata} is unavailable from the server. Reload the page and try again.`
    }
    const contextualMetrics = metricOptions.map((option) => ({
      ...option,
      aggregations: getAllowedAggregations(
        category,
        option.key,
        option.aggregations,
        averageAllowed,
      ),
    }))
    const noValidAggregation = queryMetrics.find((key) =>
      contextualMetrics.find((option) => option.key === key)?.aggregations.length === 0,
    )
    if (noValidAggregation) {
      const label = metricOptions.find((option) => option.key === noValidAggregation)?.label ?? noValidAggregation
      return `${label} has no valid aggregation for the selected chart and location context.`
    }
    if (usesPerMetricAggregation) return null
    const unsupported = findUnsupportedAggregationMetric(
      queryMetrics,
      effectiveAggregation,
      contextualMetrics,
    )
    if (!unsupported) return null
    const label = metricOptions.find((option) => option.key === unsupported.key)?.label ?? unsupported.key
    return `${label} does not support ${effectiveAggregation} (allowed: ${unsupported.aggregations.join(", ")}). Choose a different metric or aggregation.`
  }

  function bubbleMetricIssue(): string | null {
    if (visualization !== "bubble") return null
    if (!bubbleXSelected) {
      return isQuadrantBubble
        ? "Select a primary metric for the bubble chart."
        : "Select an X-axis metric for the bubble chart."
    }
    if (!bubbleYSelected) {
      return isQuadrantBubble
        ? "Select a secondary metric for the bubble chart."
        : "Select a Y-axis metric for the bubble chart."
    }
    if (metric === secondaryMetric) return "Choose two different metrics for the bubble chart."
    const yOption = metricOptions.find((option) => option.key === secondaryMetric)
    if (!yOption || !getAllowedAggregations(
      category,
      yOption.key,
      yOption.aggregations,
      averageAllowed,
    ).includes(effectiveAggregation)) {
      return isQuadrantBubble
        ? "Choose a secondary metric that supports the selected aggregation."
        : "Choose a Y-axis metric that supports the selected aggregation."
    }
    return null
  }

  function chartSelectionIssue(): string | null {
    if (visualization === "playback" && playbackAreaSource === "custom" && !playbackFloorId) {
      return "Select a floor for the playback."
    }
    if (visualization === "playback" && !playbackMetricSelected) {
      return "Select a playback metric."
    }
    if (usesSemanticQuery && !metricSelected) return "Select a metric."
    if (usesSemanticQuery && aggregationOptions.length === 0) {
      return selectedMetricMetadata
        ? "No aggregation is available for this metric in the selected chart and location context."
        : "Aggregation metadata for this metric is unavailable from the server."
    }
    if (usesSemanticQuery && !aggregationSelected) return "Select an aggregation."
    const pieIssue = pieLocationIssue()
    if (pieIssue) return pieIssue
    return bubbleMetricIssue()
  }

  function pieLocationIssue(): string | null {
    if (visualization !== "pie" || locationSource !== "custom") return null
    const selectedLocationCount = locationType === "areas"
      ? selectedAreaIds.length
      : locationType === "floors"
        ? selectedFloorIds.length
        : validSelectedAreaGroupIds.length
    return selectedLocationCount === 1
      ? "Pie charts need multiple floors or areas. Select at least two, or leave them unchecked to include all."
      : null
  }

  function rankingLimitIssue(): string | null {
    if (!rankingIsEnabled || !rankingLimit) return null
    return /^\d+$/.test(rankingLimit) && Number(rankingLimit) >= 1 && Number(rankingLimit) <= 100
      ? null
      : "Ranking limit must be a whole number from 1 to 100."
  }

  function playbackRangeIssue(): string | null {
    if (playbackTimeSource !== "custom") return null
    const selectedRange = customPlaybackTimeRange(playbackTimePreset, playbackRange)
    if (!isValidPlaybackRange(selectedRange)) return "Choose a valid playback start and end date."
    if (playbackTimePreset === "custom" && playbackRangeDays(selectedRange) > 7) {
      return "Choose a custom playback period of up to 7 days."
    }
    return null
  }

  function makePlaybackConfig(): CustomPlaybackConfig {
    const configuredRange = customPlaybackTimeRange(playbackTimePreset, playbackRange)
    // Dashboard-time widgets replace this range at runtime; it only feeds the builder preview.
    const playbackRangeForConfig = playbackTimeSource === "dashboard" &&
      !isValidPlaybackRange(configuredRange)
      ? customPlaybackTimeRange("day", defaultPlaybackRange())
      : configuredRange
    return {
      floor_id: Number(playbackFloorId),
      floor_name: floors.find((floor) => floor.id === Number(playbackFloorId))?.name,
      metric: playbackMetric,
      interval: playbackInterval,
      speed: playbackSpeed,
      time_source: playbackTimeSource,
      time_preset: playbackTimePreset,
      area_source: playbackAreaSource,
      start_date: playbackRangeForConfig.start,
      end_date: playbackRangeForConfig.end,
    }
  }

  function selectPlaybackTimePreset(preset: CustomPlaybackTimePreset) {
    const currentRange = customPlaybackTimeRange(playbackTimePreset, playbackRange)
    if (preset === "custom") {
      const customStart = new Date(`${currentRange.end}T00:00:00`)
      customStart.setDate(customStart.getDate() - 6)
      setPlaybackRange({ start: isoDate(customStart), end: currentRange.end })
    } else {
      setPlaybackRange(currentRange)
    }
    setPlaybackTimePreset(preset)
  }

  function shiftPlaybackRange(direction: -1 | 1) {
    if (playbackTimePreset === "custom") return
    const currentRange = customPlaybackTimeRange(playbackTimePreset, playbackRange)
    setPlaybackRange(shiftPlaybackPeriod(currentRange, playbackTimePreset, direction))
  }

  function changeComparisonMode(
    nextMode: ComparisonMode,
    targetVisualization: CustomVisualization | null = visualization,
  ) {
    setComparisonMode(nextMode)
    setRankingEnabled(false)
    if (nextMode === "time") {
      setDimensions(["time"])
      return
    }
    if (nextMode === "month_over_month") {
      setDimensions(["period"])
      return
    }
    const nextLocationDimension: CustomDimension =
      locationSource === "custom" && (locationType === "special_groups" || locationType === "user_groups")
        ? "category_group"
        : locationSource === "custom" && locationType === "areas"
          ? "area"
          : "floor"
    setDimensions(
      targetVisualization === "line" ? ["time", nextLocationDimension] : [nextLocationDimension],
    )
  }

  function selectPrimaryMetric(nextMetric: CustomMetric) {
    const nextMetadata = metricOptions.find((option) => option.key === nextMetric)
    setMetric(nextMetric)
    setMetricSelected(true)
    if (visualization === "bubble") setBubbleXSelected(true)
    const nextAggregationOptions = getAllowedAggregations(
      category,
      nextMetric,
      nextMetadata?.aggregations,
      averageAllowed,
    )
    const nextAggregation = resolveAggregation(nextAggregationOptions, aggregation)
    setAggregation(nextAggregation)
    if (visualization === "bubble") {
      const supportedMetrics = compatibleMetricOptions(nextMetric).filter((option) =>
        option.key !== nextMetric &&
        getAllowedAggregations(
          category,
          option.key,
          option.aggregations,
          averageAllowed,
        ).includes(nextAggregation),
      )
      const fallbackY = supportedMetrics.find((option) => option.key !== sizeMetric)
      const selectedYIsValid = supportedMetrics.some((option) =>
        option.key === secondaryMetric && option.key !== sizeMetric,
      )
      const nextY = selectedYIsValid ? secondaryMetric : fallbackY?.key
      if (nextY && nextY !== secondaryMetric) setSecondaryMetric(nextY)
      if (!nextY && bubbleYSelected) setBubbleYSelected(false)
      if (
        sizeMetric &&
        (sizeMetric === nextMetric ||
          sizeMetric === nextY ||
          !getAllowedAggregations(
            category,
            sizeMetric,
            metricOptions.find((option) => option.key === sizeMetric)?.aggregations,
            averageAllowed,
          ).includes(nextAggregation))
      ) setSizeMetric("")
    } else {
      const alternative = compatibleMetricOptions(nextMetric)
        .find((option) => option.key !== nextMetric)
      if (
        secondaryMetric === nextMetric ||
        !isMetricCompatible(secondaryMetric, nextMetric)
      ) {
        if (alternative) setSecondaryMetric(alternative.key)
      }
      if (
        sizeMetric === nextMetric ||
        (sizeMetric && (
          !isMetricCompatible(sizeMetric, nextMetric) ||
          sizeMetric === alternative?.key
        ))
      ) setSizeMetric("")
    }
  }

  function changeMetricAggregation(key: CustomMetric, nextAggregation: CustomAggregation) {
    if (key === metric) {
      changeAggregation(nextAggregation)
      return
    }
    if (!aggregationOptionsFor(key).includes(nextAggregation)) return
    setMetricAggregations((current) => ({ ...current, [key]: nextAggregation }))
  }

  function toggleMetricSelection(key: CustomMetric, checked: boolean) {
    if (checked) {
      if (!metricSelected) {
        selectPrimaryMetric(key)
        setExtraMetrics([])
        return
      }
      if (key === metric) return
      setExtraMetrics((current) => current.includes(key) ? current : [...current, key])
      return
    }
    if (key !== metric) {
      setExtraMetrics((current) => current.filter((selectedKey) => selectedKey !== key))
      return
    }
    const [nextPrimary, ...remaining] = additionalMetrics
    if (!nextPrimary) {
      setMetricSelected(false)
      return
    }
    setAggregation(aggregationFor(nextPrimary))
    setMetric(nextPrimary)
    setExtraMetrics(remaining)
    if (rankingMetric === key) setRankingMetric(nextPrimary)
  }

  function changeAggregation(nextAggregation: CustomAggregation) {
    if (!aggregationOptions.includes(nextAggregation)) return
    setAggregation(nextAggregation)
    const supportedMetrics = compatibleMetricOptions(metric).filter((option) =>
      option.key !== metric &&
      getAllowedAggregations(category, option.key, option.aggregations, averageAllowed)
        .includes(nextAggregation),
    )
    if (!supportedMetrics.some((option) => option.key === secondaryMetric)) {
      setSecondaryMetric(supportedMetrics[0]?.key ?? metric)
    }
    if (sizeMetric && !supportedMetrics.some((option) =>
      option.key === sizeMetric && option.key !== secondaryMetric,
    )) {
      setSizeMetric("")
    }
  }

  function updateAggregationForScope(
    scope: Partial<Omit<SpaceAverageScope, "visualization">>,
  ) {
    const allowed = getAllowedAggregations(
      category,
      metric,
      selectedMetricMetadata?.aggregations,
      averageScopeFor(scope),
    )
    if (allowed.length > 0) setAggregation((current) => resolveAggregation(allowed, current))
  }

  function toggleId(values: number[], id: number, setter: (next: number[]) => void) {
    setter(values.includes(id) ? values.filter((value) => value !== id) : [...values, id])
  }

  function selectTimePreset(preset: CustomTimePreset) {
    setTimePreset(preset)
    const presetGranularity: Record<Exclude<CustomTimePreset, "custom">, CustomGranularity> = {
      this_day: "day",
      this_week: "day",
      this_month: "month",
      this_year: "year",
    }
    if (preset !== "custom") {
      setRange(rangeForPreset(preset))
      setGranularity(presetGranularity[preset])
    } else {
      setGranularity("day")
    }
  }

  function shiftTimePeriod(direction: -1 | 1) {
    if (timePreset === "custom") return
    setRange((currentRange) => shiftTimeRange(currentRange, timePreset, direction))
  }

  async function showPreview() {
    const selectionIssue = chartSelectionIssue()
    if (selectionIssue) {
      setError(selectionIssue)
      return
    }
    if (visualization === "playback") {
      const rangeIssue = playbackRangeIssue()
      if (rangeIssue) {
        setError(rangeIssue)
        return
      }
      setIsLoading(true)
      setError(null)
      try {
        const frames = await fetchCustomPlaybackFrames(makePlaybackConfig())
        setPreview(null)
        setPreviewPlayback(frames)
        setStep(4)
      } catch (previewError) {
        setError(previewError instanceof Error ? previewError.message : "Playback preview failed.")
      } finally {
        setIsLoading(false)
      }
      return
    }
    setPreviewPlayback(null)
    if (comparisonMode !== "month_over_month" &&
      (!range.start || !range.end || range.start > range.end)) {
      setError("Choose a valid start and end date.")
      return
    }
    if (comparisonMode !== "month_over_month" &&
      locationSource === "custom" && isGroupLocation && validSelectedAreaGroupIds.length === 0) {
      setError("Select at least one available area group.")
      return
    }
    const bubbleDimensions: CustomDimension[] = category === "space"
      ? ["time", "floor", "area", "category_group"]
      : ["floor", "area", "category_group"]
    if (
      visualization === "bubble" &&
      !isQuadrantBubble &&
      !bubbleDimensions.some((dimension) => dimensions.includes(dimension))
    ) {
      setError(category === "space"
        ? "Select a time, floor, area, or group dimension to categorize the bubbles."
        : "Select a floor, area, or group dimension to categorize the bubbles.")
      return
    }
    const bubbleIssue = bubbleMetricIssue()
    if (bubbleIssue) {
      setError(bubbleIssue)
      return
    }
    if (
      visualization !== "kpi" &&
      visualization !== "heatmap" &&
      visualization !== "legacy_api" &&
      (comparisonMode === "location" && dimensions.length === 0)
    ) {
      setError("Select at least one comparison dimension.")
      return
    }
    const limitIssue = rankingLimitIssue()
    if (limitIssue) {
      setError(limitIssue)
      return
    }
    const query = makeQuery()
    const queryIssue = semanticQueryIssue(query.metrics)
    if (queryIssue) {
      setError(queryIssue)
      return
    }
    setIsLoading(true)
    setError(null)
    try {
      const result = visualization === "legacy_api" || visualization === "strategy_api"
        ? await runLegacyDashboardApi(legacyApiPath, query)
        : await runCustomDashboardQuery(query)
      setPreview(result)
      setStep(4)
    } catch (previewError) {
      setError(previewError instanceof Error ? previewError.message : "Preview failed.")
    } finally {
      setIsLoading(false)
    }
  }

  async function saveWidget() {
    if (!title.trim()) {
      setError("Enter a graph name before saving.")
      setStep(1)
      return
    }
    if (hasDuplicateTitle) {
      setError("A graph with this name already exists in this dashboard category. Choose a different name.")
      setStep(1)
      return
    }
    const selectionIssue = chartSelectionIssue()
    if (selectionIssue) {
      setError(selectionIssue)
      setStep(3)
      return
    }
    const limitIssue = rankingLimitIssue()
    if (limitIssue) {
      setError(limitIssue)
      setStep(3)
      return
    }
    if (comparisonMode !== "month_over_month" &&
      visualization !== "playback" && locationSource === "custom" &&
      isGroupLocation && validSelectedAreaGroupIds.length === 0) {
      setError("Select at least one available area group.")
      setStep(3)
      return
    }
    const queryConfig = makeQuery()
    const queryIssue = semanticQueryIssue(queryConfig.metrics)
    if (queryIssue) {
      setError(queryIssue)
      setStep(3)
      return
    }
    setIsLoading(true)
    setError(null)
    const input: CustomWidgetInput = {
      title: title.trim(),
      visualization: visualization!,
      page: category,
      query_config: queryConfig,
      chart_config: makeChartConfig(),
      ...(visualization === "playback" ? { playback_config: makePlaybackConfig() } : {}),
      ...(visualization === "legacy_api" || visualization === "strategy_api"
        ? { legacy_api_path: legacyApiPath }
        : {}),
    }
    try {
      if (widget) {
        await updateCustomWidget(widget.id, input)
      } else {
        let selectedDashboard = categoryDashboards.find(
          (dashboard) => String(dashboard.id) === targetDashboardId,
        )
        if (!selectedDashboard) {
          selectedDashboard = await createCustomDashboard({
            name: `${category === "energy" ? "Energy" : "Space"} Dashboard`,
            dashboard_type: category,
          })
        }
        await createCustomWidget(selectedDashboard.id, input)
      }
      onSaved()
      onClose()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save this chart.")
    } finally {
      setIsLoading(false)
    }
  }

  function goNext() {
    setError(null)
    if (step === 1) {
      if (!title.trim()) {
        setError("Enter a graph name.")
        return
      }
      if (hasDuplicateTitle) {
        setError("A graph with this name already exists in this dashboard category. Choose a different name.")
        return
      }
      setStep(2)
      return
    }
    if (step === 2) {
      if (!visualization) {
        setError("Please choose a visualization before continuing.")
        return
      }
      setStep(3)
      return
    }
    if (step === 3) {
      void showPreview()
      return
    }
    if (step === 4) {
      setStep(5)
    }
  }

  const steps = ["Widget Details", "Select Visualization", "Configure", "Preview", "Save"]

  return (
    <section className="custom-dashboard-page" aria-labelledby="custom-chart-builder-title">
      <nav className="custom-dashboard-page__breadcrumb" aria-label="Breadcrumb">
        <span>Settings</span>
        <span aria-hidden="true">/</span>
        <span>Widgets</span>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{widget ? "Edit Chart" : "New Chart"}</span>
      </nav>

      <header className="custom-dashboard-page__header">
        <div>
          <h1 id="custom-chart-builder-title">
            {widget ? "Edit" : "Create"} <span>Chart</span>
          </h1>
          <p>Design a data-backed chart for your Energy or Space dashboard.</p>
        </div>
        <div className="custom-dashboard-page__actions">
          <button type="button" className="custom-dashboard-page__cancel" onClick={onClose} disabled={isLoading}>
            Cancel
          </button>
          {step > 1 ? (
            <button type="button" className="custom-dashboard-page__cancel" onClick={() => setStep(step - 1)} disabled={isLoading}>
              Back
            </button>
          ) : null}
          {step < 5 ? (
            <button type="button" className="custom-dashboard-page__primary" onClick={goNext} disabled={isLoading}>
              {isLoading ? "Loading..." : step === 3 ? "Preview" : "Next"}
            </button>
          ) : (
            <button type="button" className="custom-dashboard-page__primary" onClick={() => void saveWidget()} disabled={isLoading}>
              {isLoading ? "Saving..." : widget ? "Save changes" : "Save chart"}
            </button>
          )}
        </div>
      </header>

      <nav className="custom-dashboard-steps" aria-label="Chart builder steps">
        {steps.map((label, index) => (
          <div className={`custom-dashboard-steps__item${step === index + 1 ? " is-active" : ""}${step > index + 1 ? " is-complete" : ""}`} key={label}>
            <span>{step > index + 1 ? "✓" : index + 1}</span>
            <small>{label}</small>
          </div>
        ))}
      </nav>

      <div className="custom-dashboard-page__content">
        {error ? <p className="custom-dashboard-page__error" role="alert">{error}</p> : null}
        <div className="custom-dashboard-builder__body">
          {step === 1 ? (
            <div className="custom-dashboard-form">
              <label>
                Widget Name
                <input
                  autoFocus
                  maxLength={120}
                  value={title}
                  onChange={(event) => {
                    setTitle(event.target.value)
                    setError(null)
                  }}
                  aria-invalid={hasDuplicateTitle}
                  placeholder={category === "energy" ? "Energy Consumption Trend" : "Occupancy by Floor"}
                />
                {hasDuplicateTitle ? (
                  <small className="custom-dashboard-page__error" role="alert">
                    This graph name is already in use in this category.
                  </small>
                ) : null}
              </label>
              <label>
                Widget category
                <CustomWidgetSelect
                  value={category}
                  disabled={Boolean(widget)}
                  options={[
                    { value: "energy", label: "Energy" },
                    { value: "space", label: "Space Utilization" },
                  ]}
                  onChange={(value) => {
                    const next = value as CustomDashboardType
                    setCategory(next)
                    setMetric(getDefaultMetric(next))
                    setMetricSelected(false)
                    setExtraMetrics([])
                    setMetricAggregations({})
                    setLegacyApiPath(getDefaultLegacyApiPath(next))
                    setSecondaryMetric(next === "energy" ? "savings" : "occupied_hours")
                    setSizeMetric("")
                    setPlaybackMetric(next === "energy" ? "consumption" : "occupancy")
                    setPlaybackMetricSelected(false)
                    setAggregation("SUM")
                    setDimensions(["time"])
                    setGranularity("day")
                  }}
                />
                <small>Charts are stored with the selected dashboard category.</small>
              </label>
            </div>
          ) : null}

          {step === 2 ? (
            <div>
              <p className="custom-dashboard-step-description">Choose a chart or floor-plan visualization.</p>
              <div className="custom-dashboard-picker-tabs" role="tablist" aria-label="Visualization groups">
                <button
                  type="button"
                  role="tab"
                  aria-selected={pickerGroup === "charts"}
                  className={pickerGroup === "charts" ? "is-active" : ""}
                  onClick={() => setPickerGroup("charts")}
                >
                  Charts
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={pickerGroup === "floor"}
                  className={pickerGroup === "floor" ? "is-active" : ""}
                  onClick={() => setPickerGroup("floor")}
                >
                  Floor Plan
                </button>
              </div>
              <div className="custom-dashboard-visualizations">
                {(pickerGroup === "charts" ? VISUALIZATIONS : FLOOR_VISUALIZATIONS).map((item) => (
                  <button
                    type="button"
                    key={item.key}
                    className={`custom-dashboard-visualization${visualization === item.key ? " is-selected" : ""}`}
                    aria-pressed={visualization === item.key}
                    onClick={() => {
                      if (item.key === "bubble" && visualization !== "bubble") {
                        setBubbleXSelected(false)
                        setBubbleYSelected(false)
                      }
                      setVisualization(item.key)
                      if (item.key === "bubble") {
                        setDimensions(["area"])
                        if (category === "space") setAggregation("SUM")
                      }
                      if (item.key === "heatmap") {
                        setDimensions(["time"])
                        setRankingEnabled(false)
                      }
                      if (item.key === "line") {
                        setDimensions(
                          locationType === "special_groups" || locationType === "user_groups"
                            ? ["time", "category_group"]
                            : locationType === "areas"
                              ? ["time", "area"]
                              : locationType === "floors"
                                ? ["time", "floor"]
                                : ["time"],
                        )
                      }
                      if (item.key === "playback") {
                        const nextPlaybackMetric = category === "energy"
                          ? playbackMetric === "occupancy" ? "consumption" : playbackMetric
                          : "occupancy"
                        setPlaybackMetric(nextPlaybackMetric)
                        setMetric(nextPlaybackMetric)
                        setAggregation(nextPlaybackMetric === "occupancy" ? "AVG" : "SUM")
                      }
                      if (!supportsMultipleMetrics(category, item.key)) setExtraMetrics([])
                      if (
                        getLockedComparisonMode(category, item.key) === "location" &&
                        selectedComparisonMode !== "location"
                      ) {
                        changeComparisonMode("location", item.key)
                      }
                      if (
                        item.key === "line" &&
                        locationSource === "dashboard" &&
                        selectedComparisonMode !== "time"
                      ) {
                        changeComparisonMode("time", item.key)
                      }
                    }}
                  >
                    <strong>{item.label}</strong>
                    <span>{item.description}</span>
                  </button>
                ))}
              </div>
              {pickerGroup === "charts" ? (
                <div className="custom-dashboard-legacy-action">
                  <span>Existing API widgets</span>
                  <button
                    type="button"
                    className="custom-dashboard-link"
                    onClick={() => {
                      setVisualization("legacy_api")
                      setLegacyApiPath(getDefaultLegacyApiPath(category))
                      setStep(3)
                    }}
                  >
                    Choose an existing API widget
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {step === 3 ? (
            <div className="custom-dashboard-config">
              {visualization === "playback" ? (
                <div className="custom-dashboard-form__grid">
                  <label>
                    {playbackAreaSource === "dashboard" ? "Floor (optional)" : "Floor"}
                    <CustomWidgetSelect
                      value={playbackFloorId}
                      onChange={setPlaybackFloorId}
                      options={[
                        {
                          value: "",
                          label: playbackAreaSource === "dashboard" ? "Use dashboard floor filter" : "Select a floor",
                        },
                        ...floors.map((floor) => ({ value: String(floor.id), label: floor.name })),
                      ]}
                    />
                  </label>
                  <label>
                    {category === "energy" ? "Energy metric" : "Space utilization metric"}
                    <CustomWidgetSelect
                      value={playbackMetricSelected ? playbackMetric : ""}
                      placeholder="Select metric"
                      onChange={(value) => {
                        const nextMetric = value as typeof playbackMetric
                        setPlaybackMetric(nextMetric)
                        setPlaybackMetricSelected(true)
                        setMetric(nextMetric)
                        setAggregation(
                          nextMetric === "average_power" || nextMetric === "occupancy" ? "AVG" : "SUM",
                        )
                      }}
                      options={category === "energy"
                        ? metricOptions
                          .filter((option) =>
                            option.key === "consumption" || option.key === "savings",
                          )
                          .map((option) => ({
                            value: option.key,
                            label: `${option.label} (${option.unit})`,
                          }))
                        : [{ value: "occupancy", label: "Occupancy status" }]}
                    />
                  </label>
                  <fieldset>
                    <legend>Time source</legend>
                    {([
                      ["dashboard", "Dashboard Filter"],
                      ["custom", "Custom"],
                    ] as const).map(([value, label]) => (
                      <label className="custom-dashboard-check custom-dashboard-source-check" key={value}>
                        <input
                          type="radio"
                          name="custom-playback-time-source"
                          checked={playbackTimeSource === value}
                          onChange={() => setPlaybackTimeSource(value)}
                        />
                        {label}
                      </label>
                    ))}
                  </fieldset>
                  {playbackTimeSource === "custom" ? (
                    <>
                      <div className="custom-dashboard-playback-duration">
                        <label>
                          Duration
                          <CustomWidgetSelect
                            value={playbackTimePreset}
                            onChange={(value) => selectPlaybackTimePreset(value as CustomPlaybackTimePreset)}
                            options={[
                              { value: "day", label: "This Day" },
                              { value: "week", label: "This Week" },
                              { value: "month", label: "This Month" },
                              { value: "year", label: "This Year" },
                              { value: "custom", label: "Custom period" },
                            ]}
                          />
                        </label>
                        {playbackTimePreset !== "custom" ? (
                          <div className="energy-tab-header__pill energy-tab-header__pill--date custom-dashboard-playback-period-nav">
                            <button
                              type="button"
                              className="energy-tab-header__date-nav"
                              aria-label="Previous period"
                              onClick={() => shiftPlaybackRange(-1)}
                            >
                              <ChevronLeft size={16} />
                            </button>
                            <span className="energy-tab-header__date-label">
                              {formatPlaybackPeriodLabel(
                                playbackTimePreset,
                                customPlaybackTimeRange(playbackTimePreset, playbackRange),
                              )}
                            </span>
                            <button
                              type="button"
                              className="energy-tab-header__date-nav"
                              aria-label="Next period"
                              disabled={customPlaybackTimeRange(playbackTimePreset, playbackRange).end >= isoDate(new Date())}
                              onClick={() => shiftPlaybackRange(1)}
                            >
                              <ChevronRight size={16} />
                            </button>
                          </div>
                        ) : null}
                      </div>
                      {playbackTimePreset === "custom" ? (
                        <>
                          <label>
                            Start date
                            <input
                              type="date"
                              value={playbackRange.start}
                              onChange={(event) => setPlaybackRange({ ...playbackRange, start: event.target.value })}
                            />
                          </label>
                          <label>
                            End date
                            <input
                              type="date"
                              value={playbackRange.end}
                              onChange={(event) => setPlaybackRange({ ...playbackRange, end: event.target.value })}
                            />
                          </label>
                        </>
                      ) : null}
                    </>
                  ) : null}
                  <fieldset>
                    <legend>Area source</legend>
                    {([
                      ["dashboard", "Dashboard Filter"],
                      ["custom", "Custom"],
                    ] as const).map(([value, label]) => (
                      <label className="custom-dashboard-check custom-dashboard-source-check" key={value}>
                        <input
                          type="radio"
                          name="custom-playback-area-source"
                          checked={playbackAreaSource === value}
                          onChange={() => setPlaybackAreaSource(value)}
                        />
                        {label}
                      </label>
                    ))}
                    {playbackAreaSource === "dashboard" ? (
                      <p className="custom-dashboard-step-description">
                        {playbackFloorId
                          ? "Dashboard area filters further restrict the selected playback floor. If the dashboard excludes this floor, playback has no matching areas."
                          : "With no floor selected, playback shows the dashboard's first filtered floor, or the first available floor when the dashboard shows all floors. The preview uses the first available floor."}
                      </p>
                    ) : null}
                  </fieldset>
                  <label>
                    Frame interval
                    <CustomWidgetSelect
                      value={playbackInterval}
                      onChange={(value) => setPlaybackInterval(value as typeof playbackInterval)}
                      options={[
                        { value: "15m", label: "15 minutes" },
                        { value: "1h", label: "1 hour" },
                        { value: "1d", label: "1 day" },
                      ]}
                    />
                  </label>
                  <label>
                    Playback speed
                    <CustomWidgetSelect
                      value={String(playbackSpeed)}
                      onChange={(value) => setPlaybackSpeed(Number(value) as typeof playbackSpeed)}
                      options={[0.5, 1, 2, 4, 6, 8, 10, 12, 14, 16].map((speed) => ({
                        value: String(speed),
                        label: `${speed}x`,
                      }))}
                    />
                  </label>
                  <p className="custom-dashboard-step-description">
                    {category === "energy"
                      ? "Historical area-level Energy values use a Wh or W color scale; areas without a sample are shown as no data. Preset durations include today, this week, month, or year; custom periods are limited to 7 days."
                      : "Each area's latest occupancy status in the selected interval is colored independently. Unknown or missing statuses are transparent. Preset durations include today, this week, month, or year; custom periods are limited to 7 days."}
                  </p>
                </div>
              ) : (
              <>
              {category === "space" &&
              (visualization === "bar" || visualization === "table") ? (
                <aside className="custom-dashboard-step-description" aria-label="Location ranking setup">
                  For area-based usage rankings, choose Utilization Percentage and Average Utilization if available.
                  Select Compare areas, set Location type to Areas, and choose the areas to include. Enable Ranking
                  and set a limit if desired. Create one widget with Highest first and another with Lowest first
                  to show Most and Least Used Spaces separately.
                </aside>
              ) : null}
              {visualization === "legacy_api" || visualization === "strategy_api" ? (
                <label>
                  Existing API source
                  <CustomWidgetSelect
                    value={legacyApiPath}
                    onChange={(value) => {
                      const path = value as CustomLegacyApiPath
                      setLegacyApiPath(path)
                      if (path === "/dashboard/saving_by_stratergy") {
                        setVisualization("strategy_api")
                        setLocationType("floors")
                        setSelectedAreaGroupIds([])
                        setDimensions(["time"])
                        setRankingEnabled(false)
                      } else {
                        setVisualization("legacy_api")
                      }
                    }}
                    options={category === "energy"
                      ? [
                        { value: "/dashboard/energy_consumption", label: "Energy consumption" },
                        { value: "/dashboard/energy_savings", label: "Energy savings" },
                        { value: "/dashboard/saving_by_stratergy", label: "Savings by Strategy" },
                      ]
                      : [{ value: "/dashboard/instant_occupancy_count", label: "Instant occupancy count" }]}
                  />
                  <small>Choose an existing endpoint. Available display options depend on the API response.</small>
                </label>
              ) : null}
              {visualization === "strategy_api" ? (
                <label>
                  Strategy chart
                  <CustomWidgetSelect
                    value={strategyPresentation}
                    onChange={(value) => setStrategyPresentation(value as "pie" | "bar" | "table")}
                    options={[
                      { value: "pie", label: "Pie chart" },
                      { value: "bar", label: "Bar chart" },
                      { value: "table", label: "Table" },
                    ]}
                  />
                  <small>Uses the existing Savings by Strategy API and the selected time and area filters.</small>
                </label>
              ) : visualization === "kpi" && hasLocationComparison ? (
                <fieldset>
                  <legend>Highest &amp; Lowest</legend>
                  <label className="custom-dashboard-check">
                    <input
                      type="checkbox"
                      checked={showLocationExtremes}
                      onChange={(event) => setShowLocationExtremes(event.target.checked)}
                    />
                    Show Highest &amp; Lowest
                  </label>
                  <small>Shows the selected locations with their values. All locations are included; no result limit applies.</small>
                </fieldset>
              ) : visualization === "heatmap" ? null : isQuadrantBubble ? (
                <p className="custom-dashboard-step-description">
                  Each bubble represents an area from the selected floor and area scope. Areas from multiple floors share one canvas, with each floor plan scaled to the same quadrant layout. Bubble position comes from the area polygon center; X/Y metrics are shown in tooltips and do not determine position.
                </p>
              ) : lockedComparisonMode === "location" ? (
                <p className="custom-dashboard-step-description">
                  Pie charts slice by location. Choose the location type and scope below; select at least two floors or areas, or leave them unchecked to include all.
                </p>
              ) : ["line", "bar", "pie", "table"].includes(visualization ?? "") ? (
                <>
                  <fieldset>
                    <legend>Compare along</legend>
                    {getComparisonModeOptions(category, visualization).map((mode) => (
                      <label className="custom-dashboard-check" key={mode}>
                        <input
                          type="radio"
                          name="custom-chart-comparison-mode"
                          checked={comparisonMode === mode}
                          disabled={locationSource === "dashboard" &&
                            !(dashboardLocationCompareAllowed && mode !== "month_over_month")}
                          onChange={() => changeComparisonMode(mode)}
                        />
                        {COMPARISON_MODE_LABELS[mode]}
                      </label>
                    ))}
                  </fieldset>
                  {locationSource === "dashboard" && dashboardLocationCompareAllowed ? (
                    <p className="custom-dashboard-step-description">
                      {comparisonMode === "location"
                        ? "Compare locations shows one result per floor from the dashboard’s floor and area filters; when areas are selected, each floor uses only those areas."
                        : "Results are grouped over time. Choose Compare locations to show one result per floor from the dashboard filters."}{" "}
                      Month over Month requires the Custom Area source.
                    </p>
                  ) : locationSource === "dashboard" ? (
                    <p className="custom-dashboard-step-description">
                      Compare Along is locked while Area source follows dashboard filters. Choose Custom Area source below to configure a chart-specific comparison.
                    </p>
                  ) : comparisonMode === "month_over_month" ? (
                    <p className="custom-dashboard-step-description">
                      Compares the previous calendar month with the current calendar month. Effective query range: {currentCalendarMonthRange().start} to {currentCalendarMonthRange().end}. Custom date ranges and location scopes are not used for this comparison.
                    </p>
                  ) : comparisonMode === "location" ? (
                    <p className="custom-dashboard-step-description">
                      Choose a location type and scope below. Ranking is available only for supported charts when Compare locations is selected.
                    </p>
                  ) : (
                    <p className="custom-dashboard-step-description">
                      Results are grouped over time using the selected duration, granularity, and date range.
                    </p>
                  )}
                </>
              ) : null}

              {rankingControlsVisible ? (
                <fieldset>
                  <legend>Ranking</legend>
                  <label className="custom-dashboard-check">
                    <input
                      type="checkbox"
                      checked={rankingIsEnabled}
                      onChange={(event) => {
                        const enabled = event.target.checked
                        setRankingEnabled(enabled)
                        if (enabled && !rankingMetricOptions.some((option) => option.key === rankingMetric)) {
                          setRankingMetric(metric)
                        }
                        if (enabled && visualization !== "kpi") {
                          setDimensions((current) => {
                            const locations = current.filter((dimension) => dimension !== "time")
                            return locations.some((dimension) =>
                              dimension === "floor" || dimension === "area" || dimension === "category_group",
                            )
                              ? locations
                              : [...locations, "area"]
                          })
                        }
                        if (enabled && visualization === "kpi") setShowLocationExtremes(true)
                      }}
                    />
                    Rank location results
                  </label>
                  {rankingIsEnabled ? (
                    <div className="custom-dashboard-form__grid">
                      {rankingMode === "standard" ? (
                        <label>
                          Order
                          <CustomWidgetSelect
                            value={rankingDirection}
                            onChange={(value) => setRankingDirection(value as "highest" | "lowest")}
                            options={[
                              { value: "highest", label: "Highest first" },
                              { value: "lowest", label: "Lowest first" },
                            ]}
                          />
                        </label>
                      ) : null}
                      <label>
                        Ranking metric
                        <CustomWidgetSelect
                          value={selectedRankingMetric}
                          onChange={(value) => setRankingMetric(value as CustomMetric)}
                          options={rankingMetricOptions.map((option) => ({
                            value: option.key,
                            label: `${option.label} (${option.unit})`,
                          }))}
                        />
                      </label>
                      <label>
                        Result limit (optional)
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={rankingLimit}
                          onChange={(event) => setRankingLimit(event.target.value)}
                          placeholder="All results"
                        />
                      </label>
                    </div>
                  ) : null}
                  <p className="custom-dashboard-step-description">
                    {rankingMode === "top_n_only"
                      ? "Pie charts rank location results from highest to lowest. Set a limit to show only the top results."
                      : "Ranking applies to floor, area, or group comparisons and disables trend-over-time grouping. Create separate highest-first and lowest-first widgets to show both ends."}
                  </p>
                </fieldset>
              ) : null}

              <div className="custom-dashboard-form__grid">
                {usesSemanticQuery && !isLoading && datasetMetrics.length === 0 ? (
                  <p className="custom-dashboard-page__error" role="alert">
                    The selected dataset has no metric metadata from the backend. Reload the builder or contact an administrator; metric and aggregation choices cannot be safely inferred.
                  </p>
                ) : null}
                {usesPerMetricAggregation ? (
                  <>
                    {multiMetricEnabled ? (
                      <fieldset className="custom-dashboard-metric-picker">
                        <legend>Metrics</legend>
                        <small>Choose one or more metrics.</small>
                        <div className="custom-dashboard-metric-picker__options">
                          {selectableMetricOptions.map((option) => (
                            <label className="custom-dashboard-check" key={option.key}>
                              <input
                                type="checkbox"
                                checked={selectedMetricKeys.includes(option.key)}
                                onChange={(event) => toggleMetricSelection(option.key, event.target.checked)}
                              />
                              {`${option.label} (${option.unit})`}
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    ) : (
                      <label className="custom-dashboard-metric-picker">
                        Metric
                        <CustomWidgetSelect
                          value={metricSelected ? metric : ""}
                          placeholder="Select metric"
                          onChange={(value) => selectPrimaryMetric(value as CustomMetric)}
                          options={selectableMetricOptions.map((option) => ({
                            value: option.key,
                            label: `${option.label} (${option.unit})`,
                          }))}
                        />
                      </label>
                    )}
                    <fieldset className="custom-dashboard-metric-picker">
                      <legend>Aggregation</legend>
                      <small>Choose how each metric is calculated.</small>
                      {selectedMetricKeys.length === 0 ? (
                        <p className="custom-dashboard-step-description">
                          Select a metric to choose its calculation.
                        </p>
                      ) : null}
                      {selectedMetricKeys.map((key) => {
                        const definition = metricOptions.find((option) => option.key === key)
                        const options = aggregationOptionsFor(key)
                        const currentAggregation = aggregationFor(key)
                        return (
                          <div
                            className="custom-dashboard-aggregation-group"
                            key={key}
                            role="radiogroup"
                            aria-label={`${definition?.label ?? key} aggregation`}
                          >
                            <strong>{definition?.label ?? key}</strong>
                            {options.length === 0 ? (
                              <small className="custom-dashboard-page__error" role="alert">
                                {definition
                                  ? "No aggregation is available for this metric in the selected chart and location context."
                                  : "Aggregation metadata for this metric is unavailable from the server."}
                              </small>
                            ) : options.map((value) => (
                              <label className="custom-dashboard-check" key={value}>
                                <input
                                  type="radio"
                                  name={`custom-chart-aggregation-${key}`}
                                  checked={currentAggregation === value}
                                  disabled={options.length <= 1}
                                  onChange={() => changeMetricAggregation(key, value)}
                                />
                                {getAggregationLabel(category, key, value)}
                              </label>
                            ))}
                          </div>
                        )
                      })}
                      {category === "space" && !averageAllowed && selectedMetricKeys.some((key) =>
                        metricOptions.find((option) => option.key === key)?.aggregations.includes("AVG"),
                      ) ? (
                        <small>
                          Average is available when the location type is Areas, Special groups, or User groups in a custom location scope.
                        </small>
                      ) : null}
                    </fieldset>
                  </>
                ) : visualization !== "legacy_api" && visualization !== "strategy_api" ? (
                  <>
                <label>
                  {visualization === "bubble"
                    ? isQuadrantBubble ? "Primary metric" : "X-axis metric"
                    : "Metric"}
                  <CustomWidgetSelect
                    value={!metricSelected || (visualization === "bubble" && !bubbleXSelected) ? "" : metric}
                    placeholder="Select metric"
                    onChange={(value) => selectPrimaryMetric(value as CustomMetric)}
                    options={selectableMetricOptions.map((option) => ({
                      value: option.key,
                      label: `${option.label} (${option.unit})`,
                    }))}
                  />
                </label>
                <label>
                  Aggregation
                  <CustomWidgetSelect
                    value={aggregationSelected ? effectiveAggregation : ""}
                    placeholder="Select aggregation"
                    disabled={!metricSelected || aggregationOptions.length <= 1}
                    onChange={(value) => changeAggregation(value as CustomAggregation)}
                    options={aggregationOptions.map((value) => ({
                      value,
                      label: getAggregationLabel(category, metric, value),
                    }))}
                  />
                  {metricSelected && aggregationOptions.length === 0 ? (
                    <small className="custom-dashboard-page__error" role="alert">
                      {selectedMetricMetadata
                        ? "No aggregation is available for this metric in the selected chart and location context."
                        : "Aggregation metadata for this metric is unavailable from the server."}
                    </small>
                  ) : null}
                  {category === "space" &&
                  (metric === "utilization_percentage" ||
                    metric === "occupied_hours" ||
                    metric === "availability_percentage") &&
                  selectedMetricMetadata?.aggregations.includes("AVG") &&
                  aggregationOptions.every((option) => option !== "AVG") ? (
                    <small className="custom-dashboard-step-description">
                      Average aggregation is available only when one or more specific Areas are selected in a custom location scope. Area groups do not qualify.
                    </small>
                  ) : null}
                </label>
                  </>
                ) : null}
                {category === "space" &&
                (selectedMetricKeys.includes("utilization_percentage") ||
                  selectedMetricKeys.includes("occupied_hours")) ? (
                  <p className="custom-dashboard-step-description">
                    Utilization is occupied time divided by recorded occupied and unoccupied time; unknown intervals are excluded. Occupied time is shown in hours.
                  </p>
                ) : null}
                {category === "space" && selectedMetricKeys.includes("availability_percentage") ? (
                  <p className="custom-dashboard-step-description">
                    Observed availability is derived from occupancy intervals (available time minus occupied time); it is not calendar or reservation availability.
                  </p>
                ) : null}
                {visualization === "heatmap" ? (
                  <p className="custom-dashboard-step-description">
                    Heat maps use hourly data for ranges up to seven days and daily calendar cells for longer ranges. The selected area scope is aggregated; selected groups are combined into one grid.
                  </p>
                ) : null}
                {visualization === "bubble" ? (
                  <>
                    <label>
                      {isQuadrantBubble ? "Secondary metric (shown on hover)" : "Y-axis metric"}
                      <CustomWidgetSelect
                        value={bubbleYSelected ? secondaryMetric : ""}
                        placeholder="Select metric"
                        onChange={(value) => {
                          const nextMetric = value as CustomMetric
                          setSecondaryMetric(nextMetric)
                          setBubbleYSelected(true)
                          if (sizeMetric === nextMetric) setSizeMetric("")
                        }}
                        options={compatibleMetricOptions()
                          .filter((option) => getAllowedAggregations(
                            category,
                            option.key,
                            option.aggregations,
                            averageAllowed,
                          ).includes(effectiveAggregation))
                          .map((option) => ({
                            value: option.key,
                            label: `${option.label} (${option.unit})`,
                            disabled: bubbleXSelected && option.key === metric,
                          }))}
                      />
                    </label>
                    <label>
                      Bubble size (optional)
                      <CustomWidgetSelect
                        value={sizeMetric}
                        onChange={(value) => setSizeMetric(value as CustomMetric | "")}
                        options={[
                          { value: "", label: "Select metric (optional)" },
                          ...compatibleMetricOptions()
                          .filter((option) => getAllowedAggregations(
                            category,
                            option.key,
                            option.aggregations,
                            averageAllowed,
                          ).includes(effectiveAggregation))
                          .map((option) => ({
                            value: option.key,
                            label: `${option.label} (${option.unit})`,
                            disabled: (bubbleXSelected && option.key === metric) ||
                              (bubbleYSelected && option.key === secondaryMetric),
                          })),
                        ]}
                      />
                    </label>
                    <p className="custom-dashboard-step-description">
                      {isQuadrantBubble
                        ? "Bubbles are placed at each area's location on its floor plan; metrics never change position. Bubble size follows the primary metric unless a bubble size metric is selected. All selected metrics are shown when you hover a bubble."
                        : "Bubble size can use a metric from the dataset only; raw floor or area size is not available in the backend metric catalog."}
                    </p>
                  </>
                ) : null}
              </div>

              {comparisonMode !== "month_over_month" ? (
              <>
              <fieldset>
                <legend>Time source</legend>
                {([
                  ["dashboard", "Dashboard Filter"],
                  ["custom", "Custom"],
                ] as const).map(([value, label]) => (
                  <label className="custom-dashboard-check" key={value}>
                    <input
                      type="radio"
                      name="custom-chart-time-source"
                      checked={timeSource === value}
                      onChange={() => setTimeSource(value)}
                    />
                    {label}
                  </label>
                ))}
              </fieldset>

              {timeSource === "custom" ? (
                <div className="custom-dashboard-form__grid">
                  {timePreset === "custom" ? (
                    <label>
                      Duration
                      <CustomWidgetSelect
                        value={timePreset}
                        onChange={(value) => selectTimePreset(value as CustomTimePreset)}
                        options={[
                          { value: "this_day", label: "Day" },
                          { value: "this_week", label: "Weekly" },
                          { value: "this_month", label: "Monthly" },
                          { value: "this_year", label: "Yearly" },
                          { value: "custom", label: "Custom period" },
                        ]}
                      />
                    </label>
                  ) : (
                    <div className="custom-dashboard-duration-row">
                      <label>
                        Duration
                        <CustomWidgetSelect
                          value={timePreset}
                          onChange={(value) => selectTimePreset(value as CustomTimePreset)}
                          options={[
                            { value: "this_day", label: "Day" },
                            { value: "this_week", label: "Weekly" },
                            { value: "this_month", label: "Monthly" },
                            { value: "this_year", label: "Yearly" },
                            { value: "custom", label: "Custom period" },
                          ]}
                        />
                      </label>
                      <div className="energy-tab-header__pill energy-tab-header__pill--date custom-dashboard-playback-period-nav">
                        <button
                          type="button"
                          className="energy-tab-header__date-nav"
                          aria-label="Previous period"
                          onClick={() => shiftTimePeriod(-1)}
                        >
                          <ChevronLeft size={16} />
                        </button>
                        <span className="energy-tab-header__date-label">
                          {formatTimeRangeLabel(timePreset, range)}
                        </span>
                        <button
                          type="button"
                          className="energy-tab-header__date-nav"
                          aria-label="Next period"
                          disabled={range.end >= isoDate(new Date())}
                          onClick={() => shiftTimePeriod(1)}
                        >
                          <ChevronRight size={16} />
                        </button>
                      </div>
                    </div>
                  )}
                  {timePreset === "custom" ? (
                    <>
                      <label>
                        Start date
                        <input
                          type="date"
                          value={range.start}
                          onChange={(event) => {
                            setTimePreset("custom")
                            setRange({ ...range, start: event.target.value })
                          }}
                        />
                      </label>
                      <label>
                        End date
                        <input
                          type="date"
                          value={range.end}
                          onChange={(event) => {
                            setTimePreset("custom")
                            setRange({ ...range, end: event.target.value })
                          }}
                        />
                      </label>
                    </>
                  ) : null}
                </div>
              ) : null}

              </>
              ) : (
                <p className="custom-dashboard-step-description">
                  Month over Month compares the previous and current calendar months ({currentCalendarMonthRange().start} to {currentCalendarMonthRange().end}). Custom date and dashboard time filters are not applied.
                </p>
              )}

              {comparisonMode !== "month_over_month" ? (
              <>
              <fieldset>
                <legend>Area source</legend>
                {([
                  ["dashboard", "Dashboard Filter"],
                  ["custom", "Custom"],
                ] as const).map(([value, label]) => (
                  <label className="custom-dashboard-check" key={value}>
                    <input
                      type="radio"
                      name="custom-chart-location-source"
                      checked={locationSource === value}
                      onChange={() => {
                        setLocationSource(value)
                        const keepsLocationCompare = dashboardLocationCompareAllowed &&
                          selectedComparisonMode === "location"
                        if (
                          value === "dashboard" &&
                          !lockedComparisonMode &&
                          visualization !== "bubble" &&
                          selectedComparisonMode !== "time" &&
                          !keepsLocationCompare
                        ) {
                          changeComparisonMode("time")
                        }
                        if (value === "dashboard" && keepsLocationCompare) {
                          setDimensions(["floor"])
                        }
                        updateAggregationForScope({ locationSource: value })
                        if (value === "dashboard" && hasGroupLocationType) {
                          setLocationType("floors")
                          setSelectedAreaGroupIds([])
                          setDimensions(visualization === "line" ? ["time", "floor"] : ["floor"])
                        }
                      }}
                    />
                    {label}
                  </label>
                ))}
                {locationSource === "dashboard" ? (
                  <p className="custom-dashboard-step-description">
                    This widget follows the active dashboard’s floor and area filters. Group comparisons require the Custom source. Space average aggregation requires a custom Areas, Special groups, or User groups scope; dashboard filters do not qualify.
                  </p>
                ) : locationType === "areas" ? (
                  <p className="custom-dashboard-step-description">
                    Select the floors and, when shown, the specific areas to include. Then choose Compare areas to rank or compare the selected spaces.
                  </p>
                ) : null}
              </fieldset>

              {locationSource === "custom" ? (
              <fieldset>
                <legend>Optional location scope</legend>
                <label>
                  Location type
                  <CustomWidgetSelect
                    className="custom-dashboard-location-type-select"
                    value={locationType}
                    onChange={(value) => {
                      const nextType = value as CustomLocationType
                      const nextIsGroup = nextType === "special_groups" || nextType === "user_groups"
                      const nextDimensions: CustomDimension[] =
                        visualization === "bubble"
                          ? nextIsGroup
                            ? ["category_group"]
                            : [
                              dimensions.find((dimension) =>
                                dimension === "time" || dimension === "floor" || dimension === "area",
                              ) ?? (nextType === "areas" ? "area" : "floor"),
                            ]
                          : nextIsGroup
                            ? visualization === "line" ? ["time", "category_group"] : ["category_group"]
                            : nextType === "areas"
                              ? visualization === "line" ? ["time", "area"] : ["time"]
                              : nextType === "floors" && visualization === "line"
                                ? ["time", "floor"]
                                : ["time"]
                      setLocationType(nextType)
                      setSelectedAreaGroupIds([])
                      setDimensions(nextDimensions)
                      updateAggregationForScope({ locationType: nextType })
                    }}
                    options={[
                      { value: "floors", label: "Floors" },
                      { value: "areas", label: "Areas" },
                      { value: "special_groups", label: "Special groups" },
                      { value: "user_groups", label: "User groups" },
                    ].filter((option) =>
                      (visualization !== "strategy_api" && visualization !== "legacy_api") ||
                      option.value === "floors" ||
                      option.value === "areas",
                    )}
                  />
                </label>
                <p className="custom-dashboard-step-description">
                  {(locationType === "special_groups" || locationType === "user_groups") &&
                    visualization === "heatmap"
                    ? "Select groups to include."
                    : locationType === "special_groups" || locationType === "user_groups"
                    ? "Select groups to compare. Areas belonging to multiple groups contribute to each selected group."
                    : "Leave all locations unchecked to use locations allowed for your account."}
                </p>
                {category === "space" && locationType === "user_groups" ? (
                  <p className="custom-dashboard-step-description">
                    Meeting-room type and pax comparisons use configured user groups and their area membership; room type and capacity are not native backend dimensions.
                  </p>
                ) : null}
                <div className="custom-dashboard-location-list">
                  {locationType === "floors" || locationType === "areas" ? floors.map((floor) => (
                    <div className="custom-dashboard-location" key={floor.id}>
                      <label className="custom-dashboard-check">
                        <input
                          type="checkbox"
                          checked={selectedFloorIds.includes(floor.id)}
                          onChange={() => {
                            const nextFloorIds = selectedFloorIds.includes(floor.id)
                              ? selectedFloorIds.filter((value) => value !== floor.id)
                              : [...selectedFloorIds, floor.id]
                            setSelectedFloorIds(nextFloorIds)
                            if (!nextFloorIds.includes(floor.id)) {
                              const floorAreaIds = new Set(floor.areas.map((area) => area.id))
                              const nextAreaIds = selectedAreaIds.filter(
                                (areaId) => !floorAreaIds.has(areaId),
                              )
                              setSelectedAreaIds(nextAreaIds)
                              updateAggregationForScope({ selectedAreaIds: nextAreaIds })
                            }
                          }}
                        />
                        {floor.name}
                      </label>
                      {locationType === "areas" && selectedFloorIds.includes(floor.id)
                        ? floor.areas.map((area) => (
                        <label className="custom-dashboard-check custom-dashboard-check--nested" key={area.id}>
                          <input
                            type="checkbox"
                            checked={selectedAreaIds.includes(area.id)}
                            onChange={() => {
                              const nextAreaIds = selectedAreaIds.includes(area.id)
                                ? selectedAreaIds.filter((areaId) => areaId !== area.id)
                                : [...selectedAreaIds, area.id]
                              setSelectedAreaIds(nextAreaIds)
                              updateAggregationForScope({ selectedAreaIds: nextAreaIds })
                            }}
                          />
                          {area.name}
                        </label>
                      )) : null}
                    </div>
                  )) : null}
                  {(locationType === "special_groups" || locationType === "user_groups"
                    ? locationType === "special_groups" ? specialGroups : userGroups
                    : []).map((group) => (
                    <label className="custom-dashboard-check" key={group.id}>
                      <input
                        type="checkbox"
                        checked={selectedAreaGroupIds.includes(group.id)}
                        onChange={() => toggleId(selectedAreaGroupIds, group.id, setSelectedAreaGroupIds)}
                      />
                      {group.name}
                    </label>
                  ))}
                  {(locationType === "floors" || locationType === "areas") && floors.length === 0
                    ? <p>No accessible floors are available.</p>
                    : null}
                  {locationType === "special_groups" && specialGroups.length === 0
                    ? <p>No special groups are available.</p>
                    : null}
                  {locationType === "user_groups" && userGroups.length === 0
                    ? <p>No user groups are available.</p>
                    : null}
                </div>
                {visualization === "heatmap" && isGroupLocation ? (
                  <p className="custom-dashboard-step-description">
                    All areas from the selected groups are shown in one grid titled with the group names; areas belonging to multiple groups are counted once.
                  </p>
                ) : null}
              </fieldset>
              ) : null}
              </>
              ) : null}
              {visualization === "pie" && isGroupLocation ? (
                <p className="custom-dashboard-step-description">
                  Groups may overlap, so pie percentages show each selected group’s share of the displayed group totals, not a unique share of all areas.
                </p>
              ) : null}
              </>
              )}
              <label>
                Save to dashboard
                <CustomWidgetSelect
                  value={targetDashboardId}
                  disabled={Boolean(widget)}
                  onChange={setTargetDashboardId}
                  options={[
                    { value: "", label: `Create the default ${category} dashboard if needed` },
                    ...categoryDashboards.map((dashboard) => ({
                      value: String(dashboard.id),
                      label: dashboard.name,
                    })),
                  ]}
                />
              </label>
            </div>
          ) : null}

          {step === 4 ? (
            <div className="custom-dashboard-preview">
              <p className="custom-dashboard-step-description">
                Preview uses this widget’s configured dates and accessible location scope. Settings has no active dashboard filters; the saved widget will use the selected Energy or Space dashboard filters when displayed.
              </p>
              {previewPlayback ? (
                <CustomFloorPlayback
                  key={`${category}:${previewPlayback.floor_id}:${previewPlayback.meta.metric}:${previewPlayback.meta.interval}:${playbackSpeed}:${playbackRange.start}:${playbackRange.end}`}
                  config={makePlaybackConfig()}
                  playback={previewPlayback}
                />
              ) : null}
              {preview ? (
                <CustomAnalyticsChart
                  result={preview}
                  visualization={visualization!}
                  dataset={makeQuery().dataset}
                  chartConfig={makeChartConfig()}
                  ranking={makeQuery().ranking}
                  granularity={makeQuery().granularity}
                  timeRange={range}
                  timePreset={timePreset}
                />
              ) : null}
              <button type="button" className="custom-dashboard-link" onClick={() => void showPreview()} disabled={isLoading}>
                Refresh preview
              </button>
            </div>
          ) : null}

          {step === 5 ? (
            <div className="custom-dashboard-save-summary">
              <h3>{title}</h3>
              <p>
                {category === "energy" ? "Energy" : "Space Utilization"} · {visualization} chart · {
                  visualization === "playback"
                    ? category === "space"
                      ? "Occupancy status"
                      : metricOptions.find((option) => option.key === playbackMetric)?.label
                    : multiMetricEnabled
                      ? selectedMetricKeys
                        .map((key) => metricOptions.find((option) => option.key === key)?.label ?? key)
                        .join(", ")
                      : metricOptions.find((option) => option.key === metric)?.label
                }
              </p>
              <section className="custom-dashboard-save-summary__settings" aria-label="Review chart settings">
                <strong>Review chart settings</strong>
                {visualization === "playback" ? (
                  <>
                    <p>
                      Metric: {category === "space"
                        ? "Occupancy status"
                        : metricOptions.find((option) => option.key === playbackMetric)?.label ?? playbackMetric}
                    </p>
                    <p>
                      Time: {playbackTimeSource === "dashboard"
                        ? "Dashboard date filter"
                        : `${makePlaybackConfig().start_date} to ${makePlaybackConfig().end_date}`}
                    </p>
                    <p>Location: {playbackAreaSource === "dashboard" ? "Dashboard filter" : "Selected floor and area scope"}</p>
                  </>
                ) : visualization === "legacy_api" || visualization === "strategy_api" ? (
                  <>
                    <p>Source: {legacyApiPath}</p>
                    <p>Time: {timeSource === "dashboard" ? "Dashboard date filter" : `${range.start} to ${range.end}`}</p>
                    <p>Location: {locationSource === "dashboard" ? "Dashboard location filters" : `Custom ${locationType.replace("_", " ")}`}</p>
                  </>
                ) : (
                  <>
                    <p>
                      Metrics: {makeQuery().metrics.map((selectedMetric) => {
                        const definition = metricOptions.find((option) => option.key === selectedMetric)
                        const metricLabel = definition?.label ?? selectedMetric
                        const metricUnit = definition?.unit ? ` (${definition.unit})` : ""
                        const metricAggregation = usesPerMetricAggregation
                          ? aggregationFor(selectedMetric)
                          : effectiveAggregation
                        return `${metricLabel}${metricUnit} — ${getAggregationLabel(category, selectedMetric, metricAggregation)}`
                      }).join(", ")}
                    </p>
                    <p>
                      Time: {comparisonMode === "month_over_month"
                        ? `Previous vs current calendar month (${currentCalendarMonthRange().start} to ${currentCalendarMonthRange().end})`
                        : timeSource === "dashboard"
                        ? `Dashboard date filter (${range.start} to ${range.end})`
                        : `Chart-specific date range (${timePreset === "custom"
                          ? `${range.start} to ${range.end}`
                          : formatTimeRangeLabel(timePreset, range)})`}
                    </p>
                    <p>
                      Comparison: {comparisonMode === "month_over_month"
                        ? "Month over Month"
                        : makeQuery().dimensions.map((dimension) => ({
                        time: "Time",
                        floor: "Floors",
                        area: "Areas",
                        area_id: "Areas",
                        category_group: "Groups",
                        period: "Month over Month",
                      })[dimension]).join(", ") || "No location comparison"}
                    </p>
                    <p>
                      Locations: {comparisonMode === "month_over_month"
                        ? "Not applicable to period comparison"
                        : locationSource === "dashboard"
                        ? "Dashboard filters"
                        : locationType === "areas"
                          ? selectedAreaIds.length > 0
                            ? `Chart-specific scope (${selectedAreaIds.length} areas across ${selectedFloorIds.length} floors)`
                            : selectedFloorIds.length > 0
                              ? `Chart-specific scope (all areas on ${selectedFloorIds.length} selected floors)`
                              : "Chart-specific scope (all accessible areas)"
                          : locationType === "floors"
                            ? selectedFloorIds.length > 0
                              ? `Chart-specific scope (${selectedFloorIds.length} floors)`
                              : "Chart-specific scope (all accessible floors)"
                            : `Chart-specific scope (${validSelectedAreaGroupIds.length} ${locationType.replace("_", " ")})`}
                    </p>
                    {rankingIsEnabled ? (
                      <p>
                        Ranking: {rankingMode === "top_n_only" ? "Top results" : rankingDirection === "highest" ? "Highest first" : "Lowest first"}
                        {rankingLimit ? ` · Limit ${rankingLimit}` : ""}
                        {` · ${metricOptions.find((option) => option.key === selectedRankingMetric)?.label ?? selectedRankingMetric}`}
                      </p>
                    ) : visualization === "kpi" && showLocationExtremes ? (
                      <p>Location comparison: Show highest and lowest</p>
                    ) : null}
                  </>
                )}
                <small>Review these selections. Use Back to change them before saving.</small>
              </section>
              <p>{targetDashboardId ? "The chart will be added to the selected dashboard." : "A dashboard will be created if you do not already have one in this category."}</p>
              {previewPlayback ? (
                <CustomFloorPlayback
                  key={`save:${previewPlayback.floor_id}:${previewPlayback.meta.metric}:${previewPlayback.meta.interval}:${playbackSpeed}`}
                  config={makePlaybackConfig()}
                  playback={previewPlayback}
                />
              ) : null}
              {preview ? (
                <CustomAnalyticsChart
                  result={preview}
                  visualization={visualization!}
                  dataset={makeQuery().dataset}
                  chartConfig={makeChartConfig()}
                  ranking={makeQuery().ranking}
                  granularity={makeQuery().granularity}
                  timeRange={range}
                  timePreset={timePreset}
                />
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
}
