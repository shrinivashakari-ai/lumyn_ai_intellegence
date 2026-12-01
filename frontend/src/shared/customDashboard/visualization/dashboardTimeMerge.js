/**
 * Live dashboard duration → semantic query time_range + granularity.
 * Used when filter_sources.time = dashboard.
 */

import { resolveGranularity } from '../widgetBuilderState';

/**
 * Normalize UI / backend duration keys to resolveGranularity form.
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
 * @param {object|null} apiParams
 * @param {{ dataset?: string, category?: string, visualization?: string }|null} [datasetOptions]
 * @returns {{ time_range: { from: string, to: string }, granularity: string }|null}
 */
export function resolveDashboardTimeQueryParts(apiParams, datasetOptions = null) {
  if (!apiParams?.startDate || !apiParams?.endDate) {
    return null;
  }

  const fromDay = String(apiParams.startDate).slice(0, 10);
  const toDay = String(apiParams.endDate).slice(0, 10);
  const durationKey = normalizeDashboardDurationKey(apiParams.timeRange);

  const granularity = resolveGranularity(
    durationKey || 'custom',
    { startDate: fromDay, endDate: toDay },
    datasetOptions
  );

  // Hour grain uses timestamptz buckets — date-only `to` would collapse to midnight.
  const time_range =
    granularity === 'hour'
      ? { from: `${fromDay}T00:00:00`, to: `${toDay}T23:59:59` }
      : { from: fromDay, to: toDay };

  return { time_range, granularity };
}
