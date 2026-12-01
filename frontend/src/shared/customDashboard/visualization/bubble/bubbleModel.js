/**
 * Bubble chart model helpers (Phase 6).
 * Maps draft.bubble ↔ selectedMetrics / chart_config without changing query_config shape.
 */

import { BuilderFieldIds } from '../builder/fields/fieldIds';
import { ensureCalculationsForSelectedMetrics } from '../../widgetBuilderState';

/**
 * @param {object} bubble
 * @returns {{ x: string|null, y: string|null, size: string|null, category: string|null }}
 */
export function resolveBubbleKeys(bubble = {}) {
  return {
    x: bubble.bubbleX || bubble.xAxis || bubble.x || null,
    y: bubble.bubbleY || bubble.yAxis || bubble.y || null,
    size: bubble.bubbleSize || bubble.sizeKey || bubble.size || null,
    category: bubble.bubbleCategory || bubble.categoryKey || bubble.category || null,
  };
}

/**
 * Ordered unique metric keys for query_config.metrics.
 */
export function bubbleMetricsFromDraft(draft) {
  const { x, y, size } = resolveBubbleKeys(draft?.bubble || {});
  return [...new Set([x, y, size].filter(Boolean))];
}

/**
 * Sync selectedMetrics (+ comparison from category) from bubble field values.
 */
export function syncDraftFromBubble(draft, metadata = null) {
  const keys = resolveBubbleKeys(draft?.bubble || {});
  const selectedMetrics = bubbleMetricsFromDraft(draft);
  let next = {
    ...draft,
    selectedMetrics,
    bubble: {
      ...(draft.bubble || {}),
      [BuilderFieldIds.BUBBLE_X]: keys.x,
      [BuilderFieldIds.BUBBLE_Y]: keys.y,
      [BuilderFieldIds.BUBBLE_SIZE]: keys.size,
      [BuilderFieldIds.BUBBLE_CATEGORY]: keys.category,
    },
  };

  if (keys.category === 'time') {
    next = {
      ...next,
      comparison: {
        ...(next.comparison || {}),
        type: 'time',
        time: next.comparison?.time || {
          range: 'this-month',
          granularity: 'day',
          customDateRange: { startDate: '', endDate: '' },
        },
      },
    };
  } else if (keys.category === 'floor' || keys.category === 'area') {
    next = {
      ...next,
      comparison: {
        ...(next.comparison || {}),
        type: 'location',
        location: {
          ...(next.comparison?.location || {}),
          type: keys.category,
          scopeMode: next.comparison?.location?.scopeMode || 'custom',
          floor_ids: next.comparison?.location?.floor_ids || [],
          area_ids: next.comparison?.location?.area_ids || [],
          selectedIds: next.comparison?.location?.selectedIds || [],
          group_scope: next.comparison?.location?.group_scope || '',
          scoped_group_ids: next.comparison?.location?.scoped_group_ids || [],
        },
      },
    };
  }

  if (metadata) {
    const calced = ensureCalculationsForSelectedMetrics(
      {
        category: next.category,
        selectedMetrics: next.selectedMetrics,
        calculations: next.calculations || {},
        comparison: next.comparison,
      },
      metadata
    );
    next = {
      ...next,
      selectedMetrics: calced.selectedMetrics,
      calculations: calced.calculations,
    };
  }

  return next;
}

/**
 * Build chart_config for bubble (extends axes with sizeKey / categoryKey).
 * @param {object} queryConfig
 * @param {object} [bubble]
 */
export function buildBubbleChartConfig(queryConfig, bubble = null) {
  const metrics = Array.isArray(queryConfig?.metrics) ? queryConfig.metrics : [];
  const series = metrics
    .map((metric) => (typeof metric === 'string' ? metric : metric?.key || metric?.name || ''))
    .filter(Boolean);
  const dimensions = Array.isArray(queryConfig?.dimensions) ? queryConfig.dimensions : [];
  const keys = resolveBubbleKeys(bubble || {});

  const xAxis = keys.x || series[0] || '';
  const yAxis = keys.y || series[1] || series[0] || '';
  const sizeKey = keys.size || null;
  const categoryKey =
    keys.category ||
    (dimensions.includes('time') ? 'time' : dimensions[0] || 'floor');

  const seriesOut = [xAxis, yAxis, sizeKey].filter(Boolean);

  return {
    xAxis,
    yAxis,
    ...(sizeKey ? { sizeKey } : {}),
    categoryKey,
    series: seriesOut,
  };
}

/**
 * Restore bubble draft fields from a saved widget.
 */
export function hydrateBubbleFromWidget(widget) {
  const cc = widget?.chart_config || {};
  const qc = widget?.query_config || {};
  const metrics = Array.isArray(qc.metrics) ? qc.metrics : [];
  const series = metrics
    .map((m) => (typeof m === 'string' ? m : m?.key || m?.name || ''))
    .filter(Boolean);
  const dimensions = Array.isArray(qc.dimensions) ? qc.dimensions : [];

  const x = cc.xAxis || series[0] || null;
  const y = cc.yAxis || series[1] || null;
  const size = cc.sizeKey || null;
  const category =
    cc.categoryKey ||
    (dimensions.includes('time') ? 'time' : dimensions[0] || 'floor');

  return {
    [BuilderFieldIds.BUBBLE_X]: x,
    [BuilderFieldIds.BUBBLE_Y]: y,
    [BuilderFieldIds.BUBBLE_SIZE]: size,
    [BuilderFieldIds.BUBBLE_CATEGORY]: category,
  };
}

/**
 * Map query rows → Recharts Scatter points.
 */
export function buildBubbleScatterRows(rows, chartConfig, columns = []) {
  const xKey = chartConfig?.xAxis;
  const yKey = chartConfig?.yAxis;
  const sizeKey = chartConfig?.sizeKey || null;
  const categoryKey = chartConfig?.categoryKey || null;

  return (rows || []).map((row, index) => {
    const categoryVal = categoryKey != null ? row[categoryKey] : null;
    const label =
      categoryVal != null && categoryVal !== ''
        ? String(categoryVal)
        : `Point ${index + 1}`;
    const point = {
      x: Number(row[xKey]),
      y: Number(row[yKey]),
      z: sizeKey ? Number(row[sizeKey]) || 1 : 1,
      name: label,
      category: label,
      [xKey]: row[xKey],
      [yKey]: row[yKey],
    };
    if (sizeKey) point[sizeKey] = row[sizeKey];
    if (categoryKey) point[categoryKey] = row[categoryKey];
    // Preserve column metadata keys for tooltips
    (columns || []).forEach((col) => {
      if (col?.key && point[col.key] === undefined) {
        point[col.key] = row[col.key];
      }
    });
    return point;
  }).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
}
