/**
 * Ranking validation & draft sanitization (Phase 5).
 * Determines whether ranking is allowed and keeps draft / query_config consistent.
 */

import {
  getRankingSupport,
  isRankingSectionVisible,
} from '../rankingCapabilities';

/**
 * Ranking is allowed only when the visualization supports it AND comparison is location-based.
 * @param {object} draft
 */
export function isRankingAllowed(draft) {
  return isRankingSectionVisible(draft);
}

/**
 * Normalize limit to null | positive integer, or mark invalid.
 * @returns {{ ok: boolean, limit: number|null }}
 */
export function normalizeRankingLimit(value) {
  if (value == null || value === '') {
    return { ok: true, limit: null };
  }
  if (typeof value === 'boolean') {
    return { ok: false, limit: null };
  }
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1) {
    return { ok: false, limit: null };
  }
  return { ok: true, limit: n };
}

/**
 * Collect ranking validation errors (does not mutate draft).
 * @param {object} draft
 * @returns {string[]}
 */
export function collectRankingErrors(draft) {
  const ranking = draft?.ranking;
  if (ranking == null || typeof ranking !== 'object') {
    return [];
  }
  if (!ranking.enabled) {
    return [];
  }

  const errors = [];

  if (!isRankingAllowed(draft)) {
    errors.push(
      'Ranking is only available for location-based charts that support ranking'
    );
    return errors;
  }

  const support = getRankingSupport(draft?.visualization);
  const direction = String(ranking.direction || 'desc').toLowerCase();
  if (direction !== 'asc' && direction !== 'desc') {
    errors.push("Ranking direction must be 'asc' or 'desc'");
  } else if (support.rankingModes.includes('top_n_only') && direction === 'asc') {
    errors.push('Pie ranking supports Top-N only (Highest First)');
  } else if (
    support.rankingModes.includes('highest_and_lowest') &&
    direction === 'asc'
  ) {
    errors.push('Highest & Lowest KPI uses both extremes (direction is fixed)');
  }

  if (
    support.rankingModes.includes('highest_and_lowest') &&
    ranking.limit != null &&
    ranking.limit !== ''
  ) {
    errors.push('Highest & Lowest KPI cannot use a ranking limit — leave empty (All)');
  }

  const keys = draft?.selectedMetrics || [];
  const metricKey = ranking.metric_key;
  if (!metricKey || !keys.includes(metricKey)) {
    errors.push('Ranking metric must be one of the selected metrics');
  }

  if (ranking.limit != null && ranking.limit !== '') {
    const { ok } = normalizeRankingLimit(ranking.limit);
    if (!ok) {
      errors.push('Ranking limit must be a positive integer or empty (All)');
    }
  }

  return errors;
}

/**
 * Strip / repair ranking so draft never holds an invalid configuration.
 * Returns a new draft object when changes are needed; otherwise the same reference.
 *
 * @param {object} draft
 * @returns {object}
 */
export function sanitizeRankingDraft(draft) {
  if (!draft || typeof draft !== 'object') {
    return draft;
  }

  if (draft.ranking == null || typeof draft.ranking !== 'object') {
    return draft;
  }

  if (!draft.ranking.enabled || !isRankingAllowed(draft)) {
    if (!Object.prototype.hasOwnProperty.call(draft, 'ranking')) {
      return draft;
    }
    const { ranking: _omit, ...rest } = draft;
    return rest;
  }

  const support = getRankingSupport(draft.visualization);
  const keys = draft.selectedMetrics || [];
  let direction = String(draft.ranking.direction || 'desc').toLowerCase();
  if (direction !== 'asc' && direction !== 'desc') {
    direction = 'desc';
  }
  if (support.rankingModes.includes('top_n_only') && direction === 'asc') {
    direction = 'desc';
  }
  if (support.rankingModes.includes('highest_and_lowest')) {
    direction = 'desc';
  }

  let metricKey = draft.ranking.metric_key || null;
  if (!metricKey || !keys.includes(metricKey)) {
    metricKey = keys[0] || null;
  }

  const limitNorm = normalizeRankingLimit(draft.ranking.limit);
  let limit = limitNorm.ok ? limitNorm.limit : null;
  // Extremes need the full location set — never LIMIT.
  if (support.rankingModes.includes('highest_and_lowest')) {
    limit = null;
  }

  if (!metricKey) {
    const { ranking: _omit, ...rest } = draft;
    return rest;
  }

  const nextRanking = {
    enabled: true,
    direction,
    limit,
    metric_key: metricKey,
  };

  const prev = draft.ranking;
  if (
    prev.enabled === nextRanking.enabled &&
    prev.direction === nextRanking.direction &&
    prev.limit === nextRanking.limit &&
    prev.metric_key === nextRanking.metric_key
  ) {
    return draft;
  }

  return { ...draft, ranking: nextRanking };
}

/**
 * Ranking object safe for query_config / preview wire, or undefined to omit.
 * @param {object} draftOrState
 * @returns {object|undefined}
 */
export function rankingForQueryConfig(draftOrState) {
  const cleaned = sanitizeRankingDraft(draftOrState);
  const ranking = cleaned?.ranking;
  if (!ranking?.enabled || !isRankingAllowed(cleaned)) {
    return undefined;
  }
  const limitNorm = normalizeRankingLimit(ranking.limit);
  if (!limitNorm.ok) {
    return undefined;
  }
  const keys = cleaned.selectedMetrics || [];
  if (!ranking.metric_key || !keys.includes(ranking.metric_key)) {
    return undefined;
  }
  const support = getRankingSupport(cleaned.visualization);
  let direction = String(ranking.direction || 'desc').toLowerCase();
  if (support.rankingModes.includes('top_n_only')) {
    direction = 'desc';
  }
  if (support.rankingModes.includes('highest_and_lowest')) {
    direction = 'desc';
  }
  if (direction !== 'asc' && direction !== 'desc') {
    direction = 'desc';
  }
  let limit = limitNorm.limit;
  if (support.rankingModes.includes('highest_and_lowest')) {
    limit = null;
  }
  return {
    enabled: true,
    direction,
    limit,
    metric_key: ranking.metric_key,
  };
}
