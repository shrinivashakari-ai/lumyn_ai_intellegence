import { authDelete, authGet, authPost, authPut } from "./client"
import { fetchAreaGroupsForSettings } from "./areaGroups"
import { fetchFloorOptions } from "./floors"
import {
  collapseLocationSplitRows,
  mergeGroupResultRows,
  rankRowsKeepingUnranked,
} from "../shared/customDashboard/widgetBuilderState"

export type CustomDashboardType = "energy" | "space"
export type CustomVisualization =
  | "bar"
  | "line"
  | "pie"
  | "table"
  | "kpi"
  | "bubble"
  | "heatmap"
  | "playback"
  | "legacy_api"
  | "strategy_api"
export type CustomLegacyApiPath =
  | "/dashboard/energy_consumption"
  | "/dashboard/energy_savings"
  | "/dashboard/saving_by_stratergy"
  | "/dashboard/instant_occupancy_count"
export type CustomMetric =
  | "consumption"
  | "savings"
  | "average_power"
  | "avg_power"
  | "peak_power"
  | "occupancy"
  | "unoccupied"
  | "utilization_percentage"
  | "availability_percentage"
  | "occupied_hours"
  | "unoccupied_hours"
  | "observed_hours"
  | "occupied_samples"
  | "empty_samples"
  | "occupancy_count"
export type CustomOccupancyStatus = "occupied" | "unoccupied" | "unknown"
export type CustomPlaybackSpeed = 0.5 | 1 | 2 | 4 | 6 | 8 | 10 | 12 | 14 | 16
export type CustomDataset = "energy_usage" | "space_utilization" | "occupancy_trend"
export type CustomDimension = "time" | "floor" | "area" | "area_id" | "category_group" | "period"
export type CustomGranularity = "hour" | "day" | "month" | "year"
export type CustomAggregation = "SUM" | "AVG" | "MAX"
export type CustomLocationType = "floors" | "areas" | "special_groups" | "user_groups"
export type CustomTimePreset = "this_day" | "this_week" | "this_month" | "this_year" | "custom"
export interface CustomQueryConfig {
  dataset: CustomDataset
  metrics: CustomMetric[]
  aggregation: CustomAggregation
  /** Per-metric aggregation; metrics without an entry use `aggregation`. */
  metric_aggregations?: Partial<Record<CustomMetric, CustomAggregation>>
  dimensions: CustomDimension[]
  period_comparison?: "month_over_month" | null
  granularity: CustomGranularity
  time_range: { start: string; end: string }
  time_preset?: CustomTimePreset
  filters: {
    floor_ids: number[]
    area_ids: number[]
    area_group_ids?: number[]
    location_type?: CustomLocationType
  }
  filter_sources: { time: "custom" | "dashboard"; location: "custom" | "dashboard" }
  /** Heat map only: query the union of the selected groups' areas so shared areas count once. */
  combine_groups?: boolean
  ranking?: {
    enabled: boolean
    direction: "highest" | "lowest"
    limit: number | null
    metric: CustomMetric
  } | null
}

export interface CustomQueryOverrides {
  time_range?: CustomQueryConfig["time_range"]
  filters?: CustomQueryConfig["filters"]
}

export interface CustomChartResult {
  columns: Array<{ key: string; label: string }>
  rows: Array<Record<string, string | number | null>>
}

export function lineGranularityForRange(
  start: string,
  end: string,
): CustomGranularity {
  const startTime = Date.parse(`${start}T00:00:00Z`)
  const endTime = Date.parse(`${end}T00:00:00Z`)
  const rangeDays = Math.floor((endTime - startTime) / 86_400_000) + 1

  if (rangeDays <= 1) return "hour"
  if (rangeDays <= 31) return "day"
  return "month"
}

export function heatmapGranularityForRange(
  start: string,
  end: string,
): "hour" | "day" {
  const startTime = Date.parse(`${start}T00:00:00Z`)
  const endTime = Date.parse(`${end}T00:00:00Z`)
  const rangeDays = Math.floor((endTime - startTime) / 86_400_000) + 1
  return rangeDays > 0 && rangeDays <= 7 ? "hour" : "day"
}

function backendMetricKey(metric: CustomMetric): CustomMetric {
  return metric === "average_power" ? "avg_power" : metric
}

function queryMetricAggregation(query: CustomQueryConfig, metric: CustomMetric): CustomAggregation {
  return query.metric_aggregations?.[metric] ??
    query.metric_aggregations?.[backendMetricKey(metric)] ??
    query.aggregation
}

function isCustomAggregation(value: unknown): value is CustomAggregation {
  return value === "SUM" || value === "AVG" || value === "MAX"
}

function normalizeGranularity(value: string): CustomGranularity {
  if (value === "hour" || value === "month" || value === "year") return value
  return "day"
}

export type CustomPlaybackTimeSource =
  | "custom"
  | "dashboard"

export type CustomPlaybackTimePreset =
  | "day"
  | "week"
  | "month"
  | "year"
  | "custom"

export function customPlaybackTimeRange(
  timePreset: CustomPlaybackTimePreset,
  customRange: { start: string; end: string },
): { start: string; end: string } {
  if (timePreset === "custom") return customRange

  const [year, month, day] = customRange.end.split("-").map(Number)
  const end = year && month && day
    ? new Date(year, month - 1, day)
    : new Date()
  const start = new Date(end)
  if (timePreset === "week") {
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7))
  } else if (timePreset === "month") {
    start.setDate(1)
  } else if (timePreset === "year") {
    start.setMonth(0, 1)
  }

  const toIsoDate = (date: Date) => {
    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, "0")
    const day = String(date.getDate()).padStart(2, "0")
    return `${year}-${month}-${day}`
  }
  return { start: toIsoDate(start), end: toIsoDate(end) }
}

export interface CustomPlaybackConfig {
  floor_id: number
  floor_name?: string
  category?: CustomDashboardType
  metric: "consumption" | "savings" | "average_power" | "occupancy"
  interval: "15m" | "1h" | "1d"
  speed: CustomPlaybackSpeed
  time_source: CustomPlaybackTimeSource
  time_preset?: CustomPlaybackTimePreset
  area_source?: "custom" | "dashboard"
  start_date: string
  end_date: string
}

export function customPlaybackTimePreset(config: CustomPlaybackConfig): CustomPlaybackTimePreset {
  if (config.time_preset) return config.time_preset
  const legacyPreset = config.time_source as string
  if (["day", "week", "month", "year"].includes(legacyPreset)) {
    return legacyPreset as CustomPlaybackTimePreset
  }
  return legacyPreset === "custom" ? "custom" : "day"
}

export interface CustomPlaybackFrame {
  timestamp: string
  areas: Array<{
    area_id: number
    value?: number | null
    status?: CustomOccupancyStatus | null
  }>
}

export interface CustomPlaybackFrames {
  floor_id: number
  floor_name: string
  frames: CustomPlaybackFrame[]
  meta: {
    metric: string
    unit: string
    interval: string
    aggregation: string
    missing_values: string
  }
}

export interface CustomWidget {
  id: number
  dashboard_id: number
  title: string
  visualization: CustomVisualization
  query_config: CustomQueryConfig
  chart_config: Record<string, unknown>
  playback_config?: CustomPlaybackConfig | null
  legacy_api_path?: CustomLegacyApiPath | null
  sort_order: number
  is_enabled: boolean
}

export interface CustomDashboard {
  id: number
  owner_user_id: number
  name: string
  slug: string
  dashboard_type: CustomDashboardType
  is_template: boolean
  deleted_at: string | null
  widgets: CustomWidget[]
  is_owner?: boolean
  is_shared?: boolean
  share_permission?: "view" | "edit"
}

interface BackendDashboardSummary {
  id: number
  owner_user_id: number | null
  name: string
  slug: string
  dashboard_type: CustomDashboardType
  is_template: boolean
  widget_count: number
  access_level?: string | null
}

interface BackendWidget {
  id?: string
  widget_db_id: number
  dashboard_id: number
  title: string
  visualization: string | null
  graph_type?: string | null
  widget_type?: string
  page?: string
  query_config: CustomQueryConfig | null
  chart_config: Record<string, unknown> | null
  playback_config?: CustomPlaybackConfig | null
  api_path?: string | null
  sort_order: number
  enabled: boolean
  is_system?: boolean
}

interface BackendDashboardDetail {
  widgets: BackendWidget[]
}

interface BackendDashboardManager {
  my_dashboards: BackendDashboardSummary[]
  templates: BackendDashboardSummary[]
  shared_with_me: BackendDashboardSummary[]
}

interface BackendMetadataDataset {
  key: CustomDataset
  name: string
  description?: string | null
  measures: Array<{
    key: CustomMetric
    name: string
    unit?: string | null
    aggregations: CustomAggregation[]
  }>
  dimensions: CustomDimension[]
}

interface BackendDashboardQueryResult {
  columns: Array<{ key: string; type: string; unit?: string | null }>
  rows: Array<Record<string, string | number | null>>
}

interface BackendBatchQueryResultItem {
  widget_id: string
  result?: BackendDashboardQueryResult | null
  error?: string | null
  cache_hit?: boolean
  execution_time_ms?: number | null
}

interface BackendBatchQueryResponse {
  results: BackendBatchQueryResultItem[]
}

function mapBackendWidget(widget: BackendWidget): CustomWidget {
  const visualization = widget.playback_config
    ? "playback"
    : (widget.visualization ?? widget.graph_type) === "floor_plan_playback"
      ? "playback"
      : widget.visualization ?? widget.graph_type
  const allowedVisualizations: CustomVisualization[] = [
    "bar", "line", "pie", "table", "kpi", "bubble", "heatmap", "playback", "legacy_api", "strategy_api",
  ]
  const mappedVisualization = allowedVisualizations.includes(visualization as CustomVisualization)
    ? visualization as CustomVisualization
    : "bar"
  const legacyPath = widget.api_path && LEGACY_API_PATHS.includes(widget.api_path as CustomLegacyApiPath)
    ? widget.api_path as CustomLegacyApiPath
    : null
  return {
    id: widget.widget_db_id,
    dashboard_id: widget.dashboard_id,
    title: widget.title,
    visualization: mappedVisualization,
    query_config: normalizeBackendQueryConfig(widget.query_config),
    chart_config: widget.chart_config ?? {},
    playback_config: widget.playback_config,
    legacy_api_path: legacyPath,
    sort_order: widget.sort_order,
    is_enabled: widget.enabled,
  }
}

async function mapDashboardSummary(
  summary: BackendDashboardSummary,
  access: "owner" | "shared" | "template",
): Promise<CustomDashboard> {
  const detail = await withCustomDashboardRequest(
    "GET",
    `/custom-dashboard/dashboards/${summary.id}`,
    () => authGet<BackendDashboardDetail>(`/custom-dashboard/dashboards/${summary.id}`),
  )
  if (!Array.isArray(detail.widgets)) {
    throw new Error(`Dashboard ${summary.name} did not include a widgets list.`)
  }
  return {
    id: summary.id,
    owner_user_id: summary.owner_user_id ?? 0,
    name: summary.name,
    slug: summary.slug,
    dashboard_type: summary.dashboard_type,
    is_template: summary.is_template,
    deleted_at: null,
    is_owner: access === "owner",
    is_shared: access === "shared",
    share_permission: access === "shared"
      ? summary.access_level === "edit" ? "edit" : "view"
      : undefined,
    widgets: detail.widgets.map(mapBackendWidget),
  }
}

const EMPTY_QUERY_CONFIG: CustomQueryConfig = {
  dataset: "energy_usage",
  metrics: ["consumption"],
  aggregation: "SUM",
  dimensions: ["time"],
  granularity: "day",
  time_range: { start: "", end: "" },
  time_preset: "this_day",
  filters: { floor_ids: [], area_ids: [] },
  filter_sources: { time: "dashboard", location: "dashboard" },
}

function normalizeBackendQueryConfig(
  input: CustomQueryConfig | null,
): CustomQueryConfig {
  const config = input && typeof input === "object"
    ? input as Partial<CustomQueryConfig>
    : {}
  const dataset: CustomDataset = config.dataset === "space_utilization" ||
    config.dataset === "occupancy_trend"
    ? config.dataset
    : "energy_usage"
  const metricDefaults: CustomMetric[] = dataset === "space_utilization"
    ? ["utilization_percentage"]
    : dataset === "occupancy_trend"
      ? ["occupancy"]
      : ["consumption"]
  const validMetrics: CustomMetric[] = [
    "consumption", "savings", "average_power", "avg_power", "peak_power",
    "occupancy", "unoccupied", "utilization_percentage", "availability_percentage",
    "occupied_hours", "unoccupied_hours", "observed_hours", "occupied_samples",
    "empty_samples", "occupancy_count",
  ]
  const metrics = Array.isArray(config.metrics)
    ? config.metrics.filter((metric): metric is CustomMetric =>
      validMetrics.includes(metric as CustomMetric),
    ).map(backendMetricKey)
    : []
  const normalizedMetrics = metrics.length > 0 ? metrics : metricDefaults
  const metricAggregationEntries = config.metric_aggregations &&
    typeof config.metric_aggregations === "object"
    ? Object.entries(config.metric_aggregations).flatMap(([key, value]) =>
      validMetrics.includes(key as CustomMetric) && isCustomAggregation(value)
        ? [[backendMetricKey(key as CustomMetric), value] as const]
        : [],
    )
    : []
  const validDimensions: CustomDimension[] = [
    "time", "floor", "area", "area_id", "category_group", "period",
  ]
  const dimensions: CustomDimension[] = Array.isArray(config.dimensions)
    ? config.dimensions.filter((dimension): dimension is CustomDimension =>
      validDimensions.includes(dimension as CustomDimension),
    )
    : []
  const normalizedDimensions: CustomDimension[] = dimensions.length > 0 ? dimensions : ["time"]
  const filters = config.filters && typeof config.filters === "object"
    ? config.filters
    : EMPTY_QUERY_CONFIG.filters
  const filterSources = config.filter_sources && typeof config.filter_sources === "object"
    ? config.filter_sources
    : EMPTY_QUERY_CONFIG.filter_sources
  const today = new Date().toISOString().slice(0, 10)
  const timeRange = config.time_range &&
    typeof config.time_range.start === "string" &&
    typeof config.time_range.end === "string"
    ? config.time_range
    : { start: today, end: today }

  return {
    ...EMPTY_QUERY_CONFIG,
    ...config,
    dataset,
    metrics: normalizedMetrics,
    aggregation: config.aggregation === "AVG" || config.aggregation === "MAX"
      ? config.aggregation
      : "SUM",
    metric_aggregations: metricAggregationEntries.length > 0
      ? Object.fromEntries(metricAggregationEntries)
      : undefined,
    dimensions: normalizedDimensions,
    granularity: normalizeGranularity(config.granularity ?? "day"),
    time_range: timeRange,
    filters: {
      ...EMPTY_QUERY_CONFIG.filters,
      ...filters,
      floor_ids: Array.isArray(filters.floor_ids) ? filters.floor_ids : [],
      area_ids: Array.isArray(filters.area_ids) ? filters.area_ids : [],
      area_group_ids: Array.isArray(filters.area_group_ids) ? filters.area_group_ids : [],
    },
    filter_sources: {
      time: filterSources.time === "custom" ? "custom" : "dashboard",
      location: filterSources.location === "custom" ? "custom" : "dashboard",
    },
    ranking: config.ranking
      ? { ...config.ranking, metric: backendMetricKey(config.ranking.metric) }
      : config.ranking,
  }
}

export interface CustomDashboardInput {
  name: string
  dashboard_type: CustomDashboardType
  slug?: string
}

export interface CustomWidgetInput {
  title: string
  visualization: CustomVisualization
  query_config: CustomQueryConfig
  chart_config: Record<string, unknown>
  playback_config?: CustomPlaybackConfig
  legacy_api_path?: CustomLegacyApiPath
  page?: CustomDashboardType
}

export interface CustomMetricMetadata {
  key: CustomMetric
  label: string
  unit: string
  aggregations: CustomAggregation[]
}

export interface CustomDatasetMetadata {
  key: CustomDataset
  label: string
  metrics: CustomMetricMetadata[]
  dimensions: CustomDimension[]
}

export const CUSTOM_DASHBOARD_UPDATED_EVENT = "custom-dashboard:updated"

async function withCustomDashboardRequest<T>(
  method: string,
  path: string,
  request: () => Promise<T>,
): Promise<T> {
  try {
    return await request()
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Unknown request error"
    const routeHint = detail.trim().toLowerCase() === "not found"
      ? " Verify that the API server includes the custom dashboard routes."
      : ""
    throw new Error(
      `${method} ${path} failed: ${detail}${routeHint ? `.${routeHint}` : ""}`,
      { cause: error },
    )
  }
}

function notifyCustomDashboardChanged(): void {
  window.dispatchEvent(new CustomEvent(CUSTOM_DASHBOARD_UPDATED_EVENT))
}

export interface WritableDashboardSummary {
  id: number
  name: string
  dashboard_type: CustomDashboardType
}

export async function fetchWritableDashboards(): Promise<WritableDashboardSummary[]> {
  const response = await withCustomDashboardRequest(
    "GET",
    "/custom-dashboard/writable-dashboards",
    () => authGet<BackendDashboardSummary[]>("/custom-dashboard/writable-dashboards"),
  )
  if (!Array.isArray(response)) {
    return []
  }
  return response.map((row) => ({
    id: row.id,
    name: row.name,
    dashboard_type: row.dashboard_type,
  }))
}

export async function fetchCustomDashboards(): Promise<CustomDashboard[]> {
  const response = await withCustomDashboardRequest(
    "GET",
    "/custom-dashboard/dashboard-manager",
    () => authGet<BackendDashboardManager>("/custom-dashboard/dashboard-manager"),
  )
  if (
    !Array.isArray(response.my_dashboards) ||
    !Array.isArray(response.shared_with_me) ||
    !Array.isArray(response.templates)
  ) {
    throw new Error("The dashboard manager API returned an invalid dashboard list.")
  }
  const mapped = await Promise.all([
    ...response.my_dashboards.map((row) => mapDashboardSummary(row, "owner")),
    ...response.shared_with_me.map((row) => mapDashboardSummary(row, "shared")),
  ])
  return mapped
}

export async function fetchCustomDashboardMetadata(): Promise<CustomDatasetMetadata[]> {
  const response = await withCustomDashboardRequest(
    "GET",
    "/custom-dashboard/metadata",
    () => authGet<{ datasets: BackendMetadataDataset[] }>("/custom-dashboard/metadata"),
  )
  if (!Array.isArray(response.datasets)) {
    throw new Error("The metadata API response did not include a datasets list.")
  }
  return response.datasets.map((dataset) => {
    return {
      key: dataset.key,
      label: dataset.name,
      dimensions: dataset.dimensions,
      metrics: dataset.measures.map((measure) => ({
        key: measure.key,
        label: measure.name,
        unit: measure.unit ?? "",
        aggregations: measure.aggregations,
      })),
    }
  })
}

export async function fetchCustomDashboardWidgets(
  dashboardType: CustomDashboardType,
): Promise<CustomWidget[]> {
  const response = await withCustomDashboardRequest(
    "GET",
    "/custom-dashboard/widgets",
    () => authGet<BackendWidget[]>("/custom-dashboard/widgets"),
  )
  if (!Array.isArray(response)) {
    throw new Error("The widgets API response did not include a widget list.")
  }
  return response
    .filter((widget) => !widget.is_system && widget.page === dashboardType)
    .map(mapBackendWidget)
}

export async function runCustomDashboardQuery(
  query: CustomQueryConfig,
  overrides: CustomQueryOverrides = {},
): Promise<CustomChartResult> {
  const timeRange = query.filter_sources.time === "dashboard" && overrides.time_range
    ? overrides.time_range
    : query.time_range
  const locationFilters = query.filter_sources.location === "dashboard" && overrides.filters
    ? overrides.filters
    : query.filters
  const selectedGroupIds = !query.period_comparison && query.filter_sources.location === "custom" &&
      (locationFilters.location_type === "special_groups" ||
        locationFilters.location_type === "user_groups")
    ? locationFilters.area_group_ids ?? []
    : []
  const requestedMetrics = query.metrics.map((key) => ({
    key: backendMetricKey(key),
    aggregation: queryMetricAggregation(query, key),
  }))

  const sendQuery = async (
    filters: CustomQueryConfig["filters"],
    dimensions: CustomDimension[],
    metrics: Array<{ key: string; aggregation: CustomAggregation }> = requestedMetrics,
  ): Promise<CustomChartResult> => {
    const backendFilters: Record<string, number[]> = {}
    if (filters.floor_ids.length > 0) backendFilters.floor = filters.floor_ids
    if (filters.area_ids.length > 0) backendFilters.area = filters.area_ids
    return withCustomDashboardRequest(
      "POST",
      "/custom-dashboard/query",
      async () => {
        const result = await authPost<BackendDashboardQueryResult>("/custom-dashboard/query", {
          dataset: query.dataset,
          metrics,
          dimensions,
          granularity: query.granularity,
          time_range: { from: timeRange.start, to: timeRange.end },
          period_comparison: query.period_comparison ?? undefined,
          filters: backendFilters,
          ranking: query.ranking?.enabled
            ? {
                enabled: true,
                direction: query.ranking.direction === "highest" ? "desc" : "asc",
                limit: query.ranking.limit,
                metric_key: backendMetricKey(query.ranking.metric),
              }
            : undefined,
        })
        return {
          columns: result.columns.map((column) => ({
            key: column.key,
            label: column.unit
              ? `${column.key.replaceAll("_", " ")} (${column.unit})`
              : column.key.replaceAll("_", " "),
          })),
          rows: result.rows,
        }
      },
    )
  }

  if (selectedGroupIds.length === 0) {
    if (
      query.filter_sources.location === "custom" &&
      (locationFilters.location_type === "special_groups" ||
        locationFilters.location_type === "user_groups")
    ) {
      throw new Error("Select at least one available area group.")
    }
    return sendQuery(
      locationFilters,
      query.dimensions.filter((dimension) => dimension !== "category_group"),
    )
  }

  const groups = await fetchAreaGroupsForSettings()
  const availableGroups = locationFilters.location_type === "special_groups"
    ? groups.specialGroups
    : groups.userGroups
  const selectedGroups = selectedGroupIds.flatMap((id) => {
    const group = availableGroups.find((item) => item.id === id)
    return group ? [group] : []
  })
  if (selectedGroups.length !== selectedGroupIds.length) {
    throw new Error("One or more selected area groups are no longer available. Update this widget's location scope.")
  }

  const dimensions = query.dimensions.filter((dimension) => dimension !== "category_group")

  const ratioKeys = query.dataset === "space_utilization"
    ? requestedMetrics
      .filter(({ key, aggregation }) =>
        (key === "utilization_percentage" || key === "availability_percentage") &&
        aggregation === "SUM")
      .map(({ key }) => key)
    : []
  const helperMetrics = ratioKeys.length > 0
    ? (["occupied_hours", "observed_hours"] as const)
      .filter((key) => !requestedMetrics.some((metric) => metric.key === key))
      .map((key) => ({ key, aggregation: "SUM" as const }))
    : []
  const groupMetrics = [...requestedMetrics, ...helperMetrics]
  const canRecomputeRatios = ["occupied_hours", "observed_hours"].every((key) =>
    groupMetrics.some((metric) => metric.key === key && metric.aggregation === "SUM"),
  )
  const hiddenColumnKeys = new Set<string>([
    ...["area", "area_id", "floor", "processor"].filter(
      (key) => !(dimensions as readonly string[]).includes(key),
    ),
    ...helperMetrics.map(({ key }) => key),
  ])
  const collapseGroupRows = (
    rows: Array<Record<string, string | number | null>>,
  ): Array<Record<string, string | number | null>> => {
    const { rows: collapsedRows, collapsed } = collapseLocationSplitRows(
      rows,
      dimensions,
      groupMetrics.map(({ key, aggregation }) => ({
        key,
        aggregation: ratioKeys.includes(key) ? "MEAN" as const : aggregation,
      })),
    )
    return collapsedRows.map((row) => {
      const next = { ...row }
      if (collapsed && canRecomputeRatios) {
        const occupied = row.occupied_hours
        const observed = row.observed_hours
        for (const key of ratioKeys) {
          next[key] = typeof occupied === "number" && typeof observed === "number" && observed > 0
            ? (key === "utilization_percentage" ? occupied : observed - occupied) / observed * 100
            : null
        }
      }
      for (const { key } of helperMetrics) delete next[key]
      return next
    })
  }

  if (query.combine_groups) {
    const combinedAreaIds = [...new Set(selectedGroups.flatMap((group) =>
      group.areas.map((area) => area.id),
    ))].filter(
      (areaId) => locationFilters.area_ids.length === 0 || locationFilters.area_ids.includes(areaId),
    )
    if (combinedAreaIds.length === 0) {
      return {
        columns: [
          ...dimensions.map((key) => ({ key, label: key.replaceAll("_", " ") })),
          ...query.metrics.map((key) => {
            const backendKey = backendMetricKey(key)
            return { key: backendKey, label: backendKey.replaceAll("_", " ") }
          }),
        ],
        rows: [],
      }
    }
    const combinedName = selectedGroups.map((group) => group.name).join(", ")
    const combined = await sendQuery(
      { ...locationFilters, floor_ids: [], area_ids: combinedAreaIds },
      dimensions,
      groupMetrics,
    )
    return {
      columns: [
        ...combined.columns.filter((column) => !hiddenColumnKeys.has(column.key)),
        { key: "category_group", label: "Group" },
      ],
      rows: collapseGroupRows(combined.rows).map((row) => ({ ...row, category_group: combinedName })),
    }
  }

  // Map each selected group to its member areas, deduplicating within each group and intersecting with dashboard area filters if any
  const groupQueries = selectedGroups.map((group) => {
    const rawAreaIds = group.areas.map((area) => area.id)
    const uniqueAreaIds = [...new Set(rawAreaIds)].filter(
      (areaId) => locationFilters.area_ids.length === 0 || locationFilters.area_ids.includes(areaId),
    )
    return {
      widget_id: `group:${group.id}`,
      group,
      areaIds: uniqueAreaIds,
      query: {
        dataset: query.dataset,
        metrics: groupMetrics,
        dimensions,
        granularity: query.granularity,
        time_range: { from: timeRange.start, to: timeRange.end },
        period_comparison: query.period_comparison ?? undefined,
        filters: uniqueAreaIds.length > 0 ? { area: uniqueAreaIds } : {},
        ranking: undefined,
      },
    }
  })

  if (groupQueries.length === 0) {
    return {
      columns: [{ key: "category_group", label: "Group" }],
      rows: [],
    }
  }

  const queryableGroups = groupQueries.filter((item) => item.areaIds.length > 0)
  const batchResponse = queryableGroups.length > 0
    ? await withCustomDashboardRequest(
      "POST",
      "/custom-dashboard/query/batch",
      () => authPost<BackendBatchQueryResponse>("/custom-dashboard/query/batch", {
        queries: queryableGroups.map(({ widget_id, query: itemQuery }) => ({
          widget_id,
          query: itemQuery,
        })),
      }),
    )
    : { results: [] }

  const resultsByGroupId = new Map(
    batchResponse.results.map((item) => [
      Number(item.widget_id.replace("group:", "")),
      item,
    ]),
  )
  let resultColumns: Array<{ key: string; label: string }> = []
  const rowsByGroup: Array<{
    name: string
    rows: Array<Record<string, string | number | null>>
  }> = []

  for (const groupQuery of groupQueries) {
    const group = groupQuery.group
    const item = resultsByGroupId.get(group.id)
    if (item?.error) {
      throw new Error(`Could not load group "${group.name}": ${item.error}`)
    }
    if (groupQuery.areaIds.length > 0 && !item) {
      throw new Error(`The query response did not include selected group "${group.name}".`)
    }
    if (item?.result) {
      if (resultColumns.length === 0 && item.result.columns.length > 0) {
        resultColumns = item.result.columns
          .filter((column) => !hiddenColumnKeys.has(column.key))
          .map((column) => ({
            key: column.key,
            label: column.unit
              ? `${column.key.replaceAll("_", " ")} (${column.unit})`
              : column.key.replaceAll("_", " "),
          }))
      }
    }

    const groupRows = collapseGroupRows(item?.result?.rows ?? [])
    rowsByGroup.push({ name: group.name, rows: groupRows })
  }

  const rows = mergeGroupResultRows(
    rowsByGroup,
    query.metrics.map(backendMetricKey),
  )
  for (const key of query.metrics.map(backendMetricKey)) {
    if (!resultColumns.some((column) => column.key === key)) {
      resultColumns.push({ key, label: key.replaceAll("_", " ") })
    }
  }

  const rankedRows = query.ranking?.enabled
    ? (() => {
      if (!query.ranking.metric || !query.metrics.includes(query.ranking.metric)) {
        throw new Error("The ranking metric must be selected in the widget.")
      }
      return rankRowsKeepingUnranked(
        rows,
        backendMetricKey(query.ranking.metric),
        query.ranking.direction,
        query.ranking.limit,
      )
    })()
    : rows
  return {
    columns: [
      ...resultColumns,
      { key: "category_group", label: "Group" },
    ],
    rows: rankedRows,
  }
}

/** Dashboard-scoped playback without a saved floor follows the dashboard's first selected floor. */
async function resolveDashboardPlaybackFloorId(
  filters: CustomQueryConfig["filters"] | undefined,
): Promise<number | null> {
  if (filters?.floor_ids.length) return filters.floor_ids[0]
  const floors = await fetchFloorOptions()
  const firstAreaId = filters?.area_ids[0]
  const areaFloor = firstAreaId === undefined
    ? undefined
    : floors.find((floor) => floor.areas.some((area) => area.id === firstAreaId))
  return areaFloor?.id ?? floors[0]?.id ?? null
}

export async function fetchCustomPlaybackFrames(
  config: CustomPlaybackConfig,
  overrides: CustomQueryOverrides = {},
): Promise<CustomPlaybackFrames> {
  const configuredRange = customPlaybackTimeRange(
    customPlaybackTimePreset(config),
    { start: config.start_date, end: config.end_date },
  )
  const timeRange = config.time_source === "dashboard" && overrides.time_range
    ? overrides.time_range
    : configuredRange
  const dashboardFilters = config.area_source === "dashboard"
    ? overrides.filters
    : undefined
  const playbackType =
    config.category === "space" || config.metric === "occupancy" ? "occupancy" : "energy"
  const interval = config.interval === "15m"
    ? "15min"
    : config.interval === "1h"
      ? "hour"
      : "day"
  const metric = playbackType === "occupancy"
    ? "occupancy_status"
    : config.metric === "consumption"
      ? "energy_consumed"
      : "energy_savings"
  if (playbackType === "energy" && config.metric === "average_power") {
    throw new Error("Average-power playback is not supported by the floor-playback API. Choose energy consumption or savings.")
  }
  const savedFloorId = Number.isInteger(config.floor_id) && config.floor_id > 0 ? config.floor_id : null
  const floorId = savedFloorId ??
    (config.area_source === "dashboard" ? await resolveDashboardPlaybackFloorId(dashboardFilters) : null)
  if (!floorId) {
    throw new Error("Select a floor for this playback widget.")
  }
  const response = await withCustomDashboardRequest(
    "POST",
    "/custom-dashboard/floor-playback/frames",
    () => authPost<{
      frames: Array<{
        timestamp: string
        areas: Array<{ area_id: number; value?: string | number | null }>
      }>
      meta: Record<string, unknown>
    }>("/custom-dashboard/floor-playback/frames", {
      floor_id: floorId,
      playback_type: playbackType,
      metric,
      interval,
      start: `${timeRange.start}T00:00:00Z`,
      end: `${timeRange.end}T23:59:59Z`,
    }),
  )
  const floorAllowed = !dashboardFilters ||
    dashboardFilters.floor_ids.length === 0 ||
    dashboardFilters.floor_ids.includes(floorId)
  const selectedAreaIds = dashboardFilters?.area_ids ?? []
  const floorName = (savedFloorId ? config.floor_name : undefined) ||
    (typeof response.meta.floor_name === "string" ? response.meta.floor_name : "") ||
    await fetchFloorOptions()
      .then((floors) => floors.find((floor) => floor.id === floorId)?.name ?? "")
      .catch(() => "")
  return {
    floor_id: floorId,
    floor_name: floorName,
    frames: (floorAllowed ? response.frames : []).map((frame) => ({
      timestamp: frame.timestamp,
      areas: frame.areas
        .filter((area) => selectedAreaIds.length === 0 || selectedAreaIds.includes(area.area_id))
        .map((area) => {
          if (playbackType === "occupancy") {
            const status = String(area.value ?? "").toLowerCase()
            return {
              area_id: area.area_id,
              status: status === "occupied" ? "occupied" as const
                : status === "unoccupied" ? "unoccupied" as const
                  : "unknown" as const,
            }
          }
          const value = area.value == null ? null : Number(area.value)
          return {
            area_id: area.area_id,
            value: value !== null && Number.isFinite(value) ? value : null,
          }
        }),
    })),
    meta: {
      metric,
      unit: playbackType === "occupancy" ? "status" : metric === "energy_consumed" ? "Wh" : "%",
      interval,
      aggregation: "AVG",
      missing_values: "carry_forward",
    },
  }
}

const LEGACY_API_PATHS: readonly CustomLegacyApiPath[] = [
  "/dashboard/energy_consumption",
  "/dashboard/energy_savings",
  "/dashboard/saving_by_stratergy",
  "/dashboard/instant_occupancy_count",
]

export async function runLegacyDashboardApi(
  path: CustomLegacyApiPath,
  query: CustomQueryConfig,
  overrides: CustomQueryOverrides = {},
): Promise<CustomChartResult> {
  if (!LEGACY_API_PATHS.includes(path)) {
    throw new Error("This legacy API path is not allowlisted.")
  }
  const locationFilters = query.filter_sources.location === "dashboard" && overrides.filters
    ? overrides.filters
    : query.filters
  if (
    query.filter_sources.location === "custom" &&
    (locationFilters.location_type === "special_groups" ||
      locationFilters.location_type === "user_groups")
  ) {
    throw new Error("Existing API widgets do not support custom area-group filters.")
  }
  const timeRange = query.filter_sources.time === "dashboard" && overrides.time_range
    ? overrides.time_range
    : query.time_range
  const filters = locationFilters
  const params: Record<string, string | number | number[]> = {
    time_range: "custom",
    start_date: timeRange.start,
    end_date: timeRange.end,
  }
  if (filters.floor_ids.length > 0) params.floor_ids = filters.floor_ids
  if (filters.area_ids.length > 0) params.area_ids = filters.area_ids

  const payload = await authGet<Record<string, unknown>>(path, params)
  if (typeof payload.status === "string" && payload.status.toLowerCase() !== "success") {
    throw new Error(
      typeof payload.message === "string" ? payload.message : "The selected API returned no successful response.",
    )
  }
  if (path === "/dashboard/saving_by_stratergy") {
    const values = payload.values
    const percentages = payload.data
    if (
      !values ||
      typeof values !== "object" ||
      Array.isArray(values) ||
      !percentages ||
      typeof percentages !== "object" ||
      Array.isArray(percentages)
    ) {
      throw new Error("The savings-by-strategy API returned an unexpected response.")
    }
    const valueRecord = values as Record<string, unknown>
    const percentageRecord = percentages as Record<string, unknown>
    const labels = [...new Set([...Object.keys(valueRecord), ...Object.keys(percentageRecord)])]
    const rows = labels.map((label) => {
      const rawValue = valueRecord[label]
      const rawPercentage = percentageRecord[label]
      const valueWh = rawValue === null || rawValue === undefined ? 0 : Number(rawValue)
      const percentage = rawPercentage === null || rawPercentage === undefined
        ? 0
        : Number(rawPercentage)
      if (!Number.isFinite(valueWh) || !Number.isFinite(percentage)) {
        throw new Error("The savings-by-strategy API returned an invalid numeric value.")
      }
      return {
        strategy: label,
        strategy_value_kwh: valueWh / 1000,
        strategy_percentage: percentage,
      }
    }).filter((row) => row.strategy_value_kwh > 0 || row.strategy_percentage > 0)
    return {
      columns: [
        { key: "strategy", label: "Strategy" },
        { key: "strategy_value_kwh", label: "Energy (kWh)" },
        { key: "strategy_percentage", label: "Share (%)" },
      ],
      rows,
    }
  }
  const xAxis = payload["x-axis"]
  const yAxis = payload["y-axis"]
  if (!Array.isArray(xAxis) || !yAxis || typeof yAxis !== "object" || Array.isArray(yAxis)) {
    throw new Error("The selected API returned a response format this widget cannot display.")
  }
  const series = Object.entries(yAxis).filter(
    (entry): entry is [string, unknown[]] => Array.isArray(entry[1]),
  )
  if (series.length === 0) {
    throw new Error("The selected API did not return any chart series.")
  }
  const columns = [
    { key: "time", label: "Time" },
    ...series.map(([name], index) => ({ key: `series_${index}`, label: name })),
  ]
  const rows = xAxis.map((label, index) => {
    const row: Record<string, string | number | null> = {
      time: typeof label === "string" || typeof label === "number" ? String(label) : "",
    }
    series.forEach(([, values], seriesIndex) => {
      const raw = values[index]
      const value = raw === null || raw === undefined ? null : Number(raw)
      row[`series_${seriesIndex}`] = value !== null && Number.isFinite(value) ? value : null
    })
    return row
  })
  return { columns, rows }
}

export async function createCustomDashboard(
  input: CustomDashboardInput,
): Promise<CustomDashboard> {
  const result = await authPost<BackendDashboardSummary>("/custom-dashboard/dashboards", input)
  notifyCustomDashboardChanged()
  return {
    id: result.id,
    owner_user_id: result.owner_user_id ?? 0,
    name: result.name,
    slug: result.slug,
    dashboard_type: result.dashboard_type,
    is_template: result.is_template,
    deleted_at: null,
    is_owner: true,
    is_shared: false,
    widgets: [],
  }
}

function toBackendWidgetInput(input: CustomWidgetInput, creating: boolean) {
  return {
    title: input.title,
    ...(creating
      ? {
          widget_type: input.playback_config
            ? "floor_plan_playback"
            : input.legacy_api_path
              ? "legacy_api"
              : "custom_chart",
          ...(input.page ? { page: input.page } : {}),
        }
      : {}),
    visualization: input.visualization === "playback"
      ? "floor_plan_playback"
      : input.visualization,
    query_config: input.playback_config ? null : input.query_config,
    chart_config: input.playback_config ? null : input.chart_config,
    playback_config: input.playback_config,
    legacy_config: input.legacy_api_path
      ? { api_path: input.legacy_api_path }
      : {},
  }
}

export async function createCustomWidget(
  dashboardId: number,
  input: CustomWidgetInput,
): Promise<CustomWidget> {
  const result = await authPost<BackendWidget>(
    `/custom-dashboard/dashboards/${dashboardId}/widgets`,
    toBackendWidgetInput(input, true),
  )
  notifyCustomDashboardChanged()
  return mapBackendWidget(result)
}

export async function updateCustomWidget(
  widgetId: number,
  input: CustomWidgetInput | { enabled: boolean },
): Promise<CustomWidget | null> {
  const payload = "enabled" in input ? input : toBackendWidgetInput(input, false)
  const result = await authPut<BackendWidget>(`/custom-dashboard/widgets/${widgetId}`, payload)
  notifyCustomDashboardChanged()
  return "enabled" in input ? null : mapBackendWidget(result)
}

export async function deleteCustomWidget(widgetId: number): Promise<void> {
  await authDelete(`/custom-dashboard/widgets/${widgetId}`)
  notifyCustomDashboardChanged()
}

export async function setCustomWidgetVisibility(
  widgetId: number,
  isEnabled: boolean,
): Promise<void> {
  await updateCustomWidget(widgetId, { enabled: isEnabled })
}

export async function duplicateCustomDashboard(dashboardId: number): Promise<CustomDashboard> {
  const result = await authPost<CustomDashboard>(
    `/custom-dashboard/dashboards/${dashboardId}/duplicate`,
  )
  notifyCustomDashboardChanged()
  return result
}

export async function deleteCustomDashboard(dashboardId: number): Promise<void> {
  await authDelete(`/custom-dashboard/dashboards/${dashboardId}`)
  notifyCustomDashboardChanged()
}

export async function restoreCustomDashboard(dashboardId: number): Promise<CustomDashboard> {
  const result = await authPost<CustomDashboard>(
    `/custom-dashboard/dashboards/${dashboardId}/restore`,
  )
  notifyCustomDashboardChanged()
  return result
}

export async function saveCustomDashboardAsTemplate(
  dashboardId: number,
): Promise<CustomDashboard> {
  const result = await authPost<CustomDashboard>(
    `/custom-dashboard/dashboards/${dashboardId}/save-as-template`,
    {},
  )
  notifyCustomDashboardChanged()
  return result
}

export async function fetchCustomDashboardTemplates(): Promise<CustomDashboard[]> {
  const response = await authGet<BackendDashboardSummary[]>("/custom-dashboard/templates")
  if (!Array.isArray(response)) {
    throw new Error("The templates API response did not include a template list.")
  }
  return Promise.all(response.map((row) => mapDashboardSummary(row, "template")))
}

export async function cloneCustomDashboardTemplate(templateId: number): Promise<CustomDashboard> {
  const result = await authPost<CustomDashboard>(
    `/custom-dashboard/templates/${templateId}/clone`,
    {},
  )
  notifyCustomDashboardChanged()
  return result
}

export async function fetchCustomDashboardShares(
  dashboardId: number,
): Promise<Array<{ id: number; user_id: number; email: string; permission: "view" | "edit" }>> {
  const response = await authGet<Array<{
    id: number
    share_type: string
    share_target_id: number
    share_target_key?: string | null
    permission: "view" | "edit"
  }>>(`/custom-dashboard/dashboards/${dashboardId}/shares`)
  if (!Array.isArray(response)) {
    throw new Error("The shares API response did not include a share list.")
  }
  return response.map((share) => ({
    id: share.id,
    user_id: share.share_target_id,
    email: share.share_type === "user"
      ? `User #${share.share_target_id}`
      : `${share.share_type}: ${share.share_target_key ?? share.share_target_id}`,
    permission: share.permission,
  }))
}

export async function shareCustomDashboard(
  dashboardId: number,
  userId: number,
  permission: "view" | "edit",
): Promise<void> {
  await authPost(`/custom-dashboard/dashboards/${dashboardId}/shares`, {
    share_type: "user",
    share_target_id: userId,
    permission,
  })
  notifyCustomDashboardChanged()
}

export async function removeCustomDashboardShare(
  dashboardId: number,
  shareId: number,
): Promise<void> {
  await authDelete(`/custom-dashboard/dashboards/${dashboardId}/shares/${shareId}`)
  notifyCustomDashboardChanged()
}
