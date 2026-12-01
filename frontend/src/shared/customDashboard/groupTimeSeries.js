/**
 * Time Line/Bar charts with Special/User groups:
 * ≤4 groups → one series per group (multi-query, then merge)
 * >4 groups → one combined series
 *
 * Counts groups (scoped_group_ids, or all in scope when empty) — not expanded areas.
 */

import {
  collectAreaIdsFromGroupRecord,
  listGroupsForScope,
} from './groupScopeResolver';
import {
  MAX_SEPARATE_LOCATION_SERIES,
  locationSeriesModeForCount,
} from './locationSeriesSplit';
import {
  executeDashboardQuery,
  executeDashboardQueryBatch,
} from './customDashboardApi';
import { isCustomGraphGroupScope } from '../../variants/customized/utils/filterGroupIdsByAreaGroupScope';

export { MAX_SEPARATE_LOCATION_SERIES, locationSeriesModeForCount };

function stripNonWireFields(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  const {
    seriesBy: _s,
    locationSeriesMode: _m,
    groupSeriesCount: _c,
    query_config: _q,
    _groupSeriesMeta: _g,
    ...wire
  } = payload;
  return wire;
}

function getGroupId(group) {
  return group?.group_id ?? group?.area_group_id ?? group?.id ?? group?.groupId;
}

function getGroupName(group) {
  const name = String(group?.name ?? group?.group_name ?? '').trim();
  if (name) return name;
  const id = getGroupId(group);
  return id != null ? `Group ${id}` : 'Group';
}

function normalizeIdList(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const out = [];
  const seen = new Set();
  for (const x of raw) {
    const n = typeof x === 'number' && !Number.isNaN(x) ? x : parseInt(String(x), 10);
    if (!Number.isFinite(n) || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out;
}

/**
 * @param {{ group_scope?: string, scoped_group_ids?: number[] }} scopeInput
 * @param {object|null|undefined} areaGroups
 * @returns {{ groups: Array<{ id: number, name: string, area_ids: number[] }>, count: number }}
 */
export function resolveSelectedGroups(scopeInput = {}, areaGroups = null) {
  const groupScope = scopeInput?.group_scope;
  if (!isCustomGraphGroupScope(groupScope)) {
    return { groups: [], count: 0 };
  }

  const catalog = listGroupsForScope(areaGroups, groupScope);
  if (catalog.length === 0) {
    return { groups: [], count: 0 };
  }

  const picked = normalizeIdList(scopeInput?.scoped_group_ids);
  let selected = catalog;
  if (picked.length > 0) {
    const want = new Set(picked);
    // Preserve picker order when ids are explicit.
    selected = picked
      .map((id) =>
        catalog.find((g) => {
          const gid = getGroupId(g);
          const n = typeof gid === 'number' ? gid : parseInt(String(gid), 10);
          return Number.isFinite(n) && n === id;
        })
      )
      .filter(Boolean);
  }

  const groups = [];
  for (const g of selected) {
    const idRaw = getGroupId(g);
    const id = typeof idRaw === 'number' ? idRaw : parseInt(String(idRaw), 10);
    if (!Number.isFinite(id)) continue;
    groups.push({
      id,
      name: getGroupName(g),
      area_ids: collectAreaIdsFromGroupRecord(g),
    });
  }

  return { groups, count: groups.length };
}

export function isGroupLocationWidget(widgetOrScope) {
  const scope =
    widgetOrScope?.group_scope ??
    widgetOrScope?.comparison?.location?.group_scope ??
    '';
  return isCustomGraphGroupScope(scope);
}

/**
 * Whether this time-chart payload should use group-series (not area-count) logic.
 */
export function shouldUseGroupTimeSeries(payload, widget = null) {
  if (!payload || typeof payload !== 'object') return false;
  const dims = Array.isArray(payload.dimensions) ? payload.dimensions : [];
  if (!dims.includes('time')) return false;
  if (payload.seriesBy === 'group') return true;
  return isGroupLocationWidget(widget);
}

/**
 * Strip location dims for group time charts; mode from group count.
 * @returns {object} payload with locationSeriesMode + seriesBy + dimensions time-only
 */
export function applyGroupTimeSeriesSplit(payload, groupCount) {
  if (!payload || typeof payload !== 'object') return payload;
  const dims = Array.isArray(payload.dimensions) ? payload.dimensions : [];
  if (!dims.includes('time')) return payload;

  const mode = locationSeriesModeForCount(groupCount);
  const nextDimensions = ['time'];

  return {
    ...payload,
    dimensions: nextDimensions,
    seriesBy: 'group',
    locationSeriesMode: mode === 'none' ? undefined : mode,
  };
}

/**
 * Build batch query items for separate group series (time-only per group).
 * @returns {null | Array<{ widget_id: string, groupName: string, query: object }>}
 */
export function buildSeparateGroupQueryItems(basePayload, groups) {
  if (!basePayload || !Array.isArray(groups) || groups.length === 0) return null;
  const items = [];
  const rest = stripNonWireFields(basePayload);
  for (const g of groups) {
    if (!g.area_ids || g.area_ids.length === 0) continue;
    items.push({
      widget_id: `group:${g.id}`,
      groupName: g.name,
      query: {
        ...rest,
        dimensions: ['time'],
        filters: {
          ...(rest.filters && typeof rest.filters === 'object' ? rest.filters : {}),
          area: [...g.area_ids],
        },
      },
    });
  }
  return items.length > 0 ? items : null;
}

export function buildGroupComparisonQueryItems(basePayload, groups) {
  if (!basePayload || !Array.isArray(groups) || groups.length === 0) return null;
  const rest = stripNonWireFields(basePayload);
  const ranking = rest.ranking;
  const { ranking: _ranking, ...queryBase } = rest;
  const requestedAreas = normalizeIdList(rest.filters?.area);

  const items = [];
  for (const group of groups) {
    const groupAreas = normalizeIdList(group.area_ids);
    const areaIds = requestedAreas.length
      ? groupAreas.filter((id) => requestedAreas.includes(id))
      : groupAreas;
    if (areaIds.length === 0) continue;
    items.push({
      widget_id: `group:${group.id}`,
      groupName: group.name,
      ranking,
      query: {
        ...queryBase,
        dimensions: [],
        filters: {
          ...(rest.filters && typeof rest.filters === 'object' ? rest.filters : {}),
          area: areaIds,
        },
      },
    });
  }
  return items;
}

function applyGroupComparisonRanking(rows, ranking) {
  if (!ranking?.enabled || !ranking.metric_key) return rows;
  const direction = String(ranking.direction || 'desc').toLowerCase() === 'asc' ? 1 : -1;
  const ordered = [...rows].sort(
    (left, right) =>
      (Number(left[ranking.metric_key]) - Number(right[ranking.metric_key])) * direction
  );
  return ranking.limit == null ? ordered : ordered.slice(0, Number(ranking.limit));
}

function mergeGroupComparisonResults(groupResults, ranking) {
  const metricColumns = groupResults.find((item) => item.result)?.result.columns?.filter(
    (column) => column.type === 'metric'
  ) || [];
  const rows = [];
  for (const item of groupResults) {
    const resultRow = item.result?.rows?.[0];
    if (!resultRow) continue;
    rows.push({
      area: item.groupName,
      ...Object.fromEntries(metricColumns.map((column) => [column.key, resultRow[column.key]])),
    });
  }
  return {
    columns: [{ key: 'area', type: 'dimension' }, ...metricColumns],
    rows: applyGroupComparisonRanking(rows, ranking),
  };
}

/**
 * Merge per-group time-only results into long rows with synthetic `area` = groupName
 * so existing pivotTimeLocationSeries can produce multi-series Line/Bar charts.
 *
 * @param {Array<{ groupName: string, result: { columns?: any[], rows?: any[] } }>} groupResults
 * @returns {{ columns: any[], rows: any[], locationSeriesMode: 'separate', seriesBy: 'group' } | null}
 */
export function mergeGroupTimeSeriesResults(groupResults) {
  if (!Array.isArray(groupResults) || groupResults.length === 0) return null;

  let metricCols = null;
  const rows = [];
  const seriesOrder = [];

  for (const item of groupResults) {
    const name = String(item?.groupName || '').trim() || 'Group';
    const result = item?.result;
    if (!result || !Array.isArray(result.rows)) continue;
    if (!seriesOrder.includes(name)) seriesOrder.push(name);

    const cols = Array.isArray(result.columns) ? result.columns : [];
    if (!metricCols) {
      metricCols = cols.filter((c) => c.type === 'metric');
    }

    for (const row of result.rows) {
      if (!row || typeof row !== 'object') continue;
      rows.push({
        ...row,
        area: name,
      });
    }
  }

  if (!metricCols || metricCols.length === 0 || rows.length === 0) {
    return null;
  }

  return {
    columns: [
      { key: 'time', type: 'dimension' },
      { key: 'area', type: 'dimension' },
      ...metricCols,
    ],
    rows,
    locationSeriesMode: 'separate',
    seriesBy: 'group',
    seriesKeys: seriesOrder,
  };
}

/**
 * Prefer live catalog count; fall back to saved scoped ids / query stamps so
 * dashboard does not silently "combine" when Redux areaGroups is empty.
 */
function resolveEffectiveGroupCount(scope, resolvedCount, basePayload) {
  if (resolvedCount > 0) return resolvedCount;
  const scoped = normalizeIdList(scope?.scoped_group_ids);
  if (scoped.length > 0) return scoped.length;
  const stamped =
    Number(basePayload?.groupSeriesCount) ||
    Number(basePayload?.query_config?.groupSeriesCount) ||
    0;
  return Number.isFinite(stamped) && stamped > 0 ? stamped : 0;
}

/**
 * Execute a semantic query with group ≤4 separate / >4 combined behavior.
 *
 * @param {import('axios').AxiosInstance} client
 * @param {object} basePayload — from buildSavedWidgetQueryPayload / preview
 * @param {{ group_scope?: string, scoped_group_ids?: number[] }|null} scope
 * @param {object|null} areaGroups
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function executeGroupAwareDashboardQuery(
  client,
  basePayload,
  scope,
  areaGroups,
  options = {}
) {
  if (!isCustomGraphGroupScope(scope?.group_scope)) {
    return executeDashboardQuery(client, stripNonWireFields(basePayload), options);
  }

  const dims = Array.isArray(basePayload?.dimensions) ? basePayload.dimensions : [];
  if (!dims.includes('time') && basePayload?.seriesBy !== 'group') {
    if (!dims.includes('area') && !dims.includes('floor')) {
      return executeDashboardQuery(client, stripNonWireFields(basePayload), options);
    }
    const { groups, count } = resolveSelectedGroups(scope, areaGroups);
    if (count <= 0 || groups.length === 0) {
      throw new Error(
        'Area groups are not loaded; cannot compare Special/User groups. Refresh the page or open Area Groups, then try again.'
      );
    }
    const items = buildGroupComparisonQueryItems(basePayload, groups);
    if (!items || items.length === 0) {
      return {
        columns: [],
        rows: [],
        _groupSeriesMeta: {
          locationSeriesMode: 'separate',
          seriesBy: 'group',
          seriesKeys: [],
          groupCount: count,
        },
      };
    }

    let groupResults;
    if (items.length === 1) {
      const item = items[0];
      groupResults = [
        {
          groupName: item.groupName,
          result: await executeDashboardQuery(client, item.query, options),
        },
      ];
    } else {
      const batch = await executeDashboardQueryBatch(
        client,
        {
          queries: items.map((item) => ({
            widget_id: item.widget_id,
            query: item.query,
          })),
        },
        options
      );
      const byId = new Map(
        (batch?.results || []).map((result) => [String(result.widget_id), result])
      );
      groupResults = items.map((item) => {
        const entry = byId.get(item.widget_id);
        if (!entry || entry.error || !entry.result) {
          throw new Error(entry?.error || `Group comparison failed for ${item.groupName}`);
        }
        return { groupName: item.groupName, result: entry.result };
      });
    }

    const merged = mergeGroupComparisonResults(
      groupResults,
      items[0]?.ranking
    );
    return {
      ...merged,
      _groupSeriesMeta: {
        locationSeriesMode: 'separate',
        seriesBy: 'group',
        groupCount: count,
      },
    };
  }
  const { groups, count } = resolveSelectedGroups(scope || {}, areaGroups);
  const effectiveCount = resolveEffectiveGroupCount(scope, count, basePayload);
  const adjusted = applyGroupTimeSeriesSplit(
    basePayload,
    effectiveCount > 0 ? effectiveCount : count
  );
  const mode = adjusted.locationSeriesMode;
  const intendsSeparate =
    effectiveCount > 0 &&
    effectiveCount <= MAX_SEPARATE_LOCATION_SERIES &&
    (mode === 'separate' ||
      locationSeriesModeForCount(effectiveCount) === 'separate');

  // Preview had catalog + scoped ids; dashboard must not collapse to one line
  // when areaGroups failed to load (count === 0) or membership is missing.
  if (intendsSeparate && (count <= 0 || !groups.length)) {
    throw new Error(
      'Area groups are not loaded; cannot render separate Special/User group series. Refresh the page or open Area Groups, then try again.'
    );
  }

  if (
    mode !== 'separate' ||
    effectiveCount <= 0 ||
    effectiveCount > MAX_SEPARATE_LOCATION_SERIES
  ) {
    // Combined (or none): one time-only query over all expanded areas already on payload.
    const result = await executeDashboardQuery(
      client,
      stripNonWireFields(adjusted),
      options
    );
    return {
      ...result,
      _groupSeriesMeta: {
        locationSeriesMode: mode || 'combined',
        seriesBy: 'group',
        combinedSeriesLabel: 'Combined Groups',
        groupCount: effectiveCount || count,
      },
    };
  }

  const items = buildSeparateGroupQueryItems(adjusted, groups);
  if (!items || items.length === 0) {
    throw new Error(
      'Selected groups have no member areas; cannot build separate group series.'
    );
  }

  if (items.length === 1) {
    const only = items[0];
    const result = await executeDashboardQuery(client, only.query, options);
    const merged = mergeGroupTimeSeriesResults([
      { groupName: only.groupName, result },
    ]);
    if (merged) {
      return {
        columns: merged.columns,
        rows: merged.rows,
        _groupSeriesMeta: {
          locationSeriesMode: 'separate',
          seriesBy: 'group',
          seriesKeys: merged.seriesKeys,
          groupCount: count,
        },
      };
    }
    return result;
  }

  const batch = await executeDashboardQueryBatch(
    client,
    {
      queries: items.map((it) => ({
        widget_id: it.widget_id,
        query: it.query,
      })),
    },
    options
  );

  const byId = new Map(
    (batch?.results || []).map((r) => [String(r.widget_id), r])
  );
  const groupResults = [];
  for (const it of items) {
    const entry = byId.get(it.widget_id);
    if (!entry || entry.error || !entry.result) {
      throw new Error(
        entry?.error || `Group series query failed for ${it.groupName}`
      );
    }
    groupResults.push({ groupName: it.groupName, result: entry.result });
  }

  const merged = mergeGroupTimeSeriesResults(groupResults);
  if (!merged) {
    throw new Error('Failed to merge group time series');
  }

  return {
    columns: merged.columns,
    rows: merged.rows,
    _groupSeriesMeta: {
      locationSeriesMode: 'separate',
      seriesBy: 'group',
      seriesKeys: merged.seriesKeys,
      groupCount: count,
    },
  };
}

/**
 * Chart config extras from group series meta / query_config.
 */
export function groupSeriesChartExtras(queryConfig, meta = null) {
  const mode =
    meta?.locationSeriesMode || queryConfig?.locationSeriesMode || undefined;
  const seriesBy = meta?.seriesBy || queryConfig?.seriesBy || undefined;
  if (seriesBy !== 'group' && !meta?.seriesBy) {
    return {};
  }
  const extras = {
    seriesBy: 'group',
    ...(mode ? { locationSeriesMode: mode } : {}),
  };
  if (mode === 'combined') {
    extras.combinedSeriesLabel =
      meta?.combinedSeriesLabel || 'Combined Groups';
  }
  if (Array.isArray(meta?.seriesKeys) && meta.seriesKeys.length > 0) {
    extras.series = meta.seriesKeys;
  }
  return extras;
}
