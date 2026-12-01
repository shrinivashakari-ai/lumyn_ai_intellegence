/**
 * Expand custom-graph group_scope + scoped_group_ids into area_ids
 * for semantic (query_config) widgets.
 *
 * Reuses the same membership shape as Manage Area Groups / Redux:
 *   floors[].area_ids  (preferred)
 *   areas[]            (fallback)
 *
 * Does not call APIs. Callers pass areaGroups from existing Redux/list state.
 * Frontend expansion only narrows the request; backend query_permissions still
 * intersects with allowed_area_ids.
 */

import {
  CUSTOM_GRAPH_GROUP_SCOPES,
  isCustomGraphGroupScope,
} from '../../variants/customized/utils/filterGroupIdsByAreaGroupScope';

/**
 * Collect numeric area IDs from one area-group record.
 * @param {object|null|undefined} group
 * @returns {number[]}
 */
export function collectAreaIdsFromGroupRecord(group) {
  if (!group || typeof group !== 'object') return [];

  const fromFloors = Array.isArray(group.floors)
    ? group.floors.flatMap((f) => (Array.isArray(f?.area_ids) ? f.area_ids : []))
    : [];
  if (fromFloors.length > 0) {
    return normalizeIdList(fromFloors);
  }

  if (Array.isArray(group.areas) && group.areas.length > 0) {
    const out = [];
    const seen = new Set();
    for (const a of group.areas) {
      if (a == null) continue;
      const raw =
        typeof a === 'number'
          ? a
          : typeof a === 'object'
            ? a.area_id ?? a.areaId ?? a.id
            : null;
      if (raw == null) continue;
      const n = typeof raw === 'number' && !Number.isNaN(raw) ? raw : parseInt(String(raw), 10);
      if (!Number.isFinite(n) || seen.has(n)) continue;
      seen.add(n);
      out.push(n);
    }
    return out;
  }

  if (Array.isArray(group.area_ids) && group.area_ids.length > 0) {
    return normalizeIdList(group.area_ids);
  }

  return [];
}

/**
 * @param {object|null|undefined} areaGroups
 * @param {string} groupScope
 * @returns {object[]}
 */
export function listGroupsForScope(areaGroups, groupScope) {
  if (!isCustomGraphGroupScope(groupScope)) return [];
  if (groupScope === CUSTOM_GRAPH_GROUP_SCOPES.SPECIAL_ONLY) {
    return [...(areaGroups?.special_area_groups || [])];
  }
  if (groupScope === CUSTOM_GRAPH_GROUP_SCOPES.USER_ONLY) {
    return [...(areaGroups?.user_area_groups || [])];
  }
  return [
    ...(areaGroups?.special_area_groups || []),
    ...(areaGroups?.user_area_groups || []),
  ];
}

function getGroupId(group) {
  return group?.group_id ?? group?.area_group_id ?? group?.id ?? group?.groupId;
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
 * Resolve group_scope + scoped_group_ids → unique area_ids.
 *
 * @param {{ group_scope?: string, scoped_group_ids?: number[] }} scopeInput
 * @param {object|null|undefined} areaGroups — { special_area_groups, user_area_groups }
 * @returns {{ area_ids: number[] }}
 */
export function resolveGroupScopeToAreaIds(scopeInput = {}, areaGroups = null) {
  const groupScope = scopeInput?.group_scope;
  if (!isCustomGraphGroupScope(groupScope)) {
    return { area_ids: [] };
  }

  const catalog = listGroupsForScope(areaGroups, groupScope);
  if (catalog.length === 0) {
    return { area_ids: [] };
  }

  const picked = normalizeIdList(scopeInput?.scoped_group_ids);
  let groupsToExpand = catalog;

  if (picked.length > 0) {
    const want = new Set(picked);
    groupsToExpand = catalog.filter((g) => {
      const id = getGroupId(g);
      if (id == null) return false;
      const n = typeof id === 'number' ? id : parseInt(String(id), 10);
      return Number.isFinite(n) && want.has(n);
    });
  }

  const merged = [];
  const seen = new Set();
  for (const g of groupsToExpand) {
    for (const areaId of collectAreaIdsFromGroupRecord(g)) {
      if (seen.has(areaId)) continue;
      seen.add(areaId);
      merged.push(areaId);
    }
  }

  return { area_ids: merged };
}

/**
 * Attach resolved area_ids onto a semantic widget graph for query payload merge.
 * Explicit graph.area_ids always win (no overwrite).
 *
 * @param {object} graph
 * @param {object|null|undefined} areaGroups
 * @returns {object} graph (same reference if unchanged)
 */
export function withSemanticGroupAreaIds(graph, areaGroups) {
  if (!graph || typeof graph !== 'object') return graph;

  if (Array.isArray(graph.area_ids) && graph.area_ids.length > 0) {
    return graph;
  }

  const { area_ids } = resolveGroupScopeToAreaIds(
    {
      group_scope: graph.group_scope,
      scoped_group_ids: graph.scoped_group_ids,
    },
    areaGroups
  );

  if (area_ids.length === 0) {
    return graph;
  }

  return {
    ...graph,
    area_ids,
  };
}
