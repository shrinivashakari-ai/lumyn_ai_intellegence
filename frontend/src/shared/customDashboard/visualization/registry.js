/**
 * Visualization Registry for supported custom chart types.
 */

import { logBuilderRollout } from '../builderRolloutLog';
import {
  resolveVisibleFields,
  resolveRequiredFields,
} from './builder/builderSchema';

/** @type {Map<string, import('./types').VisualizationDefinition>} */
const definitions = new Map();

let bootstrapComplete = false;

/**
 * @param {import('./types').VisualizationDefinition} definition
 */
export function register(definition) {
  if (!definition || typeof definition !== 'object') {
    throw new Error('VisualizationDefinition is required');
  }
  if (!definition.id || typeof definition.id !== 'string') {
    throw new Error('VisualizationDefinition.id is required');
  }
  if (!definition.family) {
    throw new Error(`VisualizationDefinition.family is required for '${definition.id}'`);
  }
  if (typeof definition.validator !== 'function') {
    throw new Error(`VisualizationDefinition.validator is required for '${definition.id}'`);
  }
  if (!definition.persistence || typeof definition.persistence.toPersist !== 'function') {
    throw new Error(`VisualizationDefinition.persistence.toPersist is required for '${definition.id}'`);
  }
  if (!definition.persistence || typeof definition.persistence.fromPersist !== 'function') {
    throw new Error(`VisualizationDefinition.persistence.fromPersist is required for '${definition.id}'`);
  }

  definitions.set(definition.id, Object.freeze({ ...definition }));
  return definitions.get(definition.id);
}

/**
 * @param {string} id
 * @returns {import('./types').VisualizationDefinition}
 */
export function get(id) {
  ensureBootstrapped();
  const key = String(id || '').toLowerCase();
  const def = definitions.get(key);
  if (!def) {
    logBuilderRollout('registry_lookup_failed', { visualization: id });
    throw new Error(`Unknown visualization '${id}'`);
  }
  return def;
}

/**
 * @param {{ family?: string } | null} [options]
 * @returns {import('./types').VisualizationDefinition[]}
 */
export function list(options = null) {
  ensureBootstrapped();
  const family = options?.family;
  const all = [...definitions.values()];
  if (!family) return all;
  return all.filter((d) => d.family === family);
}

/**
 * Picker groups for Visualization Builder V2 (registry-driven — do not hardcode lists in UI).
 * @returns {Array<{ groupId: string, label: string, items: object[] }>}
 */
export function listForPicker() {
  ensureBootstrapped();

  const toCard = (def) => {
    const comingSoon = Boolean(def.capabilities?.placeholder);
    return {
      id: def.id,
      label: def.label,
      description: def.description || '',
      icon: def.icon || def.id,
      family: def.family,
      available: !comingSoon,
      comingSoon,
    };
  };

  return [
    {
      groupId: 'charts',
      label: 'Charts',
      items: list({ family: 'chart' }).map(toCard),
    },
    {
      groupId: 'floor_plan',
      label: 'Floor Plan',
      items: list({ family: 'floor' }).map(toCard),
    },
  ];
}

/**
 * @param {string} id
 * @returns {import('./types').BuilderSchema}
 */
export function getBuilderSchema(id) {
  return get(id).builder.schema;
}

/**
 * @param {string} id
 * @param {object} [overrides]
 * @returns {object}
 */
export function getDefaultValues(id, overrides = {}) {
  const schema = getBuilderSchema(id);
  return {
    visualization: String(id || '').toLowerCase(),
    ...(schema?.defaults || {}),
    ...overrides,
  };
}

/**
 * @param {string} id
 * @param {object} draft
 * @param {object|null} [metadata]
 * @returns {object[]}
 */
export function getVisibleFields(id, draft, metadata = null) {
  return resolveVisibleFields(getBuilderSchema(id), draft, metadata);
}

/**
 * @param {string} id
 * @param {object} draft
 * @param {object|null} [metadata]
 * @returns {object[]}
 */
export function getRequiredFields(id, draft, metadata = null) {
  return resolveRequiredFields(getBuilderSchema(id), draft, metadata);
}

/**
 * @param {string} id
 * @param {object} draft
 * @param {object|null} [metadata]
 * @returns {import('./types').ValidationResult}
 */
export function validate(id, draft, metadata = null) {
  const def = get(id);
  const result = def.validator(draft, metadata);
  return {
    valid: Boolean(result?.valid),
    errors: Array.isArray(result?.errors) ? result.errors : [],
    warnings: Array.isArray(result?.warnings) ? result.warnings : [],
  };
}

/**
 * @param {object} widget
 * @param {object|null} [metadata]
 * @returns {object}
 */
export function hydrate(widget, metadata = null) {
  ensureBootstrapped();
  const id = resolveVisualizationId(widget);
  if (!id) {
    throw new Error('Cannot hydrate: widget has no visualization id');
  }
  return get(id).persistence.fromPersist(widget, metadata);
}

/**
 * @param {string} id
 * @param {object} draft
 * @param {object|null} [metadata]
 * @returns {object}
 */
export function persist(id, draft, metadata = null) {
  return get(id).persistence.toPersist(draft, metadata);
}

/**
 * @param {string} id
 * @returns {import('./types').PreviewAdapter}
 */
export function resolvePreview(id) {
  return get(id).preview;
}

/**
 * @param {string} id
 * @returns {import('./types').RuntimeAdapter}
 */
export function resolveRuntime(id) {
  return get(id).runtime;
}

/**
 * @param {object} widget
 * @returns {string|null}
 */
export function resolveVisualizationId(widget) {
  if (!widget || typeof widget !== 'object') return null;
  if (widget.playback_config || widget.type === 'floor_plan_playback') {
    return 'floor_plan_playback';
  }
  const raw =
    widget.visualization ||
    widget.graph_type ||
    widget.chart_config?.visualization ||
    null;
  return raw ? String(raw).toLowerCase() : null;
}

/**
 * @param {string} id
 * @returns {boolean}
 */
export function has(id) {
  ensureBootstrapped();
  return definitions.has(String(id || '').toLowerCase());
}

/** Test helper — clears registry (does not undo module-level bootstrap flag permanently). */
export function __resetRegistryForTests() {
  definitions.clear();
  bootstrapComplete = false;
}

/** Test helper */
export function __markBootstrappedForTests() {
  bootstrapComplete = true;
}

function ensureBootstrapped() {
  if (bootstrapComplete) return;
  // Prefer importing from `visualization/index` or `visualization/definitions`
  // so side-effect registration runs. Direct `registry` imports in tests may
  // call bootstrapVisualizationRegistry() / register() themselves.
  try {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    require('./definitions');
  } catch (err) {
    // Definitions may already be loading; callers must register manually in tests.
  }
}

/**
 * Called by definitions/index after all register() calls.
 */
export function markRegistryBootstrapped() {
  bootstrapComplete = true;
}
