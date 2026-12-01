/**
 * Curated landing defaults — empty while named widgets are user-created only.
 */

export const CURATED_ENERGY_SYSTEM_KEYS = Object.freeze([]);

export const CURATED_SPACE_SYSTEM_KEYS = Object.freeze([]);

export const CURATED_SYSTEM_KEYS = new Set([
  ...CURATED_ENERGY_SYSTEM_KEYS,
  ...CURATED_SPACE_SYSTEM_KEYS,
]);

/** Bump when curated set changes so browsers re-apply visibility once. */
export const PHASE9_CURATED_DEFAULTS_FLAG = 'matrix_builder_user_created_v1';
