/**
 * Helpers for query_config based custom dashboard widgets.
 */

import { withSemanticGroupAreaIds } from './groupScopeResolver';
import { applyTimeLocationSeriesSplit } from './locationSeriesSplit';
import {
  applyGroupTimeSeriesSplit,
  resolveSelectedGroups,
} from './groupTimeSeries';
import { isCustomGraphGroupScope } from '../../variants/customized/utils/filterGroupIdsByAreaGroupScope';
import { buildBubbleChartConfig } from './visualization/bubble/bubbleModel';
import { DEFAULT_WIDGET_TIME_RANGE } from './widgetTimeRangeDefaults';

export const QUERY_WIDGET_TYPE = 'custom_chart';
export { DEFAULT_WIDGET_TIME_RANGE };

export function isQueryConfigWidget(graph) {
  return Boolean(
    graph?.query_config &&
      typeof graph.query_config === 'object' &&
      graph.query_config.dataset
  );
}

/**
 * Frontend-safe load-time normalization for pre-v2.9 semantic widgets.
 * Does not mutate legacy api_path widgets or fixed from/to time_range.
 *
 * When a semantic widget with Custom time has no time_range, bake
 * `{ preset: DEFAULT_WIDGET_TIME_RANGE }` so:
 * - Edit Duration matches the FastAPI/query_config duration field
 * - runtime isolation has an explicit saved range
 *
 * Applies to Trend Over Time AND Compare Locations (area/floor) widgets.
 * Dashboard time source is left alone (live filters supply the window).
 *
 * @param {object} widget
 * @returns {object} same reference if unchanged; otherwise shallow-cloned widget
 */
export function normalizeSemanticWidgetConfig(widget) {
  if (!widget || typeof widget !== 'object') return widget;
  if (!isQueryConfigWidget(widget)) return widget;

  const queryConfig = widget.query_config;
  if (queryConfig.time_range != null) return widget;

  const fs = queryConfig.filter_sources;
  if (fs && typeof fs === 'object' && fs.time === 'dashboard') {
    return widget;
  }

  return {
    ...widget,
    query_config: {
      ...queryConfig,
      time_range: { preset: DEFAULT_WIDGET_TIME_RANGE },
    },
  };
}

export function resolveWidgetVisualization(graph) {
  return (
    graph?.visualization ||
    graph?.graph_type ||
    graph?.chart_config?.visualization ||
    'bar'
  );
}

export function buildChartConfigFromQuery(queryConfig, visualization, options = null) {
  const viz = String(visualization || '').toLowerCase();
  if (viz === 'bubble') {
    return buildBubbleChartConfig(queryConfig, options?.bubble || null);
  }

  const dimensions = Array.isArray(queryConfig?.dimensions) ? queryConfig.dimensions : [];
  const metrics = Array.isArray(queryConfig?.metrics) ? queryConfig.metrics : [];
  const series = metrics
    .map((metric) => (typeof metric === 'string' ? metric : metric?.key || metric?.name || ''))
    .filter(Boolean);
  const metricKey = series[0] || '';

  const timeDimension = dimensions.includes('time') ? 'time' : dimensions[0] || '';
  const categoryDimension = dimensions.find((d) => d !== 'time') || dimensions[0] || '';
  const locationSeriesMode = queryConfig?.locationSeriesMode;
  const seriesBy = queryConfig?.seriesBy;
  const combinedLabel =
    seriesBy === 'group' ? 'Combined Groups' : 'Combined Areas';

  const base = {
    yAxis: metricKey,
    ...(queryConfig?.time_range?.preset
      ? { timeRange: String(queryConfig.time_range.preset).toLowerCase().replace(/_/g, '-') }
      : {}),
    ...(queryConfig?.granularity ? { granularity: queryConfig.granularity } : {}),
    ...(series.length > 0 ? { series } : {}),
    ...(locationSeriesMode ? { locationSeriesMode } : {}),
    ...(seriesBy ? { seriesBy } : {}),
    ...(locationSeriesMode === 'combined' && (viz === 'line' || viz === 'bar')
      ? { combinedSeriesLabel: combinedLabel }
      : {}),
  };

  if (visualization === 'line' || visualization === 'heatmap') {
    return { ...base, xAxis: timeDimension || categoryDimension };
  }
  if (visualization === 'kpi') {
    const kpiConfig = { ...base, xAxis: categoryDimension };
    if (queryConfig?.ranking?.enabled) {
      // KPI rankingModes is highest_and_lowest only — stamp for adapter render.
      kpiConfig.kpiDisplay = 'highest_and_lowest';
    }
    return kpiConfig;
  }
  if (visualization === 'pie') {
    return { ...base, xAxis: categoryDimension };
  }
  return { ...base, xAxis: categoryDimension || timeDimension };
}

function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

/**
 * Resolve a saved time preset to concrete from/to dates (frontend only — never send preset to API).
 * Accepts this-month / this_month style keys.
 *
 * @param {string} preset
 * @param {Date} [now]
 * @returns {{ from: string, to: string }}
 */
export function resolvePresetToDateRange(preset, now = new Date()) {
  const p = String(preset || '')
    .toLowerCase()
    .trim()
    .replace(/_/g, '-');
  const end = new Date(now);
  const start = new Date(now);

  switch (p) {
    case 'this-day':
      break;
    case 'this-week':
      start.setDate(end.getDate() - 6);
      break;
    case 'this-year':
      start.setFullYear(end.getFullYear(), 0, 1);
      break;
    case 'this-month':
      start.setDate(1);
      break;
    default:
      break;
  }

  return { from: isoDate(start), to: isoDate(end) };
}

export function resolveCurrentCalendarMonthRange(now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const localIsoDate = (value) =>
    `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(
      value.getDate()
    ).padStart(2, '0')}`;
  return { from: localIsoDate(start), to: localIsoDate(end) };
}

/**
 * Resolve saved query_config.time_range to API { from, to }.
 * Priority: fixed from/to → preset → default This Day.
 *
 * @param {object|null|undefined} timeRange
 * @param {Date} [now]
 * @returns {{ from: string, to: string }}
 */
export function resolveSavedTimeRange(timeRange, now = new Date()) {
  if (timeRange?.from && timeRange?.to) {
    return {
      from: String(timeRange.from).slice(0, 10),
      to: String(timeRange.to).slice(0, 10),
    };
  }
  if (timeRange?.preset) {
    return resolvePresetToDateRange(timeRange.preset, now);
  }
  return resolvePresetToDateRange(DEFAULT_WIDGET_TIME_RANGE, now);
}

function mapMetrics(metrics) {
  return (metrics || []).map((metric) => {
    if (typeof metric === 'string') return { key: metric };
    return {
      key: metric.key || metric.name,
      ...(metric.aggregation ? { aggregation: metric.aggregation } : {}),
    };
  });
}

/**
 * Attach query_config.ranking when present. No create / mutate / defaults.
 * Wire whitelist happens in normalizeQueryPayload.
 */
function attachRanking(payload, queryConfig) {
  if (queryConfig?.ranking != null && typeof queryConfig.ranking === 'object') {
    payload.ranking = queryConfig.ranking;
  }
  return payload;
}

/**
 * Runtime payload for a saved semantic widget.
 * Uses only widget.query_config + widget scope — never dashboard global filters.
 *
 * Scope priority: explicit area_ids → explicit floor_ids → group_scope expansion → query_config.filters
 *
 * @param {object} widget
 * @param {object|null} [areaGroups] — for group_scope → area_ids expansion
 * @param {Date} [now] — injectable clock for preset resolution / tests
 */
export function buildSavedWidgetQueryPayload(widget, areaGroups = null, now = new Date()) {
  const queryConfig = widget?.query_config;
  if (!queryConfig?.dataset) {
    throw new Error('query_config.dataset is required');
  }

  const graph = withSemanticGroupAreaIds(
    {
      ...(widget || {}),
      group_scope:
        widget?.group_scope || widget?.query_config?.group_scope || '',
      scoped_group_ids:
        widget?.scoped_group_ids || widget?.query_config?.scoped_group_ids || [],
    },
    areaGroups
  );
  const filters = {};

  if (Array.isArray(graph.area_ids) && graph.area_ids.length > 0) {
    filters.area = graph.area_ids.map(Number);
  } else if (Array.isArray(graph.floor_ids) && graph.floor_ids.length > 0) {
    filters.floor = graph.floor_ids.map(Number);
  } else if (queryConfig.filters && typeof queryConfig.filters === 'object') {
    if (Array.isArray(queryConfig.filters.area) && queryConfig.filters.area.length > 0) {
      filters.area = queryConfig.filters.area.map(Number);
    } else if (Array.isArray(queryConfig.filters.floor) && queryConfig.filters.floor.length > 0) {
      filters.floor = queryConfig.filters.floor.map(Number);
    }
  }

  const base = {
    dataset: queryConfig.dataset,
    metrics: mapMetrics(queryConfig.metrics),
    dimensions: queryConfig.dimensions || [],
    granularity: queryConfig.granularity || 'day',
    ...(Object.keys(filters).length > 0 ? { filters } : {}),
    time_range:
      queryConfig.period_comparison === 'month_over_month'
        ? resolveCurrentCalendarMonthRange(now)
        : resolveSavedTimeRange(queryConfig.time_range, now),
    ...(queryConfig.seriesBy ? { seriesBy: queryConfig.seriesBy } : {}),
    ...(queryConfig.period_comparison
      ? { period_comparison: queryConfig.period_comparison }
      : {}),
  };

  const dims = Array.isArray(base.dimensions) ? base.dimensions : [];
  const useGroupSeries =
    dims.includes('time') &&
    (queryConfig.seriesBy === 'group' || isCustomGraphGroupScope(graph.group_scope));

  let splitPayload;
  if (useGroupSeries) {
    const { count } = resolveSelectedGroups(
      {
        group_scope: graph.group_scope,
        scoped_group_ids: graph.scoped_group_ids,
      },
      areaGroups
    );
    splitPayload = applyGroupTimeSeriesSplit(
      { ...base, seriesBy: 'group' },
      count > 0 ? count : queryConfig.groupSeriesCount || 0
    );
  } else {
    splitPayload = applyTimeLocationSeriesSplit(base);
  }

  return attachRanking(splitPayload, queryConfig);
}

/**
 * Preview / builder merge: dashboard or wizard apiParams may supply dates and scope.
 * Runtime dashboards must use buildSavedWidgetQueryPayload instead.
 */
export function buildDashboardQueryPayload(queryConfig, apiParams, graph = {}) {
  if (!queryConfig?.dataset) {
    throw new Error('query_config.dataset is required');
  }

  const filters = { ...(queryConfig.filters || {}) };

  if (Array.isArray(graph.floor_ids) && graph.floor_ids.length > 0) {
    filters.floor = graph.floor_ids.map(Number);
  } else if (apiParams?.floorIds?.length) {
    filters.floor = apiParams.floorIds.map(Number);
  }

  if (Array.isArray(graph.area_ids) && graph.area_ids.length > 0) {
    filters.area = graph.area_ids.map(Number);
  } else if (apiParams?.areaIds?.length) {
    filters.area = apiParams.areaIds.map(Number);
  }

  const payloadBase = {
    dataset: queryConfig.dataset,
    metrics: mapMetrics(queryConfig.metrics),
    dimensions: queryConfig.dimensions || [],
    granularity: queryConfig.granularity || 'day',
    ...(Object.keys(filters).length > 0 ? { filters } : {}),
    ...(queryConfig.seriesBy ? { seriesBy: queryConfig.seriesBy } : {}),
    ...(queryConfig.period_comparison
      ? { period_comparison: queryConfig.period_comparison }
      : {}),
  };

  const dims = Array.isArray(payloadBase.dimensions) ? payloadBase.dimensions : [];
  const useGroupSeries =
    dims.includes('time') &&
    (queryConfig.seriesBy === 'group' || isCustomGraphGroupScope(graph.group_scope));

  let payload;
  if (useGroupSeries) {
    const { count } = resolveSelectedGroups(
      {
        group_scope: graph.group_scope,
        scoped_group_ids: graph.scoped_group_ids,
      },
      // areaGroups not always passed into buildDashboardQueryPayload — count from scoped ids
      null
    );
    const groupCount =
      count > 0
        ? count
        : Array.isArray(graph.scoped_group_ids) && graph.scoped_group_ids.length > 0
          ? graph.scoped_group_ids.length
          : queryConfig.groupSeriesCount || 0;
    payload = applyGroupTimeSeriesSplit(
      { ...payloadBase, seriesBy: 'group' },
      groupCount
    );
  } else {
    payload = applyTimeLocationSeriesSplit(payloadBase);
  }

  if (apiParams?.startDate && apiParams?.endDate) {
    payload.time_range = {
      from: String(apiParams.startDate).slice(0, 10),
      to: String(apiParams.endDate).slice(0, 10),
    };
  } else if (queryConfig.time_range?.from && queryConfig.time_range?.to) {
    payload.time_range = {
      from: String(queryConfig.time_range.from).slice(0, 10),
      to: String(queryConfig.time_range.to).slice(0, 10),
    };
  } else if (queryConfig.time_range?.preset) {
    payload.time_range = resolvePresetToDateRange(queryConfig.time_range.preset);
  }

  return attachRanking(payload, queryConfig);
}

export function isSemanticQueryResult(data) {
  return Boolean(
    data &&
      typeof data === 'object' &&
      Array.isArray(data.columns) &&
      Array.isArray(data.rows)
  );
}
