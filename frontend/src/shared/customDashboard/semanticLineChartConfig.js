/**
 * Line axis/dot/stroke settings for semantic custom charts,
 * aligned with built-in Energy line chart density rules.
 */

import { normalizeDashboardDurationKey } from './dashboardTimeLabelFormat';
import { getEnergyLineChartConfig } from '../dashboard/charts/config/energyLineChartConfig';

/**
 * @param {number} pointCount
 * @param {string|null|undefined} timeRange — dashboard duration when Time Source = Dashboard
 * @returns {{
 *   xAxisInterval: number,
 *   xAxisTickCount: number,
 *   xAxisFontSize: number,
 *   dotSize: number,
 *   activeDotSize: number,
 *   strokeWidth: number,
 * }}
 */
export function resolveSemanticLineChartConfig(pointCount, timeRange = null) {
  const n = Math.max(0, Number(pointCount) || 0);
  const duration = normalizeDashboardDurationKey(timeRange);

  if (n <= 0) {
    return {
      xAxisInterval: 0,
      xAxisTickCount: 1,
      xAxisFontSize: 10,
      dotSize: 3,
      activeDotSize: 5,
      strokeWidth: 2,
    };
  }

  if (duration === 'this-day') {
    // Hourly (~24) or denser day buckets — match Energy day density.
    if (n >= 90) {
      return getEnergyLineChartConfig(Array.from({ length: 96 }, (_, i) => ({ date: String(i) })));
    }
    return {
      xAxisInterval: n > 12 ? Math.max(0, Math.ceil(n / 12) - 1) : 0,
      xAxisTickCount: Math.min(n, 12),
      xAxisFontSize: 10,
      dotSize: 1.5,
      activeDotSize: 3,
      strokeWidth: 1.5,
    };
  }

  if (duration === 'this-week') {
    // Default Energy week shows ~28 ticks (7×4). Hourly weeks need a larger interval.
    const targetTicks = 28;
    const interval = n > targetTicks ? Math.ceil(n / targetTicks) - 1 : 0;
    return {
      xAxisInterval: Math.max(0, interval),
      xAxisTickCount: Math.min(n, targetTicks),
      xAxisFontSize: 10,
      dotSize: 2,
      activeDotSize: 4,
      strokeWidth: 2,
    };
  }

  if (duration === 'this-month') {
    return {
      xAxisInterval: 0,
      xAxisTickCount: n,
      xAxisFontSize: 8,
      dotSize: 3,
      activeDotSize: 5,
      strokeWidth: 2,
    };
  }

  if (duration === 'this-year') {
    return {
      xAxisInterval: 0,
      xAxisTickCount: Math.min(n, 12),
      xAxisFontSize: 10,
      dotSize: 3,
      activeDotSize: 5,
      strokeWidth: 2,
    };
  }

  // No dashboard duration — reuse Energy count heuristics.
  return getEnergyLineChartConfig(Array.from({ length: n }, (_, i) => ({ date: String(i) })));
}
