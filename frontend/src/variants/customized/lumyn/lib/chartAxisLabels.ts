import type { EnergyTimeRange } from "../types/energy"

const YEAR_LABEL = /^([A-Za-z]{3})-\d+$/
const WEEK_LABEL = /^([A-Za-z]{3}) \d+$/
const MONTH_SLASH_LABEL = /^\d{1,2}\/\d{1,2}$/
const MONTH_DAY_LABEL = /^\d{1,2}$/
const HOUR_LABEL = /^\d{2}:\d{2}/

const DAY_HOUR_LABELS = ["00", "02", "04", "06", "08", "10", "12", "14", "16", "18", "20", "22", "24"] as const
const WEEK_DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const
const YEAR_MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const

export interface ChartXAxisLabel {
  /** Position along the plot area, 0 = left edge, 1 = right edge */
  fraction: number
  label: string
}

export function pickEvenlySpacedLabels(
  xAxis: string[],
  targetCount: number,
): { index: number; label: string }[] {
  if (xAxis.length === 0) return []
  if (xAxis.length <= targetCount) {
    return xAxis.map((label, index) => ({ index, label }))
  }

  const labels: { index: number; label: string }[] = []
  const step = (xAxis.length - 1) / (targetCount - 1)
  for (let position = 0; position < targetCount; position += 1) {
    const index = Math.round(position * step)
    labels.push({ index, label: xAxis[index] })
  }
  return labels
}

function fixedSpanLabels(tickLabels: readonly string[]): ChartXAxisLabel[] {
  if (tickLabels.length === 0) return []
  if (tickLabels.length === 1) {
    return [{ fraction: 0, label: tickLabels[0] }]
  }
  return tickLabels.map((label, position) => ({
    fraction: position / (tickLabels.length - 1),
    label,
  }))
}

export function detectChartTimeRangeFromXAxis(xAxis: string[]): EnergyTimeRange | null {
  if (xAxis.length === 0) return null
  if (xAxis.some((label) => YEAR_LABEL.test(label.trim()))) return "this_year"
  if (xAxis.some((label) => WEEK_LABEL.test(label.trim()))) return "this_week"
  if (xAxis.some((label) => MONTH_SLASH_LABEL.test(label.trim()))) return "this_month"
  if (xAxis.some((label) => HOUR_LABEL.test(label.trim()))) return "this_day"
  if (xAxis.length > 7 && xAxis.every((label) => MONTH_DAY_LABEL.test(label.trim()))) {
    return "this_month"
  }
  return null
}

export function resolveChartTimeRange(
  xAxis: string[],
  timeRange: EnergyTimeRange,
): EnergyTimeRange {
  return detectChartTimeRangeFromXAxis(xAxis) ?? timeRange
}

export function formatYearAxisLabel(label: string): string {
  const match = label.trim().match(YEAR_LABEL)
  return match ? match[1] : label
}

export function formatWeekAxisLabel(label: string): string {
  const match = label.trim().match(WEEK_LABEL)
  return match ? match[1] : label
}

export function formatMonthDayLabel(label: string): string {
  const slashMatch = label.trim().match(/^(\d{1,2})\/\d{1,2}/)
  if (slashMatch) return slashMatch[1].padStart(2, "0")

  const dayMatch = label.trim().match(/^(\d{1,2})$/)
  if (dayMatch) return dayMatch[1].padStart(2, "0")

  return label
}

export function formatXAxisTickLabel(label: string, timeRange: EnergyTimeRange): string {
  const trimmed = label.trim()
  if (timeRange === "this_year" || YEAR_LABEL.test(trimmed)) {
    return formatYearAxisLabel(trimmed)
  }
  if (timeRange === "this_week" || WEEK_LABEL.test(trimmed)) {
    return formatWeekAxisLabel(trimmed)
  }
  if (timeRange === "this_month" || MONTH_SLASH_LABEL.test(trimmed) || MONTH_DAY_LABEL.test(trimmed)) {
    return formatMonthDayLabel(trimmed)
  }
  return trimmed
}

/**
 * Converts a raw backend xAxis label (e.g. "Aug-1", "Mon 6", "15:00") into a
 * clean tooltip display label (e.g. "Aug", "Mon", "15:00") by detecting the
 * label format automatically.
 */
export function formatTooltipLabel(label: string): string {
  const trimmed = label.trim()
  if (!trimmed) return ""

  // Year bucket: "Aug-0", "Oct-3" → "Aug", "Oct"
  if (YEAR_LABEL.test(trimmed)) return formatYearAxisLabel(trimmed)

  // Week bucket: "Mon 6", "Sun 18" → "Mon", "Sun"
  if (WEEK_LABEL.test(trimmed)) return formatWeekAxisLabel(trimmed)

  // Month slash: "3/10" → keep as-is (day/month)
  if (MONTH_SLASH_LABEL.test(trimmed)) return trimmed

  // Hour label: "15:00" → keep as-is
  if (HOUR_LABEL.test(trimmed)) return trimmed

  return trimmed
}

function getMonthTickLabels(xAxis: string[]): string[] {
  let maxDay = 30
  for (const label of xAxis) {
    const parsed = Number.parseInt(formatMonthDayLabel(label), 10)
    if (Number.isFinite(parsed) && parsed > maxDay) {
      maxDay = parsed
    }
  }
  maxDay = Math.max(maxDay, xAxis.length)

  if (xAxis.length >= 28) {
    return Array.from({ length: maxDay }, (_, index) => String(index + 1).padStart(2, "0"))
  }

  return Array.from({ length: maxDay }, (_, index) => String(index + 1).padStart(2, "0"))
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function getHourLabels(_xAxis: string[]): ChartXAxisLabel[] {
  return fixedSpanLabels(DAY_HOUR_LABELS)
}

export function getWeekDayLabels(xAxis: string[] = []): ChartXAxisLabel[] {
  if (xAxis && xAxis.length > 0) {
    const seen = new Set<string>()
    const dayPoints: { label: string; index: number }[] = []

    xAxis.forEach((rawLabel, index) => {
      const match = rawLabel.trim().match(/^([A-Za-z]{3})/)
      if (match) {
        const day = match[1]
        if (!seen.has(day)) {
          seen.add(day)
          dayPoints.push({ label: day, index })
        }
      }
    })

    if (dayPoints.length === 7) {
      return dayPoints.map(({ label, index }) => ({
        fraction: index / (xAxis.length - 1),
        label,
      }))
    }
  }

  return WEEK_DAY_LABELS.map((label, position) => ({
    fraction: position / 7,
    label,
  }))
}

export function getMonthDayLabels(xAxis: string[]): ChartXAxisLabel[] {
  return fixedSpanLabels(getMonthTickLabels(xAxis))
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function getYearMonthLabels(_xAxis: string[] = []): ChartXAxisLabel[] {
  // Always show all 12 month labels on the x-axis for the year view.
  // Data for future months will simply be null so no line is drawn there.
  return YEAR_MONTH_LABELS.map((label, position) => ({
    fraction: position / (YEAR_MONTH_LABELS.length - 1),
    label,
  }))
}

export function getChartXAxisLabels(
  xAxis: string[],
  timeRange: EnergyTimeRange,
): ChartXAxisLabel[] {
  if (xAxis.length === 0) return []

  const effectiveRange = detectChartTimeRangeFromXAxis(xAxis) ?? timeRange

  switch (effectiveRange) {
    case "this_day":
      return getHourLabels(xAxis)
    case "this_week":
      return getWeekDayLabels(xAxis)
    case "this_month":
      return getMonthDayLabels(xAxis)
    case "this_year":
      return getYearMonthLabels(xAxis)
    default:
      if (xAxis.some((label) => WEEK_LABEL.test(label.trim()))) {
        return getWeekDayLabels(xAxis)
      }
      if (xAxis.some((label) => MONTH_SLASH_LABEL.test(label.trim()))) {
        return getMonthDayLabels(xAxis)
      }
      if (xAxis.some((label) => YEAR_LABEL.test(label.trim()))) {
        return getYearMonthLabels(xAxis)
      }
      if (xAxis.some((label) => label.includes(":"))) {
        return getHourLabels(xAxis)
      }
      return fixedSpanLabels(
        pickEvenlySpacedLabels(xAxis, Math.min(8, xAxis.length)).map(({ label }) =>
          formatXAxisTickLabel(label, timeRange),
        ),
      )
  }
}

export function fractionToChartX(
  fraction: number,
  chartWidth: number,
  paddingLeft: number,
  paddingRight: number,
): number {
  const innerWidth = chartWidth - paddingLeft - paddingRight
  return paddingLeft + fraction * innerWidth
}

export function getEnergyChartXAxisTitle(timeRange: EnergyTimeRange): string {
  switch (timeRange) {
    case "this_day":
      return "Time (hrs)"
    case "this_week":
      return "Time (week)"
    case "this_month":
      return "Time (month)"
    case "this_year":
      return "Time (year)"
    default:
      return "Time"
  }
}

export function getOccupancyChartXAxisTitle(timeRange: EnergyTimeRange): string {
  switch (timeRange) {
    case "this_day":
      return "Occupancy Time (day)"
    case "this_week":
      return "Occupancy Time (week)"
    case "this_month":
      return "Occupancy Time (month)"
    case "this_year":
      return "Occupancy Time (year)"
    default:
      return "Occupancy Time"
  }
}

export interface AlignedChartScale {
  ticks: ChartXAxisLabel[]
  pointFractions: number[]
  tooltipLabels: string[]
}

const WEEK_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}

function dayAlignedScale(xAxis: string[]): AlignedChartScale {
  return {
    ticks: DAY_HOUR_LABELS.map((label) => ({
      fraction: Number(label) / 24,
      label,
    })),
    pointFractions: xAxis.map((raw) => {
      const match = raw.trim().match(/^(\d{1,2}):(\d{2})/)
      if (!match) return 0
      return clampUnit((Number(match[1]) + Number(match[2]) / 60) / 24)
    }),
    tooltipLabels: xAxis.map((raw) => {
      const match = raw.trim().match(/^(\d{1,2}):(\d{2})/)
      if (!match) return raw.trim()
      return `${match[1].padStart(2, "0")}:${match[2]}`
    }),
  }
}

function weekAlignedScale(xAxis: string[]): AlignedChartScale {
  return {
    ticks: WEEK_DAYS.map((label, day) => ({
      fraction: (day + 0.5) / 7,
      label,
    })),
    pointFractions: xAxis.map((raw) => {
      const match = raw.trim().match(/^([A-Za-z]{3})\s+(\d+)/)
      if (!match) return 0
      const day = WEEK_DAYS.indexOf(match[1] as (typeof WEEK_DAYS)[number])
      if (day < 0) return 0
      return clampUnit((day + Number(match[2]) / 24) / 7)
    }),
    tooltipLabels: xAxis.map((raw) => {
      const match = raw.trim().match(/^([A-Za-z]{3})/)
      return match?.[1] ?? raw.trim()
    }),
  }
}

function yearAlignedScale(xAxis: string[]): AlignedChartScale {
  return {
    ticks: YEAR_MONTH_LABELS.map((label, month) => ({
      fraction: (month + 0.5) / 12,
      label,
    })),
    pointFractions: xAxis.map((raw) => {
      const match = raw.trim().match(/^([A-Za-z]{3})-(\d+)$/)
      if (!match) return 0
      const month = YEAR_MONTH_LABELS.indexOf(match[1] as (typeof YEAR_MONTH_LABELS)[number])
      if (month < 0) return 0
      const slot = Math.min(Math.max(Number(match[2]), 0), 3)
      return clampUnit((month + (slot + 0.5) / 4) / 12)
    }),
    tooltipLabels: xAxis.map((raw) => formatYearAxisLabel(raw)),
  }
}

function daysInCalendarMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate()
}

function parseChartDate(iso: string | undefined): Date | null {
  if (!iso) return null
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!match) return null
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
}

function readMonthPoint(raw: string): { day: number; month: number | null } | null {
  const slash = raw.trim().match(/^(\d{1,2})\/(\d{1,2})/)
  if (slash) return { day: Number(slash[1]), month: Number(slash[2]) }
  const dayOnly = raw.trim().match(/^(\d{1,2})$/)
  if (dayOnly) return { day: Number(dayOnly[1]), month: null }
  return null
}

function monthAlignedScale(
  xAxis: string[],
  range?: { startDate?: string; endDate?: string },
): AlignedChartScale {
  const start = parseChartDate(range?.startDate)
  const end = parseChartDate(range?.endDate)
  const points = xAxis.map((raw) => readMonthPoint(raw))
  const months = new Set(
    points.flatMap((point) => (point?.month ? [point.month] : [])),
  )
  const sameCalendarMonth =
    start !== null &&
    end !== null &&
    start.getFullYear() === end.getFullYear() &&
    start.getMonth() === end.getMonth()

  let span = 31
  if (sameCalendarMonth && start) {
    span = daysInCalendarMonth(start.getFullYear(), start.getMonth())
  } else if (months.size === 1 && start) {
    span = daysInCalendarMonth(start.getFullYear(), [...months][0] - 1)
  } else if (months.size > 1 && start && end) {
    span = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000) + 1)
  } else {
    let maxDay = 1
    for (const point of points) {
      if (point && point.day > maxDay) maxDay = point.day
    }
    span = Math.max(maxDay, 1)
  }

  const multiMonth = months.size > 1 && start !== null && end !== null
  const ticks = multiMonth
    ? Array.from({ length: span }, (_, index) => {
        const date = new Date(start)
        date.setDate(start.getDate() + index)
        return {
          fraction: (index + 0.5) / span,
          label: `${date.getDate()}/${date.getMonth() + 1}`,
        }
      })
    : Array.from({ length: span }, (_, index) => ({
        fraction: (index + 0.5) / span,
        label: String(index + 1).padStart(2, "0"),
      }))

  let pointYear = start?.getFullYear() ?? new Date().getFullYear()
  let previousMonth = start ? start.getMonth() + 1 : 0
  const pointFractions = xAxis.map((_, index) => {
    const point = points[index]
    if (!point) return 0
    if (multiMonth && point.month && start) {
      if (point.month < previousMonth) pointYear += 1
      previousMonth = point.month
      const date = new Date(pointYear, point.month - 1, Math.max(point.day, 1))
      const dayOffset = (date.getTime() - start.getTime()) / 86400000
      return clampUnit((dayOffset + 0.5) / span)
    }
    const day = point.day > 0 ? point.day : 1
    return clampUnit((day - 0.5) / span)
  })

  return {
    ticks,
    pointFractions,
    tooltipLabels: xAxis.map((raw, index) => {
      const point = points[index]
      if (!point) return raw.trim()
      const day = point.day > 0 ? point.day : 1
      if (point.month && multiMonth) return `${day}/${point.month}`
      return String(day).padStart(2, "0")
    }),
  }
}

function customMonthAlignedScale(xAxis: string[]): AlignedChartScale {
  const keys: string[] = []
  for (const raw of xAxis) {
    const match = raw.trim().match(/^(\d{1,2})\/(\d{4})/)
    if (!match) continue
    const key = `${Number(match[1])}/${match[2]}`
    if (!keys.includes(key)) keys.push(key)
  }
  const span = Math.max(keys.length, 1)

  return {
    ticks: keys.map((key, index) => {
      const month = Number(key.split("/")[0]) - 1
      return {
        fraction: (index + 0.5) / span,
        label: YEAR_MONTH_LABELS[month] ?? key,
      }
    }),
    pointFractions: xAxis.map((raw) => {
      const match = raw.trim().match(/^(\d{1,2})\/(\d{4})-(\d+)/)
      if (!match) return 0
      const index = keys.indexOf(`${Number(match[1])}/${match[2]}`)
      if (index < 0) return 0
      const slot = Math.min(Math.max(Number(match[3]), 0), 3)
      return clampUnit((index + (slot + 0.5) / 4) / span)
    }),
    tooltipLabels: xAxis.map((raw) => {
      const match = raw.trim().match(/^(\d{1,2})\/(\d{4})/)
      if (!match) return raw.trim()
      return YEAR_MONTH_LABELS[Number(match[1]) - 1] ?? `${match[1]}/${match[2]}`
    }),
  }
}

/**
 * One calendar scale for ticks, points, and tooltips.
 * Index spacing drew September under November and 10:44 under hour 20.
 */
export function getAlignedChartScale(
  xAxis: string[],
  timeRange: EnergyTimeRange,
  range?: { startDate?: string; endDate?: string },
): AlignedChartScale {
  if (xAxis.length === 0) {
    return { ticks: [], pointFractions: [], tooltipLabels: [] }
  }

  if (xAxis.some((label) => /^\d{1,2}\/\d{4}-\d+$/.test(label.trim()))) {
    return customMonthAlignedScale(xAxis)
  }
  if (xAxis.some((label) => YEAR_LABEL.test(label.trim()))) return yearAlignedScale(xAxis)
  if (xAxis.some((label) => WEEK_LABEL.test(label.trim()))) return weekAlignedScale(xAxis)
  if (xAxis.some((label) => HOUR_LABEL.test(label.trim()))) return dayAlignedScale(xAxis)
  if (
    xAxis.some(
      (label) =>
        MONTH_SLASH_LABEL.test(label.trim()) ||
        MONTH_DAY_LABEL.test(label.trim()) ||
        /^\d{1,2}\/\d{1,2}/.test(label.trim()),
    )
  ) {
    return monthAlignedScale(xAxis, range)
  }

  const pointFractions =
    xAxis.length <= 1
      ? xAxis.map(() => 0)
      : xAxis.map((_, index) => index / (xAxis.length - 1))
  const picked = pickEvenlySpacedLabels(xAxis, Math.min(8, xAxis.length))
  return {
    ticks: picked.map(({ index, label }) => ({
      fraction: pointFractions[index] ?? 0,
      label: formatTooltipLabel(label) || formatXAxisTickLabel(label, timeRange),
    })),
    pointFractions,
    tooltipLabels: xAxis.map((label) => formatTooltipLabel(label) || label.trim()),
  }
}

export function getNiceYScale(
  dataMax: number,
  emptyScale?: { yMax: number; yTicks: number[] },
): { yMax: number; yTicks: number[] } {
  if (dataMax <= 0) {
    return emptyScale ?? { yMax: 100, yTicks: [0, 20, 40, 60, 80, 100] }
  }

  const roughStep = dataMax / 5
  const niceStep = getNiceYStep(roughStep)
  const yMax = Math.ceil(dataMax / niceStep) * niceStep
  const yTicks: number[] = []

  for (let value = 0; value <= yMax + niceStep / 2; value += niceStep) {
    yTicks.push(Number(value.toFixed(10)))
  }

  return { yMax, yTicks }
}

function getNiceYStep(roughStep: number): number {
  if (roughStep <= 0.05) return 0.05
  if (roughStep <= 0.1) return 0.1
  if (roughStep <= 0.2) return 0.2
  if (roughStep <= 0.25) return 0.25
  if (roughStep <= 0.5) return 0.5
  if (roughStep <= 1) return 1

  const magnitude = 10 ** Math.floor(Math.log10(roughStep))
  const normalized = roughStep / magnitude
  if (normalized <= 1) return magnitude
  if (normalized <= 2) return 2 * magnitude
  if (normalized <= 5) return 5 * magnitude
  return 10 * magnitude
}

export function formatYTickLabel(value: number): string {
  if (Number.isInteger(value)) return String(value)
  if (value < 1) return value.toFixed(2).replace(/\.?0+$/, "")
  return value.toFixed(1).replace(/\.0$/, "")
}
