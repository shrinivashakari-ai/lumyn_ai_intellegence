/**
 * Chart-family persistence adapters (Phase 2–6).
 * Delegates to existing widgetBuilderState — classic builder path unchanged.
 * V2 adds query_config.filter_sources via applyFilterSourcesToSavePayload.
 * Bubble maps draft.bubble → selectedMetrics + chart_config axes.
 */

import {
  buildSavePayload,
  hydrateStateFromWidget,
} from '../../widgetBuilderState';
import { applyDraftToBuilderState, builderStateToDraft, createEmptyDraft } from '../builder/draftModel';
import { VisualizationTypes } from '../constants';
import { applyFilterSourcesToSavePayload } from '../filterSourceMerge';
import { defaultFilterSources, resolveFilterSources } from '../filterSources';
import {
  buildBubbleChartConfig,
  hydrateBubbleFromWidget,
  syncDraftFromBubble,
} from '../bubble/bubbleModel';
import { sanitizeRankingDraft } from '../validators/rankingRules';
/**
 * @param {string} visualizationId
 * @returns {import('../types').PersistenceAdapter}
 */
export function createChartPersistenceAdapter(visualizationId) {
  return {
    toPersist(draft, metadata = null) {
      const base = createEmptyDraft(visualizationId);
      let mergedDraft = { ...base, ...draft, visualization: visualizationId };

      if (visualizationId === VisualizationTypes.BUBBLE) {
        mergedDraft = syncDraftFromBubble(mergedDraft, metadata);
      }

      mergedDraft = sanitizeRankingDraft(mergedDraft);

      const state = applyDraftToBuilderState(
        {
          mode: draft?.mode || 'create',
          step: 5,
          name: mergedDraft.name || '',
          category: mergedDraft.category || 'energy',
          selectedMetrics: mergedDraft.selectedMetrics || [],
          calculations: mergedDraft.calculations || {},
          comparison: mergedDraft.comparison || base.comparison,
          visualization: visualizationId,
          targetDashboardId: draft?.targetDashboardId || '',
          widgetId: draft?.widgetId ?? null,
          filterSources: resolveFilterSources(mergedDraft),
          bubble: mergedDraft.bubble,
          ranking: mergedDraft.ranking,
        },
        mergedDraft
      );
      try {
        let payload = buildSavePayload(state, metadata);
        if (visualizationId === VisualizationTypes.BUBBLE) {
          payload = {
            ...payload,
            chart_config: buildBubbleChartConfig(payload.query_config, mergedDraft.bubble),
          };
        }
        return applyFilterSourcesToSavePayload(payload, mergedDraft, visualizationId);
      } catch (err) {
        return {
          visualization: visualizationId,
          _persistError: err?.message || String(err),
          _placeholder: true,
        };
      }
    },
    fromPersist(widget, metadata = null) {
      const state = hydrateStateFromWidget(widget, metadata);
      let draft = builderStateToDraft(state);
      const filterSources = resolveFilterSources(widget);
      draft.visualization =
        draft.visualization ||
        visualizationId ||
        VisualizationTypes.BAR;
      draft.filterSources = filterSources.time || filterSources.area
        ? filterSources
        : defaultFilterSources();
      if (!widget?.query_config?.filter_sources) {
        draft.filterSources = defaultFilterSources();
      }
      draft.timeSource = draft.filterSources.time;
      draft.areaSource = draft.filterSources.area;

      if (
        visualizationId === VisualizationTypes.BUBBLE ||
        draft.visualization === VisualizationTypes.BUBBLE
      ) {
        draft.bubble = hydrateBubbleFromWidget(widget);
        draft = syncDraftFromBubble(draft, metadata);
      }
      // Phase 5: drop/repair ranking that is invalid for the hydrated configuration
      return sanitizeRankingDraft(draft);
    },
  };
}
