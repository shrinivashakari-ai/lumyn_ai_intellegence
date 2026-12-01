/**
 * Classic dashboard parity: for time-based Line/Bar charts,
 * ≤4 scoped locations → one series per location;
 * >4 → single combined series (GROUP BY time only).
 *
 * Applies to resolved area / floor filter counts.
 * Special/user group time charts use seriesBy: 'group' (see groupTimeSeries.js)
 * and must not split by expanded area count.
 */

export const MAX_SEPARATE_LOCATION_SERIES = 4;

const LOCATION_DIMS = new Set(['area', 'floor', 'processor']);

/**
 * @param {object|null|undefined} filters
 * @returns {{ key: 'area'|'floor'|null, ids: number[] }}
 */
export function resolveLocationFilterIds(filters) {
  if (!filters || typeof filters !== 'object') {
    return { key: null, ids: [] };
  }
  if (Array.isArray(filters.area) && filters.area.length > 0) {
    return {
      key: 'area',
      ids: [...new Set(filters.area.map(Number).filter((n) => Number.isFinite(n)))],
    };
  }
  if (Array.isArray(filters.floor) && filters.floor.length > 0) {
    return {
      key: 'floor',
      ids: [...new Set(filters.floor.map(Number).filter((n) => Number.isFinite(n)))],
    };
  }
  return { key: null, ids: [] };
}

/**
 * Decide separate vs combined from resolved location filter count.
 * @param {number} count
 * @returns {'separate'|'combined'|'none'}
 */
export function locationSeriesModeForCount(count) {
  const n = Number(count) || 0;
  if (n <= 0) return 'none';
  if (n <= MAX_SEPARATE_LOCATION_SERIES) return 'separate';
  return 'combined';
}

/**
 * Mutate-safe: for time-trend queries, add/remove location dimension based on filter count.
 * Does not change location-comparison charts (no time dim, or already location-only).
 *
 * @param {object} queryConfigOrPayload — must have dimensions (+ optional filters)
 * @returns {object} same shape with dimensions adjusted; may add locationSeriesMode
 */
export function applyTimeLocationSeriesSplit(queryConfigOrPayload) {
  if (!queryConfigOrPayload || typeof queryConfigOrPayload !== 'object') {
    return queryConfigOrPayload;
  }

  const dimensions = Array.isArray(queryConfigOrPayload.dimensions)
    ? [...queryConfigOrPayload.dimensions]
    : [];
  if (!dimensions.includes('time')) {
    return queryConfigOrPayload;
  }

  // Group time charts: never add area/floor dims from expanded area filters.
  // Separate vs combined is decided by group count in groupTimeSeries.js.
  if (queryConfigOrPayload.seriesBy === 'group') {
    const withoutLocation = dimensions.filter((d) => !LOCATION_DIMS.has(d));
    if (!withoutLocation.includes('time')) {
      withoutLocation.unshift('time');
    }
    const mode =
      queryConfigOrPayload.locationSeriesMode ||
      (typeof queryConfigOrPayload.groupSeriesCount === 'number'
        ? locationSeriesModeForCount(queryConfigOrPayload.groupSeriesCount)
        : undefined);
    return {
      ...queryConfigOrPayload,
      dimensions: withoutLocation,
      ...(mode && mode !== 'none' ? { locationSeriesMode: mode } : {}),
    };
  }

  const { key: locationKey, ids } = resolveLocationFilterIds(queryConfigOrPayload.filters);
  const mode = locationSeriesModeForCount(ids.length);

  // Strip any prior auto location dims; keep time (+ other non-location dims).
  const withoutLocation = dimensions.filter((d) => !LOCATION_DIMS.has(d));
  if (!withoutLocation.includes('time')) {
    withoutLocation.unshift('time');
  }

  let nextDimensions = withoutLocation;
  if (mode === 'separate' && locationKey) {
    if (!nextDimensions.includes(locationKey)) {
      nextDimensions = [...nextDimensions, locationKey];
    }
  }

  const changed =
    nextDimensions.length !== dimensions.length ||
    nextDimensions.some((d, i) => d !== dimensions[i]);

  if (!changed && mode === queryConfigOrPayload.locationSeriesMode) {
    return queryConfigOrPayload;
  }

  return {
    ...queryConfigOrPayload,
    dimensions: nextDimensions,
    locationSeriesMode: mode === 'none' ? undefined : mode,
  };
}

/**
 * Pivot long `{ time, area|floor, metric }` rows into wide Recharts series.
 * @returns {null | { rows, seriesKeys, xAxis, metricKey, locationKey, unit }}
 */
export function pivotTimeLocationSeries(columns, rows, chartConfig = {}) {
  const cols = Array.isArray(columns) ? columns : [];
  const dataRows = Array.isArray(rows) ? rows : [];
  if (!cols.length || !dataRows.length) return null;

  const hasTime = cols.some((c) => c.key === 'time');
  const locationCol = cols.find((c) => c.key === 'area' || c.key === 'floor');
  const metricCols = cols.filter((c) => c.type === 'metric');
  if (!hasTime || !locationCol || metricCols.length !== 1) return null;

  const metricKey =
    chartConfig?.yAxis && metricCols.some((c) => c.key === chartConfig.yAxis)
      ? chartConfig.yAxis
      : metricCols[0].key;
  const locationKey = locationCol.key;
  const unit = metricCols[0].unit || null;

  const seriesOrder = [];
  const byTime = new Map();

  for (const row of dataRows) {
    const timeVal = row.time;
    const locName = String(row[locationKey] ?? '—');
    if (!seriesOrder.includes(locName)) seriesOrder.push(locName);

    const timeKey = timeVal == null ? '' : String(timeVal);
    let point = byTime.get(timeKey);
    if (!point) {
      point = { time: timeVal };
      byTime.set(timeKey, point);
    }
    point[locName] = row[metricKey];
  }

  return {
    rows: Array.from(byTime.values()),
    seriesKeys: seriesOrder,
    xAxis: 'time',
    metricKey,
    locationKey,
    unit,
  };
}
