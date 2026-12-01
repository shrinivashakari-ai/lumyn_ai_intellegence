import { useEffect, useMemo, useState } from "react"
import { useNavigate } from "react-router-dom"
import { fetchUnifiedEnergyData, mapUnifiedEnergyToPeriodMetric } from "../../api/energy"
import { formatYTickLabel, getNiceYScale } from "../../lib/chartAxisLabels"
import { getDefaultPeriod } from "../../lib/energyPeriod"
import type { EnergyChartSeries, EnergyChartTab } from "../../types/energy"

const CHART_WIDTH = 900
const CHART_HEIGHT = 228
const PADDING = { top: 20, right: 36, bottom: 48, left: 44 }
const TODAY_X_HOURS = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24] as const

const TOOLTIP_BORDER = "#FDBA74"
const TOOLTIP_WIDTH = 148
const TOOLTIP_HEIGHT = 46
const HIGHLIGHT_DOT_STROKE = "#FB923C"
const AXIS_TICK_COLOR = "#A1A1AA"
const AXIS_TITLE_COLOR = "#9CA3AF"
const AXIS_TICK_FONT_SIZE = 10
const AXIS_TITLE_FONT_SIZE = 10
const X_TICK_Y = CHART_HEIGHT - 24
const X_TITLE_Y = CHART_HEIGHT - 8
const TODAY_FALLBACK_Y_SCALE = { yMax: 5, yTicks: [0, 1, 2, 3, 4, 5] }

const ENERGY_CHART_TABS: EnergyChartTab[] = ["Today", "Week", "Month", "Year"]

const TIME_RANGE_BY_TAB: Record<EnergyChartTab, "this_day" | "this_week" | "this_month" | "this_year"> = {
  Today: "this_day",
  Week: "this_week",
  Month: "this_month",
  Year: "this_year",
}

const SAVED_LABEL_BY_TAB: Record<EnergyChartTab, string> = {
  Today: "Saved today",
  Week: "Saved this week",
  Month: "Saved this month",
  Year: "Saved this year",
}

const X_AXIS_TITLE_BY_TAB: Record<EnergyChartTab, string> = {
  Today: "Time (hrs)",
  Week: "Day",
  Month: "Day",
  Year: "Month",
}

function scaleX(index: number, count: number): number {
  const innerWidth = CHART_WIDTH - PADDING.left - PADDING.right
  if (count <= 1) return PADDING.left
  return PADDING.left + (index / (count - 1)) * innerWidth
}

function scaleXByHour(hour: number): number {
  const innerWidth = CHART_WIDTH - PADDING.left - PADDING.right
  const clampedHour = Math.min(Math.max(hour, 0), 24)
  return PADDING.left + (clampedHour / 24) * innerWidth
}

function getTodayXTickX(hour: number): number {
  if (hour === 24) return CHART_WIDTH - PADDING.right
  return scaleXByHour(hour)
}

function getTodayXTickAnchor(hour: number): "start" | "middle" | "end" {
  if (hour === 0) return "start"
  if (hour === 24) return "end"
  return "middle"
}

type XAxisDisplayPoint = {
  label: string
  index?: number
  hour?: number
}

function scaleY(value: number, maxValue: number): number {
  const innerHeight = CHART_HEIGHT - PADDING.top - PADDING.bottom
  const safeMax = maxValue > 0 ? maxValue : 1
  return PADDING.top + innerHeight - (value / safeMax) * innerHeight
}

function parseHourFromLabel(label: string): number | null {
  const hourMatch = label.match(/^(\d{1,2}):(\d{2})/)
  if (!hourMatch) return null

  return Number(hourMatch[1]) + Number(hourMatch[2]) / 60
}

function scaleXForIndex(
  index: number,
  labels: string[],
  tab: EnergyChartTab,
): number {
  if (tab === "Today" && labels[index]) {
    const hour = parseHourFromLabel(labels[index])
    if (hour !== null) return scaleXByHour(Math.min(hour, 24))
  }

  return scaleX(index, Math.max(labels.length, 1))
}

function formatChartMetricValue(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—"
  if (Math.abs(value % 1) < 0.05) return String(Math.round(value))
  return value.toFixed(1).replace(/\.0$/, "")
}

function toChartValue(value: number): number {
  return value
}

function getChartYScale(
  tab: EnergyChartTab,
  maxLimit: number,
  values: (number | null)[],
  peakConsumption?: number | null,
): { yMax: number; yTicks: number[] } {
  const numericValues = values.filter(
    (v): v is number => v !== null && v !== undefined && !Number.isNaN(v),
  )
  const actualMax = Math.max(
    ...numericValues,
    peakConsumption ?? 0,
    0,
  )

  if (tab === "Today") {
    const dataMax = actualMax > 0 ? actualMax : 0
    return getNiceYScale(dataMax, TODAY_FALLBACK_Y_SCALE)
  }

  const effectiveMax = actualMax > 0 ? Math.max(actualMax, maxLimit) : maxLimit
  return getNiceYScale(effectiveMax)
}

function buildPath(
  values: (number | null)[],
  labels: string[],
  yMax: number,
  tab: EnergyChartTab,
): string {
  const segments: string[] = []

  values.forEach((value, index) => {
    if (value === null) return

    const x = scaleXForIndex(index, labels, tab)
    const y = scaleY(toChartValue(value), yMax)
    const command = segments.length === 0 ? "M" : "L"
    segments.push(`${command} ${x} ${y}`)
  })

  return segments.join(" ")
}

function buildAreaPath(
  values: (number | null)[],
  labels: string[],
  yMax: number,
  tab: EnergyChartTab,
): string {
  const linePath = buildPath(values, labels, yMax, tab)
  if (!linePath) return ""

  const firstIndex = values.findIndex((value) => value !== null)
  const lastIndex = values.length - 1 - [...values].reverse().findIndex((value) => value !== null)
  if (firstIndex < 0 || lastIndex < 0) return ""

  const firstX = scaleXForIndex(firstIndex, labels, tab)
  const lastX = scaleXForIndex(lastIndex, labels, tab)
  const bottomY = CHART_HEIGHT - PADDING.bottom

  return `${linePath} L ${lastX} ${bottomY} L ${firstX} ${bottomY} Z`
}

function findHighlightIndex(series: EnergyChartSeries): number {
  const peakIndex = series.xAxis.indexOf(series.peakTime)
  if (peakIndex >= 0 && series.consumption[peakIndex] !== null) {
    return peakIndex
  }

  for (let index = series.consumption.length - 1; index >= 0; index -= 1) {
    if (series.consumption[index] !== null) return index
  }

  return 0
}

function getNumericValues(values: (number | null)[]): number[] {
  return values.filter((value): value is number => value !== null && value !== undefined)
}

function formatXAxisLabel(label: string, tab: EnergyChartTab): string {
  if (tab === "Today") {
    const hourMatch = label.match(/^(\d{1,2}):\d{2}/)
    if (hourMatch) return hourMatch[1].padStart(2, "0")

    const numericMatch = label.match(/^(\d{1,2})$/)
    if (numericMatch) return numericMatch[1].padStart(2, "0")

    return label
  }

  if (tab === "Week") {
    const dayMatch = label.match(/^([A-Za-z]{3})/)
    if (dayMatch) return dayMatch[1]

    const slashMatch = label.match(/^(\d{1,2}\/\d{1,2})/)
    if (slashMatch) return slashMatch[1]
  }

  if (tab === "Year") {
    const monthMatch = label.match(/^([A-Za-z]{3})/)
    if (monthMatch) return monthMatch[1]
  }

  return label
}

function getXAxisDisplay(
  labels: string[],
  tab: EnergyChartTab,
): XAxisDisplayPoint[] {
  if (tab === "Today") {
    return TODAY_X_HOURS.map((hour) => ({
      hour,
      label: String(hour).padStart(2, "0"),
    }))
  }

  if (labels.length === 0) return []

  if (tab === "Week" || tab === "Year") {
    const seen = new Set<string>()
    const points: XAxisDisplayPoint[] = []

    labels.forEach((rawLabel, index) => {
      const formatted = formatXAxisLabel(rawLabel, tab)
      if (formatted && !seen.has(formatted)) {
        seen.add(formatted)
        points.push({ index, label: formatted })
      }
    })

    if (labels.length > 1 && !points.some((point) => point.index === labels.length - 1)) {
      points.push({ index: labels.length - 1, label: "" })
    }

    return points
  }

  const step = Math.max(1, Math.floor(labels.length / 10))
  const points: XAxisDisplayPoint[] = []

  labels.forEach((label, index) => {
    if (index % step === 0 || index === labels.length - 1) {
      if (index === labels.length - 1 && points.length > 0) {
        const lastPoint = points[points.length - 1]
        if (lastPoint.index !== undefined && index - lastPoint.index < Math.ceil(step / 2)) {
          return
        }
      }
      points.push({ index, label: formatXAxisLabel(label, tab) })
    }
  })

  return points
}

function extendDaySeriesToNow(
  xAxis: string[],
  values: (number | null)[],
  now: Date,
): (number | null)[] {
  if (!xAxis.some((label) => /^\d{1,2}:\d{2}/.test(label.trim()))) return values

  let lastIndex = -1
  let lastValue: number | null = null
  values.forEach((value, index) => {
    if (value !== null && value !== undefined) {
      lastIndex = index
      lastValue = value
    }
  })
  if (lastIndex < 0 || lastValue === null) return values

  const nowMinutes = now.getHours() * 60 + now.getMinutes()
  const next = values.slice()
  for (let index = lastIndex + 1; index < xAxis.length; index += 1) {
    const match = xAxis[index]?.trim().match(/^(\d{1,2}):(\d{2})/)
    if (!match) break
    const slot = Number(match[1]) * 60 + Number(match[2])
    if (slot > nowMinutes) break
    if (next[index] === null || next[index] === undefined) next[index] = lastValue
  }
  return next
}

function formatClock(date: Date): string {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
}

function bucketContainsClock(label: string, now: Date): boolean {
  const match = label.trim().match(/^(\d{1,2}):(\d{2})/)
  if (!match) return false
  const bucket = Number(match[1]) * 60 + Number(match[2])
  const clock = now.getHours() * 60 + now.getMinutes()
  return clock >= bucket && clock - bucket < 15
}

function getTooltipTimeLabel(
  label: string,
  index: number,
  values: (number | null)[],
  tab: EnergyChartTab,
): string {
  let lastIndex = -1
  for (let i = values.length - 1; i >= 0; i -= 1) {
    if (values[i] !== null && values[i] !== undefined) {
      lastIndex = i
      break
    }
  }

  const now = new Date()
  const bucketLabel = label.trim()
  const isCurrentBucket = tab === "Today" && bucketContainsClock(bucketLabel, now)
  const timeLabel = index === lastIndex && isCurrentBucket ? formatClock(now) : bucketLabel || "Now"
  return index === lastIndex ? `${timeLabel} · now` : timeLabel
}

function getDisplayX(
  point: XAxisDisplayPoint,
  labelCount: number,
  tab: EnergyChartTab,
): number {
  if (tab === "Today" && point.hour !== undefined) {
    return getTodayXTickX(point.hour)
  }

  return scaleX(point.index ?? 0, labelCount)
}

export function RealtimeEnergyChart({
  embedded = false,
  usePrefetchedToday = false,
  prefetchedTodaySeries = null,
  prefetchedTodayLoading = false,
}: {
  embedded?: boolean
  usePrefetchedToday?: boolean
  prefetchedTodaySeries?: EnergyChartSeries | null
  prefetchedTodayLoading?: boolean
}) {
  const navigate = useNavigate()
  const [activeTab, setActiveTab] = useState<EnergyChartTab>("Today")
  const [chartTab, setChartTab] = useState<EnergyChartTab>("Today")
  const [series, setSeries] = useState<EnergyChartSeries | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)

  useEffect(() => {
    let cancelled = false

    async function loadEnergyData() {
      if (
        embedded &&
        usePrefetchedToday &&
        activeTab === "Today"
      ) {
        if (!cancelled) {
          setSeries(prefetchedTodaySeries)
          setChartTab("Today")
          setIsLoading(prefetchedTodayLoading)
          setError(null)
          setHoveredIndex(null)
        }
        return
      }

      setIsLoading(true)
      setError(null)
      setHoveredIndex(null)

      try {
        const data = await fetchUnifiedEnergyData(getDefaultPeriod(TIME_RANGE_BY_TAB[activeTab]))
        if (!cancelled) {
          setSeries(data)
          setChartTab(activeTab)
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(
            loadError instanceof Error ? loadError.message : "Failed to load energy data",
          )
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false)
        }
      }
    }

    loadEnergyData()

    return () => {
      cancelled = true
    }
  }, [
    activeTab,
    embedded,
    usePrefetchedToday,
    prefetchedTodaySeries,
    prefetchedTodayLoading,
  ])

  const maxValue = series?.maxLimit ?? 100
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const xAxisLabels = series?.xAxis ?? []
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const liveValues =
    chartTab === "Today"
      ? extendDaySeriesToNow(xAxisLabels, series?.consumption ?? [], new Date())
      : (series?.consumption ?? [])
  const unit = series?.unit ?? "kWh"
  const { yMax: chartYMax, yTicks } = getChartYScale(
    chartTab,
    maxValue,
    liveValues,
    series?.peakConsumption,
  )
  const highlightIndex = series ? findHighlightIndex(series) : 0
  const displayIndex = hoveredIndex ?? highlightIndex
  const displayLive = liveValues[displayIndex]
  const displayX = scaleXForIndex(displayIndex, xAxisLabels, chartTab)
  const displayY =
    displayLive !== null && displayLive !== undefined
      ? scaleY(toChartValue(displayLive), chartYMax)
      : PADDING.top
  const tooltipTimeLabel = getTooltipTimeLabel(
    xAxisLabels[displayIndex] ?? "",
    displayIndex,
    liveValues,
    chartTab,
  )
  const tooltipX = Math.min(
    Math.max(displayX - TOOLTIP_WIDTH / 2, 8),
    CHART_WIDTH - TOOLTIP_WIDTH - 8,
  )
  const tooltipY = Math.max(displayY - TOOLTIP_HEIGHT - 16, 10)
  const plotWidth = CHART_WIDTH - PADDING.left - PADDING.right
  const plotHeight = CHART_HEIGHT - PADDING.top - PADDING.bottom

  const { peakValue, minValue } = useMemo(() => {
    if (series?.peakConsumption !== null && series?.peakConsumption !== undefined) {
      if (series.minConsumption !== null && series.minConsumption !== undefined) {
        return {
          peakValue: series.peakConsumption,
          minValue: series.minConsumption,
        }
      }
    }

    const numeric = getNumericValues(liveValues)
    if (numeric.length === 0) {
      return { peakValue: null, minValue: null }
    }
    return {
      peakValue: Math.max(...numeric),
      minValue: Math.min(...numeric),
    }
  }, [liveValues, series])

  const xAxisDisplay = useMemo(
    () => getXAxisDisplay(xAxisLabels, chartTab),
    [xAxisLabels, chartTab],
  )
  const savedPeriodTotal = useMemo(() => {
    if (!series) return null
    return mapUnifiedEnergyToPeriodMetric(series).saved
  }, [series])
  const yAxisUnitY = CHART_HEIGHT - PADDING.bottom - 6

  return (
    <section
      className={`energy-chart-section${embedded ? " energy-chart-section--embedded" : ""}`}
      aria-busy={isLoading}
      onClick={(event) => {
        if ((event.target as HTMLElement).closest("button, a")) return
        navigate("/dashboard/energy")
      }}
    >
      <div className="energy-chart-section__header">
        <div>
          <button
            type="button"
            className="dashboard-panel-header__title energy-chart-section__title cursor-pointer border-0 bg-transparent p-0 text-left"
            onClick={() => navigate("/dashboard/energy")}
          >
            <span className="dashboard-panel-header__dot" aria-hidden="true" />
            Real-time Energy
          </button>
          <p className="energy-chart-section__subtitle">Consumption · all floors</p>
        </div>

        <div className="energy-chart-section__tabs">
          {ENERGY_CHART_TABS.map((tab) => {
            const isActive = tab === activeTab
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`energy-chart-section__tab${isActive ? " energy-chart-section__tab--active" : ""}`}
              >
                {tab}
              </button>
            )
          })}
        </div>
      </div>

      {error && (
        <p className="mb-3 text-xs text-red-500" role="alert">
          {error}
        </p>
      )}

      <div className="energy-chart-section__box">
        <div className="energy-chart-section__canvas">
          <svg
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
            className="block h-auto w-full overflow-visible"
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label="Real-time energy consumption chart"
            onMouseLeave={() => setHoveredIndex(null)}
          >
            <defs>
              <radialGradient
                id="energyPlotBg"
                cx="0%"
                cy="0%"
                r="95%"
                fx="0%"
                fy="0%"
              >
                <stop offset="0%" stopColor="#FBCFE8" stopOpacity="0.5" />
                <stop offset="32%" stopColor="#E9D5FF" stopOpacity="0.34" />
                <stop offset="62%" stopColor="#FDF2F8" stopOpacity="0.18" />
                <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
              </radialGradient>
              <linearGradient id="energyLine" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#FB923C" />
                <stop offset="35%" stopColor="#F472B6" />
                <stop offset="70%" stopColor="#C084FC" />
                <stop offset="100%" stopColor="#6366F1" />
              </linearGradient>
              <linearGradient id="energyFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#FDBA74" stopOpacity="0.52" />
                <stop offset="42%" stopColor="#F9A8D4" stopOpacity="0.32" />
                <stop offset="100%" stopColor="#F3E8FF" stopOpacity="0.12" />
              </linearGradient>
              <filter id="energyDotGlow" x="-50%" y="-50%" width="200%" height="200%">
                <feGaussianBlur stdDeviation="2.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              <filter id="tooltipShadow" x="-20%" y="-20%" width="140%" height="140%">
                <feDropShadow dx="0" dy="2" stdDeviation="4" floodColor="#0F172A" floodOpacity="0.1" />
              </filter>
            </defs>

            <rect
              x={PADDING.left}
              y={PADDING.top}
              width={plotWidth}
              height={plotHeight}
              fill="url(#energyPlotBg)"
              rx="6"
            />

            <text
              x={10}
              y={yAxisUnitY}
              fill={AXIS_TICK_COLOR}
              fontSize={AXIS_TICK_FONT_SIZE}
              fontWeight="400"
              fontFamily="Inter, sans-serif"
              transform={`rotate(-90 10 ${yAxisUnitY})`}
              textAnchor="middle"
            >
              {unit}
            </text>

            {yTicks.map((tick) => {
              const y = scaleY(tick, chartYMax)
              return (
                <g key={tick}>
                  <line
                    x1={PADDING.left}
                    x2={CHART_WIDTH - PADDING.right}
                    y1={y}
                    y2={y}
                    stroke="#E5E7EB"
                    strokeWidth="1"
                    strokeDasharray="4 6"
                  />
                  <text
                    x={PADDING.left - 8}
                    y={y + 3}
                    textAnchor="end"
                    fill={AXIS_TICK_COLOR}
                    fontSize={AXIS_TICK_FONT_SIZE}
                    fontWeight="400"
                    fontFamily="Inter, sans-serif"
                  >
                    {formatYTickLabel(tick)}
                  </text>
                </g>
              )
            })}

            {xAxisDisplay.map((point) => {
              const x = getDisplayX(point, xAxisLabels.length, chartTab)
              return (
                <line
                  key={`grid-${point.label}-${point.hour ?? point.index}`}
                  x1={x}
                  x2={x}
                  y1={PADDING.top}
                  y2={CHART_HEIGHT - PADDING.bottom}
                  stroke="#E5E7EB"
                  strokeWidth="1"
                  strokeDasharray="4 6"
                />
              )
            })}

            {xAxisDisplay.map((point) => {
              if (!point.label) return null

              const x = getDisplayX(point, xAxisLabels.length, chartTab)
              const textAnchor =
                chartTab === "Today" && point.hour !== undefined
                  ? getTodayXTickAnchor(point.hour)
                  : "middle"

              return (
                <text
                  key={`tick-${point.label}-${point.hour ?? point.index}`}
                  x={x}
                  y={X_TICK_Y}
                  textAnchor={textAnchor}
                  fill={AXIS_TICK_COLOR}
                  fontSize={AXIS_TICK_FONT_SIZE}
                  fontWeight="400"
                  fontFamily="Inter, sans-serif"
                >
                  {point.label}
                </text>
              )
            })}

            <text
              x={PADDING.left}
              y={X_TITLE_Y}
              textAnchor="start"
              fill={AXIS_TITLE_COLOR}
              fontSize={AXIS_TITLE_FONT_SIZE}
              fontWeight="400"
              fontFamily="Inter, sans-serif"
            >
              {X_AXIS_TITLE_BY_TAB[chartTab]}
            </text>

            {isLoading && !series && (
              <text
                x={CHART_WIDTH / 2}
                y={CHART_HEIGHT / 2}
                textAnchor="middle"
                fill="#9CA3AF"
                fontSize="13"
                fontFamily="Inter, sans-serif"
              >
                Loading energy data...
              </text>
            )}

            {series && liveValues.length > 0 && (
              <>
                <path
                  d={buildAreaPath(liveValues, xAxisLabels, chartYMax, chartTab)}
                  fill="url(#energyFill)"
                />
                <path
                  d={buildPath(liveValues, xAxisLabels, chartYMax, chartTab)}
                  fill="none"
                  stroke="url(#energyLine)"
                  strokeWidth="2.5"
                />

                {liveValues.map((value, index) => {
                  if (value === null || value === undefined) return null

                  const pointX = scaleXForIndex(index, xAxisLabels, chartTab)
                  const pointY = scaleY(toChartValue(value), chartYMax)

                  return (
                    <circle
                      key={`hover-${index}`}
                      cx={pointX}
                      cy={pointY}
                      r="10"
                      fill="transparent"
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredIndex(index)}
                    />
                  )
                })}

                {hoveredIndex !== null &&
                  displayLive !== null &&
                  displayLive !== undefined && (
                  <>
                    <line
                      x1={displayX}
                      x2={displayX}
                      y1={PADDING.top}
                      y2={CHART_HEIGHT - PADDING.bottom}
                      stroke="#E5E7EB"
                      strokeDasharray="4 4"
                    />
                    <circle
                      cx={displayX}
                      cy={displayY}
                      r="12"
                      fill="#FB923C"
                      opacity="0.18"
                    />
                    <circle
                      cx={displayX}
                      cy={displayY}
                      r="6"
                      fill="#FFFFFF"
                      stroke={HIGHLIGHT_DOT_STROKE}
                      strokeWidth="2.5"
                    />

                    <g transform={`translate(${tooltipX}, ${tooltipY})`}>
                      <rect
                        width={TOOLTIP_WIDTH}
                        height={TOOLTIP_HEIGHT}
                        rx="10"
                        fill="#FFFFFF"
                        stroke={TOOLTIP_BORDER}
                        strokeWidth="1"
                        filter="url(#tooltipShadow)"
                      />
                      <text
                        x={TOOLTIP_WIDTH / 2}
                        y="17"
                        textAnchor="middle"
                        fill="#9CA3AF"
                        fontSize="10"
                        fontWeight="400"
                        fontFamily="Inter, sans-serif"
                      >
                        {tooltipTimeLabel}
                      </text>
                      <text
                        x="12"
                        y="34"
                        textAnchor="start"
                        fill="#757575"
                        fontSize="11"
                        fontWeight="400"
                        fontFamily="Inter, sans-serif"
                      >
                        Live
                      </text>
                      <text
                        x={TOOLTIP_WIDTH - 12}
                        y="34"
                        textAnchor="end"
                        fill="#1A1A1A"
                        fontSize="11"
                        fontWeight="600"
                        fontFamily="Inter, sans-serif"
                      >
                        {displayLive} {unit}
                      </text>
                    </g>
                  </>
                )}
              </>
            )}
          </svg>
        </div>

        {series && (
          <div className="energy-chart-section__legend">
            <div className="energy-chart-section__legend-items">
              <span className="energy-chart-section__legend-item">
                <span className="energy-chart-section__legend-dot energy-chart-section__legend-dot--live" />
                Consumption{" "}
                <strong className="energy-chart-section__legend-value">
                  {formatChartMetricValue(displayLive)} {unit}
                </strong>
              </span>
              <span className="energy-chart-section__legend-item">
                <span className="energy-chart-section__legend-dot energy-chart-section__legend-dot--saved" />
                {SAVED_LABEL_BY_TAB[chartTab]}{" "}
                <strong className="energy-chart-section__legend-value">
                  {savedPeriodTotal !== null ? savedPeriodTotal.toFixed(1) : "—"} {unit}
                </strong>
              </span>
            </div>
            {peakValue !== null && minValue !== null && (
              <span className="energy-chart-section__legend-stats">
                Peak {peakValue.toFixed(1)} - Min {minValue.toFixed(1)}
              </span>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
