import { Fragment, useEffect, useMemo, useState } from "react"
import type {
  CustomChartResult,
  CustomDataset,
  CustomGranularity,
  CustomQueryConfig,
  CustomTimePreset,
  CustomVisualization,
} from "../../api/customDashboard"
import {
  rankRows,
  rankRowsKeepingUnranked,
} from "../../shared/customDashboard/widgetBuilderState"
import { fetchFloorPlanFloors, fetchFloorStatusByMode } from "../../api/floorPlan"
import {
  assignAreaIdsByName,
  layoutSpaceBubbleAreas,
  spaceBubbleAreaColor,
  SPACE_BUBBLE_QUADRANTS,
  type SpaceBubbleFloorGeometry,
  type SpaceBubblePoint,
} from "./spaceBubbleLayout"

const CHART_COLORS = [
  "var(--lumyn-accent, #4fb0b0)",
  "var(--lumyn-accent-end, #60a5fa)",
  "#f099f0",
  "#f2b279",
  "#8c9cff",
  "#77bd8f",
]

function bubbleColor(index: number): string {
  if (index < CHART_COLORS.length) return CHART_COLORS[index]
  const hue = ((index - CHART_COLORS.length) * 137.508) % 360
  return `hsl(${hue} 65% 48%)`
}

const SUPPORTED_METRIC_KEYS = new Set([
  "consumption",
  "savings",
  "average_power",
  "avg_power",
  "peak_power",
  "occupancy",
  "unoccupied",
  "utilization_percentage",
  "availability_percentage",
  "occupied_hours",
  "unoccupied_hours",
  "observed_hours",
  "occupied_samples",
  "empty_samples",
  "occupancy_count",
])

function isPresentMetricColumn(result: CustomChartResult, key: string): boolean {
  return SUPPORTED_METRIC_KEYS.has(key) &&
    (result.rows.length === 0 || result.rows.some((row) => row[key] !== undefined))
}

function metricKeys(result: CustomChartResult): string[] {
  return result.columns
    .filter((column) => isPresentMetricColumn(result, column.key))
    .map((column) => column.key)
}

function metricKey(result: CustomChartResult): string | undefined {
  const metricColumn = result.columns.find((column) => isPresentMetricColumn(result, column.key))
  if (metricColumn) return metricColumn.key

  return result.columns.find((column) =>
    result.rows.some((row) => typeof row[column.key] === "number"),
  )?.key
}

function labelKey(result: CustomChartResult): string | undefined {
  if (result.columns.some((c) => c.key === "area")) return "area"
  if (result.columns.some((c) => c.key === "category_group")) return "category_group"
  if (result.columns.some((c) => c.key === "floor")) return "floor"

  const locationColumn = result.columns.find((column) =>
    ["category_group", "area", "floor"].includes(column.key),
  )
  if (locationColumn) return locationColumn.key

  return result.columns.find((column) =>
    column.key !== "time" &&
    result.rows.some((row) => typeof row[column.key] === "string"),
  )?.key ?? result.columns[0]?.key
}

function bubbleCategoryKey(result: CustomChartResult): string | undefined {
  return result.columns.find((column) =>
    ["category_group", "area", "floor", "time"].includes(column.key),
  )?.key
}

function numericValues(result: CustomChartResult, key: string) {
  return result.rows.map((row) => {
    const value = row[key]
    return typeof value === "number" && Number.isFinite(value) ? value : 0
  })
}

const METRIC_INFO: Record<string, { label: string; unit: string }> = {
  consumption: { label: "Consumption", unit: "Wh" },
  savings: { label: "Savings", unit: "Wh" },
  average_power: { label: "Average Power", unit: "W" },
  avg_power: { label: "Average Power", unit: "W" },
  peak_power: { label: "Peak Power", unit: "W" },
  occupancy: { label: "Occupied Samples", unit: "samples" },
  unoccupied: { label: "Unoccupied Samples", unit: "samples" },
  utilization_percentage: { label: "Utilization Percentage", unit: "%" },
  availability_percentage: { label: "Availability", unit: "%" },
  occupied_hours: { label: "Occupied Hours", unit: "h" },
  unoccupied_hours: { label: "Unoccupied Time", unit: "hours" },
  observed_hours: { label: "Observed Time", unit: "hours" },
  occupied_samples: { label: "Occupied Samples", unit: "samples" },
  empty_samples: { label: "Empty Samples", unit: "samples" },
  occupancy_count: { label: "Occupancy Count", unit: "samples" },
  strategy_value_kwh: { label: "Energy", unit: "kWh" },
}

function metricDescription(result: CustomChartResult, key: string): string {
  const column = result.columns.find((col) => col.key === key)
  if (column?.label && (column.label.includes("(Wh)") || column.label.includes("(kWh)") || column.label.includes("(W)") || column.label.includes("(%)") || column.label.includes("(hours)"))) {
    return column.label
  }
  const info = METRIC_INFO[key]
  const label = info?.label ?? column?.label ?? key
  return info?.unit ? `${label} (${info.unit})` : label
}

function formatMetricValue(value: number, key: string, result?: CustomChartResult): string {
  const column = result?.columns.find((col) => col.key === key)
  if (column?.label) {
    const match = column.label.match(/\(([^)]+)\)/)
    if (match && match[1]) {
      const unit = match[1]
      return `${formatValue(value)} ${unit}`
    }
  }
  const unit = METRIC_INFO[key]?.unit
  return `${formatValue(value)}${unit ? ` ${unit}` : ""}`
}

function categoryDescription(key: string | undefined): string {
  if (key === "category_group") return "Group"
  if (key === "area") return "Area"
  if (key === "floor") return "Floor"
  if (key === "time") return "Time"
  return key ? key.replaceAll("_", " ") : "Category"
}

function formatValue(value: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value)
}

function categoryLabel(row: Record<string, string | number | null>, key: string | undefined): string {
  const rawLabel = key ? row[key] : null
  const label = typeof rawLabel === "string" && rawLabel.trim().length > 0
    ? rawLabel.trim()
    : typeof rawLabel === "number"
      ? String(rawLabel)
      : "Unnamed location"
  const floorName =
    typeof row.floor === "string" && row.floor.trim().length > 0
      ? row.floor.trim()
      : typeof row.area_floor === "string" && row.area_floor.trim().length > 0
        ? row.area_floor.trim()
        : null
  if (key === "area" && floorName && !label.includes(`(${floorName})`)) {
    return `${label} (${floorName})`
  }
  return label
}

function numericKey(result: CustomChartResult, configuredKey: unknown): string | undefined {
  if (
    typeof configuredKey === "string" &&
    result.columns.some((column) => column.key === configuredKey) &&
    result.rows.some((row) => typeof row[configuredKey] === "number")
  ) {
    return configuredKey
  }
  return undefined
}

function isIdentifierColumn(key: string, label: string): boolean {
  const normalize = (value: string) =>
    value.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase()
  return [key, label].some((value) => /(?:^|_)id$/.test(normalize(value).replace(/[\s-]+/g, "_")))
}

function ChartTable({ result }: { result: CustomChartResult }) {
  const displayColumns = result.columns.filter((column) => !isIdentifierColumn(column.key, column.label))
  const groupColumnIndex = displayColumns.findIndex((column) => column.key === "category_group")
  const columns = groupColumnIndex > 0
    ? [
      displayColumns[groupColumnIndex],
      ...displayColumns.filter((_, index) => index !== groupColumnIndex),
    ]
    : displayColumns
  if (columns.length === 0) {
    return <p className="custom-dashboard-empty">No displayable columns.</p>
  }

  return (
    <div className="custom-dashboard-chart-table-wrap">
      <table className="custom-dashboard-chart-table">
        <thead>
          <tr>
            {columns.map((column) => {
              const info = METRIC_INFO[column.key]
              if (info) {
                return <th key={column.key}>{info.label}{info.unit ? ` (${info.unit})` : ""}</th>
              }
              if (column.key === "floor") return <th key={column.key}>Floor</th>
              if (column.key === "area") return <th key={column.key}>Area</th>
              if (column.key === "category_group") return <th key={column.key}>Group</th>
              if (column.key === "time") return <th key={column.key}>Time</th>
              if (column.label && /\([^)]+\)/.test(column.label)) {
                return <th key={column.key}>{column.label}</th>
              }
              const label = column.label || column.key.replaceAll("_", " ")
              return <th key={column.key}>{label.charAt(0).toUpperCase() + label.slice(1)}</th>
            })}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row, index) => (
            <tr key={index}>
              {columns.map((column) => {
                const value = row[column.key]
                return (
                  <td key={column.key}>
                    {typeof value === "number"
                      ? formatMetricValue(value, column.key, result)
                      : String(value ?? "—")}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function KpiChart({
  result,
  valueKey,
  chartConfig,
}: {
  result: CustomChartResult
  valueKey: string
  chartConfig: Record<string, unknown>
}) {
  const finiteRows = result.rows.filter(
    (row) => typeof row[valueKey] === "number" && Number.isFinite(row[valueKey]),
  )
  if (finiteRows.length === 0) {
    return <p className="custom-dashboard-empty">No data for this selection.</p>
  }
  const values = finiteRows.map((row) => Number(row[valueKey]))
  const aggregation = chartConfig.aggregation
  const total = aggregation === "MAX"
    ? Math.max(...values)
    : aggregation === "AVG"
      ? values.reduce((sum, value) => sum + value, 0) / values.length
      : values.reduce((sum, value) => sum + value, 0)
  const category = labelKey(result)
  const ranked = rankRows(
    finiteRows,
    valueKey,
    "highest",
  ).filter((row) => category && typeof row[category] === "string")
  const showExtremes = chartConfig.show_location_extremes === true &&
    ["area", "floor", "category_group"].includes(category ?? "") &&
    ranked.length > 0
  const isFloorKpi = category === "floor"

  return (
    <div className="custom-dashboard-kpi">
      <strong className="custom-dashboard-kpi__value">{formatMetricValue(total, valueKey, result)}</strong>
      <span className="custom-dashboard-kpi__label">
        {`${aggregation === "AVG"
          ? chartConfig.show_location_extremes === true
            ? isFloorKpi ? "Average of floors" : "Average of areas"
            : "Average"
          : aggregation === "MAX" ? "Maximum" : "Total"} · ${metricDescription(result, valueKey)}`}
      </span>
      {showExtremes && category ? (
        <div className="custom-dashboard-kpi__extremes">
          <span>{isFloorKpi ? "Highest floor:" : "Highest:"} <strong>{categoryLabel(ranked[0], category)} ({formatMetricValue(Number(ranked[0][valueKey]), valueKey, result)})</strong></span>
          <span>{isFloorKpi ? "Lowest floor:" : "Lowest:"} <strong>{categoryLabel(ranked[ranked.length - 1], category)} ({formatMetricValue(Number(ranked[ranked.length - 1][valueKey]), valueKey, result)})</strong></span>
        </div>
      ) : null}
    </div>
  )
}

function BubbleChart({
  result,
  xKey,
  yKey,
  sizeKey,
  categoryKey,
}: {
  result: CustomChartResult
  xKey: string
  yKey: string
  sizeKey: string | undefined
  categoryKey: string | undefined
}) {
  const xLabel = metricDescription(result, xKey)
  const yLabel = metricDescription(result, yKey)
  const sizeLabel = sizeKey ? metricDescription(result, sizeKey) : undefined
  const points = result.rows.flatMap((row, index) => {
    const x = row[xKey]
    const y = row[yKey]
    if (typeof x !== "number" || typeof y !== "number") return []
    const rawSize = sizeKey && typeof row[sizeKey] === "number" ? row[sizeKey] : 1
    return [{ row, index, x, y, size: Math.max(0, rawSize) }]
  }).slice(0, 80)
  if (points.length === 0) {
    return <p className="custom-dashboard-empty">The query returned no numeric X/Y pairs to chart.</p>
  }
  const xMin = Math.min(...points.map((point) => point.x))
  const xMax = Math.max(...points.map((point) => point.x))
  const yMin = Math.min(...points.map((point) => point.y))
  const yMax = Math.max(...points.map((point) => point.y))
  const sizeMax = Math.max(1, ...points.map((point) => point.size))
  const xSpan = xMax - xMin || 1
  const ySpan = yMax - yMin || 1
  const categoryLabels = categoryKey
    ? [...new Set(points.map((point) => categoryLabel(point.row, categoryKey)))]
    : []
  const pointGroups = [...points.reduce((groups, point) => {
    const key = `${point.x}\u0000${point.y}`
    const group = groups.get(key)
    if (group) group.push(point)
    else groups.set(key, [point])
    return groups
  }, new Map<string, typeof points>()).values()]
  const tickRatios = [0, 0.25, 0.5, 0.75, 1]
  const xTicks = xMax === xMin
    ? [{ value: xMin, ratio: 0 }]
    : tickRatios.map((ratio) => ({ value: xMin + xSpan * ratio, ratio }))
  const yTicks = yMax === yMin
    ? [{ value: yMin, ratio: 0 }]
    : tickRatios.map((ratio) => ({ value: yMin + ySpan * ratio, ratio }))

  return (
    <div className="custom-dashboard-bubble-wrap">
      <svg className="custom-dashboard-bubble" viewBox="0 0 600 300" role="img" aria-label={`Bubble chart: X ${xLabel}, Y ${yLabel}${sizeLabel ? `, size ${sizeLabel}` : ""}`}>
        {xTicks.map((tick) => {
          const x = 44 + tick.ratio * 540
          return (
            <g key={`x-${tick.ratio}`}>
              <line x1={x} y1="12" x2={x} y2="222" className="custom-dashboard-line__grid" />
              <text x={x} y="241" textAnchor="middle" className="custom-dashboard-bubble__tick">
                {formatValue(tick.value)}
              </text>
            </g>
          )
        })}
        {yTicks.map((tick) => {
          const y = 222 - tick.ratio * 210
          return (
            <g key={`y-${tick.ratio}`}>
              <line x1="44" y1={y} x2="584" y2={y} className="custom-dashboard-line__grid" />
              <text x="37" y={y + 4} textAnchor="end" className="custom-dashboard-bubble__tick">
                {formatValue(tick.value)}
              </text>
            </g>
          )
        })}
        <line x1="44" y1="222" x2="584" y2="222" className="custom-dashboard-line__axis" />
        <line x1="44" y1="12" x2="44" y2="222" className="custom-dashboard-line__axis" />
        <text x="314" y="277" textAnchor="middle" className="custom-dashboard-bubble__axis-label">
          {xLabel}
        </text>
        <text
          x="13"
          y="117"
          textAnchor="middle"
          transform="rotate(-90 13 117)"
          className="custom-dashboard-bubble__axis-label"
        >
          {yLabel}
        </text>
        {pointGroups.map((group) => {
          const point = group[0]
          const cx = 52 + ((point.x - xMin) / xSpan) * 520
          const cy = 212 - ((point.y - yMin) / ySpan) * 190
          const radius = Math.max(...group.map(({ size }) =>
            sizeKey ? 5 + Math.sqrt(size / sizeMax) * 15 : 8,
          ))
          const labels = group.map(({ row, index }) =>
            categoryKey ? categoryLabel(row, categoryKey) : `Item ${index + 1}`,
          )
          const entries = group.map((item, index) => {
            const metrics = [
              `${xLabel} ${formatMetricValue(item.x, xKey, result)}`,
              `${yLabel} ${formatMetricValue(item.y, yKey, result)}`,
            ]
            return `${labels[index]}${metrics.length > 0 ? `: ${metrics.join(", ")}` : ""}`
          })
          if (group.length > 1) {
            const tooltip = `${group.length} overlapping areas\n${entries.join("\n")}`
            return (
              <g
                key={`cluster-${point.index}`}
                className="custom-dashboard-bubble__cluster"
                tabIndex={0}
                role="group"
                aria-label={tooltip}
              >
                <title>{tooltip}</title>
                <circle cx={cx} cy={cy} r={radius + 2} />
                <text x={cx} y={cy + 4} textAnchor="middle">{group.length}</text>
              </g>
            )
          }

          const label = labels[0]
          const colorIndex = Math.max(0, categoryLabels.indexOf(label))
          const color = bubbleColor(colorIndex)
          return (
            <circle
              key={point.index}
              cx={cx}
              cy={cy}
              r={radius}
              fill={color}
              fillOpacity="0.7"
              stroke={color}
              aria-label={entries[0]}
            >
              <title>{entries[0]}</title>
            </circle>
          )
        })}
      </svg>
      {categoryKey ? (
        <ul className="custom-dashboard-bubble__legend" aria-label="Bubble categories">
          {categoryLabels.map((label, index) => (
            <li key={label}>
              <span style={{ background: bubbleColor(index) }} />
              {label}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

function SpaceBubbleQuadrants({
  result,
  sizeKey,
  datasetLabel = "Space utilization",
}: {
  result: CustomChartResult
  sizeKey: string | undefined
  datasetLabel?: string
}) {
  const matchesAreasByName = !result.columns.some((column) => column.key === "area_id")
  const areaIds = useMemo(
    () => [...new Set(result.rows.flatMap((row) =>
      typeof row.area_id === "number" && Number.isInteger(row.area_id) && row.area_id >= 0
        ? [row.area_id]
        : [],
    ))].sort((left, right) => left - right),
    [result.rows],
  )
  const floorNames = useMemo(
    () => [...new Set(result.rows.flatMap((row) =>
      typeof row.floor === "string" && row.floor.trim() ? [row.floor.trim()] : [],
    ))],
    [result.rows],
  )
  const areaIdSignature = areaIds.join(",")
  const floorNameSignature = floorNames.join("\u0000")
  const [floorGeometries, setFloorGeometries] = useState<SpaceBubbleFloorGeometry[]>([])
  const [geometryLoading, setGeometryLoading] = useState(true)
  const [geometryError, setGeometryError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function loadFloorGeometries() {
      setGeometryLoading(true)
      setGeometryError(null)
      setFloorGeometries([])
      try {
        if (!areaIdSignature && !(matchesAreasByName && floorNameSignature)) return
        const floors = await fetchFloorPlanFloors()
        const selectedAreaIds = new Set(
          areaIdSignature.split(",").filter(Boolean).map((areaId) => Number(areaId)),
        )
        const selectedFloorNames = new Set(
          floorNameSignature.split("\u0000").filter(Boolean)
            .map((name) => name.toLocaleLowerCase()),
        )
        const floorsWithSelectedAreas = floors.filter((floor) =>
          floor.areaIds?.some((areaId) => selectedAreaIds.has(areaId)),
        )
        const matchingFloors = floorsWithSelectedAreas.length > 0
          ? floorsWithSelectedAreas
          : floors.filter((floor) => selectedFloorNames.has(floor.name.trim().toLocaleLowerCase()))
        const geometries = await Promise.all(matchingFloors.map(async (floor) => {
          const data = await fetchFloorStatusByMode(floor.id, "light", false)
          return {
            floorId: floor.id,
            floorName: floor.name,
            boundary: data.boundary,
            areas: data.areas
              .filter((area) => matchesAreasByName || selectedAreaIds.has(area.id))
              .map((area) => matchesAreasByName
                ? { id: area.id, coordinates: area.coordinates, name: area.name, altName: area.area_name }
                : { id: area.id, coordinates: area.coordinates }),
          }
        }))
        if (!cancelled) setFloorGeometries(geometries)
      } catch (error) {
        if (!cancelled) {
          setGeometryError(
            error instanceof Error
              ? `Floor-plan area positions could not be loaded: ${error.message}`
              : "Floor-plan area positions could not be loaded.",
          )
        }
      } finally {
        if (!cancelled) setGeometryLoading(false)
      }
    }
    void loadFloorGeometries()
    return () => {
      cancelled = true
    }
  }, [areaIdSignature, floorNameSignature, matchesAreasByName])

  const positionedResult = useMemo(
    () => assignAreaIdsByName(result, floorGeometries),
    [result, floorGeometries],
  )
  const points = useMemo(
    () => layoutSpaceBubbleAreas(positionedResult, floorGeometries, sizeKey),
    [positionedResult, floorGeometries, sizeKey],
  )
  const requestedAreaCount = matchesAreasByName
    ? new Set(result.rows.flatMap((row) =>
      typeof row.area === "string" && row.area.trim()
        ? [`${String(row.floor ?? "")}\u0000${row.area.trim()}`]
        : [],
    )).size
    : areaIds.length
  const [activeAreaId, setActiveAreaId] = useState<number | null>(null)
  const [showAreaList, setShowAreaList] = useState(false)
  if (geometryLoading) {
    return <p className="custom-dashboard-empty">Loading area positions from the selected floor plans…</p>
  }
  if (geometryError) {
    return <p className="custom-dashboard-error" role="alert">{geometryError}</p>
  }
  if (points.length === 0) {
    return (
      <p className="custom-dashboard-empty">
        Floor-plan coordinates are unavailable for the selected areas, so their quadrants cannot be determined.
      </p>
    )
  }
  const metricColumns = result.columns.filter((column) => column.key in METRIC_INFO)
  const missingGeometryCount = Math.max(0, requestedAreaCount - points.length)
  const bubbleMetricName = (key: string) =>
    key === "utilization_percentage" ? "Utilization" : METRIC_INFO[key]?.label ?? key.replaceAll("_", " ")
  const bubbleMetricValue = (row: SpaceBubblePoint["row"], key: string) => {
    const value = row[key]
    return typeof value === "number" && Number.isFinite(value)
      ? formatMetricValue(value, key, result)
      : "—"
  }
  const floorCount = new Set(points.map((point) => point.floorName)).size
  const activePoint = points.find((point) => point.areaId === activeAreaId) ?? null
  const tooltipPlacement = activePoint
    ? [
      activePoint.x < 160 ? "is-start" : activePoint.x > 640 ? "is-end" : "",
      activePoint.y < 150 ? "is-below" : "",
    ].filter(Boolean).join(" ")
    : ""

  return (
    <div className="custom-dashboard-space-bubble-wrap">
      <div className="custom-dashboard-space-bubble__canvas">
      <svg
        className="custom-dashboard-space-bubble"
        viewBox="0 0 800 460"
        role="img"
        aria-label={`${datasetLabel} area bubbles positioned from their actual floor-plan locations in four quadrants${sizeKey ? `; bubble size represents ${metricDescription(result, sizeKey)}` : ""}.`}
      >
        <rect x="1" y="1" width="798" height="458" rx="12" className="custom-dashboard-space-bubble__border" />
        <line x1="400" y1="1" x2="400" y2="459" className="custom-dashboard-space-bubble__divider" />
        <line x1="1" y1="230" x2="799" y2="230" className="custom-dashboard-space-bubble__divider" />
        {points.map((point) => {
          const tooltip = [
            `${point.areaName} · ${point.floorName}`,
            ...metricColumns.map((column) =>
              `${bubbleMetricName(column.key)}: ${bubbleMetricValue(point.row, column.key)}`,
            ),
          ].join(", ")
          return (
            <circle
              key={point.areaId}
              cx={point.x}
              cy={point.y}
              r={point.radius}
              className={`custom-dashboard-space-bubble__point${point.areaId === activeAreaId ? " is-active" : ""}`}
              fill={spaceBubbleAreaColor(point.areaId)}
              tabIndex={0}
              role="img"
              aria-label={`${tooltip}. ${SPACE_BUBBLE_QUADRANTS[point.quadrantIndex].label}; position is based on its floor-plan area center.`}
              onMouseEnter={() => setActiveAreaId(point.areaId)}
              onMouseLeave={() => setActiveAreaId(null)}
              onFocus={() => setActiveAreaId(point.areaId)}
              onBlur={() => setActiveAreaId(null)}
            />
          )
        })}
      </svg>
      {activePoint ? (
        <div
          className={`custom-dashboard-space-bubble__tooltip ${tooltipPlacement}`}
          style={{
            left: `${(activePoint.x / 800) * 100}%`,
            top: `${(activePoint.y / 460) * 100}%`,
          }}
          aria-hidden="true"
        >
          <div className="custom-dashboard-space-bubble__tooltip-head">
            <span
              className="custom-dashboard-space-bubble__legend-swatch"
              style={{ backgroundColor: spaceBubbleAreaColor(activePoint.areaId) }}
            />
            <div>
              <strong>{activePoint.areaName}</strong>
              <span>{activePoint.floorName}</span>
            </div>
          </div>
          <dl>
            {metricColumns.map((column) => (
              <div key={column.key}>
                <dt>{bubbleMetricName(column.key)}</dt>
                <dd>{bubbleMetricValue(activePoint.row, column.key)}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
      </div>
      <div className="custom-dashboard-space-bubble__summary">
        <span>
          {points.length} {points.length === 1 ? "area" : "areas"} across {floorCount}{" "}
          {floorCount === 1 ? "floor" : "floors"}
        </span>
        <button
          type="button"
          className="custom-dashboard-space-bubble__summary-toggle"
          aria-expanded={showAreaList}
          onClick={() => setShowAreaList((current) => !current)}
        >
          {showAreaList ? "Hide area list" : "Show area list"}
        </button>
      </div>
      {showAreaList ? (
      <ul className="custom-dashboard-space-bubble__legend" aria-label="Area colors">
        {points.map((point) => (
          <li key={point.areaId} title={`${point.areaName} · ${point.floorName}`}>
            <span
              className="custom-dashboard-space-bubble__legend-swatch"
              style={{ backgroundColor: spaceBubbleAreaColor(point.areaId) }}
              aria-hidden="true"
            />
            {point.areaName}
          </li>
        ))}
      </ul>
      ) : null}
      <p className="custom-dashboard-space-bubble__note">
        Bubbles are placed at each area’s location on its floor plan.
        {sizeKey ? ` Bubble size shows ${bubbleMetricName(sizeKey)}.` : ""}
        {" Hover a bubble for details."}
        {missingGeometryCount > 0
          ? ` ${missingGeometryCount} ${missingGeometryCount === 1 ? "area has" : "areas have"} no usable floor-plan coordinates and ${missingGeometryCount === 1 ? "is" : "are"} omitted.`
          : ""}
      </p>
    </div>
  )
}

function formatTimeBucketLabel(raw: string, granularity?: CustomGranularity): string {
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/)
  if (!match) return raw
  const [, year, month, day, hour, minute] = match
  const monthName = new Date(Number(year), Number(month) - 1, 1)
    .toLocaleString("en-US", { month: "short" })
  if (granularity === "year") return year
  if (granularity === "month") return `${monthName} ${year}`
  const hasTime = hour !== undefined && (hour !== "00" || minute !== "00")
  if (granularity === "hour" || (granularity === undefined && hasTime)) {
    return `${day} ${monthName}, ${hour ?? "00"}:${minute ?? "00"}`
  }
  return `${day} ${monthName} ${year}`
}

function BarChart({ result, valueKey, valueKeys, categoryKey, granularity }: {
  result: CustomChartResult
  valueKey: string
  valueKeys?: string[]
  categoryKey: string | undefined
  granularity?: CustomGranularity
}) {
  const rows = result.rows
  const keys = valueKeys && valueKeys.length > 1 ? valueKeys : [valueKey]
  const valuesByKey = keys.map((key) => numericValues({ ...result, rows }, key))
  const allValues = valuesByKey.flat()
  const rawMax = Math.max(0, ...allValues)
  const rawMin = Math.min(0, ...allValues)
  const span = Math.max(1, rawMax - rawMin)

  const roughStep = span / 6
  const magnitude = 10 ** Math.max(0, Math.floor(Math.log10(roughStep)))
  const residual = roughStep / magnitude
  let stepMult = 1
  if (residual > 5) stepMult = 10
  else if (residual > 3.5) stepMult = 5
  else if (residual > 2) stepMult = 3
  else if (residual > 1) stepMult = 2
  else stepMult = 1

  const step = Math.max(1, stepMult * magnitude)
  const yMin = Math.floor(rawMin / step) * step
  const yMax = Math.ceil(rawMax / step) * step || step
  const yTicks: number[] = []
  for (let val = yMin; val <= yMax + step * 0.01; val += step) {
    yTicks.push(Number(val.toFixed(4)))
  }

  const isGrouped = keys.length > 1
  const minSlotWidth = isGrouped ? 20 * keys.length + 16 : 48
  const shouldScroll = isGrouped ? rows.length * minSlotWidth > 495 : rows.length > 8
  const chartWidth = shouldScroll ? Math.max(600, rows.length * minSlotWidth + 85) : 600
  const plot = {
    left: 60,
    right: chartWidth - (shouldScroll ? 25 : 105),
    top: 22,
    bottom: 175,
  }
  const plotWidth = plot.right - plot.left
  const plotHeight = plot.bottom - plot.top
  const yRange = yMax - yMin || 1

  const yFor = (val: number) => plot.bottom - ((val - yMin) / yRange) * plotHeight

  const slotWidth = rows.length > 0 ? plotWidth / rows.length : plotWidth
  const groupWidth = isGrouped
    ? Math.min(slotWidth * 0.8, 28 * keys.length)
    : Math.min(52, Math.max(16, slotWidth * 0.42))
  const barWidth = groupWidth / keys.length
  const metricLabels = keys.map((key) => metricDescription(result, key))
  const metricLabel = metricLabels.join(", ")

  return (
    <div
      className="custom-dashboard-bar-chart-container"
      style={{ overflowX: shouldScroll ? "auto" : "hidden" }}
    >
      <svg
        className="custom-dashboard-line"
        viewBox={`0 0 ${chartWidth} 240`}
        role="img"
        aria-label={`Bar chart: ${metricLabel} by ${categoryDescription(categoryKey)}`}
        style={{
          color: "var(--lumyn-accent, #4fb0b0)",
          width: shouldScroll ? `${chartWidth}px` : "100%",
          maxWidth: shouldScroll ? "none" : "100%",
        }}
      >
        {/* Horizontal grid lines & Y-axis ticks */}
        {yTicks.map((tick) => {
          const y = yFor(tick)
          return (
            <g key={tick}>
              <line
                x1={plot.left}
                y1={y}
                x2={plot.right}
                y2={y}
                className="custom-dashboard-line__grid"
              />
              <line
                x1={plot.left - 5}
                y1={y}
                x2={plot.left}
                y2={y}
                className="custom-dashboard-line__axis"
              />
              <text
                x={plot.left - 8}
                y={y}
                className="custom-dashboard-line__y-tick"
              >
                {formatValue(tick)}
              </text>
            </g>
          )
        })}

        {/* Y Axis vertical line */}
        <line
          x1={plot.left}
          y1={plot.top}
          x2={plot.left}
          y2={plot.bottom}
          className="custom-dashboard-line__axis"
        />

        {/* X Axis horizontal baseline */}
        <line
          x1={plot.left}
          y1={plot.bottom}
          x2={plot.right}
          y2={plot.bottom}
          className="custom-dashboard-line__axis"
        />

        {/* Vertical Bars */}
        {rows.map((row, index) => {
          const groupX = plot.left + index * slotWidth + (slotWidth - groupWidth) / 2
          const label = categoryKey === "time" && typeof row.time === "string"
            ? formatTimeBucketLabel(row.time, granularity)
            : categoryLabel(row, categoryKey) || `Item ${index + 1}`
          return (
            <g key={index} className="custom-dashboard-bar-group">
              {keys.map((key, keyIndex) => {
                const value = valuesByKey[keyIndex][index] ?? 0
                const barHeight = Math.max(value > 0 ? 3 : 0, ((value - yMin) / yRange) * plotHeight)
                const barX = groupX + keyIndex * barWidth
                const hasValue = typeof row[key] === "number" && Number.isFinite(row[key])
                const seriesLabel = isGrouped ? `${label} · ${metricLabels[keyIndex]}` : label
                return (
                  <rect
                    key={key}
                    x={barX}
                    y={plot.bottom - barHeight}
                    width={barWidth}
                    height={barHeight}
                    rx={3}
                    fill={CHART_COLORS[keyIndex % CHART_COLORS.length]}
                    opacity={0.92}
                    className="custom-dashboard-bar__rect"
                  >
                    <title>{hasValue
                      ? `${seriesLabel}: ${formatMetricValue(value, key, result)}`
                      : `${seriesLabel}: No data`}</title>
                  </rect>
                )
              })}
              {/* Rotated X-axis label */}
              <text
                x={groupX + groupWidth / 2}
                y={plot.bottom + 14}
                className="custom-dashboard-line__tick is-rotated"
                transform={`rotate(-45 ${groupX + groupWidth / 2} ${plot.bottom + 14})`}
              >
                {label}
              </text>
            </g>
          )
        })}
      </svg>

      {/* Legend below the chart */}
      <div className="custom-dashboard-bar-legend">
        {metricLabels.map((seriesLabel, keyIndex) => (
          <Fragment key={keys[keyIndex]}>
            <span
              className="custom-dashboard-bar-legend__dot"
              style={{ background: CHART_COLORS[keyIndex % CHART_COLORS.length] }}
            />
            <span>{seriesLabel}</span>
          </Fragment>
        ))}
      </div>
    </div>
  )
}

function PeriodLineChart({ result, keys }: { result: CustomChartResult; keys: string[] }) {
  const rows = result.rows
  const labels = rows.map((row) => categoryLabel(row, "period"))
  const valuesByKey = keys.map((key) => rows.map((row) => {
    const value = row[key]
    return typeof value === "number" && Number.isFinite(value) ? value : undefined
  }))
  const allValues = valuesByKey.flat().filter((value): value is number => value !== undefined)
  const maximum = Math.max(1, ...allValues)
  const minimum = Math.min(0, ...allValues)
  const span = Math.max(1, maximum - minimum)
  const plot = { left: 64, right: 548, top: 16, bottom: 184 }
  const xFor = (index: number) => rows.length < 2
    ? (plot.left + plot.right) / 2
    : plot.left + (index / (rows.length - 1)) * (plot.right - plot.left)
  const yFor = (value: number) => plot.bottom - ((value - minimum) / span) * (plot.bottom - plot.top)
  const metricLabels = keys.map((key) => metricDescription(result, key))
  const yTicks = [minimum, minimum + span / 2, minimum + span]

  return (
    <div className="custom-dashboard-line-wrap">
      <svg
        className="custom-dashboard-line"
        viewBox="0 0 600 230"
        role="img"
        aria-label={`Line chart: X-axis Month, Y-axis ${metricLabels.join(", ")}`}
        style={{ color: "var(--lumyn-accent, #4fb0b0)" }}
      >
        {yTicks.map((tick) => (
          <g key={tick}>
            <line x1={plot.left} y1={yFor(tick)} x2={plot.right} y2={yFor(tick)} className="custom-dashboard-line__grid" />
            <text x={plot.left - 8} y={yFor(tick)} className="custom-dashboard-line__y-tick">
              {formatValue(tick)}
            </text>
          </g>
        ))}
        <line x1={plot.left} y1={plot.top} x2={plot.left} y2={plot.bottom} className="custom-dashboard-line__axis" />
        <line x1={plot.left} y1={plot.bottom} x2={plot.right} y2={plot.bottom} className="custom-dashboard-line__axis" />
        {keys.map((key, keyIndex) => {
          const points = valuesByKey[keyIndex].flatMap((value, index) =>
            value === undefined ? [] : [`${xFor(index)},${yFor(value)}`],
          )
          return (
            <g key={key} style={{ color: CHART_COLORS[keyIndex % CHART_COLORS.length] }}>
              <polyline points={points.join(" ")} className="custom-dashboard-line__path" />
              {valuesByKey[keyIndex].map((value, index) => value === undefined ? null : (
                <circle key={index} cx={xFor(index)} cy={yFor(value)} r="3.5" className="custom-dashboard-line__point">
                  <title>{`${metricLabels[keyIndex]} · ${labels[index]}: ${formatMetricValue(value, key, result)}`}</title>
                </circle>
              ))}
            </g>
          )
        })}
        {labels.map((label, index) => (
          <text key={`${label}-${index}`} x={xFor(index)} y={plot.bottom + 18} className="custom-dashboard-line__tick">
            {label}
          </text>
        ))}
        <text x={(plot.left + plot.right) / 2} y={plot.bottom + 40} className="custom-dashboard-line__x-label">
          Month
        </text>
      </svg>
      <ul className="custom-dashboard-line-legend">
        {metricLabels.map((label, keyIndex) => (
          <li key={keys[keyIndex]}>
            <span style={{ background: CHART_COLORS[keyIndex % CHART_COLORS.length] }} />
            {label}
          </li>
        ))}
      </ul>
    </div>
  )
}

function LineChart({
  result,
  valueKey,
  valueKeys,
  granularity,
  timeRange,
  timePreset,
}: {
  result: CustomChartResult
  valueKey: string
  valueKeys?: string[]
  granularity?: CustomGranularity
  timeRange?: { start: string; end: string }
  timePreset?: CustomTimePreset
}) {
  const keys = valueKeys && valueKeys.length > 1 ? valueKeys : [valueKey]
  const timeKey = result.columns.find((column) => column.key === "time")?.key
  const locationKey = result.columns.find((column) =>
    column.key === "category_group" || column.key === "area" || column.key === "floor",
  )?.key

  if (!timeKey && result.columns.some((column) => column.key === "period")) {
    return <PeriodLineChart result={result} keys={keys} />
  }

  if (!timeKey) {
    const values = numericValues(result, valueKey).slice(0, 40)
    const maximum = Math.max(1, ...values)
    const minimum = Math.min(0, ...values)
    const span = Math.max(1, maximum - minimum)
    const points = values.map((value, index) => {
      const x = values.length < 2 ? 300 : 12 + (index / (values.length - 1)) * 576
      const y = 182 - ((value - minimum) / span) * 164
      return `${x},${y}`
    }).join(" ")
    return (
      <svg
        className="custom-dashboard-line"
        viewBox="0 0 600 200"
        role="img"
        aria-label={`Line chart: X-axis sample, Y-axis ${metricDescription(result, valueKey)}`}
        style={{ color: "var(--lumyn-accent, #4fb0b0)" }}
      >
        <line x1="12" y1="182" x2="588" y2="182" className="custom-dashboard-line__axis" />
        <polyline points={points} className="custom-dashboard-line__path" />
        {values.map((value, index) => {
          const x = values.length < 2 ? 300 : 12 + (index / (values.length - 1)) * 576
          const y = 182 - ((value - minimum) / span) * 164
          return <circle key={index} cx={x} cy={y} r="3.5" className="custom-dashboard-line__point" />
        })}
      </svg>
    )
  }

  const orderedTimes = [...new Set(result.rows.map((row) => String(row[timeKey])))].sort()
  const times = orderedTimes.length <= 40
    ? orderedTimes
    : Array.from(
      { length: 40 },
      (_, index) => orderedTimes[Math.round(index * (orderedTimes.length - 1) / 39)],
    )
  const idKey = locationKey === "category_group"
    ? result.columns.find((column) => column.key === "group_id")?.key
    : locationKey === "area"
      ? result.columns.find((column) => column.key === "area_id")?.key
      : result.columns.find((column) => column.key === "floor_id")?.key
  const series = new Map<string, { label: string; valueKey: string; values: Map<string, number> }>()

  result.rows.forEach((row) => {
    const locationLabel = locationKey ? categoryLabel(row, locationKey) : "Total"
    const locationIdentity = idKey ? String(row[idKey] ?? locationLabel) : locationLabel
    keys.forEach((key) => {
      const label = keys.length > 1
        ? locationKey
          ? `${locationLabel} · ${metricDescription(result, key)}`
          : metricDescription(result, key)
        : locationLabel
      const identity = `${locationIdentity}\u0000${key}`
      const current = series.get(identity) ?? { label, valueKey: key, values: new Map<string, number>() }
      const value = row[key]
      if (typeof value === "number" && Number.isFinite(value)) {
        current.values.set(String(row[timeKey]), value)
      }
      series.set(identity, current)
    })
  })

  const entries = [...series.values()]
  const allValues = entries.flatMap(({ values }) => times
    .map((time) => values.get(time))
    .filter((value): value is number => value !== undefined))
  const rawMinimum = Math.min(0, ...allValues)
  const rawMaximum = Math.max(0, ...allValues)
  const rawSpan = rawMaximum - rawMinimum
  const roughStep = rawSpan > 0 ? rawSpan / 4 : 1
  const stepMagnitude = 10 ** Math.floor(Math.log10(roughStep))
  const normalizedStep = roughStep / stepMagnitude
  const step = (normalizedStep <= 1 ? 1 : normalizedStep <= 2 ? 2 : normalizedStep <= 5 ? 5 : 10) *
    stepMagnitude
  const minimum = Math.floor(rawMinimum / step) * step
  const maximum = Math.ceil(rawMaximum / step) * step || step
  const yTicks = Array.from(
    { length: Math.max(2, Math.round((maximum - minimum) / step) + 1) },
    (_, index) => minimum + index * step,
  )
  const plot = { left: 64, right: 588, top: 16, bottom: 184 }
  const timestamps = times.map((time) => {
    const normalized = time.replace(" ", "T")
    return Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : `${normalized}Z`)
  })
  const validTimestamps = timestamps.every(Number.isFinite)
  const sortedTimestamps = validTimestamps ? [...timestamps].sort((left, right) => left - right) : []
  const timeMinimum = validTimestamps ? sortedTimestamps[0] : 0
  const timeMaximum = validTimestamps ? sortedTimestamps[sortedTimestamps.length - 1] : Math.max(0, times.length - 1)
  const intervals = sortedTimestamps.slice(1)
    .map((timestamp, index) => timestamp - sortedTimestamps[index])
    .filter((interval) => interval > 0)
  const sortedIntervals = intervals.sort((left, right) => left - right)
  const medianInterval = sortedIntervals[Math.floor(sortedIntervals.length / 2)] ?? 0
  const hasHourBuckets = granularity === "hour" ||
    (granularity === undefined && medianInterval > 0 && medianInterval < 20 * 60 * 60 * 1000)
  const firstDate = times[0]?.slice(0, 10)
  const [year, month, day] = firstDate?.split("-").map(Number) ?? []
  const selectedStart = timeRange?.start
  const selectedEnd = timeRange?.end
  const [rangeStartYear, rangeStartMonth, rangeStartDay] = selectedStart?.split("-").map(Number) ?? []
  const [rangeEndYear, rangeEndMonth, rangeEndDay] = selectedEnd?.split("-").map(Number) ?? []
  const rangeStart = rangeStartYear && rangeStartMonth && rangeStartDay
    ? new Date(rangeStartYear, rangeStartMonth - 1, rangeStartDay).getTime()
    : null
  const rangeEndExclusive = rangeEndYear && rangeEndMonth && rangeEndDay
    ? new Date(rangeEndYear, rangeEndMonth - 1, rangeEndDay + 1).getTime()
    : null
  const durationDays = rangeStart !== null && rangeEndExclusive !== null
    ? Math.round((rangeEndExclusive - rangeStart) / 86_400_000)
    : 0
  const bucketGranularity = granularity ??
    (hasHourBuckets ? "hour" : medianInterval >= 20 * 86_400_000 ? "month" : "day")
  const weeklyScale = bucketGranularity === "day" &&
    (timePreset === "this_week" || (!timePreset && durationDays >= 6 && durationDays <= 8))
  const monthlyBuckets = bucketGranularity === "month"
  const yearlyScale = monthlyBuckets &&
    (timePreset === "this_year" || (!timePreset && durationDays > 180))
  const isMonthToDateRange = Boolean(
    selectedStart &&
      selectedEnd &&
      selectedStart.slice(0, 7) === selectedEnd.slice(0, 7) &&
      selectedStart.endsWith("-01"),
  )
  const monthlyDayScale = bucketGranularity === "day" &&
    (timePreset === "this_month" || (!timePreset && isMonthToDateRange))
  const hourAxisStart = hasHourBuckets && rangeStart !== null
    ? rangeStart
    : hasHourBuckets && year && month && day
      ? new Date(year, month - 1, day).getTime()
    : timeMinimum
  const hourAxisEnd = hasHourBuckets && rangeEndExclusive !== null
    ? rangeEndExclusive
    : hasHourBuckets && year && month && day
      ? new Date(year, month - 1, day + 1).getTime()
    : hourAxisStart + 24 * 60 * 60 * 1000
  const periodStart = new Date(rangeStart ?? timeMinimum)
  const periodEnd = new Date(rangeEndExclusive ?? (timeMaximum + 1))
  let axisMinimum = timeMinimum
  let axisMaximum = timeMaximum === timeMinimum ? timeMinimum + 1 : timeMaximum
  if (bucketGranularity === "hour") {
    axisMinimum = hourAxisStart
    axisMaximum = hourAxisEnd
  } else if (weeklyScale && rangeStart !== null) {
    const startOfWeek = new Date(rangeStart)
    startOfWeek.setDate(startOfWeek.getDate() - startOfWeek.getDay())
    axisMinimum = startOfWeek.getTime()
    axisMaximum = axisMinimum + 7 * 86_400_000
  } else if (rangeStart !== null && rangeEndExclusive !== null) {
    axisMinimum = rangeStart
    axisMaximum = rangeEndExclusive
  }
  if (monthlyDayScale && rangeStart !== null) {
    const monthStart = new Date(periodStart.getFullYear(), periodStart.getMonth(), 1)
    axisMinimum = monthStart.getTime()
    axisMaximum = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 1).getTime()
  }
  if (monthlyBuckets && rangeStart !== null && rangeEndExclusive !== null) {
    if (yearlyScale) {
      axisMinimum = new Date(periodStart.getFullYear(), 0, 1).getTime()
      axisMaximum = new Date(periodStart.getFullYear() + 1, 0, 1).getTime()
    } else {
      axisMinimum = new Date(periodStart.getFullYear(), periodStart.getMonth(), 1).getTime()
      axisMaximum = new Date(
        periodEnd.getFullYear(),
        periodEnd.getMonth() + (periodEnd.getDate() > 1 ? 1 : 0),
        1,
      ).getTime()
    }
  }
  const timeSpan = axisMaximum - axisMinimum
  const localBucketPosition = (time: string, index: number) => {
    const raw = time.trim()
    const dateOnlyMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/)
    let pointTime = timestamps[index]
    if (dateOnlyMatch) {
      pointTime = new Date(
        Number(dateOnlyMatch[1]),
        Number(dateOnlyMatch[2]) - 1,
        Number(dateOnlyMatch[3]),
      ).getTime()
    }
    if (bucketGranularity === "day") pointTime += 12 * 60 * 60 * 1000
    if (bucketGranularity === "month") {
      const pointDate = new Date(pointTime)
      pointTime = new Date(
        pointDate.getFullYear(),
        pointDate.getMonth(),
        15,
        12,
      ).getTime()
    }
    return timeSpan > 0 ? (pointTime - axisMinimum) / timeSpan : 0.5
  }
  const xFor = (index: number) => {
    const position = validTimestamps
      ? localBucketPosition(times[index] ?? "", index)
      : times.length > 1 ? index / (times.length - 1) : 0.5
    return plot.left + position * (plot.right - plot.left)
  }
  const yFor = (value: number) => plot.bottom - ((value - minimum) / (maximum - minimum)) *
    (plot.bottom - plot.top)
  const yAxisLabel = keys.map((key) => metricDescription(result, key)).join(" / ")
  const hasMonthlyBuckets = monthlyBuckets
  const hasYearlyBuckets = yearlyScale
  const formatTimeLabel = (time: string) => {
    const normalized = time.replace(" ", "T")
    const parsed = new Date(
      /[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : `${normalized}Z`,
    )
    if (Number.isNaN(parsed.getTime())) return time
    if (hasHourBuckets) {
      return new Intl.DateTimeFormat(undefined, {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(parsed)
    }
    if (hasMonthlyBuckets) {
      return new Intl.DateTimeFormat(undefined, {
        ...(hasYearlyBuckets
          ? { year: "numeric" as const }
          : { month: "short" as const, year: "2-digit" as const }),
      }).format(parsed)
    }
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
    }).format(parsed)
  }
  const xAxisLabel = "Time"
  const timeTicks = hasHourBuckets && validTimestamps
    ? Array.from({ length: 13 }, (_, index) => {
        const timestamp = hourAxisStart + index * 2 * 60 * 60 * 1000
        return {
          position: plot.left + ((timestamp - axisMinimum) / Math.max(1, timeSpan)) *
            (plot.right - plot.left),
          label: index === 12
            ? "24:00"
            : formatTimeLabel(new Date(timestamp).toISOString()),
        }
    })
    : weeklyScale
        ? Array.from({ length: 7 }, (_, dayIndex) => {
          const timestamp = axisMinimum + (dayIndex + 0.5) * 86_400_000
          return {
            position: plot.left + ((timestamp - axisMinimum) / timeSpan) * (plot.right - plot.left),
            label: new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(new Date(timestamp)),
          }
        })
        : yearlyScale
          ? Array.from({ length: 12 }, (_, monthIndex) => {
            const timestamp = new Date(periodStart.getFullYear(), monthIndex, 15, 12).getTime()
            return {
              position: plot.left + ((timestamp - axisMinimum) / timeSpan) * (plot.right - plot.left),
              label: new Intl.DateTimeFormat(undefined, { month: "short" }).format(new Date(timestamp)),
            }
          })
          : monthlyBuckets
            ? (() => {
              const axisStartDate = new Date(axisMinimum)
              const axisEndDate = new Date(axisMaximum)
              const monthCount = Math.max(
                1,
                (axisEndDate.getFullYear() - axisStartDate.getFullYear()) * 12 +
                  axisEndDate.getMonth() - axisStartDate.getMonth(),
              )
              return Array.from({ length: monthCount }, (_, monthIndex) => {
                const timestamp = new Date(
                  axisStartDate.getFullYear(),
                  axisStartDate.getMonth() + monthIndex,
                  15,
                  12,
                ).getTime()
                return {
                  position: plot.left + ((timestamp - axisMinimum) / timeSpan) * (plot.right - plot.left),
                  label: new Intl.DateTimeFormat(undefined, { month: "short" }).format(new Date(timestamp)),
                }
              })
            })()
          : monthlyDayScale
            ? (() => {
              const dayCount = new Date(
                periodStart.getFullYear(),
                periodStart.getMonth() + 1,
                0,
              ).getDate()
              const labelStride = Math.ceil(dayCount / 7)
              return Array.from({ length: dayCount }, (_, dayIndex) => ({
                position: plot.left + ((dayIndex + 0.5) / dayCount) * (plot.right - plot.left),
                label: String(dayIndex + 1).padStart(2, "0"),
              })).filter((_, index) =>
                index % labelStride === 0 || index === dayCount - 1,
              )
            })()
            : Array.from({ length: Math.min(5, Math.max(1, times.length)) }, (_, index) => {
              const tickCount = Math.min(5, Math.max(1, times.length))
              const position = tickCount > 1 ? index / (tickCount - 1) : 0.5
              const timestamp = axisMinimum + position * timeSpan
              return {
                position: plot.left + position * (plot.right - plot.left),
                label: validTimestamps
                  ? formatTimeLabel(new Date(timestamp).toISOString())
                  : formatTimeLabel(times[Math.floor(position * (times.length - 1))] ?? ""),
              }
            })
  const distinctTimeTicks = timeTicks.filter((tick, index, ticks) =>
    ticks.findIndex((candidate) => Math.abs(candidate.position - tick.position) < 1) === index,
  )
  const rotateTimeLabels = distinctTimeTicks.length > 14

  return (
    <div className="custom-dashboard-line-wrap">
      <svg
        className="custom-dashboard-line"
        viewBox="0 0 600 252"
        role="img"
        aria-label={`Line chart: X-axis ${xAxisLabel}, Y-axis ${yAxisLabel}`}
        style={{ color: "var(--lumyn-accent, #4fb0b0)" }}
      >
        {yTicks.map((tick) => (
          <g key={tick}>
            <line
              x1={plot.left}
              y1={yFor(tick)}
              x2={plot.right}
              y2={yFor(tick)}
              className="custom-dashboard-line__grid"
            />
            <text
              x={plot.left - 8}
              y={yFor(tick)}
              className="custom-dashboard-line__y-tick"
            >
              {formatValue(tick)}
            </text>
          </g>
        ))}
        <line
          x1={plot.left}
          y1={plot.top}
          x2={plot.left}
          y2={plot.bottom}
          className="custom-dashboard-line__axis"
        />
        <text
          x="14"
          y={(plot.top + plot.bottom) / 2}
          className="custom-dashboard-line__y-label"
          transform={`rotate(-90 14 ${(plot.top + plot.bottom) / 2})`}
        >
          {yAxisLabel}
        </text>
        <line
          x1={plot.left}
          y1={plot.bottom}
          x2={plot.right}
          y2={plot.bottom}
          className="custom-dashboard-line__axis"
        />
        {entries.map((entry, seriesIndex) => {
          const color = CHART_COLORS[seriesIndex % CHART_COLORS.length]
          const paths: string[] = []
          let segment: string[] = []
          times.forEach((time, index) => {
            const value = entry.values.get(time)
            if (value === undefined) {
              if (segment.length) paths.push(segment.join(" "))
              segment = []
            } else {
              segment.push(`${xFor(index)},${yFor(value)}`)
            }
          })
          if (segment.length) paths.push(segment.join(" "))

          return (
            <g key={seriesIndex} style={{ color }}>
              {paths.map((points, pathIndex) => (
                <polyline key={pathIndex} points={points} className="custom-dashboard-line__path" />
              ))}
              {times.map((time, index) => {
                const value = entry.values.get(time)
                if (value === undefined) return null
                return (
                  <circle
                    key={time}
                    cx={xFor(index)}
                    cy={yFor(value)}
                    r="3.5"
                    className="custom-dashboard-line__point"
                    aria-label={`${entry.label}: ${formatMetricValue(value, entry.valueKey, result)}`}
                  >
                    <title>{`${entry.label} · ${formatTimeLabel(time)} local time: ${formatMetricValue(value, entry.valueKey, result)}`}</title>
                  </circle>
                )
              })}
            </g>
          )
        })}
        {distinctTimeTicks.map((tick) => (
          <g key={`${tick.position}-${tick.label}`}>
            <line
              x1={tick.position}
              y1={plot.bottom}
              x2={tick.position}
              y2={plot.bottom + 4}
              className="custom-dashboard-line__axis"
            />
            <text
              x={tick.position + (rotateTimeLabels ? -3 : 0)}
              y={rotateTimeLabels ? 207 : 202}
              className={`custom-dashboard-line__tick${rotateTimeLabels ? " is-rotated" : ""}`}
              transform={rotateTimeLabels
                ? `rotate(-45 ${tick.position - 3} 207)`
                : undefined}
            >
              {tick.label}
            </text>
          </g>
        ))}
        <text
          x={(plot.left + plot.right) / 2}
          y={rotateTimeLabels ? 244 : 222}
          className="custom-dashboard-line__x-label"
        >
          {xAxisLabel}
        </text>
      </svg>
      {locationKey || keys.length > 1 ? (
        <ul className="custom-dashboard-line-legend">
          {entries.map((entry, index) => (
            <li key={index}>
              <span style={{ background: CHART_COLORS[index % CHART_COLORS.length] }} />
              {entry.label}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

function PieChart({ result, valueKey, categoryKey }: {
  result: CustomChartResult
  valueKey: string
  categoryKey: string | undefined
}) {
  const rows = result.rows
  const values = numericValues({ ...result, rows }, valueKey).map((value) => Math.max(0, value))
  const total = values.reduce((sum, value) => sum + value, 0)
  let cursor = 0
  const segments = values.map((value, index) => {
    const start = cursor
    cursor += total > 0 ? value / total * 100 : 0
    return `${CHART_COLORS[index % CHART_COLORS.length]} ${start}% ${cursor}%`
  })
  return (
    <div className="custom-dashboard-pie-wrap">
      <div
        className="custom-dashboard-pie"
        style={{ background: total > 0 ? `conic-gradient(${segments.join(", ")})` : "var(--lumyn-glass-border)" }}
        role="img"
        aria-label="Pie chart"
      />
      <ul className="custom-dashboard-pie-legend">
        {rows.map((row, index) => (
          <li key={index}>
            <span style={{ background: CHART_COLORS[index % CHART_COLORS.length] }} />
            <span>{categoryLabel(row, categoryKey)}</span>
            <strong>{formatMetricValue(values[index] ?? 0, valueKey, result)}</strong>
          </li>
        ))}
      </ul>
    </div>
  )
}

function HeatmapChart({
  result,
  granularity,
}: {
  result: CustomChartResult
  granularity?: CustomGranularity
}) {
  const valueKey = metricKey(result)
  const timeKey = result.columns.find((column) => column.key === "time")?.key
  if (!valueKey || !timeKey) {
    return <p className="custom-dashboard-empty">The query needs a time dimension and one numeric metric for a heat map.</p>
  }
  const groupKey = result.columns.some((column) => column.key === "category_group")
    ? "category_group"
    : undefined
  const hourly = granularity === "hour"
  const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
  const points = result.rows.flatMap((row) => {
    const rawTime = row[timeKey]
    const value = row[valueKey]
    if (typeof rawTime !== "string" || typeof value !== "number" || !Number.isFinite(value)) return []
    const match = rawTime.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/)
    let weekday: number
    let hour = 0
    let timestamp: Date
    if (match) {
      const year = Number(match[1])
      const month = Number(match[2]) - 1
      const day = Number(match[3])
      hour = match[4] ? Number(match[4]) : 0
      timestamp = new Date(year, month, day, hour)
      weekday = (timestamp.getDay() + 6) % 7
    } else {
      const parsed = new Date(rawTime)
      if (Number.isNaN(parsed.getTime())) return []
      timestamp = parsed
      weekday = (parsed.getDay() + 6) % 7
      hour = parsed.getHours()
    }
    const group = groupKey ? String(row[groupKey] ?? "Unknown") : ""
    const cell = hourly
      ? `${weekday}:${hour}`
      : (() => {
        const weekStart = new Date(timestamp)
        weekStart.setHours(0, 0, 0, 0)
        weekStart.setDate(weekStart.getDate() - weekday)
        const y = weekStart.getFullYear()
        const m = String(weekStart.getMonth() + 1).padStart(2, "0")
        const d = String(weekStart.getDate()).padStart(2, "0")
        return `${y}-${m}-${d}:${weekday}`
      })()
    return [{ timestamp, weekday, group, cell, value }]
  })
  if (points.length === 0) {
    return <p className="custom-dashboard-empty">The query returned no valid time buckets for this heat map.</p>
  }
  const firstWeekStart = new Date(points.reduce(
    (earliest, point) => Math.min(earliest, point.timestamp.getTime()),
    Number.POSITIVE_INFINITY,
  ))
  firstWeekStart.setHours(0, 0, 0, 0)
  firstWeekStart.setDate(firstWeekStart.getDate() - ((firstWeekStart.getDay() + 6) % 7))
  const weekIndex = (timestamp: Date) => {
    const start = new Date(timestamp)
    start.setHours(0, 0, 0, 0)
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7))
    return Math.floor((start.getTime() - firstWeekStart.getTime()) / 604_800_000)
  }
  const weekCount = Math.max(1, ...points.map((point) => weekIndex(point.timestamp) + 1))
  const groupNames = [...new Set(points.map((point) => point.group))]
  const valueRange = points.map((point) => point.value)
  const minimum = Math.min(...valueRange)
  const maximum = Math.max(...valueRange)
  const groups = groupNames.map((name) => ({
    name,
    cells: points.filter((point) => point.group === name).reduce((cells, point) => {
      const cell = cells.get(point.cell) ?? { sum: 0, count: 0, date: point.timestamp }
      cell.sum += point.value
      cell.count += 1
      cells.set(point.cell, cell)
      return cells
    }, new Map<string, { sum: number; count: number; date: Date }>()),
  }))
  const columnCount = hourly ? 24 : weekCount
  const cellFor = (cells: Map<string, { sum: number; count: number; date: Date }>, day: number, column: number) => {
    if (hourly) return cells.get(`${day}:${column}`)
    const weekDate = new Date(firstWeekStart)
    weekDate.setDate(weekDate.getDate() + column * 7)
    const y = weekDate.getFullYear()
    const m = String(weekDate.getMonth() + 1).padStart(2, "0")
    const d = String(weekDate.getDate()).padStart(2, "0")
    return cells.get(`${y}-${m}-${d}:${day}`)
  }
  const intensityStyle = (value: number) => {
    const intensity = maximum === minimum ? 70 : 25 + Math.round(((value - minimum) / (maximum - minimum)) * 70)
    return {
      backgroundColor: `color-mix(in srgb, var(--lumyn-accent, #F59E0B) ${intensity}%, transparent)`,
      color: "var(--lumyn-text, #1F2937)",
      fontWeight: 600,
    }
  }
  const title = metricDescription(result, valueKey)

  return (
    <div className="custom-dashboard-heatmap-wrap">
      {groups.map(({ name, cells }) => (
        <section className="custom-dashboard-heatmap-group" key={name || "all"}>
          {groupKey ? <h4>{name}</h4> : null}
          <div className="custom-dashboard-heatmap-scroll">
            <table className="custom-dashboard-heatmap" aria-label={`${title} by weekday and ${hourly ? "hour" : "week"}`}>
              <thead>
                <tr>
                  <th scope="col">Day</th>
                  {Array.from({ length: columnCount }, (_, column) => (
                    <th scope="col" key={column}>
                      {hourly
                        ? (column % 2 === 0 ? String(column).padStart(2, "0") : "")
                        : `Week ${column + 1}`}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {weekdays.map((day, dayIndex) => (
                  <tr key={day}>
                    <th scope="row">{day}</th>
                    {Array.from({ length: columnCount }, (_, column) => {
                      const cell = cellFor(cells, dayIndex, column)
                      const value = cell ? cell.sum / cell.count : null
                      const label = hourly
                        ? `${day} ${String(column).padStart(2, "0")}:00`
                        : cell?.date.toISOString().slice(0, 10)
                      return (
                        <td
                          key={column}
                          className={value === null ? "is-empty" : ""}
                          style={value === null ? undefined : intensityStyle(value)}
                          title={value === null ? `${day}: no data` : `${label}: ${formatMetricValue(value, valueKey, result)}`}
                        />
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      <div className="custom-dashboard-heatmap-legend" aria-label={`Color scale for ${title}`}>
        <span>{formatMetricValue(minimum, valueKey, result)}</span>
        <span
          className="custom-dashboard-heatmap-legend__scale"
          style={{ background: "linear-gradient(90deg, color-mix(in srgb, var(--lumyn-accent, #F59E0B) 25%, transparent), var(--lumyn-accent, #F59E0B))" }}
        />
        <span>{formatMetricValue(maximum, valueKey, result)}</span>
        <span style={{ marginLeft: "0.25rem", color: "var(--lumyn-text, #1E293B)", fontWeight: 500 }}>{metricDescription(result, valueKey)}</span>
      </div>
    </div>
  )
}

export function CustomAnalyticsChart({
  result,
  visualization,
  dataset,
  chartConfig = {},
  ranking,
  granularity,
  timeRange,
  timePreset,
}: {
  result: CustomChartResult
  visualization: CustomVisualization
  dataset: CustomDataset
  chartConfig?: Record<string, unknown>
  ranking?: CustomQueryConfig["ranking"]
  granularity?: CustomGranularity
  timeRange?: { start: string; end: string }
  timePreset?: CustomTimePreset
}) {
  if (result.rows.length === 0) {
    return <p className="custom-dashboard-empty">No data for this selection.</p>
  }
  const displayResult = ranking?.enabled && ranking.metric
    ? {
      ...result,
      rows: rankRowsKeepingUnranked(
        result.rows,
        ranking.metric,
        ranking.direction,
        ranking.limit,
      ),
    }
    : result
  const xMetric = numericKey(result, chartConfig.x_metric)
  const yMetric = numericKey(result, chartConfig.y_metric)
  if (visualization === "table") return <ChartTable result={displayResult} />
  if (visualization === "heatmap") {
    return <HeatmapChart result={result} granularity={granularity} />
  }

  if (visualization === "kpi") {
    const valueKey = metricKey(result)
    return valueKey
      ? <KpiChart result={result} valueKey={valueKey} chartConfig={chartConfig} />
      : <p className="custom-dashboard-empty">The query returned no numeric metric to display.</p>
  }
  if (visualization === "bubble") {
    if (dataset === "space_utilization" || dataset === "energy_usage") {
      const configuredSizeKey = numericKey(result, chartConfig.size_metric)
      const defaultSizeKey = numericKey(result, chartConfig.x_metric) ?? metricKey(result)
      return (
        <SpaceBubbleQuadrants
          result={result}
          sizeKey={configuredSizeKey ?? defaultSizeKey}
          datasetLabel={dataset === "energy_usage" ? "Energy" : "Space utilization"}
        />
      )
    }
    if (!xMetric || !yMetric) {
      return <p className="custom-dashboard-empty">The query returned no numeric X/Y metrics to chart.</p>
    }
    return (
      <BubbleChart
        result={result}
        xKey={xMetric}
        yKey={yMetric}
        sizeKey={numericKey(result, chartConfig.size_metric)}
        categoryKey={bubbleCategoryKey(result)}
      />
    )
  }

  const valueKey = metricKey(result)
  if (!valueKey) {
    return <p className="custom-dashboard-empty">The query returned no numeric metric to chart.</p>
  }
  const categoryKey = labelKey(result)
  if (visualization === "strategy_api") {
    const presentation = chartConfig.presentation
    if (presentation === "table") return <ChartTable result={result} />
    if (presentation === "bar") {
      return <BarChart result={result} valueKey={valueKey} categoryKey={categoryKey} />
    }
    return <PieChart result={result} valueKey={valueKey} categoryKey={categoryKey} />
  }
  const plottedMetricKeys = dataset === "energy_usage" || dataset === "space_utilization"
    ? metricKeys(result)
    : []
  const multiValueKeys = plottedMetricKeys.length > 1 ? plottedMetricKeys : undefined
  if (visualization === "bar") {
    return (
      <BarChart
        result={displayResult}
        valueKey={valueKey}
        valueKeys={multiValueKeys}
        categoryKey={categoryKey}
        granularity={granularity}
      />
    )
  }
  if (visualization === "pie") {
    return <PieChart result={displayResult} valueKey={valueKey} categoryKey={categoryKey} />
  }
  if (visualization === "legacy_api") {
    return (
      <LineChart
        result={result}
        valueKey={valueKey}
        granularity={granularity}
        timeRange={timeRange}
        timePreset={timePreset}
      />
    )
  }
  return (
    <LineChart
      result={result}
      valueKey={valueKey}
      valueKeys={multiValueKeys}
      granularity={granularity}
      timeRange={timeRange}
      timePreset={timePreset}
    />
  )
}
