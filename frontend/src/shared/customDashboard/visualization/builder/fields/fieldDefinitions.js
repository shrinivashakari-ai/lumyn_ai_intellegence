/**
 * Reusable builder field definitions (Phase 2).
 * Not rendered — schemas reference these descriptors by id.
 */

import { BuilderFieldIds } from './fieldIds';

/**
 * @typedef {object} FieldDefinition
 * @property {string} id
 * @property {string} label
 * @property {string} component
 * @property {boolean} [required]
 * @property {string} [description]
 * @property {object} [props]
 */

/** @type {Record<string, FieldDefinition>} */
export const FIELD_DEFINITIONS = Object.freeze({
  [BuilderFieldIds.NAME]: {
    id: BuilderFieldIds.NAME,
    label: 'Graph name',
    component: 'TextInput',
    required: true,
  },
  [BuilderFieldIds.CATEGORY]: {
    id: BuilderFieldIds.CATEGORY,
    label: 'Widget category',
    component: 'CategorySelector',
    required: true,
  },
  [BuilderFieldIds.METRICS]: {
    id: BuilderFieldIds.METRICS,
    label: 'Metrics',
    component: 'MetricSelector',
    required: true,
    props: { multiple: true },
  },
  [BuilderFieldIds.METRIC]: {
    id: BuilderFieldIds.METRIC,
    label: 'Metric',
    component: 'MetricSelector',
    required: true,
    props: { multiple: false },
  },
  [BuilderFieldIds.AGGREGATIONS]: {
    id: BuilderFieldIds.AGGREGATIONS,
    label: 'Aggregation',
    component: 'AggregationSelector',
    required: true,
    props: { perMetric: true },
  },
  [BuilderFieldIds.AGGREGATION]: {
    id: BuilderFieldIds.AGGREGATION,
    label: 'Aggregation',
    component: 'AggregationSelector',
    required: true,
    props: { perMetric: false },
  },
  [BuilderFieldIds.TIME_RANGE]: {
    id: BuilderFieldIds.TIME_RANGE,
    label: 'Time range',
    component: 'TimeSelector',
    required: true,
  },
  [BuilderFieldIds.DURATION]: {
    id: BuilderFieldIds.DURATION,
    label: 'Duration',
    component: 'DurationSelector',
    required: false,
  },
  [BuilderFieldIds.GRANULARITY]: {
    id: BuilderFieldIds.GRANULARITY,
    label: 'Granularity',
    component: 'GranularitySelector',
    required: false,
    description: 'Usually derived from duration (not shown in current UX)',
  },
  [BuilderFieldIds.AREA_SCOPE]: {
    id: BuilderFieldIds.AREA_SCOPE,
    label: 'Areas',
    component: 'AreaSelector',
    required: false,
  },
  [BuilderFieldIds.FLOOR_SCOPE]: {
    id: BuilderFieldIds.FLOOR_SCOPE,
    label: 'Floors',
    component: 'FloorSelector',
    required: false,
  },
  [BuilderFieldIds.GROUP_SCOPE]: {
    id: BuilderFieldIds.GROUP_SCOPE,
    label: 'Groups',
    component: 'GroupSelector',
    required: false,
  },
  [BuilderFieldIds.DIMENSION]: {
    id: BuilderFieldIds.DIMENSION,
    label: 'Dimension',
    component: 'DimensionSelector',
    required: false,
  },
  [BuilderFieldIds.COMPARE_ALONG]: {
    id: BuilderFieldIds.COMPARE_ALONG,
    label: 'Compare along',
    component: 'XAxisSelector',
    required: true,
    description: 'Time or location breakdown (maps to current Compare By)',
  },
  [BuilderFieldIds.X_AXIS]: {
    id: BuilderFieldIds.X_AXIS,
    label: 'X axis',
    component: 'XAxisSelector',
    required: false,
  },
  [BuilderFieldIds.Y_AXIS]: {
    id: BuilderFieldIds.Y_AXIS,
    label: 'Y axis',
    component: 'YAxisSelector',
    required: false,
  },
  [BuilderFieldIds.SLICE_BY]: {
    id: BuilderFieldIds.SLICE_BY,
    label: 'Slice by',
    component: 'SliceBySelector',
    required: true,
  },
  [BuilderFieldIds.BUBBLE_X]: {
    id: BuilderFieldIds.BUBBLE_X,
    label: 'X metric',
    component: 'MetricSelector',
    required: true,
  },
  [BuilderFieldIds.BUBBLE_Y]: {
    id: BuilderFieldIds.BUBBLE_Y,
    label: 'Y metric',
    component: 'MetricSelector',
    required: true,
  },
  [BuilderFieldIds.BUBBLE_SIZE]: {
    id: BuilderFieldIds.BUBBLE_SIZE,
    label: 'Bubble size',
    component: 'BubbleSizeSelector',
    required: false,
    props: { allowEmpty: true, multiple: false },
  },
  [BuilderFieldIds.BUBBLE_CATEGORY]: {
    id: BuilderFieldIds.BUBBLE_CATEGORY,
    label: 'Category (Color By)',
    component: 'BubbleCategorySelector',
    required: true,
  },
  [BuilderFieldIds.PLAYBACK_FLOOR]: {
    id: BuilderFieldIds.PLAYBACK_FLOOR,
    label: 'Floor',
    component: 'PlaybackFloorSelector',
    required: true,
  },
  [BuilderFieldIds.PLAYBACK_TYPE]: {
    id: BuilderFieldIds.PLAYBACK_TYPE,
    label: 'Playback Type',
    component: 'PlaybackTypeSelector',
    required: true,
  },
  [BuilderFieldIds.PLAYBACK_METRIC]: {
    id: BuilderFieldIds.PLAYBACK_METRIC,
    label: 'Metric',
    component: 'PlaybackMetricSelector',
    required: true,
  },
  [BuilderFieldIds.PLAYBACK_INTERVAL]: {
    id: BuilderFieldIds.PLAYBACK_INTERVAL,
    label: 'Interval',
    component: 'PlaybackIntervalSelector',
    required: true,
  },
  [BuilderFieldIds.PLAYBACK_SPEED]: {
    id: BuilderFieldIds.PLAYBACK_SPEED,
    label: 'Playback Speed',
    component: 'PlaybackSettings',
    required: false,
  },
  [BuilderFieldIds.TIME_SOURCE]: {
    id: BuilderFieldIds.TIME_SOURCE,
    label: 'Time Source',
    component: 'FilterSourceSelector',
    required: true,
    props: { sourceKey: 'time' },
    description: 'Follow the dashboard date range or use a date range set for this chart.',
  },
  [BuilderFieldIds.AREA_SOURCE]: {
    id: BuilderFieldIds.AREA_SOURCE,
    label: 'Area Source',
    component: 'FilterSourceSelector',
    required: true,
    props: { sourceKey: 'area' },
    description: 'Follow dashboard location filters or use locations selected for this chart.',
  },
  [BuilderFieldIds.RANKING_ENABLED]: {
    id: BuilderFieldIds.RANKING_ENABLED,
    label: 'Ranking Enabled',
    component: 'RankingEnabledToggle',
    required: false,
    description: 'Sort and optionally limit location results',
  },
  [BuilderFieldIds.RANKING_DIRECTION]: {
    id: BuilderFieldIds.RANKING_DIRECTION,
    label: 'Ranking Direction',
    component: 'RankingDirectionSelector',
    required: false,
  },
  [BuilderFieldIds.RANKING_LIMIT]: {
    id: BuilderFieldIds.RANKING_LIMIT,
    label: 'Ranking Limit',
    component: 'RankingLimitInput',
    required: false,
    description: 'Empty = All',
  },
  [BuilderFieldIds.RANKING_METRIC]: {
    id: BuilderFieldIds.RANKING_METRIC,
    label: 'Ranking Metric',
    component: 'RankingMetricSelector',
    required: false,
  },
});

/**
 * @param {string} fieldId
 * @param {Partial<FieldDefinition>} [overrides]
 */
export function resolveFieldDefinition(fieldId, overrides = {}) {
  const base = FIELD_DEFINITIONS[fieldId];
  if (!base) {
    return {
      id: fieldId,
      label: fieldId,
      component: 'Unknown',
      required: false,
      ...overrides,
    };
  }
  return { ...base, ...overrides, props: { ...base.props, ...overrides.props } };
}

/**
 * Expand schema field entries (string id or descriptor) into full definitions.
 * @param {Array<string|object>} fields
 */
export function expandSchemaFields(fields) {
  return (fields || []).map((entry) => {
    if (typeof entry === 'string') {
      return resolveFieldDefinition(entry);
    }
    if (entry && entry.fieldId) {
      return resolveFieldDefinition(entry.fieldId, entry);
    }
    if (entry && entry.id) {
      return resolveFieldDefinition(entry.id, entry);
    }
    return entry;
  });
}
