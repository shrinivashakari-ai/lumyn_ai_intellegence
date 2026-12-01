/**
 * Visualization Registry — public entry.
 * Side effect: importing this module registers all definitions.
 */

import './definitions';

export {
  VisualizationFamilies,
  VisualizationTypes,
  CHART_VISUALIZATION_IDS,
  ALL_VISUALIZATION_IDS,
  FilterSource,
  REGISTRY_DEFINITION_VERSION,
} from './constants';

export {
  register,
  get,
  list,
  listForPicker,
  has,
  getBuilderSchema,
  getDefaultValues,
  getVisibleFields,
  getRequiredFields,
  validate,
  hydrate,
  persist,
  resolvePreview,
  resolveRuntime,
  resolveVisualizationId,
  markRegistryBootstrapped,
  __resetRegistryForTests,
} from './registry';

export {
  createVisualizationDefinition,
  okValidation,
  failValidation,
} from './createDefinition';

export {
  INVENTORY_SCHEMA_VERSION,
  serializeAutomationInventory,
  isAutomationEligibleDefinition,
} from './automationInventory';

export { bootstrapVisualizationRegistry, __resetDefinitionsBootstrapForTests } from './definitions';

export { BuilderFieldIds } from './builder/fields/fieldIds';
export { FIELD_DEFINITIONS, resolveFieldDefinition, expandSchemaFields } from './builder/fields/fieldDefinitions';
export {
  getSchemaFields,
  resolveVisibleFields,
  resolveRequiredFields,
  resolveSchemaDefaults,
} from './builder/builderSchema';
export {
  builderStateToDraft,
  applyDraftToBuilderState,
  createEmptyDraft,
} from './builder/draftModel';
export { builderMetadata } from './builder/metadata';
export {
  computeChartRecommendation,
  getChartDisabledReason,
  collectVisualizationConstraintErrors,
  collectComparisonErrors,
} from './validators/chartRules';
export {
  collectRankingErrors,
  sanitizeRankingDraft,
  rankingForQueryConfig,
  isRankingAllowed,
  normalizeRankingLimit,
} from './validators/rankingRules';
export {
  defaultFilterSources,
  resolveFilterSources,
  getFilterSourceSupport,
  buildPersistableFilterSources,
  isDashboardTime,
  isDashboardArea,
  isCustomTime,
  isCustomArea,
} from './filterSources';
export {
  getRankingSupport,
  isRankingSectionVisible,
  isRankingDetailVisible,
  isLocationComparison,
} from './rankingCapabilities';
export {
  buildV2PreviewPayload,
  buildFilterAwareWidgetQueryPayload,
  applyFilterSourcesToSavePayload,
  resolveEffectiveApiParams,
} from './filterSourceMerge';

export { createFloorRuntime, floorRuntimeAdapter, floorPreviewAdapter } from './runtime/createFloorRuntime';

export {
  buildBubbleChartConfig,
  buildBubbleScatterRows,
  hydrateBubbleFromWidget,
  syncDraftFromBubble,
  resolveBubbleKeys,
  bubbleMetricsFromDraft,
} from './bubble/bubbleModel';
export { collectBubbleValidation } from './validators/bubbleRules';
export {
  collectPlaybackValidation,
  syncDraftFromPlayback,
} from './validators/playbackRules';

export {
  listWidgetCatalogPresets,
  getWidgetCatalogPreset,
  buildDraftFromCatalogPreset,
  materializeCatalogPreset,
  previewCatalogPreset,
  validateCatalogPreset,
  buildFullCatalogMatrix,
  catalogMatrixRow,
  verifyCatalogPresetLifecycle,
  WIDGET_CATALOG_PRESETS,
  EXISTING_VISUALIZATION_BUILDING_BLOCKS,
  NOT_SUPPORTED_WIDGETS,
  catalogPresetSupportsRanking,
  catalogPresetRankingModes,
} from '../widgetCatalog';
