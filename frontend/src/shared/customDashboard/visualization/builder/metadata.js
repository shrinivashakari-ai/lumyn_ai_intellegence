/**
 * Shared builder metadata accessors (Phase 2).
 * Wraps existing widgetBuilderState helpers — no behavior change.
 */

import {
  CATEGORY_DATASET_MAP,
  CATEGORY_METRIC_KEYS,
  DATASET_CATEGORY_MAP,
  ensureCalculationsForSelectedMetrics,
  findMeasure,
  getAggregationLabel,
  getAggregationOptions,
  getAllowedAggregations,
  getDatasetForCategory,
  getMixedUnitWarning,
  getPageForCategory,
  isRatioMetric,
  resolveDefaultAggregation,
} from '../../widgetBuilderState';

export const builderMetadata = Object.freeze({
  CATEGORY_DATASET_MAP,
  CATEGORY_METRIC_KEYS,
  DATASET_CATEGORY_MAP,
  getDatasetForCategory,
  getPageForCategory,
  findMeasure,
  getAllowedAggregations,
  getAggregationOptions,
  getAggregationLabel,
  resolveDefaultAggregation,
  ensureCalculationsForSelectedMetrics,
  isRatioMetric,
  getMixedUnitWarning,
});

export {
  CATEGORY_DATASET_MAP,
  CATEGORY_METRIC_KEYS,
  DATASET_CATEGORY_MAP,
  ensureCalculationsForSelectedMetrics,
  findMeasure,
  getAggregationLabel,
  getAggregationOptions,
  getAllowedAggregations,
  getDatasetForCategory,
  getMixedUnitWarning,
  getPageForCategory,
  isRatioMetric,
  resolveDefaultAggregation,
};
