/**
 * Shared chart builder schema fragments (Phase 2–4).
 */

import { BuilderFieldIds } from '../builder/fields/fieldIds';
import { failValidation, okValidation } from '../createDefinition';
import {
  collectComparisonErrors,
  collectVisualizationConstraintErrors,
  collectVisualizationWarnings,
} from '../validators/chartRules';
import { collectRankingErrors } from '../validators/rankingRules';
import { createChartPersistenceAdapter } from '../persistence/chartPersist';
import { getDatasetForCategory, findMeasure, getAllowedAggregations } from '../builder/metadata';
import { isCustomArea, isCustomTime, resolveFilterSources } from '../filterSources';
import { FilterSource } from '../constants';
import {
  isRankingDetailVisible,
  isRankingSectionVisible,
} from '../rankingCapabilities';

const isTimeCompare = (draft) => (draft?.comparison?.type || 'time') === 'time';
const isLocationCompare = (draft) => draft?.comparison?.type === 'location';
const locationType = (draft) => draft?.comparison?.location?.type || 'floor';

/** Time + Area source fields for chart-family schemas (registry-owned). */
export function chartFilterSourceFields({ time = true, area = true } = {}) {
  const fields = [];
  if (time) {
    fields.push({
      fieldId: BuilderFieldIds.TIME_SOURCE,
      required: true,
      defaults: FilterSource.CUSTOM,
    });
  }
  if (area) {
    fields.push({
      fieldId: BuilderFieldIds.AREA_SOURCE,
      required: true,
      defaults: FilterSource.CUSTOM,
    });
  }
  return fields;
}

/**
 * Ranking controls — visibility from capabilities + location comparison (not viz name lists).
 */
export function chartRankingFields() {
  return [
    {
      fieldId: BuilderFieldIds.RANKING_ENABLED,
      required: false,
      visibleWhen: (draft) => isRankingSectionVisible(draft),
    },
    {
      fieldId: BuilderFieldIds.RANKING_DIRECTION,
      required: false,
      visibleWhen: (draft) => isRankingDetailVisible(draft),
    },
    {
      fieldId: BuilderFieldIds.RANKING_LIMIT,
      required: false,
      visibleWhen: (draft) => isRankingDetailVisible(draft),
    },
    {
      fieldId: BuilderFieldIds.RANKING_METRIC,
      required: false,
      visibleWhen: (draft) => isRankingDetailVisible(draft),
    },
  ];
}

export function chartCommonFields() {
  return [
    ...chartFilterSourceFields({ time: true, area: true }),
    { fieldId: BuilderFieldIds.METRICS, required: true },
    { fieldId: BuilderFieldIds.AGGREGATIONS, required: true },
    { fieldId: BuilderFieldIds.COMPARE_ALONG, required: true },
    {
      fieldId: BuilderFieldIds.TIME_RANGE,
      required: true,
      visibleWhen: (draft) => isTimeCompare(draft) && isCustomTime(draft),
    },
    {
      fieldId: BuilderFieldIds.DURATION,
      required: false,
      visibleWhen: (draft) => !isTimeCompare(draft) && isCustomTime(draft),
    },
    {
      fieldId: BuilderFieldIds.DIMENSION,
      required: true,
      label: 'Location type',
      // Location compare always needs a type; time charts need it when Area Source is Custom
      // so users can pick ≤4 / >4 areas or groups for separate vs combined series.
      visibleWhen: (draft) =>
        isCustomArea(draft) &&
        (isLocationCompare(draft) || isTimeCompare(draft)),
    },
    {
      fieldId: BuilderFieldIds.FLOOR_SCOPE,
      required: false,
      visibleWhen: (draft) =>
        isCustomArea(draft) &&
        locationType(draft) === 'floor' &&
        (isLocationCompare(draft) || isTimeCompare(draft)),
    },
    {
      fieldId: BuilderFieldIds.AREA_SCOPE,
      required: false,
      visibleWhen: (draft) =>
        isCustomArea(draft) &&
        locationType(draft) === 'area' &&
        (isLocationCompare(draft) || isTimeCompare(draft)),
    },
    {
      fieldId: BuilderFieldIds.GROUP_SCOPE,
      required: false,
      visibleWhen: (draft) =>
        isCustomArea(draft) &&
        (locationType(draft) === 'special_group' || locationType(draft) === 'user_group') &&
        (isLocationCompare(draft) || isTimeCompare(draft)),
    },
    ...chartRankingFields(),
  ];
}

/**
 * Validate metrics/aggs/comparison + viz constraints for registry.validate().
 * Canonical path for Visualization Builder V2. Classic wizard still uses validateBuilderStep.
 */
export function createChartValidator(visualizationId) {
  return (draft, metadata = null) => {
    const errors = [];
    const warnings = [...collectVisualizationWarnings(visualizationId, draft)];

    const metrics = draft?.selectedMetrics || [];
    if (!metrics.length) {
      errors.push('Select at least one metric');
    }

    const dataset = getDatasetForCategory(draft?.category || 'energy');
    if (metadata && dataset) {
      for (const key of metrics) {
        if (!findMeasure(metadata, dataset, key)) {
          errors.push(`Metric '${key}' is not available for this category`);
        }
        const agg = draft?.calculations?.[key]?.aggregation;
        if (!agg) {
          errors.push(`Select a calculation for '${key}'`);
        } else {
          const allowed = getAllowedAggregations(metadata, dataset, key, { draft });
          if (allowed.length && !allowed.includes(String(agg).toUpperCase())) {
            errors.push(
              `Aggregation '${agg}' is not allowed for '${key}'. Allowed: ${allowed.join(', ')}`
            );
          }
        }
      }
    } else {
      for (const key of metrics) {
        if (!draft?.calculations?.[key]?.aggregation) {
          errors.push(`Select a calculation for '${key}'`);
        }
      }
    }

    // Ensure filter sources are valid enum when present
    const sources = resolveFilterSources(draft);
    const rawTimeSource = draft?.filterSources?.time ?? draft?.timeSource ?? null;
    const rawAreaSource = draft?.filterSources?.area ?? draft?.areaSource ?? null;
    if (rawTimeSource != null && rawTimeSource !== FilterSource.DASHBOARD && rawTimeSource !== FilterSource.CUSTOM) {
      errors.push('Time Source must be Dashboard Filter or Custom');
    } else if (sources.time !== FilterSource.DASHBOARD && sources.time !== FilterSource.CUSTOM) {
      errors.push('Time Source must be Dashboard Filter or Custom');
    }
    if (rawAreaSource != null && rawAreaSource !== FilterSource.DASHBOARD && rawAreaSource !== FilterSource.CUSTOM) {
      errors.push('Area Source must be Dashboard Filter or Custom');
    } else if (sources.area !== FilterSource.DASHBOARD && sources.area !== FilterSource.CUSTOM) {
      errors.push('Area Source must be Dashboard Filter or Custom');
    }

    errors.push(...collectComparisonErrors(draft));
    errors.push(...collectVisualizationConstraintErrors(visualizationId, draft));
    errors.push(...collectRankingErrors({ ...draft, visualization: visualizationId }));

    if (errors.length) {
      return failValidation(errors, warnings);
    }
    return okValidation(warnings);
  };
}

export function chartPersistence(visualizationId) {
  return createChartPersistenceAdapter(visualizationId);
}
