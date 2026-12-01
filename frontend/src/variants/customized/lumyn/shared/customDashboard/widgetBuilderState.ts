import type {
  CustomAggregation,
  CustomDashboardType,
  CustomLocationType,
  CustomMetric,
  CustomMetricMetadata,
  CustomVisualization,
} from "../../api/customDashboard"

const HIDDEN_SPACE_METRIC_KEYS: ReadonlySet<CustomMetric> = new Set([
  "unoccupied_hours",
  "observed_hours",
])

export type CustomRankingMode = "standard" | "top_n_only"

export type CustomComparisonMode = "time" | "location" | "month_over_month"

const ENERGY_AGGREGATION_LABELS: Partial<Record<CustomMetric, Partial<Record<CustomAggregation, string>>>> = {
  consumption: { SUM: "Total Consumption", AVG: "Average Consumption" },
  savings: { SUM: "Total Savings", AVG: "Average Savings" },
  avg_power: { AVG: "Average Power" },
  average_power: { AVG: "Average Power" },
  peak_power: { MAX: "Peak Power" },
}

/** Line, bar, and table charts plot several metrics; every other chart uses one. */
export function supportsMultipleMetrics(
  _category: CustomDashboardType,
  visualization: CustomVisualization | null,
): boolean {
  return visualization === "line" || visualization === "bar" || visualization === "table"
}

/** Charts whose comparison is fixed by the chart type rather than chosen by the user. */
export function getLockedComparisonMode(
  _category: CustomDashboardType,
  visualization: CustomVisualization | null,
): CustomComparisonMode | null {
  if (visualization === "kpi" || visualization === "pie") return "location"
  if (visualization === "heatmap") return "time"
  return null
}

export function getComparisonModeOptions(
  category: CustomDashboardType,
  visualization: CustomVisualization | null,
): CustomComparisonMode[] {
  if (getLockedComparisonMode(category, visualization)) return []
  if (visualization === "line" || visualization === "bar" || visualization === "table") {
    return ["time", "location", "month_over_month"]
  }
  return []
}

export type SpaceAverageScope = {
  locationSource: "custom" | "dashboard"
  locationType: CustomLocationType
  selectedAreaIds: readonly number[]
  visualization: CustomVisualization | null
}

/**
 * Space AVG is meaningful only across areas: a custom Areas scope or an area group.
 * The Space bubble quadrant keeps its stricter rule of specific selected areas.
 */
export function allowsSpaceAverage(scope: SpaceAverageScope): boolean {
  if (scope.locationSource !== "custom") return false
  if (scope.visualization === "bubble") {
    return scope.locationType === "areas" && scope.selectedAreaIds.length > 0
  }
  return scope.locationType === "areas" ||
    scope.locationType === "special_groups" ||
    scope.locationType === "user_groups"
}

export type RankedRow = Record<string, string | number | null>

const LOCATION_SPLIT_KEYS = ["area", "area_id", "floor", "processor"] as const

/**
 * The backend splits time queries scoped to 1–4 areas into one row per area.
 * Group queries need one row per requested bucket, so fold those rows back:
 * SUM adds, MAX keeps the largest, AVG and ratio metrics take the mean.
 * Ratio metrics are recomputed exactly afterwards when hour totals are present.
 */
export function collapseLocationSplitRows(
  rows: readonly RankedRow[],
  dimensionKeys: readonly string[],
  metrics: readonly { key: string; aggregation: CustomAggregation | "MEAN" }[],
): { rows: RankedRow[]; collapsed: boolean } {
  const splitKeys = LOCATION_SPLIT_KEYS.filter((key) =>
    !dimensionKeys.includes(key) && rows.some((row) => key in row),
  )
  if (splitKeys.length === 0) return { rows: [...rows], collapsed: false }
  const buckets = new Map<string, { base: RankedRow; values: Map<string, number[]> }>()
  for (const row of rows) {
    const identity = JSON.stringify(dimensionKeys.map((key) => row[key] ?? null))
    let bucket = buckets.get(identity)
    if (!bucket) {
      bucket = {
        base: Object.fromEntries(dimensionKeys.map((key) => [key, row[key] ?? null])),
        values: new Map(),
      }
      buckets.set(identity, bucket)
    }
    for (const { key } of metrics) {
      const value = row[key]
      if (typeof value === "number" && Number.isFinite(value)) {
        bucket.values.set(key, [...(bucket.values.get(key) ?? []), value])
      }
    }
  }
  return {
    collapsed: true,
    rows: [...buckets.values()].map(({ base, values }) => ({
      ...base,
      ...Object.fromEntries(metrics.map(({ key, aggregation }) => {
        const list = values.get(key) ?? []
        if (list.length === 0) return [key, null]
        if (aggregation === "MAX") return [key, Math.max(...list)]
        const total = list.reduce((sum, value) => sum + value, 0)
        return [key, aggregation === "SUM" ? total : total / list.length]
      })),
    })),
  }
}

export function mergeGroupResultRows(
  groups: readonly { name: string; rows: readonly RankedRow[] }[],
  metricKeys: readonly string[],
): RankedRow[] {
  return groups.flatMap(({ name, rows }) =>
    rows.length > 0
      ? rows.map((row) => ({ ...row, category_group: name }))
      : [{
        ...Object.fromEntries(metricKeys.map((key) => [key, null])),
        category_group: name,
      }],
  )
}

export function filterNumericMetricRows(
  rows: readonly RankedRow[],
  metricKey: string,
): RankedRow[] {
  return rows.filter((row) =>
    typeof row[metricKey] === "number" && Number.isFinite(row[metricKey]),
  )
}

export function rankRows(
  rows: readonly RankedRow[],
  metricKey: string,
  direction: "highest" | "lowest",
  limit: number | null = null,
): RankedRow[] {
  if (limit !== null && (!Number.isInteger(limit) || limit < 1)) {
    throw new RangeError("Ranking limit must be a positive integer.")
  }
  const locationKey = ["category_group", "area", "floor"].find((key) =>
    rows.some((row) => typeof row[key] === "string"),
  )
  return filterNumericMetricRows(rows, metricKey)
    .map((row, index) => ({ row, index }))
    .sort((left, right) => {
      const difference = Number(left.row[metricKey]) - Number(right.row[metricKey])
      if (difference !== 0) return direction === "highest" ? -difference : difference
      const leftLocation = locationKey ? String(left.row[locationKey] ?? "") : ""
      const rightLocation = locationKey ? String(right.row[locationKey] ?? "") : ""
      const locationComparison = leftLocation < rightLocation
        ? -1
        : leftLocation > rightLocation ? 1 : 0
      return locationComparison || left.index - right.index
    })
    .slice(0, limit ?? undefined)
    .map(({ row }) => row)
}

export function rankRowsKeepingUnranked(
  rows: readonly RankedRow[],
  metricKey: string,
  direction: "highest" | "lowest",
  limit: number | null = null,
): RankedRow[] {
  const rankedRows = rankRows(rows, metricKey, direction, limit)
  const rankedSet = new Set(rankedRows)
  const noValueRows = rows.filter((row) =>
    !rankedSet.has(row) &&
      !(typeof row[metricKey] === "number" && Number.isFinite(row[metricKey])),
  )
  return direction === "lowest"
    ? [...noValueRows, ...rankedRows]
    : [...rankedRows, ...noValueRows]
}

export function getRankingMode(
  visualization: CustomVisualization | null,
  hasLocationComparison: boolean,
): CustomRankingMode | null {
  if (!hasLocationComparison) return null
  if (visualization === "bar" || visualization === "table") return "standard"
  if (visualization === "pie") return "top_n_only"
  return null
}

export function getSelectableMetricOptions<T extends Pick<CustomMetricMetadata, "key">>(
  category: CustomDashboardType,
  metrics: readonly T[],
): T[] {
  return metrics.filter((metric) =>
    category !== "space" || !HIDDEN_SPACE_METRIC_KEYS.has(metric.key),
  )
}

export function getAllowedAggregations(
  category: CustomDashboardType,
  metric: CustomMetric,
  aggregations: readonly CustomAggregation[] | undefined,
  averageAllowed: boolean,
): CustomAggregation[] {
  if (!aggregations) return []
  if (
    category === "space" &&
    (
      metric === "utilization_percentage" ||
      metric === "availability_percentage" ||
      metric === "occupied_hours"
    ) &&
    !averageAllowed
  ) {
    return aggregations.filter((aggregation) => aggregation !== "AVG")
  }
  return [...aggregations]
}

export function getAggregationLabel(
  category: CustomDashboardType,
  metric: CustomMetric,
  aggregation: CustomAggregation,
): string {
  if (category === "space") {
    const metricLabels: Partial<Record<CustomMetric, Partial<Record<CustomAggregation, string>>>> = {
      utilization_percentage: {
        SUM: "Utilization Percentage",
        AVG: "Average Utilization",
      },
      occupied_hours: {
        SUM: "Total Occupied Hours",
        AVG: "Average Occupied Hours",
      },
      availability_percentage: {
        SUM: "Observed Availability Percentage",
        AVG: "Average Observed Availability",
      },
      unoccupied_hours: { SUM: "Total Unoccupied Hours" },
      observed_hours: { SUM: "Total Observed Hours" },
    }
    const label = metricLabels[metric]?.[aggregation]
    if (label) return label
  }

  if (category === "energy") {
    const label = ENERGY_AGGREGATION_LABELS[metric]?.[aggregation]
    if (label) return label
  }

  if (aggregation === "SUM") return "Total"
  if (aggregation === "AVG") return "Average"
  return "Maximum"
}

/** Keeps `preferred` when the backend catalog allows it, otherwise the catalog's first allowed aggregation. */
export function resolveAggregation(
  allowed: readonly CustomAggregation[] | undefined,
  preferred: CustomAggregation,
): CustomAggregation {
  if (!allowed || allowed.length === 0) return preferred
  return allowed.includes(preferred) ? preferred : allowed[0]
}

/** First catalog metric in `metrics` whose backend-allowed aggregations exclude `aggregation`. */
export function findUnsupportedAggregationMetric(
  metrics: readonly CustomMetric[],
  aggregation: CustomAggregation,
  catalog: readonly Pick<CustomMetricMetadata, "key" | "aggregations">[],
): Pick<CustomMetricMetadata, "key" | "aggregations"> | undefined {
  for (const key of metrics) {
    const definition = catalog.find((option) => option.key === key)
    if (definition && !definition.aggregations.includes(aggregation)) return definition
  }
  return undefined
}
