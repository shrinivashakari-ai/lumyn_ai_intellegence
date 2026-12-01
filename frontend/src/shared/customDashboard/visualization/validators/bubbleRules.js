/**
 * Bubble validation rules (Phase 6) — registry-owned.
 */

import { FilterSource } from '../constants';
import { resolveBubbleKeys } from '../bubble/bubbleModel';
import { resolveFilterSources } from '../filterSources';
import { collectComparisonErrors } from './chartRules';
import {
  getMixedUnitWarning,
  findMeasure,
  getDatasetForCategory,
  getAllowedAggregations,
} from '../../widgetBuilderState';

/**
 * @param {object} draft
 * @param {object|null} [metadata]
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function collectBubbleValidation(draft, metadata = null) {
  const errors = [];
  const warnings = [];
  const keys = resolveBubbleKeys(draft?.bubble || {});

  if (!keys.x) errors.push('X Metric is required');
  if (!keys.y) errors.push('Y Metric is required');
  if (keys.x && keys.y && keys.x === keys.y) {
    errors.push('X Metric and Y Metric must be different');
  }
  if (keys.size) {
    if (keys.size === keys.x || keys.size === keys.y) {
      errors.push('Bubble Size must be different from X and Y metrics');
    }
  }
  if (!keys.category) {
    errors.push('Category (Color By) is required');
  } else if (!['floor', 'area', 'time'].includes(keys.category)) {
    errors.push('Category must be floor, area, or time');
  }

  const metrics = [keys.x, keys.y, keys.size].filter(Boolean);
  const calculations = draft?.calculations || {};
  for (const key of metrics) {
    if (!calculations[key]?.aggregation) {
      errors.push(`Select a calculation for '${key}'`);
    }
  }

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

  // Comparison completeness (time range / location scope) when custom sources apply
  errors.push(...collectComparisonErrors(draft));

  if (metadata) {
    try {
      const dataset = getDatasetForCategory(draft?.category || 'energy');
      for (const key of metrics) {
        if (dataset && !findMeasure(metadata, dataset, key)) {
          errors.push(`Metric '${key}' is not available for this category`);
        }
        const agg = calculations[key]?.aggregation;
        if (agg && dataset) {
          const allowed = getAllowedAggregations(metadata, dataset, key);
          if (allowed.length && !allowed.includes(String(agg).toUpperCase())) {
            errors.push(
              `Aggregation '${agg}' is not allowed for '${key}'. Allowed: ${allowed.join(', ')}`
            );
          }
        }
      }
      const mixed = getMixedUnitWarning(
        { selectedMetrics: metrics, category: draft?.category },
        metadata
      );
      if (mixed) {
        warnings.push(mixed);
      } else if (metrics.length > 1) {
        warnings.push(
          'Selected metrics use different units. They will share one axis. Consider separate widgets for detailed comparison.'
        );
      }
    } catch {
      /* metadata helpers optional in unit tests */
    }
  }

  return { errors, warnings };
}
