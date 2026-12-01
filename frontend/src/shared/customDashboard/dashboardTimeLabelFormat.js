/**
 * Format semantic time-dimension values like built-in Energy dashboard charts.
 *
 * Default graph conventions (energy_stats):
 * - this_day  → HH:mm
 * - this_week → "Mon 14" (weekday + hour)
 * - this_month → D/M
 * - this_year → Mon abbr (Jan, Feb, …)
 */

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_ABBR = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/**
 * @param {string|null|undefined} timeRange
 * @returns {string}
 */
export function normalizeDashboardDurationKey(timeRange) {
  return String(timeRange || '')
    .toLowerCase()
    .trim()
    .replace(/_/g, '-');
}

/**
 * @param {*} value
 * @returns {Date|null}
 */
export function parseChartTimeValue(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const raw = String(value).trim();
  // Already a compact dashboard label — leave unchanged
  if (/^\d{1,2}:\d{2}$/.test(raw)) return null;
  if (/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)\s+\d{1,2}$/i.test(raw)) return null;
  if (/^\d{1,2}\/\d{1,2}(\/\d{2,4})?$/.test(raw)) return null;
  if (/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(-\d)?$/i.test(raw)) {
    return null;
  }

  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * Resolve display mode from dashboard duration and/or query granularity.
 * @param {{ timeRange?: string, granularity?: string }|null} options
 * @returns {'time-of-day'|'weekday-hour'|'day-month'|'month-abbr'|'iso-compact'}
 */
export function resolveTimeLabelMode(options = null) {
  const duration = normalizeDashboardDurationKey(options?.timeRange);
  const grain = String(options?.granularity || '')
    .toLowerCase()
    .trim();

  if (duration === 'this-day') return 'time-of-day';
  if (duration === 'this-week') return 'weekday-hour';
  if (duration === 'this-month') return 'day-month';
  if (duration === 'this-year') return 'month-abbr';

  if (grain === 'hour') return 'time-of-day';
  if (grain === 'day') return 'day-month';
  if (grain === 'month' || grain === 'year') return 'month-abbr';

  return 'iso-compact';
}

/**
 * Format a time axis / table cell value like default Energy charts.
 *
 * @param {*} value
 * @param {{ timeRange?: string, granularity?: string }|null} [options]
 * @returns {string}
 */
export function formatDashboardTimeLabel(value, options = null) {
  if (value == null || value === '') return '';
  const date = parseChartTimeValue(value);
  if (!date) return String(value);

  const mode = resolveTimeLabelMode(options);

  switch (mode) {
    case 'time-of-day':
      return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
    case 'weekday-hour':
      return `${WEEKDAYS[date.getDay()]} ${date.getHours()}`;
    case 'day-month':
      return `${date.getDate()}/${date.getMonth() + 1}`;
    case 'month-abbr':
      return MONTH_ABBR[date.getMonth()];
    case 'iso-compact':
    default:
      return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(
        date.getHours()
      )}:${pad2(date.getMinutes())}`;
  }
}

/**
 * True when a column/key should use dashboard time labeling.
 * @param {string|null|undefined} key
 * @param {{ type?: string }|null} [column]
 */
export function isTimeDimensionKey(key, column = null) {
  if (column?.type === 'dimension' && String(key || '').toLowerCase() === 'time') {
    return true;
  }
  const k = String(key || '').toLowerCase();
  return k === 'time' || k === 'bucket' || k === 'timestamp';
}
