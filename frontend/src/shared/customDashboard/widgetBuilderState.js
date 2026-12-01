/**
 * Custom Widget Builder v2 — state helpers and query_config generation.
 *
 * UI-free foundation: category mapping, aggregation labels, validation,
 * forward query_config build, and reverse hydration from saved widgets.
 *
 * Does not call APIs or modify frozen query contracts.
 */

import {
  QUERY_WIDGET_TYPE,
  buildChartConfigFromQuery,
  resolveWidgetVisualization,
} from './queryWidgetModel';
import { DEFAULT_WIDGET_TIME_RANGE } from './widgetTimeRangeDefaults';
import { rankingForQueryConfig } from './visualization/validators/rankingRules';
import { applyTimeLocationSeriesSplit } from './locationSeriesSplit';
import { getFixedDateRange, inferBuilderTimeFromDateRange } from './timeRangeNavigation';

/** @typedef {'energy' | 'space'} BuilderCategory */
/** @typedef {'time' | 'location'} ComparisonType */
/** @typedef {'floor' | 'area' | 'special_group' | 'user_group'} LocationType */

export const BUILDER_STEPS = [
  'details',
  'data',
  'compare',
  'calculation',
  'chart',
  'preview',
];

export const CATEGORY_DATASET_MAP = Object.freeze({
  energy: {
    page: 'energy',
    dataset: 'energy_usage',
    label: 'Energy',
  },
  space: {
    page: 'space',
    dataset: 'space_utilization',
    label: 'Space Utilization',
  },
});

export const DATASET_CATEGORY_MAP = Object.freeze({
  energy_usage: 'energy',
  space_utilization: 'space',
});

/** Metric keys offered in Step 2 (must exist in metadata for the category dataset). */
export const CATEGORY_METRIC_KEYS = Object.freeze({
  energy: ['consumption', 'savings', 'avg_power', 'peak_power'],
  space: ['utilization_percentage', 'availability_percentage', 'occupied_hours'],
});

export const AGGREGATION_UI_LABELS = Object.freeze({
  SUM: 'Total',
  AVG: 'Average',
  MAX: 'Highest',
  MIN: 'Lowest',
  COUNT: 'Count',
});

/**
 * Metric-aware aggregation labels (display only).
 * Keys: metricKey → aggregation token → operator-facing label.
 * Allowed options still come from metadata measure.aggregations.
 */
export const METRIC_AGGREGATION_UI_LABELS = Object.freeze({
  consumption: Object.freeze({
    SUM: 'Total Consumption',
    AVG: 'Average Consumption',
  }),
  savings: Object.freeze({
    SUM: 'Total Savings',
    AVG: 'Average Savings',
  }),
  avg_power: Object.freeze({
    AVG: 'Average Power',
  }),
  peak_power: Object.freeze({
    MAX: 'Peak Power',
  }),
  utilization_percentage: Object.freeze({
    SUM: 'Utilization Percentage',
    AVG: 'Average Utilization',
  }),
  availability_percentage: Object.freeze({
    SUM: 'Observed Availability Percentage',
    AVG: 'Average Observed Availability',
  }),
  occupied_hours: Object.freeze({
    SUM: 'Total Occupied Hours',
    AVG: 'Average Occupied Hours',
  }),
});

export const RATIO_METRIC_KEYS = Object.freeze(
  new Set(['utilization_percentage', 'availability_percentage'])
);

/** Occupancy metrics where AVG means mean across the selected areas. */
export const GROUP_AVG_METRIC_KEYS = Object.freeze(
  new Set(['utilization_percentage', 'occupied_hours', 'availability_percentage'])
);

/**
 * Location type is an area group (special or user).
 * @param {object|null|undefined} draft
 */
export function isGroupLocationDraft(draft) {
  const type = String(draft?.comparison?.location?.type || '').toLowerCase();
  return type === 'special_group' || type === 'user_group';
}

/**
 * Location type resolves to individual areas (Areas, Special Groups, User Groups).
 * @param {object|null|undefined} draft
 */
export function isAreaBasedLocationDraft(draft) {
  const type = String(draft?.comparison?.location?.type || '').toLowerCase();
  return type === 'area' || isGroupLocationDraft(draft);
}

const DEFAULT_GRANULARITY = 'day';
const DEFAULT_DURATION = DEFAULT_WIDGET_TIME_RANGE;

/**
 * Restore builder duration / custom dates from saved query_config.time_range.
 * Used by hydrate for time, location, and KPI widgets so Edit keeps This Week
 * (etc.) instead of resetting to the default This Day.
 */
function hydrateTimeFromQueryConfig(queryConfig) {
  const timeRange = queryConfig?.time_range;
  const granularity = queryConfig?.granularity || DEFAULT_GRANULARITY;
  if (timeRange?.from && timeRange?.to) {
    return {
      ...inferBuilderTimeFromDateRange(timeRange.from, timeRange.to),
      granularity,
    };
  }
  let range = DEFAULT_DURATION;
  if (timeRange?.preset) {
    range = String(timeRange.preset).toLowerCase().replace(/_/g, '-');
  }
  return {
    range,
    granularity,
    customDateRange: { startDate: '', endDate: '' },
  };
}

/**
 * Auto-resolve query granularity from operator time range (no UI control).
 * Space supports hour buckets for heatmaps only; other visualizations use days.
 *
 * @param {string} timeRange — this-day | this-week | this-month | this-year | custom
 * @param {{ startDate?: string, endDate?: string }|null} [customDateRange]
 * @param {{ dataset?: string, category?: string, visualization?: string }|null} [options]
 * @returns {'hour'|'day'|'month'}
 */
export function resolveGranularity(timeRange, customDateRange = null, options = null) {
  const range = String(timeRange || '').toLowerCase().trim();

  let granularity = DEFAULT_GRANULARITY;
  switch (range) {
    case 'this-day':
    case 'this-week':
      // Short windows use hourly CAs — daily CA end_offset lags “today” / current week.
      granularity = 'hour';
      break;
    case 'this-month':
      granularity = 'day';
      break;
    case 'this-year':
      granularity = 'month';
      break;
    case 'custom': {
      const startRaw = customDateRange?.startDate;
      const endRaw = customDateRange?.endDate;
      if (!startRaw || !endRaw) {
        granularity = DEFAULT_GRANULARITY;
        break;
      }

      const start = new Date(String(startRaw).slice(0, 10));
      const end = new Date(String(endRaw).slice(0, 10));
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
        granularity = DEFAULT_GRANULARITY;
        break;
      }

      const days = Math.abs(end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24);
      // Match built-in energy charts: ≤7 days use hour buckets.
      if (days <= 7) granularity = 'hour';
      else if (days <= 90) granularity = 'day';
      else granularity = 'month';
      break;
    }
    default:
      granularity = DEFAULT_GRANULARITY;
      break;
  }

  return clampGranularityForDataset(granularity, options);
}

/**
 * Space utilization allows hourly buckets only for heatmap visualizations.
 * @param {'hour'|'day'|'month'} granularity
 * @param {{ dataset?: string, category?: string, visualization?: string }|null} [options]
 */
export function clampGranularityForDataset(granularity, options = null) {
  const dataset =
    options?.dataset ||
    (options?.category ? getDatasetForCategory(options.category) : '') ||
    '';
  const isSpace =
    dataset === 'space_utilization' || String(options?.category || '') === 'space';
  if (isSpace && granularity === 'hour' && options?.visualization !== 'heatmap') {
    return 'day';
  }
  return granularity;
}

/**
 * @param {object} [overrides]
 * @returns {object}
 */
export function createInitialBuilderState(overrides = {}) {
  return {
    mode: 'create',
    step: 0,
    name: '',
    category: 'energy',
    selectedMetrics: [],
    comparison: {
      type: 'time',
      time: {
        range: DEFAULT_DURATION,
        granularity: DEFAULT_GRANULARITY,
        customDateRange: { startDate: '', endDate: '' },
      },
      location: {
        type: 'floor',
        selectedIds: [],
        scopeMode: 'inherit',
        floor_ids: [],
        area_ids: [],
        group_scope: '',
        scoped_group_ids: [],
      },
    },
    calculations: {},
    visualization: 'line',
    targetDashboardId: '',
    widgetId: null,
    ...overrides,
  };
}

/**
 * Resolve dataset key for a category.
 * @param {BuilderCategory} category
 * @returns {string}
 */
export function getDatasetForCategory(category) {
  return CATEGORY_DATASET_MAP[category]?.dataset || '';
}

/**
 * Resolve dashboard page for a category.
 * @param {BuilderCategory} category
 * @returns {string}
 */
export function getPageForCategory(category) {
  return CATEGORY_DATASET_MAP[category]?.page || 'energy';
}

/**
 * Find measure metadata for a metric key within a dataset.
 * @param {object} metadata
 * @param {string} datasetKey
 * @param {string} metricKey
 */
export function findMeasure(metadata, datasetKey, metricKey) {
  const dataset = (metadata?.datasets || []).find((d) => d.key === datasetKey);
  if (!dataset) return null;
  return (dataset.measures || []).find((m) => m.key === metricKey) || null;
}

/**
 * Unique API units for selected metrics (from metadata).
 * @param {object} state
 * @param {object|null} metadata
 * @returns {string[]}
 */
export function getSelectedMetricUnits(state, metadata = null) {
  const dataset = getDatasetForCategory(state?.category);
  const units = [];
  const seen = new Set();
  for (const key of state?.selectedMetrics || []) {
    const measure = findMeasure(metadata, dataset, key);
    const unit = measure?.unit != null ? String(measure.unit).trim() : '';
    if (!unit || seen.has(unit)) continue;
    seen.add(unit);
    units.push(unit);
  }
  return units;
}

/**
 * Operator warning when selected metrics mix units (shared Y-axis).
 * Does not block chart types or change query_config.
 *
 * @param {object} state
 * @param {object|null} metadata
 * @returns {string|null}
 */
export function getMixedUnitWarning(state, metadata = null) {
  const units = getSelectedMetricUnits(state, metadata);
  if (units.length <= 1) return null;
  return (
    `Selected metrics use different units (${units.join(', ')}). ` +
    'They will share one axis. Consider separate widgets for detailed comparison.'
  );
}

/**
 * Allowed aggregations from metadata — never hardcoded lists.
 * For occupancy metrics, AVG is only offered when areas or an area group are
 * selected (average across those areas, e.g. workstation average).
 *
 * @param {object} metadata
 * @param {string} datasetKey
 * @param {string} metricKey
 * @param {{ draft?: object }|null} [options]
 * @returns {string[]}
 */
export function getAllowedAggregations(metadata, datasetKey, metricKey, options = null) {
  const measure = findMeasure(metadata, datasetKey, metricKey);
  if (!measure) return [];
  const list = Array.isArray(measure.aggregations) ? measure.aggregations : [];
  let allowed = list.map((a) => String(a).toUpperCase());

  const key = String(metricKey || '');
  if (GROUP_AVG_METRIC_KEYS.has(key) && allowed.includes('AVG')) {
    const draft = options?.draft;
    // Without draft context (e.g. query validator), keep metadata as-is.
    if (draft != null && !isAreaBasedLocationDraft(draft)) {
      allowed = allowed.filter((a) => a !== 'AVG');
    }
  }
  return allowed;
}

/**
 * Default aggregation: first allowed from metadata, or empty.
 * @param {object} metadata
 * @param {string} datasetKey
 * @param {string} metricKey
 * @param {{ draft?: object }|null} [options]
 * @returns {string}
 */
export function resolveDefaultAggregation(metadata, datasetKey, metricKey, options = null) {
  const allowed = getAllowedAggregations(metadata, datasetKey, metricKey, options);
  return allowed[0] || '';
}

/**
 * Whether metric is a ratio_sum style percentage (locked UI).
 * @param {string} metricKey
 */
export function isRatioMetric(metricKey) {
  return RATIO_METRIC_KEYS.has(String(metricKey || ''));
}

/**
 * User-facing aggregation label (display only — does not change query tokens).
 * Prefers (metricKey, aggregation) map; otherwise fallback base + display name.
 *
 * @param {string} aggregation — SUM | AVG | MAX | MIN | COUNT
 * @param {string} [metricDisplayName]
 * @param {string} [metricKey]
 */
export function getAggregationLabel(aggregation, metricDisplayName = '', metricKey = '') {
  const agg = String(aggregation || '').toUpperCase();
  const key = String(metricKey || '');
  const mapped = key ? METRIC_AGGREGATION_UI_LABELS[key]?.[agg] : undefined;
  if (mapped) return mapped;

  const base = AGGREGATION_UI_LABELS[agg] || agg;
  if (!metricDisplayName) return base;
  return `${base} ${metricDisplayName}`.trim();
}

/**
 * Build radio options for a metric from metadata.
 * @param {object} metadata
 * @param {string} datasetKey
 * @param {string} metricKey
 * @param {string} [metricDisplayName]
 * @param {{ draft?: object }|null} [options]
 * @returns {Array<{ value: string, label: string, locked: boolean }>}
 */
export function getAggregationOptions(
  metadata,
  datasetKey,
  metricKey,
  metricDisplayName,
  options = null
) {
  const allowed = getAllowedAggregations(metadata, datasetKey, metricKey, options);
  const measure = findMeasure(metadata, datasetKey, metricKey);
  const displayName = metricDisplayName || measure?.name || metricKey;
  // Lock only when a single choice remains (ratio metrics may offer SUM+AVG for groups).
  const locked = allowed.length <= 1;

  return allowed.map((value) => ({
    value,
    label: getAggregationLabel(value, displayName, metricKey),
    locked,
  }));
}

/**
 * Ensure calculations map has defaults for selected metrics.
 * @param {object} state
 * @param {object} metadata
 */
export function ensureCalculationsForSelectedMetrics(state, metadata) {
  const datasetKey = getDatasetForCategory(state.category);
  const draftOpts = { draft: state };
  const calculations = { ...(state.calculations || {}) };
  for (const key of state.selectedMetrics || []) {
    const current = calculations[key]?.aggregation;
    const allowed = getAllowedAggregations(metadata, datasetKey, key, draftOpts);
    if (!current || (allowed.length && !allowed.includes(String(current).toUpperCase()))) {
      calculations[key] = {
        aggregation: resolveDefaultAggregation(metadata, datasetKey, key, draftOpts),
      };
    } else {
      calculations[key] = {
        aggregation: String(current).toUpperCase(),
      };
    }
  }
  // Drop calculations for deselected metrics
  for (const key of Object.keys(calculations)) {
    if (!(state.selectedMetrics || []).includes(key)) {
      delete calculations[key];
    }
  }
  return { ...state, calculations };
}

/**
 * Build frozen-compatible query_config from builder state.
 * @param {object} state
 * @param {object} [metadata] — used to fill missing aggregations
 * @returns {object|null}
 */
export function buildQueryConfig(state, metadata = null) {
  if (!state?.category || !(state.selectedMetrics || []).length) {
    return null;
  }

  const dataset = getDatasetForCategory(state.category);
  if (!dataset) return null;

  const metrics = (state.selectedMetrics || []).map((key) => {
    let aggregation = state.calculations?.[key]?.aggregation;
    if (!aggregation && metadata) {
      aggregation = resolveDefaultAggregation(metadata, dataset, key);
    }
    aggregation = aggregation ? String(aggregation).toUpperCase() : undefined;
    return {
      key,
      ...(aggregation ? { aggregation } : {}),
    };
  });

  const comparison = state.comparison || {};
  const dimensions = [];
  let granularity = DEFAULT_GRANULARITY;
  const filters = {};
  let querySeriesByGroup = false;
  let groupSeriesCount = null;

  if (comparison.type === 'time') {
    dimensions.push('time');
    granularity = resolveGranularity(
      comparison.time?.range,
      comparison.time?.customDateRange,
      { dataset, category: state.category, visualization: state.visualization }
    );
    // Optional location scope for time trends (classic ≤4 separate / >4 combined).
    const loc = comparison.location || {};
    const locationType = loc.type || 'area';
    if (locationType === 'floor') {
      if (Array.isArray(loc.floor_ids) && loc.floor_ids.length > 0) {
        filters.floor = loc.floor_ids.map(Number);
      } else if (Array.isArray(loc.selectedIds) && loc.selectedIds.length > 0) {
        filters.floor = loc.selectedIds.map(Number);
      }
    } else if (locationType === 'area') {
      if (Array.isArray(loc.area_ids) && loc.area_ids.length > 0) {
        filters.area = loc.area_ids.map(Number);
      } else if (Array.isArray(loc.selectedIds) && loc.selectedIds.length > 0) {
        filters.area = loc.selectedIds.map(Number);
      }
    } else if (
      locationType === 'special_group' ||
      locationType === 'user_group'
    ) {
      // Group time charts: seriesBy group; ≤4/>4 uses group count (not area count).
      // Area filters are applied at preview/runtime after group→area expansion.
      if (Array.isArray(loc.area_ids) && loc.area_ids.length > 0) {
        filters.area = loc.area_ids.map(Number);
      }
      querySeriesByGroup = true;
      const scoped = Array.isArray(loc.scoped_group_ids)
        ? loc.scoped_group_ids.map(Number).filter((n) => Number.isFinite(n))
        : [];
      if (scoped.length > 0) {
        groupSeriesCount = scoped.length;
      }
    } else if (Array.isArray(loc.area_ids) && loc.area_ids.length > 0) {
      filters.area = loc.area_ids.map(Number);
    }
  } else if (comparison.type === 'period') {
    dimensions.push('period');
    granularity = 'month';
  } else if (comparison.type === 'location') {
    // Location charts use time range only as a filter; bucket by day.
    granularity = DEFAULT_GRANULARITY;
    const loc = comparison.location || {};
    const locationType = loc.type || 'floor';
    if (locationType === 'floor') {
      dimensions.push('floor');
      if (Array.isArray(loc.floor_ids) && loc.floor_ids.length > 0) {
        filters.floor = loc.floor_ids.map(Number);
      } else if (Array.isArray(loc.selectedIds) && loc.selectedIds.length > 0) {
        filters.floor = loc.selectedIds.map(Number);
      }
    } else if (locationType === 'area') {
      dimensions.push('area');
      if (state.visualization === 'kpi' && state.ranking?.enabled) {
        dimensions.push('floor');
      }
      if (Array.isArray(loc.area_ids) && loc.area_ids.length > 0) {
        filters.area = loc.area_ids.map(Number);
      } else if (Array.isArray(loc.selectedIds) && loc.selectedIds.length > 0) {
        filters.area = loc.selectedIds.map(Number);
      }
    } else {
      // special_group / user_group: group by area; scope stored on widget record
      dimensions.push('area');
      if (Array.isArray(loc.area_ids) && loc.area_ids.length > 0) {
        filters.area = loc.area_ids.map(Number);
      }
    }
  }

  const queryConfig = {
    dataset,
    metrics,
    dimensions,
    granularity,
  };

  if (comparison.type === 'period') {
    queryConfig.period_comparison = 'month_over_month';
    queryConfig.time_range = { preset: 'this-month' };
  }

  if (Object.keys(filters).length > 0) {
    queryConfig.filters = filters;
  }

  // Fixed custom date range baked into query_config when provided.
  // Applied for BOTH comparison.type === 'time' AND 'location' — location widgets
  // also carry a Duration selector; without time_range.preset the FastAPI payload
  // only shows granularity (e.g. "day") and Edit falls back to This Day.
  // Navigated presets (e.g. This Day → Previous) are fixed dates too.
  const fixedRange = getFixedDateRange(comparison.time);
  const comparisonTimeRange = comparison.time?.range;
  if (
    (comparison.type === 'time' || comparison.type === 'location') &&
    fixedRange
  ) {
    queryConfig.time_range = {
      from: fixedRange.startDate,
      to: fixedRange.endDate,
    };
  } else if (
    (comparison.type === 'time' || comparison.type === 'location') &&
    comparisonTimeRange &&
    comparisonTimeRange !== 'custom'
  ) {
    // Persist rolling preset so Edit Duration + API show the same duration label
    queryConfig.time_range = {
      preset: String(comparisonTimeRange).toLowerCase().replace(/_/g, '-'),
    };
  } else if (
    (comparison.type === 'time' || comparison.type === 'location') &&
    !queryConfig.time_range
  ) {
    // Safeguard: always persist an explicit duration for Custom time widgets
    queryConfig.time_range = { preset: DEFAULT_DURATION };
  }

  // Attach ranking only when valid for this configuration (Phase 5).
  const ranking = rankingForQueryConfig(state);
  if (ranking) {
    queryConfig.ranking = ranking;
  }

  if (querySeriesByGroup) {
    queryConfig.seriesBy = 'group';
    const loc = comparison.location || {};
    if (loc.group_scope) {
      // Dual-write into query_config so scope survives when legacy_config was
      // historically null for custom_chart widgets.
      queryConfig.group_scope = loc.group_scope;
    }
    const scoped = Array.isArray(loc.scoped_group_ids)
      ? loc.scoped_group_ids.map(Number).filter((n) => Number.isFinite(n))
      : [];
    if (scoped.length > 0) {
      queryConfig.scoped_group_ids = scoped;
    }
    if (groupSeriesCount != null) {
      queryConfig.groupSeriesCount = groupSeriesCount;
      queryConfig.locationSeriesMode =
        groupSeriesCount <= 0
          ? undefined
          : groupSeriesCount <= 4
            ? 'separate'
            : 'combined';
    }
  }

  // ≤4 areas/floors on time charts → separate series dims; >4 stay combined.
  // Group charts: seriesBy=group keeps time-only dims (see locationSeriesSplit).
  return applyTimeLocationSeriesSplit(queryConfig);
}

/**
 * Build persistence save payload (query_config + scope + visualization).
 * @param {object} state
 * @param {object} [metadata]
 */
export function buildSavePayload(state, metadata = null) {
  const queryConfig = buildQueryConfig(state, metadata);
  if (!queryConfig) {
    throw new Error('Cannot save: incomplete builder state');
  }

  const visualization = state.visualization || 'line';
  const chartConfig = buildChartConfigFromQuery(queryConfig, visualization, {
    bubble: state.bubble || null,
  });
  const page = getPageForCategory(state.category);
  const name = String(state.name || '').trim();
  const loc = state.comparison?.location || {};

  const payload = {
    page,
    name,
    title: name,
    type: QUERY_WIDGET_TYPE,
    graph_type: visualization,
    visualization,
    query_config: queryConfig,
    chart_config: chartConfig,
  };

  if (state.mode !== 'edit' && state.targetDashboardId) {
    payload.dashboard_id = Number(state.targetDashboardId);
  }

  if (state.mode === 'edit' && state.widgetId != null) {
    payload.id = state.widgetId;
  }

  // Location scope on widget record (runtime via buildSavedWidgetQueryPayload).
  // Time charts may also carry area/floor/group scope for ≤4 separate / >4 combined series.
  if (
    state.comparison?.type === 'location' ||
    state.comparison?.type === 'time'
  ) {
    if (Array.isArray(loc.floor_ids) && loc.floor_ids.length > 0) {
      payload.floor_ids = loc.floor_ids.map(Number);
    }
    if (Array.isArray(loc.area_ids) && loc.area_ids.length > 0) {
      payload.area_ids = loc.area_ids.map(Number);
    }
    if (loc.group_scope) {
      payload.group_scope = loc.group_scope;
    }
    if (Array.isArray(loc.scoped_group_ids) && loc.scoped_group_ids.length > 0) {
      payload.scoped_group_ids = loc.scoped_group_ids.map(Number);
    }
  }

  return payload;
}

/**
 * Reverse-map a saved widget into builder state.
 * @param {object} widget
 * @param {object} [metadata]
 */
export function hydrateStateFromWidget(widget, metadata = null) {
  const queryConfig = widget?.query_config || {};
  const dataset = queryConfig.dataset || '';
  const category = DATASET_CATEGORY_MAP[dataset];

  if (!category) {
    return {
      ...createInitialBuilderState({ mode: 'edit' }),
      hydrateError: `Unsupported dataset '${dataset}' for builder v2`,
      name: widget?.title || widget?.name || '',
    };
  }

  const metricsRaw = Array.isArray(queryConfig.metrics) ? queryConfig.metrics : [];
  const selectedMetrics = metricsRaw
    .map((m) => (typeof m === 'string' ? m : m.key || m.name))
    .filter(Boolean);

  const calculations = {};
  for (const m of metricsRaw) {
    if (typeof m === 'string') {
      calculations[m] = {
        aggregation: resolveDefaultAggregation(metadata, dataset, m),
      };
      continue;
    }
    const key = m.key || m.name;
    if (!key) continue;
    calculations[key] = {
      aggregation: m.aggregation
        ? String(m.aggregation).toUpperCase()
        : resolveDefaultAggregation(metadata, dataset, key),
    };
  }

  const dimensions = Array.isArray(queryConfig.dimensions) ? queryConfig.dimensions : [];
  const primaryDim = dimensions[0] || '';
  const filters = queryConfig.filters || {};

  let comparison;
  if (queryConfig.period_comparison === 'month_over_month') {
    comparison = {
      type: 'period',
      time: hydrateTimeFromQueryConfig(queryConfig),
      location: createInitialBuilderState().comparison.location,
    };
  } else if (primaryDim === 'time' || !primaryDim) {
    const floorIds =
      Array.isArray(widget.floor_ids) && widget.floor_ids.length > 0
        ? widget.floor_ids.map(Number)
        : Array.isArray(filters.floor)
          ? filters.floor.map(Number)
          : [];
    const areaIds =
      Array.isArray(widget.area_ids) && widget.area_ids.length > 0
        ? widget.area_ids.map(Number)
        : Array.isArray(filters.area)
          ? filters.area.map(Number)
          : [];
    const widgetGroupScope = widget.group_scope || queryConfig.group_scope || '';
    const scopedGroupIds = Array.isArray(widget.scoped_group_ids)
      ? widget.scoped_group_ids.map(Number)
      : Array.isArray(queryConfig.scoped_group_ids)
        ? queryConfig.scoped_group_ids.map(Number)
        : [];

    let locationType = 'area';
    if (widgetGroupScope === 'special_only') locationType = 'special_group';
    else if (widgetGroupScope === 'user_only') locationType = 'user_group';
    else if (widgetGroupScope === 'special_and_user') locationType = 'special_group';
    else if (floorIds.length && !areaIds.length) locationType = 'floor';
    else if (areaIds.length) locationType = 'area';

    comparison = {
      type: 'time',
      time: hydrateTimeFromQueryConfig(queryConfig),
      location: {
        type: locationType,
        selectedIds:
          locationType === 'special_group' || locationType === 'user_group'
            ? scopedGroupIds
            : locationType === 'area'
              ? areaIds
              : floorIds,
        scopeMode:
          floorIds.length || areaIds.length || widgetGroupScope || scopedGroupIds.length
            ? 'custom'
            : 'inherit',
        floor_ids: floorIds,
        area_ids: areaIds,
        group_scope: widgetGroupScope,
        scoped_group_ids: scopedGroupIds,
      },
    };
  } else {
    const floorIds =
      Array.isArray(widget.floor_ids) && widget.floor_ids.length > 0
        ? widget.floor_ids.map(Number)
        : Array.isArray(filters.floor)
          ? filters.floor.map(Number)
          : [];
    const areaIds =
      Array.isArray(widget.area_ids) && widget.area_ids.length > 0
        ? widget.area_ids.map(Number)
        : Array.isArray(filters.area)
          ? filters.area.map(Number)
          : [];

    let locationType = primaryDim === 'area' ? 'area' : 'floor';
    const widgetGroupScope = widget.group_scope || queryConfig.group_scope || '';
    if (widgetGroupScope === 'special_only') locationType = 'special_group';
    if (widgetGroupScope === 'user_only') locationType = 'user_group';
    if (widgetGroupScope === 'special_and_user') locationType = 'special_group';

    comparison = {
      type: 'location',
      // Location widgets also persist duration on query_config.time_range — do not
      // reset to DEFAULT_DURATION on Edit.
      time: hydrateTimeFromQueryConfig(queryConfig),
      location: {
        type: locationType,
        selectedIds: locationType === 'area' ? areaIds : floorIds,
        scopeMode: floorIds.length || areaIds.length || widget.group_scope ? 'custom' : 'inherit',
        floor_ids: floorIds,
        area_ids: areaIds,
        group_scope: widgetGroupScope,
        scoped_group_ids: Array.isArray(widget.scoped_group_ids)
          ? widget.scoped_group_ids.map(Number)
          : Array.isArray(queryConfig.scoped_group_ids)
            ? queryConfig.scoped_group_ids.map(Number)
            : [],
      },
    };
  }

  // Scalar KPI: no dimensions but has filters → still location-ish for scope
  if (!primaryDim && (widget.floor_ids?.length || widget.area_ids?.length || filters.floor || filters.area)) {
    const floorIds = (widget.floor_ids || filters.floor || []).map(Number);
    const areaIds = (widget.area_ids || filters.area || []).map(Number);
    comparison = {
      type: 'location',
      time: hydrateTimeFromQueryConfig(queryConfig),
      location: {
        type: areaIds.length ? 'area' : 'floor',
        selectedIds: areaIds.length ? areaIds : floorIds,
        scopeMode: 'custom',
        floor_ids: floorIds,
        area_ids: areaIds,
        group_scope: widget.group_scope || '',
        scoped_group_ids: Array.isArray(widget.scoped_group_ids)
          ? widget.scoped_group_ids.map(Number)
          : [],
      },
    };
  }

  return ensureCalculationsForSelectedMetrics(
    {
      ...createInitialBuilderState(),
      mode: 'edit',
      widgetId: widget?.id ?? widget?.widget_db_id ?? null,
      name: widget?.title || widget?.name || '',
      category,
      selectedMetrics,
      calculations,
      comparison,
      visualization: resolveWidgetVisualization(widget),
      targetDashboardId: widget?.dashboard_id ? String(widget.dashboard_id) : '',
      ...(queryConfig.ranking != null && typeof queryConfig.ranking === 'object'
        ? { ranking: { ...queryConfig.ranking } }
        : {}),
    },
    metadata
  );
}

/**
 * Validate a builder step.
 * @param {object} state
 * @param {number} stepIndex
 * @param {object} [metadata]
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateBuilderStep(state, stepIndex, metadata = null) {
  const errors = [];
  const step = typeof stepIndex === 'number' ? stepIndex : state.step || 0;
  const dataset = getDatasetForCategory(state.category);

  if (step >= 0) {
    if (!String(state.name || '').trim()) {
      errors.push('Graph name is required');
    }
    if (!CATEGORY_DATASET_MAP[state.category]) {
      errors.push('Select Energy or Space Utilization');
    }
  }

  if (step >= 1) {
    if (!(state.selectedMetrics || []).length) {
      errors.push('Select at least one metric');
    } else if (metadata && dataset) {
      for (const key of state.selectedMetrics) {
        if (!findMeasure(metadata, dataset, key)) {
          errors.push(`Metric '${key}' is not available for this category`);
        }
      }
    }
  }

  if (step >= 2) {
    const type = state.comparison?.type;
    if (type !== 'time' && type !== 'location' && type !== 'period') {
      errors.push('Choose Trend Over Time, Compare Locations, or Month over Month');
    }
    if (type === 'time') {
      if (!state.comparison?.time?.range) {
        errors.push('Select a time range');
      }
      if (state.comparison?.time?.range === 'custom') {
        const { startDate, endDate } = state.comparison.time.customDateRange || {};
        if (!startDate || !endDate) {
          errors.push('Custom date range requires start and end dates');
        }
      }
    }
    if (type === 'location') {
      const loc = state.comparison?.location || {};
      const hasScope =
        (loc.floor_ids || []).length > 0 ||
        (loc.area_ids || []).length > 0 ||
        (loc.selectedIds || []).length > 0 ||
        loc.scopeMode === 'inherit' ||
        Boolean(loc.group_scope);
      if (!hasScope) {
        errors.push('Select floors, areas, or groups to compare');
      }
    }
    if (type === 'period' && state.comparison?.time?.range !== 'this-month') {
      errors.push('Month-over-month comparison uses the current calendar month');
    }
  }

  if (step >= 3) {
    for (const key of state.selectedMetrics || []) {
      const agg = state.calculations?.[key]?.aggregation;
      if (!agg) {
        errors.push(`Select a calculation for '${key}'`);
        continue;
      }
      if (metadata && dataset) {
        const allowed = getAllowedAggregations(metadata, dataset, key, { draft: state });
        if (allowed.length && !allowed.includes(String(agg).toUpperCase())) {
          errors.push(
            `Aggregation '${agg}' is not allowed for '${key}'. Allowed: ${allowed.join(', ')}`
          );
        }
      }
    }
  }

  if (step >= 4) {
    if (!state.visualization) {
      errors.push('Select a chart type');
    }
  }

  if (step >= 5) {
    const queryConfig = buildQueryConfig(state, metadata);
    if (!queryConfig) {
      errors.push('Cannot build query configuration');
    }
  }

  return { valid: errors.length === 0, errors };
}
