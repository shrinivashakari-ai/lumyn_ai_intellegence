/**
 * Custom Widget Builder v2 — chart recommendation engine.
 * Phase 2: delegates to canonical chartRules (single source of truth).
 */

import {
  computeChartRecommendation,
  getChartDisabledReason,
} from './visualization/validators/chartRules';

/**
 * @param {object} state — builder state from widgetBuilderState
 * @returns {{
 *   recommended: string[],
 *   defaultSelection: string,
 *   allowed: string[],
 *   disabled: Array<{ id: string, reason: string }>
 * }}
 */
export function recommendChart(state) {
  return computeChartRecommendation(state);
}

/**
 * @param {string} chartId
 * @param {object} state
 */
export function getDisabledReason(chartId, state) {
  return getChartDisabledReason(chartId, state);
}

export function isChartAllowed(chartId, state) {
  const { allowed } = recommendChart(state);
  return allowed.includes(chartId);
}
