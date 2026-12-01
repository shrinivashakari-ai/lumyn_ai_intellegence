/**
 * Builder schema helpers — visibility, required, defaults (Phase 2).
 */

import { expandSchemaFields } from './fields/fieldDefinitions';

/**
 * @param {import('../types').BuilderSchema|object} schema
 * @returns {object[]}
 */
export function getSchemaFields(schema) {
  return expandSchemaFields(schema?.fields || []);
}

/**
 * @param {import('../types').BuilderSchema|object} schema
 * @param {object} draft
 * @param {object|null} [metadata]
 * @returns {object[]}
 */
export function resolveVisibleFields(schema, draft, metadata = null) {
  const fields = getSchemaFields(schema);
  const resolveFields = schema?.resolveFields;
  if (typeof resolveFields === 'function') {
    return expandSchemaFields(resolveFields(draft, metadata) || []);
  }
  return fields.filter((field) => {
    if (typeof field.visibleWhen === 'function') {
      return Boolean(field.visibleWhen(draft, metadata));
    }
    if (field.hidden) return false;
    return true;
  });
}

/**
 * @param {import('../types').BuilderSchema|object} schema
 * @param {object} draft
 * @param {object|null} [metadata]
 * @returns {object[]}
 */
export function resolveRequiredFields(schema, draft, metadata = null) {
  return resolveVisibleFields(schema, draft, metadata).filter((f) => f.required);
}

/**
 * @param {import('../types').BuilderSchema|object} schema
 * @param {object} [overrides]
 */
export function resolveSchemaDefaults(schema, overrides = {}) {
  return {
    ...(schema?.defaults || {}),
    ...overrides,
  };
}
