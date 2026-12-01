/**
 * Widget catalog API — materialize Builder drafts / save payloads from presets (Phase 7).
 */

import { createEmptyDraft, applyDraftToBuilderState } from '../visualization/builder/draftModel';
import { VisualizationTypes } from '../visualization/constants';
import { persist, hydrate, validate } from '../visualization/registry';
import { getRankingSupport } from '../visualization/rankingCapabilities';
import { buildPreviewPayload } from '../widgetBuilderPreview';
import { persistPlaybackWidget } from '../floorPlan/playback/playbackConfig';
import { syncDraftFromBubble } from '../visualization/bubble/bubbleModel';
import {
  WIDGET_CATALOG_PRESETS,
  EXISTING_VISUALIZATION_BUILDING_BLOCKS,
  NOT_SUPPORTED_WIDGETS,
  catalogPresetSupportsRanking,
  catalogPresetRankingModes,
} from './presets';

export {
  WIDGET_CATALOG_PRESETS,
  EXISTING_VISUALIZATION_BUILDING_BLOCKS,
  NOT_SUPPORTED_WIDGETS,
  catalogPresetSupportsRanking,
  catalogPresetRankingModes,
} from './presets';

function defaultLocation(comparison) {
  const type = comparison?.locationType || 'floor';
  const groupScope = comparison?.groupScope || '';
  const isGroup = type === 'special_group' || type === 'user_group';
  return {
    type,
    selectedIds: isGroup ? [] : [1, 2],
    scopeMode: 'custom',
    floor_ids: type === 'floor' ? [1, 2] : [],
    area_ids: type === 'area' ? [1, 2] : [],
    group_scope: groupScope,
    scoped_group_ids: isGroup ? [1] : [],
  };
}

function defaultTime(comparison) {
  const range = comparison?.timeRange || 'this-month';
  return {
    range,
    granularity: 'day',
    customDateRange:
      range === 'custom'
        ? { startDate: '2026-01-01', endDate: '2026-01-31' }
        : { startDate: '', endDate: '' },
  };
}

/**
 * List all named product presets (new catalog entries).
 * @returns {readonly import('./presets').CatalogPreset[]}
 */
export function listWidgetCatalogPresets() {
  return WIDGET_CATALOG_PRESETS;
}

/**
 * @param {string} id
 * @returns {import('./presets').CatalogPreset|undefined}
 */
export function getWidgetCatalogPreset(id) {
  return WIDGET_CATALOG_PRESETS.find((p) => p.id === id);
}

/**
 * Build a VisualizationDraft from a catalog preset (operator can further edit in Builder).
 * @param {import('./presets').CatalogPreset} preset
 * @param {object|null} [metadata]
 */
export function buildDraftFromCatalogPreset(preset, metadata = null) {
  if (!preset) {
    throw new Error('Catalog preset is required');
  }

  const metrics = Array.isArray(preset.metrics) ? preset.metrics : [];
  const selectedMetrics = metrics.map((m) => m.key).filter(Boolean);
  const calculations = {};
  for (const m of metrics) {
    if (!m?.key) continue;
    calculations[m.key] = { aggregation: String(m.aggregation || 'SUM').toUpperCase() };
  }

  const comparisonType = preset.comparison?.type || 'time';
  let draft = createEmptyDraft(preset.visualization, {
    name: preset.name,
    category: preset.category,
    selectedMetrics,
    calculations,
    filterSources: {
      time: preset.filterSources?.time || 'custom',
      area: preset.filterSources?.area || 'custom',
    },
    comparison: {
      type: comparisonType,
      time: defaultTime(preset.comparison),
      location: defaultLocation(preset.comparison),
    },
  });

  if (preset.ranking?.enabled && catalogPresetSupportsRanking(preset)) {
    const modes = catalogPresetRankingModes(preset);
    let direction = preset.ranking.direction || 'desc';
    if (modes.includes('top_n_only')) {
      direction = 'desc';
    }
    draft.ranking = {
      enabled: true,
      direction,
      limit: preset.ranking.limit ?? null,
      metric_key: preset.ranking.metric_key || selectedMetrics[0] || null,
    };
  }

  if (preset.visualization === VisualizationTypes.BUBBLE && preset.bubble) {
    draft.bubble = {
      bubbleX: preset.bubble.bubbleX || selectedMetrics[0] || null,
      bubbleY: preset.bubble.bubbleY || selectedMetrics[1] || null,
      bubbleSize: preset.bubble.bubbleSize ?? null,
      bubbleCategory: preset.bubble.bubbleCategory || 'floor',
    };
    draft = syncDraftFromBubble(draft, metadata);
  }

  if (
    preset.visualization === VisualizationTypes.FLOOR_PLAN_PLAYBACK &&
    preset.playback
  ) {
    const floorId = preset.playback.floorId ?? 1;
    draft.floorId = floorId;
    draft.playback = {
      floorId,
      playbackType: preset.playback.playbackType || 'energy',
      metric: preset.playback.metric || 'energy_savings',
      interval: preset.playback.interval || '15min',
      speed: 1,
    };
    draft.metric = draft.playback.metric;
    draft.interval = draft.playback.interval;
    draft.comparison = {
      ...draft.comparison,
      type: 'location',
      location: {
        type: 'floor',
        selectedIds: [floorId],
        scopeMode: 'custom',
        floor_ids: [floorId],
        area_ids: [],
        group_scope: '',
        scoped_group_ids: [],
      },
    };
  }

  return draft;
}

/**
 * Persist a catalog preset to a save payload via existing adapters.
 * @param {import('./presets').CatalogPreset} preset
 * @param {object|null} [metadata]
 */
export function materializeCatalogPreset(preset, metadata = null) {
  const draft = buildDraftFromCatalogPreset(preset, metadata);
  if (preset.visualization === VisualizationTypes.FLOOR_PLAN_PLAYBACK) {
    return persistPlaybackWidget(draft);
  }
  return persist(preset.visualization, draft, metadata);
}

/**
 * Build preview API body for a chart-family catalog preset.
 * @param {import('./presets').CatalogPreset} preset
 * @param {object|null} [metadata]
 * @param {object|null} [apiParams]
 */
export function previewCatalogPreset(preset, metadata = null, apiParams = null) {
  if (preset.visualization === VisualizationTypes.FLOOR_PLAN_PLAYBACK) {
    return materializeCatalogPreset(preset, metadata);
  }
  const draft = buildDraftFromCatalogPreset(preset, metadata);
  const state = applyDraftToBuilderState(
    {
      mode: 'create',
      step: 5,
      name: draft.name,
      category: draft.category,
      selectedMetrics: draft.selectedMetrics,
      calculations: draft.calculations,
      comparison: draft.comparison,
      visualization: draft.visualization,
      ranking: draft.ranking,
      bubble: draft.bubble,
      filterSources: draft.filterSources,
    },
    draft
  );
  return buildPreviewPayload(
    state,
    apiParams || { startDate: '2026-07-01', endDate: '2026-07-10' },
    metadata
  );
}

/**
 * Validate a catalog preset draft with the registry validator.
 * @param {import('./presets').CatalogPreset} preset
 * @param {object|null} [metadata]
 */
export function validateCatalogPreset(preset, metadata = null) {
  if (preset.visualization === VisualizationTypes.FLOOR_PLAN_PLAYBACK) {
    const payload = materializeCatalogPreset(preset, metadata);
    return {
      valid: Boolean(payload?.playback_config?.floor_id),
      errors: payload?.playback_config?.floor_id ? [] : ['Floor is required for playback'],
      warnings: [],
    };
  }
  const draft = buildDraftFromCatalogPreset(preset, metadata);
  return validate(preset.visualization, draft, metadata);
}

/**
 * Row for the final catalog matrix documentation / tests.
 * @param {import('./presets').CatalogPreset} preset
 */
export function catalogMatrixRow(preset) {
  const support = getRankingSupport(preset.visualization);
  const rankingCapable = catalogPresetSupportsRanking(preset);
  const rankingActive = Boolean(preset.ranking?.enabled && rankingCapable);
  const comparison =
    preset.comparison?.type === 'time'
      ? `time:${preset.comparison.timeRange || 'this-month'}`
      : `location:${preset.comparison?.locationType || 'floor'}`;

  return {
    id: preset.id,
    widget: preset.name,
    category: preset.category,
    visualization: preset.visualization,
    metrics: (preset.metrics || []).map((m) => m.key).join(', ') || (preset.playback?.metric || '—'),
    comparison,
    ranking: rankingActive
      ? `${preset.ranking.direction || 'desc'}${
          preset.ranking.limit != null ? ` top/limit ${preset.ranking.limit}` : ''
        }${support.rankingModes.includes('top_n_only') ? ' (top_n_only)' : ''}`
      : rankingCapable
        ? 'available (off)'
        : 'no',
    playback: preset.visualization === VisualizationTypes.FLOOR_PLAN_PLAYBACK ? 'yes' : 'no',
    export: preset.export === 'host' ? 'host onExport' : 'none',
    status: preset.status,
  };
}

/**
 * Full documentation matrix: existing viz blocks + new presets + not supported.
 */
export function buildFullCatalogMatrix() {
  return {
    existing: EXISTING_VISUALIZATION_BUILDING_BLOCKS.map(catalogMatrixRow),
    new: WIDGET_CATALOG_PRESETS.map(catalogMatrixRow),
    notSupported: NOT_SUPPORTED_WIDGETS.map((w) => ({
      id: w.id,
      widget: w.name,
      category: '—',
      visualization: '—',
      metrics: '—',
      comparison: '—',
      ranking: '—',
      playback: '—',
      export: '—',
      status: w.status,
      reason: w.reason,
      productRequirement: w.productRequirement || '',
    })),
  };
}

/**
 * Lifecycle smoke: create → preview → save → hydrate → edit → delete flag.
 * @param {import('./presets').CatalogPreset} preset
 * @param {object|null} [metadata]
 */
export function verifyCatalogPresetLifecycle(preset, metadata = null) {
  const draft = buildDraftFromCatalogPreset(preset, metadata);
  const saved = materializeCatalogPreset(preset, metadata);
  const validation = validateCatalogPreset(preset, metadata);

  let preview = null;
  if (preset.visualization !== VisualizationTypes.FLOOR_PLAN_PLAYBACK) {
    preview = previewCatalogPreset(preset, metadata);
  }

  const widget = {
    ...saved,
    id: `catalog-${preset.id}`,
    visualization: preset.visualization,
  };
  const reloaded = hydrate(widget, metadata);

  const edited = {
    ...reloaded,
    name: `${preset.name} (edited)`,
  };
  const reSaved =
    preset.visualization === VisualizationTypes.FLOOR_PLAN_PLAYBACK
      ? persistPlaybackWidget(edited)
      : persist(preset.visualization, edited, metadata);

  const deleted = { ...reSaved, enabled: false };

  return {
    draft,
    preview,
    saved,
    validation,
    reloaded,
    reSaved,
    deleted,
  };
}
