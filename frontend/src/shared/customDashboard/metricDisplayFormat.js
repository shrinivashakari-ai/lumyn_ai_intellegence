/**
 * Frontend-only metric display formatting.
 * Does not change API payloads or query_config.
 */

/**
 * Display unit for a metric.
 * @param {string} metricKey
 * @param {string|null|undefined} apiUnit
 * @returns {string}
 */
export function getMetricDisplayUnit(metricKey, apiUnit) {
  if (metricKey === 'occupied_hours') return 'h';
  return apiUnit != null && apiUnit !== '' ? String(apiUnit) : '';
}

/**
 * Round a finite number for chart display: integers unchanged, else 2 decimal places.
 * @param {number} n
 * @returns {number}
 */
export function roundChartDisplayNumber(n) {
  if (!Number.isFinite(n)) return n;
  if (Number.isInteger(n)) return n;
  return Number(n.toFixed(2));
}

/**
 * Format a metric value for KPI / table / tooltip / axis / pie label display.
 * occupied_hours is already returned in hours by the semantic query API.
 * All other numeric values: max 2 decimal places (e.g. 72.43).
 *
 * @param {*} value
 * @param {string} metricKey
 * @param {string|null|undefined} [apiUnit]
 * @returns {string|number}
 */
export function formatMetricDisplayValue(value, metricKey, apiUnit) {
  if (value == null || value === '') return '';

  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return String(value);

  if (metricKey === 'occupied_hours') {
    return roundChartDisplayNumber(n);
  }

  return roundChartDisplayNumber(n);
}
