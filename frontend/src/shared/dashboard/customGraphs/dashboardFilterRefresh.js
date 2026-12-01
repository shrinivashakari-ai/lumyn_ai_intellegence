/**
 * Decide whether a semantic dashboard-data fetch must bypass TTL.
 * Dashboard filter changes are user-driven; initial load / config-only keep TTL.
 *
 * @param {{
 *   hasDashboardSource: boolean,
 *   previousSignature: string,
 *   previousDashboardParamsKey: string,
 *   nextDashboardParamsKey: string,
 * }} args
 * @returns {boolean}
 */
export function shouldForceRefreshForDashboardFilterChange({
  hasDashboardSource,
  previousSignature,
  previousDashboardParamsKey,
  nextDashboardParamsKey,
}) {
  if (!hasDashboardSource) return false;
  // Initial semantic fetch — allow TTL / normal first load.
  if (!previousSignature) return false;
  return String(nextDashboardParamsKey || '') !== String(previousDashboardParamsKey || '');
}
