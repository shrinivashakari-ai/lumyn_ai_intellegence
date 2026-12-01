/**
 * Heat map model — pivots a time series into a weekday x time-of-day grid.
 * Hourly queries give weekday x hour; daily queries give weekday x week.
 */

export const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const TIME_PATTERN = /(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}))?/;

function parseTimeParts(value) {
  const match = TIME_PATTERN.exec(String(value ?? ''));
  if (!match) return null;
  const [, y, m, d, h] = match;
  const utc = Date.UTC(Number(y), Number(m) - 1, Number(d));
  const weekday = (new Date(utc).getUTCDay() + 6) % 7; // Monday = 0
  return { utc, weekday, hour: h == null ? null : Number(h) };
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * @param {object[]} rows
 * @param {string} timeKey
 * @param {string} metricKey
 * @param {'hour'|'day'|string} [granularity]
 * @returns {{ mode: 'hour'|'week', columns: string[], rows: {label:string, cells:(number|null)[]}[], min: number, max: number } | null}
 */
export function buildHeatmapGrid(rows, timeKey, metricKey, granularity = null) {
  const parsed = [];
  (rows || []).forEach((row) => {
    const parts = parseTimeParts(row?.[timeKey]);
    const value = Number(row?.[metricKey]);
    if (!parts || !Number.isFinite(value)) return;
    parsed.push({ ...parts, value });
  });
  if (!parsed.length) return null;

  const hourly =
    String(granularity || '').toLowerCase() === 'hour' ||
    parsed.some((p) => p.hour != null && p.hour > 0);

  let columns;
  let columnOf;
  if (hourly) {
    columns = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`);
    columnOf = (p) => p.hour ?? 0;
  } else {
    const firstMonday = Math.min(...parsed.map((p) => p.utc - p.weekday * 86400000));
    const weekCount =
      Math.round(
        (Math.max(...parsed.map((p) => p.utc - p.weekday * 86400000)) - firstMonday) / WEEK_MS
      ) + 1;
    columns = Array.from({ length: weekCount }, (_, i) => `Week ${i + 1}`);
    columnOf = (p) => Math.round((p.utc - p.weekday * 86400000 - firstMonday) / WEEK_MS);
  }

  const sums = WEEKDAY_LABELS.map(() => columns.map(() => ({ total: 0, count: 0 })));
  parsed.forEach((p) => {
    const cell = sums[p.weekday][columnOf(p)];
    cell.total += p.value;
    cell.count += 1;
  });

  const gridRows = WEEKDAY_LABELS.map((label, d) => ({
    label,
    cells: sums[d].map((c) => (c.count ? c.total / c.count : null)),
  }));
  const flat = gridRows.flatMap((r) => r.cells).filter((v) => v != null);
  return {
    mode: hourly ? 'hour' : 'week',
    columns,
    rows: gridRows,
    min: Math.min(...flat),
    max: Math.max(...flat),
  };
}

/** Light-to-dark blue ramp; returns CSS color for value within [min, max]. */
export function heatmapColor(value, min, max) {
  if (value == null) return '#eef1f5';
  const t = max > min ? (value - min) / (max - min) : 1;
  const lightness = 92 - t * 52;
  return `hsl(212, 78%, ${lightness.toFixed(1)}%)`;
}
