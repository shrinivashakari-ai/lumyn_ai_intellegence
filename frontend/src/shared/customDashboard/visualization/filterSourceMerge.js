/**
 * Merge Dashboard vs Custom filter sources into a query payload (Phase 4).
 * Final payload shape matches today's backend contract — no filter_sources key on the wire.
 */

import {
  buildDashboardQueryPayload,
  buildSavedWidgetQueryPayload,
  DEFAULT_WIDGET_TIME_RANGE,
  resolveCurrentCalendarMonthRange,
  resolvePresetToDateRange,
  resolveSavedTimeRange,
  resolveWidgetVisualization,
} from '../queryWidgetModel';
import { applyTimeLocationSeriesSplit } from '../locationSeriesSplit';
import { withSemanticGroupAreaIds } from '../groupScopeResolver';
import { buildQueryConfig, getPageForCategory } from '../widgetBuilderState';
import { applyDraftToBuilderState } from './builder/draftModel';
import { FilterSource } from './constants';
import {
  buildPersistableFilterSources,
  getFilterSourceSupport,
  resolveFilterSources,
} from './filterSources';
import { resolveDashboardTimeQueryParts } from './dashboardTimeMerge';
import {
  applyGroupTimeSeriesSplit,
  resolveSelectedGroups,
} from '../groupTimeSeries';
import { isCustomGraphGroupScope } from '../../../variants/customized/utils/filterGroupIdsByAreaGroupScope';

function draftToState(draft) {
  return applyDraftToBuilderState(
    {
      name: draft?.name,
      category: draft?.category,
      visualization: draft?.visualization,
      selectedMetrics: draft?.selectedMetrics || [],
      calculations: draft?.calculations || {},
      comparison: draft?.comparison,
    },
    draft
  );
}

/**
 * Build preview/query API params after resolving filter sources.
 * @param {object} draft
 * @param {object|null} dashboardApiParams — live dashboard filters when available
 * @param {object|null} customApiParams — from draft custom time (buildPreviewApiParamsFromState)
 */
export function resolveEffectiveApiParams(draft, dashboardApiParams = null, customApiParams = null) {
  const sources = resolveFilterSources(draft);
  const support = getFilterSourceSupport(draft?.visualization);
  const effective = {};

  if (support.time) {
    if (
      sources.time === FilterSource.DASHBOARD &&
      draft?.comparison?.type !== 'period'
    ) {
      if (dashboardApiParams?.startDate && dashboardApiParams?.endDate) {
        effective.startDate = dashboardApiParams.startDate;
        effective.endDate = dashboardApiParams.endDate;
        effective.timeRange = dashboardApiParams.timeRange;
      } else {
        const fallback = resolvePresetToDateRange(DEFAULT_WIDGET_TIME_RANGE);
        effective.startDate = fallback.from;
        effective.endDate = fallback.to;
        effective.timeRange = DEFAULT_WIDGET_TIME_RANGE;
        effective._dashboardTimeFallback = true;
      }
    } else if (draft?.comparison?.type === 'period') {
      const currentMonth = resolveCurrentCalendarMonthRange();
      effective.startDate = currentMonth.from;
      effective.endDate = currentMonth.to;
      effective.timeRange = 'this-month';
    } else if (customApiParams?.startDate && customApiParams?.endDate) {
      effective.startDate = customApiParams.startDate;
      effective.endDate = customApiParams.endDate;
      effective.timeRange = customApiParams.timeRange;
    }
  } else if (customApiParams?.startDate && customApiParams?.endDate) {
    effective.startDate = customApiParams.startDate;
    effective.endDate = customApiParams.endDate;
    effective.timeRange = customApiParams.timeRange;
  }

  if (support.area) {
    if (sources.area === FilterSource.DASHBOARD) {
      if (dashboardApiParams?.floorIds?.length) {
        effective.floorIds = dashboardApiParams.floorIds.map(Number);
        effective.areaIds = null;
      } else if (dashboardApiParams?.areaIds?.length) {
        effective.areaIds = dashboardApiParams.areaIds.map(Number);
        effective.floorIds = null;
      }
    } else {
      const loc = draft?.comparison?.location || {};
      if ((loc.floor_ids || []).length > 0) {
        effective.floorIds = loc.floor_ids.map(Number);
        effective.areaIds = null;
      } else if ((loc.area_ids || []).length > 0) {
        effective.areaIds = loc.area_ids.map(Number);
        effective.floorIds = null;
      }
    }
  }

  return effective;
}

/**
 * V2 preview: merge filter sources then build backend-shaped query body.
 */
export function buildV2PreviewPayload(
  draft,
  dashboardApiParams = null,
  customApiParams = null,
  metadata = null,
  areaGroups = null
) {
  const state = draftToState(draft);
  const queryConfig = buildQueryConfig(state, metadata);
  if (!queryConfig) {
    throw new Error('Incomplete builder state for preview');
  }

  const sources = resolveFilterSources(draft);
  // Preview query must not send filter_sources to the backend
  const { filter_sources: _omit, ...qc } = queryConfig;

  const loc = state.comparison?.location || {};
  let graphDraft = {
    floor_ids: sources.area === FilterSource.CUSTOM ? loc.floor_ids || [] : [],
    area_ids: sources.area === FilterSource.CUSTOM ? loc.area_ids || [] : [],
    group_scope: sources.area === FilterSource.CUSTOM ? loc.group_scope || '' : '',
    scoped_group_ids: sources.area === FilterSource.CUSTOM ? loc.scoped_group_ids || [] : [],
    query_config: qc,
    page: getPageForCategory(state.category),
  };

  if (sources.area === FilterSource.CUSTOM) {
    graphDraft = withSemanticGroupAreaIds(graphDraft, areaGroups);
  }

  const effectiveApiParams = resolveEffectiveApiParams(draft, dashboardApiParams, customApiParams);

  // When time is custom and query_config has baked range, prefer those dates
  let apiParams = { ...effectiveApiParams };
  if (sources.time === FilterSource.CUSTOM) {
    if (qc.time_range?.from && qc.time_range?.to) {
      apiParams.startDate = qc.time_range.from;
      apiParams.endDate = qc.time_range.to;
    }
  } else {
    // Dashboard time: ensure query_config baked range does not override
    delete qc.time_range;
  }
  if (qc.period_comparison === 'month_over_month') {
    const currentMonth = resolveCurrentCalendarMonthRange();
    apiParams = {
      ...apiParams,
      startDate: currentMonth.from,
      endDate: currentMonth.to,
      timeRange: 'this-month',
    };
  }

  if (sources.area === FilterSource.DASHBOARD) {
    delete qc.filters;
  }

  const payload = buildDashboardQueryPayload(qc, apiParams, graphDraft);

  // Dashboard time must re-resolve grain + inclusive hour bounds from the live
  // duration (same contract as buildFilterAwareWidgetQueryPayload at runtime).
  // buildDashboardQueryPayload alone keeps the draft's baked granularity.
  if (sources.time === FilterSource.DASHBOARD && !payload.period_comparison) {
    const parts = resolveDashboardTimeQueryParts(apiParams, {
      dataset: payload.dataset,
      category: state.category,
      visualization: graphDraft.visualization,
    });
    if (parts) {
      payload.time_range = parts.time_range;
      payload.granularity = parts.granularity;
    }
  }

  // Preserve the original query_config on the returned preview payload for
  // tests and persistence callers that expect `payload.query_config` to exist.
  // Keep top-level flattened fields for runtime API calls as well.
  let next = { ...payload, query_config: qc };
  if (isCustomGraphGroupScope(graphDraft.group_scope)) {
    const dims = Array.isArray(next.dimensions) ? next.dimensions : [];
    if (dims.includes('time') || next.seriesBy === 'group') {
      const { count } = resolveSelectedGroups(
        {
          group_scope: graphDraft.group_scope,
          scoped_group_ids: graphDraft.scoped_group_ids,
        },
        areaGroups
      );
      next = {
        ...applyGroupTimeSeriesSplit({ ...next, seriesBy: 'group' }, count),
        query_config: qc,
      };
    }
  }
  return next;
}

/**
 * Attach filter_sources to a save payload and strip custom overrides when Dashboard.
 */
export function applyFilterSourcesToSavePayload(payload, draft, visualizationId) {
  if (!payload?.query_config) return payload;
  const id = visualizationId || draft?.visualization || payload.visualization;
  const sources = buildPersistableFilterSources(id, draft);
  const next = {
    ...payload,
    query_config: {
      ...payload.query_config,
      filter_sources: sources,
    },
  };

  if (
    sources.time === FilterSource.DASHBOARD &&
    next.query_config.period_comparison !== 'month_over_month'
  ) {
    const { time_range: _tr, ...restQc } = next.query_config;
    next.query_config = { ...restQc, filter_sources: sources };
  }

  if (sources.area === FilterSource.DASHBOARD) {
    const keepGroupSeries =
      next.query_config?.seriesBy === 'group' ||
      isCustomGraphGroupScope(next.group_scope);
    const { floor_ids: _f, area_ids: _a, ...rest } = next;
    const { filters: _filters, ...restQc } = rest.query_config || {};
    // Group time charts need group_scope / scoped_group_ids at runtime to split
    // ≤4 separate series — do not strip them when Area Source is Dashboard.
    if (keepGroupSeries) {
      return {
        ...rest,
        query_config: { ...restQc, filter_sources: sources },
      };
    }
    const { group_scope: _g, scoped_group_ids: _s, ...withoutGroup } = rest;
    return {
      ...withoutGroup,
      query_config: { ...restQc, filter_sources: sources },
    };
  }

  return next;
}

/**
 * Runtime merge for saved widgets that declare filter_sources.
 * Widgets without filter_sources behave exactly as before (isolated / custom).
 *
 * @param {object} widget
 * @param {object|null} areaGroups
 * @param {Date} [now]
 * @param {object|null} [apiParams] — live dashboard filters
 */
export function buildFilterAwareWidgetQueryPayload(
  widget,
  areaGroups = null,
  now = new Date(),
  apiParams = null
) {
  const sources = resolveFilterSources(widget);
  const hasExplicit =
    widget?.query_config?.filter_sources &&
    typeof widget.query_config.filter_sources === 'object';

  // Legacy / classic widgets: unchanged isolation path
  if (!hasExplicit || (sources.time === FilterSource.CUSTOM && sources.area === FilterSource.CUSTOM)) {
    return buildSavedWidgetQueryPayload(widget, areaGroups, now);
  }

  const queryConfig = { ...(widget.query_config || {}) };
  if (sources.time === FilterSource.DASHBOARD) {
    delete queryConfig.time_range;
  }
  if (sources.area === FilterSource.DASHBOARD) {
    delete queryConfig.filters;
  }
  // Never send filter_sources to the backend
  delete queryConfig.filter_sources;

  const keepGroupSeries =
    queryConfig.seriesBy === 'group' ||
    isCustomGraphGroupScope(widget?.group_scope) ||
    isCustomGraphGroupScope(widget?.query_config?.group_scope);

  const scopedWidget = {
    ...widget,
    query_config: queryConfig,
    ...(sources.area === FilterSource.DASHBOARD
      ? keepGroupSeries
        ? { floor_ids: [], area_ids: [] }
        : { floor_ids: [], area_ids: [], group_scope: '', scoped_group_ids: [] }
      : {}),
  };

  const base = buildSavedWidgetQueryPayload(scopedWidget, areaGroups, now);
  const payload = { ...base };

  if (
    sources.time === FilterSource.DASHBOARD &&
    queryConfig.period_comparison !== 'month_over_month'
  ) {
    const parts = resolveDashboardTimeQueryParts(apiParams, {
      dataset: payload.dataset,
      visualization: resolveWidgetVisualization(widget),
    });
    if (parts) {
      payload.time_range = parts.time_range;
      payload.granularity = parts.granularity;
    } else {
      payload.time_range = resolveSavedTimeRange(null, now);
    }
  }

  if (sources.area === FilterSource.DASHBOARD) {
    const filters = {};
    if (apiParams?.areaIds?.length) {
      filters.area = apiParams.areaIds.map(Number);
    } else if (apiParams?.floorIds?.length) {
      filters.floor = apiParams.floorIds.map(Number);
    }
    if (Object.keys(filters).length > 0) {
      payload.filters = filters;
    } else {
      delete payload.filters;
    }
    if (Array.isArray(payload.dimensions) && payload.dimensions.includes('time')) {
      return applyTimeLocationSeriesSplit(payload);
    }
  }

  return payload;
}
