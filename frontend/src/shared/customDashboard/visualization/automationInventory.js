/**
 * Official Visualization Registry → automation inventory serializer (ADR-002).
 * Returns a plain JSON-serializable DTO. Does not expose React components,
 * validators, or adapter functions.
 */

import { REGISTRY_DEFINITION_VERSION } from './constants';
import { list } from './registry';
import { getSchemaFields } from './builder/builderSchema';

/** Automation inventory contract version (bump when DTO shape breaks consumers). */
export const INVENTORY_SCHEMA_VERSION = 1;

/**
 * @param {object|null|undefined} value
 * @returns {object|null}
 */
function toPlainJson(value) {
  if (value == null) return null;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return null;
  }
}

/**
 * Map semantic datasets to builder widget categories (energy | space).
 * @param {string[]} datasets
 * @returns {string[]}
 */
function widgetCategoriesFromDatasets(datasets) {
  const out = [];
  const set = new Set((datasets || []).map(String));
  if (set.has('energy_usage')) out.push('energy');
  if (set.has('space_utilization') || set.has('occupancy_trend')) out.push('space');
  return out;
}

/**
 * @param {import('./types').VisualizationDefinition} def
 * @returns {boolean}
 */
export function isAutomationEligibleDefinition(def) {
  if (!def || typeof def !== 'object') return false;
  if (def.capabilities?.placeholder) return false;
  if (def.compatibility?.preview === false) return false;
  if (def.compatibility?.runtime === false) return false;
  if (def.compatibility?.persistence === false) return false;
  if (def.preview && def.preview.ready === false) return false;
  if (def.runtime && def.runtime.ready === false) return false;
  return true;
}

/**
 * @param {import('./types').VisualizationDefinition} def
 * @returns {object}
 */
export function serializeDefinitionForAutomation(def) {
  const fields = getSchemaFields(def.builder?.schema || { fields: [] });
  const schemaFields = fields.map((f) => ({
    fieldId: String(f.id || f.fieldId || ''),
    label: f.label ? String(f.label) : undefined,
    component: f.component ? String(f.component) : undefined,
    required: Boolean(f.required),
  })).filter((f) => f.fieldId);

  const requiredFields = schemaFields
    .filter((f) => f.required)
    .map((f) => ({ fieldId: f.fieldId, component: f.component }));

  const datasets = Array.isArray(def.supportedDatasets)
    ? def.supportedDatasets.map(String)
    : [];
  const family = String(def.family || '');
  const capabilities = toPlainJson(def.capabilities) || {};
  const filterSources = toPlainJson(def.compatibility?.filterSources) || {
    time: Boolean(capabilities.supportsTimeFilterSource),
    area: Boolean(capabilities.supportsAreaFilterSource),
  };

  return {
    graphId: String(def.id),
    label: String(def.label || def.id),
    description: String(def.description || ''),
    /** Structural registry category: chart | floor */
    category: family,
    family,
    widgetCategories: widgetCategoriesFromDatasets(datasets),
    supportedDatasets: datasets,
    capabilities,
    filterSources,
    requiredFields,
    schemaFields,
    schemaFieldIds: schemaFields.map((f) => f.fieldId),
    schemaDefaults: toPlainJson(def.builder?.schema?.defaults) || {},
    backend: String(def.backend || ''),
    rendererKey: def.preview?.rendererKey || def.runtime?.rendererKey || null,
    loaderKey: def.preview?.loaderKey || def.runtime?.loaderKey || null,
    previewReady: Boolean(def.preview?.ready),
    runtimeReady: Boolean(def.runtime?.ready),
  };
}

/**
 * Build the full automation inventory DTO from the live registry.
 * @param {{ includePlaceholders?: boolean, now?: Date }} [options]
 * @returns {object}
 */
export function serializeAutomationInventory(options = {}) {
  const includePlaceholders = Boolean(options.includePlaceholders);
  const now = options.now instanceof Date ? options.now : new Date();
  const all = list();
  const graphs = (includePlaceholders ? all : all.filter(isAutomationEligibleDefinition))
    .map(serializeDefinitionForAutomation)
    .sort((a, b) => a.graphId.localeCompare(b.graphId));

  return {
    schemaVersion: INVENTORY_SCHEMA_VERSION,
    registryVersion: REGISTRY_DEFINITION_VERSION,
    generatedAt: now.toISOString(),
    graphs,
  };
}
