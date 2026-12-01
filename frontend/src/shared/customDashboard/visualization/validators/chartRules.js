/**
 * Canonical chart compatibility rules (Phase 2).
 * Single source of truth for recommendation + registry validators.
 * Mirrors prior chartRecommendation.js behavior exactly.
 */

import { VisualizationTypes } from '../constants';
import { resolveFilterSources } from '../filterSources';

export function getSelectedMetrics(draftOrState) {
  return draftOrState?.selectedMetrics || [];
}

export function getMetricCount(draftOrState) {
  return getSelectedMetrics(draftOrState).length;
}

export function getComparisonType(draftOrState) {
  return draftOrState?.comparison?.type || 'time';
}

export function getPrimaryDimension(draftOrState) {
  const comparisonType = getComparisonType(draftOrState);
  if (comparisonType === 'time') return 'time';
  return draftOrState?.comparison?.location?.type === 'area' ? 'area' : 'floor';
}

export function getLocationSelectedIds(draftOrState) {
  const loc = draftOrState?.comparison?.location || {};
  if ((loc.selectedIds || []).length > 0) return loc.selectedIds;
  if ((loc.floor_ids || []).length > 0) return loc.floor_ids;
  return loc.area_ids || [];
}

export function isMultiLocation(draftOrState) {
  return getComparisonType(draftOrState) === 'location' && getLocationSelectedIds(draftOrState).length > 1;
}

export function isSingleLocation(draftOrState) {
  return getComparisonType(draftOrState) === 'location' && getLocationSelectedIds(draftOrState).length === 1;
}

export function isPercentageMetricSelection(draftOrState) {
  return getSelectedMetrics(draftOrState).some(
    (key) => String(key).includes('percentage') || key === 'utilization_percentage'
  );
}

/**
 * Disabled reason for a chart id given current data selection (legacy recommendation UX).
 * @param {string} chartId
 * @param {object} state
 */
export function getChartDisabledReason(chartId, state) {
  const metricCount = getMetricCount(state);
  const comparisonType = getComparisonType(state);

  if (chartId === VisualizationTypes.PIE || chartId === 'pie') {
    if (metricCount > 1) return 'Pie charts display one metric at a time';
    if (comparisonType === 'time') {
      return 'Pie charts require area or floor comparison, not time';
    }
    const selectedIds = getLocationSelectedIds(state);
    if (selectedIds.length === 1) {
      return 'Pie charts need multiple floors or areas for comparison.';
    }
    return 'Pie charts require area or floor comparison';
  }

  if (chartId === VisualizationTypes.KPI || chartId === 'kpi') {
    if (metricCount > 1) return 'KPI cards show one metric';
    if (comparisonType === 'time') {
      return 'KPI cards show a single total, not a trend';
    }
    return 'KPI cards require a single location result';
  }

  if (
    (chartId === VisualizationTypes.LINE || chartId === 'line') &&
    comparisonType === 'location' &&
    metricCount === 1
  ) {
    return 'Line charts work best for trends over time';
  }

  if (chartId === 'gauge') {
    return 'Gauge charts coming soon';
  }

  return 'Not recommended for this configuration';
}

/**
 * Recommendation matrix (unchanged algorithm).
 * @param {object} state
 */
export function computeChartRecommendation(state) {
  const metricCount = getMetricCount(state);
  const primaryDim = getPrimaryDimension(state);
  const multiLoc = isMultiLocation(state);
  const singleLoc = isSingleLocation(state);
  const isPercentage = isPercentageMetricSelection(state);

  let recommended = ['table'];
  let defaultSelection = 'table';

  if (metricCount > 1 && primaryDim === 'time') {
    recommended = ['line', 'bar', 'table'];
    defaultSelection = 'line';
  } else if (metricCount > 1 && (primaryDim === 'floor' || primaryDim === 'area')) {
    recommended = ['bar', 'table'];
    defaultSelection = 'bar';
  } else if (metricCount === 1 && primaryDim === 'time') {
    recommended = isPercentage
      ? ['line', 'bar', 'kpi', 'table']
      : ['line', 'bar', 'table'];
    defaultSelection = 'line';
  } else if (metricCount === 1 && multiLoc) {
    recommended = ['bar', 'pie', 'table', 'kpi'];
    defaultSelection = 'bar';
  } else if (metricCount === 1 && singleLoc) {
    recommended = isPercentage
      ? ['kpi', 'line', 'bar', 'table']
      : ['kpi', 'bar', 'table'];
    defaultSelection = 'kpi';
  } else if (metricCount === 1) {
    recommended = ['bar', 'line', 'table'];
    defaultSelection = 'bar';
  }

  const allCharts = ['line', 'bar', 'pie', 'kpi', 'table'];
  const allowedSet = new Set(recommended);
  allowedSet.add('table');

  const disabled = [];
  for (const id of allCharts) {
    if (allowedSet.has(id)) continue;
    disabled.push({ id, reason: getChartDisabledReason(id, state) });
  }

  return {
    recommended: [...allowedSet],
    defaultSelection: allowedSet.has(defaultSelection) ? defaultSelection : 'table',
    allowed: [...allowedSet],
    disabled,
  };
}

/**
 * Time / location comparison completeness (canonical — used by registry validators).
 * Skips custom time/area field checks when the matching filter source is Dashboard.
 * Location comparisons using chart-specific settings must select locations explicitly.
 * @returns {string[]}
 */
export function collectComparisonErrors(draft) {
  const errors = [];
  const type = getComparisonType(draft);
  // Lazy import to keep chartRules free of circular draft helpers at top-level
  let sources = { time: 'custom', area: 'custom' };
  try {
    sources = resolveFilterSources(draft);
  } catch {
    /* ignore */
  }

  if (type !== 'time' && type !== 'location' && type !== 'period') {
    errors.push('Choose Trend Over Time, Compare Locations, or Month over Month');
    return errors;
  }
  if (type === 'period' && draft?.comparison?.time?.range !== 'this-month') {
    errors.push('Month-over-month comparison uses the current calendar month');
  }
  if (type === 'time' && sources.time === 'custom') {
    if (!draft?.comparison?.time?.range) {
      errors.push('Select a time range');
    }
    if (draft?.comparison?.time?.range === 'custom') {
      const { startDate, endDate } = draft.comparison.time.customDateRange || {};
      if (!startDate || !endDate) {
        errors.push('Custom date range requires start and end dates');
      }
    }
  }
  if (type === 'location' && sources.area === 'custom') {
    const loc = draft?.comparison?.location || {};
    const hasScope =
      (loc.floor_ids || []).length > 0 ||
      (loc.area_ids || []).length > 0 ||
      (loc.selectedIds || []).length > 0 ||
      Boolean(loc.group_scope);
    if (!hasScope) {
      errors.push('Select floors, areas, or groups to compare');
    }
  }
  return errors;
}

/**
 * Registry validator helpers — structural checks for a chosen visualization.
 * @returns {string[]}
 */
export function collectVisualizationConstraintErrors(visualizationId, draft) {
  const errors = [];
  const id = String(visualizationId || '').toLowerCase();
  const metricCount = getMetricCount(draft);
  const comparisonType = getComparisonType(draft);

  if (id === VisualizationTypes.PIE) {
    if (metricCount > 1) {
      errors.push('Pie charts display one metric at a time');
    }
    if (comparisonType === 'time') {
      errors.push('Pie charts require area or floor comparison, not time');
    } else if (isSingleLocation(draft)) {
      errors.push('Pie charts need multiple floors or areas for comparison.');
    }
  }

  if (id === VisualizationTypes.HEATMAP) {
    if (metricCount > 1) {
      errors.push('Heat maps display one metric at a time');
    }
    if (comparisonType !== 'time') {
      errors.push('Heat maps require a time range');
    }
  }

  if (id === VisualizationTypes.KPI) {
    if (metricCount > 1) {
      errors.push('KPI cards show one metric');
    }
    if (comparisonType === 'time') {
      errors.push('KPI cards show a single total, not a trend');
    }
  }

  return errors;
}

/**
 * Soft warnings (non-blocking), e.g. mixed units — delegated from metadata later.
 * @returns {string[]}
 */
export function collectVisualizationWarnings(visualizationId, draft) {
  const id = String(visualizationId || '').toLowerCase();
  if (
    id === VisualizationTypes.LINE &&
    getComparisonType(draft) === 'location' &&
    getMetricCount(draft) === 1
  ) {
    return ['Line charts work best for trends over time'];
  }
  return [];
}
