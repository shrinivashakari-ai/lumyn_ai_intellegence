/**
 * Client for the custom dashboard semantic layer (Phase 3 backend).
 */

import { ENABLE_CUSTOM_DASHBOARD } from './featureFlags';

const CUSTOM_DASHBOARD_BASE = '/custom-dashboard';
const QUERY_TIMEOUT_MS = 30000;

function assertCustomDashboardEnabled() {
  if (!ENABLE_CUSTOM_DASHBOARD) {
    throw new Error('Custom dashboard is temporarily disabled');
  }
}

function normalizeClient(client) {
  if (!client || typeof client.get !== 'function' || typeof client.post !== 'function') {
    throw new Error('Chart client unavailable');
  }
  return client;
}

/**
 * @param {import('axios').AxiosInstance} baseUrlClient
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function getDashboardMetadata(baseUrlClient, options = {}) {
  assertCustomDashboardEnabled();
  const client = normalizeClient(baseUrlClient);
  const response = await client.get(`${CUSTOM_DASHBOARD_BASE}/metadata`, {
    signal: options.signal,
    timeout: QUERY_TIMEOUT_MS,
  });
  return response.data;
}

/**
 * Execute a semantic dashboard query.
 *
 * @param {import('axios').AxiosInstance} baseUrlClient
 * @param {object} queryConfig
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function executeDashboardQuery(baseUrlClient, queryConfig, options = {}) {
  assertCustomDashboardEnabled();
  const client = normalizeClient(baseUrlClient);
  const payload = normalizeQueryPayload(queryConfig);
  const response = await client.post(`${CUSTOM_DASHBOARD_BASE}/query`, payload, {
    signal: options.signal,
    timeout: QUERY_TIMEOUT_MS,
  });
  return response.data;
}

/**
 * Execute multiple semantic dashboard queries in one request.
 *
 * @param {import('axios').AxiosInstance} baseUrlClient
 * @param {{ queries: Array<{ widget_id: string, query: object }> }} batchPayload
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function executeDashboardQueryBatch(baseUrlClient, batchPayload, options = {}) {
  assertCustomDashboardEnabled();
  const client = normalizeClient(baseUrlClient);
  const queries = (batchPayload?.queries || []).map((item) => ({
    widget_id: String(item.widget_id),
    query: normalizeQueryPayload(item.query),
  }));
  const response = await client.post(
    `${CUSTOM_DASHBOARD_BASE}/query/batch`,
    { queries },
    {
      signal: options.signal,
      timeout: QUERY_TIMEOUT_MS,
    }
  );
  return response.data;
}

/**
 * Fetch floor plan playback frames (Phase 7).
 *
 * @param {import('axios').AxiosInstance} baseUrlClient
 * @param {object} payload
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function executeFloorPlaybackFrames(baseUrlClient, payload, options = {}) {
  assertCustomDashboardEnabled();
  const client = normalizeClient(baseUrlClient);
  const response = await client.post(`${CUSTOM_DASHBOARD_BASE}/floor-playback/frames`, payload, {
    signal: options.signal,
    timeout: QUERY_TIMEOUT_MS,
  });
  return response.data;
}

/**
 * Whitelist approved Ranking contract fields for the wire payload.
 * Unknown keys are stripped. Returns undefined when ranking is absent
 * so callers omit the key (byte-compatible with pre-ranking payloads).
 *
 * @param {unknown} ranking
 * @returns {{ enabled?: boolean, direction?: string, limit?: number|null, metric_key?: string|null }|undefined}
 */
export function normalizeRankingPayload(ranking) {
  if (ranking == null || typeof ranking !== 'object' || Array.isArray(ranking)) {
    return undefined;
  }

  if (
    Object.prototype.hasOwnProperty.call(ranking, 'enabled') &&
    !Boolean(ranking.enabled)
  ) {
    return undefined;
  }

  const out = {};

  if (Object.prototype.hasOwnProperty.call(ranking, 'enabled')) {
    out.enabled = Boolean(ranking.enabled);
  }
  if (Object.prototype.hasOwnProperty.call(ranking, 'direction')) {
    if (ranking.direction != null && ranking.direction !== '') {
      out.direction = String(ranking.direction).trim().toLowerCase();
    }
  }
  if (Object.prototype.hasOwnProperty.call(ranking, 'limit')) {
    if (ranking.limit == null || ranking.limit === '') {
      out.limit = null;
    } else {
      const n = Number(ranking.limit);
      out.limit = Number.isFinite(n) ? n : null;
    }
  }
  if (Object.prototype.hasOwnProperty.call(ranking, 'metric_key')) {
    out.metric_key =
      ranking.metric_key == null || ranking.metric_key === ''
        ? null
        : String(ranking.metric_key);
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

export function normalizeQueryPayload(queryConfig) {
  if (!queryConfig || typeof queryConfig !== 'object') {
    throw new Error('query_config is required');
  }

  const metrics = (queryConfig.metrics || []).map((metric) => {
    if (typeof metric === 'string') {
      return { key: metric };
    }
    return {
      key: metric.key || metric.name,
      ...(metric.aggregation ? { aggregation: metric.aggregation } : {}),
    };
  });

  const ranking = normalizeRankingPayload(queryConfig.ranking);

  return {
    dataset: queryConfig.dataset,
    metrics,
    dimensions: Array.isArray(queryConfig.dimensions) ? queryConfig.dimensions : [],
    ...(queryConfig.filters ? { filters: queryConfig.filters } : {}),
    ...(queryConfig.granularity ? { granularity: queryConfig.granularity } : {}),
    ...(queryConfig.time_range ? { time_range: queryConfig.time_range } : {}),
    ...(queryConfig.period_comparison
      ? { period_comparison: queryConfig.period_comparison }
      : {}),
    ...(queryConfig.start_date && queryConfig.end_date
      ? { start_date: queryConfig.start_date, end_date: queryConfig.end_date }
      : {}),
    ...(ranking ? { ranking } : {}),
  };
}
