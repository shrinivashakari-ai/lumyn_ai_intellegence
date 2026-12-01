/**
 * Dashboard vs Custom filter sources (Phase 4).
 * Canonical helpers for draft, persistence, preview, and runtime merge.
 */

import { FilterSource } from './constants';
import { get } from './registry';

export function defaultFilterSources() {
  return {
    time: FilterSource.CUSTOM,
    area: FilterSource.CUSTOM,
  };
}

/**
 * Resolve filter sources from draft, widget, or query_config.
 * Missing metadata → custom/custom (legacy widgets).
 * @param {object|null} source
 */
export function resolveFilterSources(source) {
  if (!source || typeof source !== 'object') {
    return defaultFilterSources();
  }
  const fromNested = source.filterSources || source.query_config?.filter_sources || null;
  const time = fromNested?.time || source.timeSource || FilterSource.CUSTOM;
  const area = fromNested?.area || source.areaSource || FilterSource.CUSTOM;

  return {
    time: time === FilterSource.DASHBOARD ? FilterSource.DASHBOARD : FilterSource.CUSTOM,
    area: area === FilterSource.DASHBOARD ? FilterSource.DASHBOARD : FilterSource.CUSTOM,
  };
}

/**
 * @param {object|null} definition — VisualizationDefinition
 * @returns {{ time: boolean, area: boolean }}
 */
export function getFilterSourceSupportFromDefinition(definition) {
  if (!definition) return { time: false, area: false };
  const fs = definition.compatibility?.filterSources;
  if (fs && typeof fs === 'object') {
    return {
      time: Boolean(fs.time),
      area: Boolean(fs.area),
    };
  }
  return {
    time: Boolean(definition.capabilities?.supportsTimeFilterSource),
    area: Boolean(definition.capabilities?.supportsAreaFilterSource),
  };
}

/**
 * Lazy registry lookup (avoids circular imports at module load).
 * @param {string} visualizationId
 */
export function getFilterSourceSupport(visualizationId) {
  try {
    return getFilterSourceSupportFromDefinition(get(visualizationId));
  } catch {
    return { time: false, area: false };
  }
}

/**
 * Persistable filter_sources object for query_config (only supported keys).
 * @param {string} visualizationId
 * @param {object} draftOrSources
 */
export function buildPersistableFilterSources(visualizationId, draftOrSources) {
  const support = getFilterSourceSupport(visualizationId);
  const resolved = resolveFilterSources(draftOrSources);
  const out = {};
  if (support.time) out.time = resolved.time;
  if (support.area) out.area = resolved.area;
  return out;
}

export function isDashboardTime(draft) {
  return resolveFilterSources(draft).time === FilterSource.DASHBOARD;
}

export function isDashboardArea(draft) {
  return resolveFilterSources(draft).area === FilterSource.DASHBOARD;
}

export function isCustomTime(draft) {
  return !isDashboardTime(draft);
}

export function isCustomArea(draft) {
  return !isDashboardArea(draft);
}
