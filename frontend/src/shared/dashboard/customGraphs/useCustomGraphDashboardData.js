import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildDashboardChartAxiosParams, serializeDashboardApiParams } from '../utils/buildDashboardApiParams';
import { coalesceDashboardHttpGet } from '../utils/coalesceDashboardHttpGet';
import { applyCustomGraphGroupScopedParams } from '../../../variants/customized/utils/applyCustomGraphGroupScopedParams';
import {
  intersectDashboardAreasWithGraphFloorCeiling,
  readCustomGraphScopeDraft,
} from '../../../variants/customized/utils/mergeCustomGraphScopeIntoApiParams';
import { resolveDashboardThunkForCustomGraphPath } from '../../../variants/customized/utils/dashboardCustomGraphThunkResolver';
import {
  fetchAreaGroups,
  selectAreaGroups,
} from '../../../variants/customized/redux/slice/settingsslice/heatmap/groupOccupancySlice';
import { buildFilterAwareWidgetQueryPayload } from '../../customDashboard/visualization/filterSourceMerge';
import {
  executeGroupAwareDashboardQuery,
  resolveSelectedGroups,
} from '../../customDashboard/groupTimeSeries';
import { isCustomGraphGroupScope } from '../../../variants/customized/utils/filterGroupIdsByAreaGroupScope';

const CUSTOM_GRAPH_HTTP_TIMEOUT_MS = 30000;
const EMPTY_AREA_FLOOR_MAP = new Map();

function findAreaName(nodes, targetId) {
  if (!Array.isArray(nodes)) return null;
  for (const node of nodes) {
    if (String(node?.area_id ?? node?.id) === String(targetId)) {
      return node.name || node.area_name || node.areaName || null;
    }
    const found =
      findAreaName(node?.children, targetId) ||
      findAreaName(node?.areas, targetId);
    if (found) return found;
  }
  return null;
}

function extractLineSeries(raw) {
  if (!raw || typeof raw !== 'object') return { xAxis: [], values: [] };
  const xAxis = Array.isArray(raw['x-axis']) ? raw['x-axis'] : [];
  const yAxis = raw['y-axis'];
  let values = [];
  if (yAxis && typeof yAxis === 'object' && !Array.isArray(yAxis)) {
    const firstSeries = Object.values(yAxis).find(Array.isArray);
    values = firstSeries || [];
  } else if (Array.isArray(yAxis)) {
    values = yAxis;
  } else if (Array.isArray(raw.consumption)) {
    values = raw.consumption;
  } else if (Array.isArray(raw.savings)) {
    values = raw.savings;
  } else if (Array.isArray(raw.data)) {
    values = raw.data;
  }
  return {
    xAxis,
    values: values.map((value) => {
      const number = Number(value);
      return Number.isFinite(number) ? number : null;
    }),
  };
}

function isExplicitScopedEnergyLine(graph, apiPath) {
  const path = String(apiPath || '').toLowerCase();
  const isEnergyPath =
    path.includes('energy_consumption') ||
    path.includes('energy_savings') ||
    path.includes('unified_energy_consumption_savings');
  const graphScope = readCustomGraphScopeDraft(graph);
  const hasExplicitLocation =
    graphScope.floor_ids.length > 0 || graphScope.area_ids.length > 0;
  return String(graph?.graph_type || '').toLowerCase().trim() === 'line' &&
    isEnergyPath &&
    hasExplicitLocation;
}

function normalizeConfiguredIds(ids) {
  return (Array.isArray(ids) ? ids : [])
    .map((id) => {
      const number = Number(id);
      return Number.isFinite(number) ? number : null;
    })
    .filter((id) => id !== null);
}

function floorDisplayName(floors, floorId) {
  const floor = Array.isArray(floors)
    ? floors.find((item) => Number(item?.id) === Number(floorId))
    : null;
  return floor?.floor_name || floor?.name || `Floor ${floorId}`;
}

function areaTreeNodes(areaTree) {
  if (Array.isArray(areaTree)) return areaTree;
  if (Array.isArray(areaTree?.tree)) return areaTree.tree;
  if (Array.isArray(areaTree?.areas)) return areaTree.areas;
  return [];
}

function isAbortError(error) {
  return (
    error?.code === 'ERR_CANCELED' ||
    error?.name === 'CanceledError' ||
    error?.message === 'canceled'
  );
}

/**
 * Loads data for user-defined custom graphs on basic/advanced dashboards.
 * Uses the same thunk/HTTP paths as customized built-ins where possible.
 */
export function useCustomGraphDashboardData({
  customGraphs,
  apiParams,
  /** Stable serialization of apiParams — prevents fetch effect loops when apiParams identity changes. */
  apiParamsKey,
  dispatch,
  store,
  areaIdToFloorId = EMPTY_AREA_FLOOR_MAP,
  baseUrlClient,
  areaGroups = null,
  /** When false, always use HTTP — avoids Redux globalLoading side effects on basic/advanced. */
  dispatchThunks = true,
}) {
  const [customGraphData, setCustomGraphData] = useState({});
  const [customGraphLoading, setCustomGraphLoading] = useState({});
  const [customGraphError, setCustomGraphError] = useState({});
  const abortByGraphIdRef = useRef({});
  const mountedRef = useRef(true);
  const areaIdToFloorIdRef = useRef(areaIdToFloorId);
  const areaGroupsRef = useRef(areaGroups);
  const apiParamsRef = useRef(apiParams);
  const lastFetchSignatureRef = useRef('');

  areaIdToFloorIdRef.current = areaIdToFloorId;
  areaGroupsRef.current = areaGroups;
  apiParamsRef.current = apiParams;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      Object.values(abortByGraphIdRef.current).forEach((controller) => {
        try {
          controller.abort();
        } catch {
          /* ignore */
        }
      });
      abortByGraphIdRef.current = {};
    };
  }, []);

  const fetchCustomGraphData = useCallback(
    async (g, qp) => {
      const id = String(g?.id ?? g?.name ?? '');
      const path = String(g?.api_path ?? '').trim();
      const isSemantic = Boolean(g?.query_config?.dataset);
      if (!id || (!isSemantic && !path)) return;

      const prior = abortByGraphIdRef.current[id];
      if (prior) {
        try {
          prior.abort();
        } catch {
          /* ignore */
        }
      }
      const controller = new AbortController();
      abortByGraphIdRef.current[id] = controller;

      if (!mountedRef.current) return;

      setCustomGraphLoading((p) => ({ ...p, [id]: true }));
      setCustomGraphError((p) => ({ ...p, [id]: null }));

      try {
        if (isSemantic) {
          const scope = {
            group_scope: g?.group_scope || g?.query_config?.group_scope || '',
            scoped_group_ids:
              g?.scoped_group_ids || g?.query_config?.scoped_group_ids || [],
          };
          let groups = areaGroupsRef.current || selectAreaGroups(store.getState()) || {};
          if (
            isCustomGraphGroupScope(scope.group_scope) &&
            resolveSelectedGroups(scope, groups).count === 0
          ) {
            await dispatch(fetchAreaGroups()).unwrap();
            groups = selectAreaGroups(store.getState()) || {};
          }
          const payload = buildFilterAwareWidgetQueryPayload(g, groups, new Date(), qp);
          const result = await executeGroupAwareDashboardQuery(
            baseUrlClient,
            payload,
            scope,
            groups,
            { signal: controller.signal }
          );
          if (!mountedRef.current || controller.signal.aborted) return;
          setCustomGraphData((p) => ({ ...p, [id]: result }));
          return;
        }

        let effectiveQp = applyCustomGraphGroupScopedParams(() => store.getState(), qp, g);
        effectiveQp = intersectDashboardAreasWithGraphFloorCeiling(
          effectiveQp,
          g,
          areaIdToFloorIdRef.current
        );

        if (isExplicitScopedEnergyLine(g, path)) {
          const graphScope = readCustomGraphScopeDraft(g);
          const graphFloorIds = normalizeConfiguredIds(graphScope.floor_ids);
          const graphAreaIds = normalizeConfiguredIds(graphScope.area_ids);
          const scopedItems = graphFloorIds.length > 0
            ? graphFloorIds.map((floorId) => ({
                label: floorDisplayName(store.getState()?.floor?.floors, floorId),
                floorIds: [floorId],
                areaIds: null,
              }))
            : graphAreaIds.map((areaId) => ({
                label:
                    findAreaName(
                      areaTreeNodes(store.getState()?.floor?.leafData),
                      areaId
                    ) ||
                    `Area ${areaId}`,
                floorIds: null,
                areaIds: [areaId],
              }));
          const endpoint = path.toLowerCase().includes('energy_savings')
            ? '/dashboard/energy_savings'
            : '/dashboard/energy_consumption';
          const series = await Promise.all(
            scopedItems.map(async (item) => {
              const params = buildDashboardChartAxiosParams({
                ...effectiveQp,
                floorIds: item.floorIds,
                areaIds: item.areaIds,
                groupIds: null,
              });
              const response = await coalesceDashboardHttpGet(
                baseUrlClient,
                endpoint,
                {
                  params,
                  signal: controller.signal,
                  timeout: CUSTOM_GRAPH_HTTP_TIMEOUT_MS,
                }
              );
              return {
                ...item,
                ...extractLineSeries(response.data),
              };
            })
          );
          if (!mountedRef.current || controller.signal.aborted) return;

          const xAxis = series.reduce(
            (longest, item) =>
              item.xAxis.length > longest.length ? item.xAxis : longest,
            []
          );
          if (xAxis.length === 0) xAxis.push('');
          const alignedSeries = {};
          for (const item of series) {
            alignedSeries[item.label] = [
              ...item.values,
              ...Array(Math.max(0, xAxis.length - item.values.length)).fill(null),
            ];
          }
          setCustomGraphData((previous) => ({
            ...previous,
            [id]: {
              'x-axis': xAxis,
              'y-axis': alignedSeries,
              unit: path.toLowerCase().includes('energy_savings') ? '%' : 'Wh',
            },
          }));
          return;
        }

        const rule = dispatchThunks ? resolveDashboardThunkForCustomGraphPath(path) : null;
        if (rule && effectiveQp) {
          const arg = rule.mapArgs ? rule.mapArgs(effectiveQp) : effectiveQp;
          await dispatch(rule.thunk(arg)).unwrap();
          if (!mountedRef.current || controller.signal.aborted) return;
          const data = rule.select(store.getState());
          setCustomGraphData((p) => ({ ...p, [id]: data }));
        } else {
          const paramsObj = buildDashboardChartAxiosParams(effectiveQp);
          if (!baseUrlClient || typeof baseUrlClient.get !== 'function') {
            throw new Error('Chart client unavailable');
          }
          const res = await coalesceDashboardHttpGet(baseUrlClient, path, {
            params: paramsObj,
            signal: controller.signal,
            timeout: CUSTOM_GRAPH_HTTP_TIMEOUT_MS,
          });
          if (!mountedRef.current || controller.signal.aborted) return;
          setCustomGraphData((p) => ({ ...p, [id]: res.data }));
        }
      } catch (e) {
        if (!mountedRef.current || controller.signal.aborted || isAbortError(e)) return;
        const message =
          e?.code === 'ECONNABORTED'
            ? 'Chart request timed out'
            : e?.message || 'Failed to load';
        setCustomGraphError((p) => ({
          ...p,
          [id]: message,
        }));
      } finally {
        if (abortByGraphIdRef.current[id] === controller) {
          delete abortByGraphIdRef.current[id];
        }
        if (mountedRef.current && !controller.signal.aborted) {
          setCustomGraphLoading((p) => ({ ...p, [id]: false }));
        }
      }
    },
    [dispatch, store, baseUrlClient, dispatchThunks]
  );

  const graphList = useMemo(
    () => (Array.isArray(customGraphs) ? customGraphs : []),
    [customGraphs]
  );

  const graphIdsKey = useMemo(
    () =>
      graphList
        .map((g) => String(g?.id ?? g?.name ?? ''))
        .filter(Boolean)
        .join('|'),
    [graphList]
  );

  const resolvedApiParamsKey = useMemo(() => {
    if (!apiParams) return '';
    if (apiParamsKey) return apiParamsKey;
    return serializeDashboardApiParams(apiParams);
  }, [apiParams, apiParamsKey]);

  useEffect(() => {
    if (!apiParams || graphList.length === 0) {
      lastFetchSignatureRef.current = '';
      return undefined;
    }

    const signature = `${graphIdsKey}::${resolvedApiParamsKey}`;
    if (lastFetchSignatureRef.current === signature) {
      return undefined;
    }
    lastFetchSignatureRef.current = signature;

    const qp = apiParamsRef.current;
    graphList.forEach((g) => {
      fetchCustomGraphData(g, qp);
    });
    return undefined;
  }, [graphList, graphIdsKey, resolvedApiParamsKey, fetchCustomGraphData]);

  return {
    customGraphData,
    customGraphLoading,
    customGraphError,
    refetchCustomGraph: fetchCustomGraphData,
  };
}
