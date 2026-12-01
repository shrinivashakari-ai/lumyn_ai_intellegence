/**
 * Helpers to build VisualizationDefinition objects with safe Phase-1 placeholders.
 */

import { REGISTRY_DEFINITION_VERSION, VisualizationFamilies } from './constants';

/**
 * @returns {import('./types').ValidationResult}
 */
export function okValidation(warnings = []) {
  return { valid: true, errors: [], warnings: [...warnings] };
}

/**
 * @param {string[]} errors
 * @param {string[]} [warnings]
 * @returns {import('./types').ValidationResult}
 */
export function failValidation(errors, warnings = []) {
  return { valid: false, errors: [...errors], warnings: [...warnings] };
}

/**
 * Placeholder persist: charts will map to query_config in later phases.
 * @returns {import('./types').PersistenceAdapter}
 */
export function createPlaceholderPersistence(id) {
  return {
    toPersist(draft) {
      return {
        visualization: id,
        _registryPhase: 1,
        _placeholder: true,
        draftSnapshot: draft && typeof draft === 'object' ? { ...draft } : {},
      };
    },
    fromPersist(widget) {
      return {
        visualization: id,
        _hydratedFrom: widget?.visualization || id,
        _placeholder: true,
      };
    },
  };
}

/**
 * @param {Partial<import('./types').VisualizationDefinition> & {
 *   id: string,
 *   family: import('./types').VisualizationFamily,
 *   label: string,
 * }} partial
 * @returns {import('./types').VisualizationDefinition}
 */
export function createVisualizationDefinition(partial) {
  const id = partial.id;
  const family = partial.family;
  const isPlaceholder = Boolean(partial.capabilities?.placeholder);

  const defaultCapabilities = {
    multiMetric: false,
    supportsTimeFilterSource: family === VisualizationFamilies.CHART,
    supportsAreaFilterSource: family === VisualizationFamilies.CHART,
    supportsRanking: false,
    requiresFloor: family === VisualizationFamilies.FLOOR,
    playback: family === VisualizationFamilies.FLOOR,
    placeholder: false,
    ...partial.capabilities,
  };

  const defaultCompatibility = {
    datasets: partial.supportedDatasets || [],
    dimensions: [],
    filterSources: {
      time: defaultCapabilities.supportsTimeFilterSource,
      area: defaultCapabilities.supportsAreaFilterSource,
    },
    preview: !isPlaceholder && !defaultCapabilities.placeholder,
    runtime: !isPlaceholder && !defaultCapabilities.placeholder,
    persistence: true,
    ...partial.compatibility,
  };

  const builderSchema = partial.builder?.schema || {
    fields: [],
    defaults: {},
  };

  return {
    id,
    family,
    label: partial.label,
    description: partial.description || '',
    icon: partial.icon || id,
    supportedDatasets: partial.supportedDatasets || [],
    version: partial.version ?? REGISTRY_DEFINITION_VERSION,
    capabilities: defaultCapabilities,
    compatibility: defaultCompatibility,
    builder: {
      schema: builderSchema,
      createDefaults:
        partial.builder?.createDefaults ||
        (() => ({ visualization: id, ...(builderSchema.defaults || {}) })),
    },
    validator: partial.validator || (() => okValidation()),
    preview: {
      ready: false,
      loaderKey: null,
      rendererKey: null,
      ...partial.preview,
    },
    persistence: partial.persistence || createPlaceholderPersistence(id),
    runtime: {
      ready: false,
      loaderKey: null,
      rendererKey: null,
      ...partial.runtime,
    },
    backend: partial.backend || (family === VisualizationFamilies.CHART ? 'semantic_query' : 'floor_playback_frames'),
  };
}
