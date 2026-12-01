/**
 * Visualization-agnostic builder draft model (Phase 2–4).
 *
 * Bridges current CustomWidgetBuilder state <-> registry draft without UX change.
 */

import { defaultFilterSources, resolveFilterSources } from '../filterSources';

/**
 * @typedef {object} VisualizationDraft
 * @property {string} [name]
 * @property {string} [category]
 * @property {string} [visualization]
 * @property {string[]} [selectedMetrics]
 * @property {Record<string, { aggregation?: string }>} [calculations]
 * @property {object} [comparison]
 * @property {object} [bubble]
 * @property {object} [playback]
 * @property {{ enabled?: boolean, direction?: string, limit?: number|null, metric_key?: string|null }} [ranking]
 * @property {{ time: 'dashboard'|'custom', area: 'dashboard'|'custom' }} [filterSources]
 * @property {'dashboard'|'custom'} [timeSource] — legacy alias
 * @property {'dashboard'|'custom'} [areaSource] — legacy alias
 */

/**
 * Map live builder state into a registry draft (internal).
 * @param {object} state
 * @returns {VisualizationDraft}
 */
export function builderStateToDraft(state) {
  if (!state || typeof state !== 'object') {
    return {
      selectedMetrics: [],
      calculations: {},
      comparison: {},
      filterSources: defaultFilterSources(),
    };
  }
  const filterSources = resolveFilterSources(state);
  return {
    name: state.name,
    category: state.category,
    visualization: state.visualization,
    selectedMetrics: [...(state.selectedMetrics || [])],
    calculations: { ...(state.calculations || {}) },
    comparison: state.comparison
      ? {
          ...state.comparison,
          time: state.comparison.time ? { ...state.comparison.time } : state.comparison.time,
          location: state.comparison.location
            ? { ...state.comparison.location }
            : state.comparison.location,
        }
      : {},
    bubble: state.bubble ? { ...state.bubble } : undefined,
    playback: state.playback ? { ...state.playback } : undefined,
    ...(state.ranking != null && typeof state.ranking === 'object'
      ? { ranking: { ...state.ranking } }
      : {}),
    filterSources,
    timeSource: filterSources.time,
    areaSource: filterSources.area,
    mode: state.mode,
    step: state.step,
    targetDashboardId: state.targetDashboardId,
    widgetId: state.widgetId,
  };
}

/**
 * Merge draft fields back into builder state shape (does not replace wizard step UX).
 * @param {object} state
 * @param {VisualizationDraft} draft
 */
export function applyDraftToBuilderState(state, draft) {
  const filterSources = draft.filterSources
    ? resolveFilterSources(draft)
    : draft.timeSource || draft.areaSource
      ? resolveFilterSources(draft)
      : undefined;

  return {
    ...state,
    ...(draft.name !== undefined ? { name: draft.name } : {}),
    ...(draft.category !== undefined ? { category: draft.category } : {}),
    ...(draft.visualization !== undefined ? { visualization: draft.visualization } : {}),
    ...(draft.selectedMetrics !== undefined
      ? { selectedMetrics: [...draft.selectedMetrics] }
      : {}),
    ...(draft.calculations !== undefined ? { calculations: { ...draft.calculations } } : {}),
    ...(draft.comparison !== undefined ? { comparison: { ...draft.comparison } } : {}),
    ...(draft.bubble !== undefined ? { bubble: { ...draft.bubble } } : {}),
    ...(draft.playback !== undefined ? { playback: { ...draft.playback } } : {}),
    ...(Object.prototype.hasOwnProperty.call(draft, 'ranking')
      ? {
          ranking:
            draft.ranking != null && typeof draft.ranking === 'object'
              ? { ...draft.ranking }
              : draft.ranking,
        }
      : {}),
    ...(filterSources
      ? {
          filterSources,
          timeSource: filterSources.time,
          areaSource: filterSources.area,
        }
      : {}),
  };
}

/**
 * @param {string} visualizationId
 * @param {object} [partial]
 * @returns {VisualizationDraft}
 */
export function createEmptyDraft(visualizationId, partial = {}) {
  const filterSources = resolveFilterSources({
    filterSources: defaultFilterSources(),
    ...partial,
  });
  const partialComparison =
    partial.comparison && typeof partial.comparison === 'object' ? partial.comparison : {};
  const partialTime =
    partialComparison.time && typeof partialComparison.time === 'object'
      ? partialComparison.time
      : {};
  const partialLocation =
    partialComparison.location && typeof partialComparison.location === 'object'
      ? partialComparison.location
      : {};

  const { comparison: _ignoreComparison, ...partialRest } = partial;

  return {
    name: '',
    category: 'energy',
    visualization: visualizationId,
    selectedMetrics: [],
    calculations: {},
    // Deep-merge comparison so Edit hydrate keeps saved duration (this-week)
    // instead of the default this-month when spreading a partial draft.
    comparison: {
      type: partialComparison.type || 'time',
      time: {
        range: 'this-month',
        granularity: 'day',
        ...partialTime,
        customDateRange: {
          startDate: '',
          endDate: '',
          ...(partialTime.customDateRange && typeof partialTime.customDateRange === 'object'
            ? partialTime.customDateRange
            : {}),
        },
      },
      location: {
        type: 'floor',
        selectedIds: [],
        scopeMode: 'inherit',
        floor_ids: [],
        area_ids: [],
        group_scope: '',
        scoped_group_ids: [],
        ...partialLocation,
      },
    },
    ...partialRest,
    filterSources,
    timeSource: filterSources.time,
    areaSource: filterSources.area,
  };
}
