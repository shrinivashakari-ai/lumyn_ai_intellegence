/**
 * Ranking capability helpers for Builder visibility (Phase 4).
 * Driven by VisualizationDefinition.capabilities — never hardcode viz ids in FieldRenderer.
 */

import { get } from './registry';

/**
 * @param {object|null} definition
 * @returns {{ supportsRanking: boolean, rankingModes: string[] }}
 */
export function getRankingSupportFromDefinition(definition) {
  if (!definition) {
    return { supportsRanking: false, rankingModes: [] };
  }
  const modes = definition.capabilities?.rankingModes;
  return {
    supportsRanking: Boolean(definition.capabilities?.supportsRanking),
    rankingModes: Array.isArray(modes) ? [...modes] : [],
  };
}

/**
 * Lazy registry lookup (avoids circular imports at module load).
 * @param {string} visualizationId
 */
export function getRankingSupport(visualizationId) {
  try {
    return getRankingSupportFromDefinition(get(visualizationId));
  } catch {
    return { supportsRanking: false, rankingModes: [] };
  }
}

export function isLocationComparison(draft) {
  return draft?.comparison?.type === 'location';
}

/**
 * Ranking Enabled (and section) visible when viz supports ranking AND compare-by is location.
 */
export function isRankingSectionVisible(draft) {
  const { supportsRanking } = getRankingSupport(draft?.visualization);
  return supportsRanking && isLocationComparison(draft);
}

/**
 * Direction / Limit / Metric visible when section is visible and ranking is enabled.
 */
export function isRankingDetailVisible(draft) {
  return isRankingSectionVisible(draft) && Boolean(draft?.ranking?.enabled);
}
