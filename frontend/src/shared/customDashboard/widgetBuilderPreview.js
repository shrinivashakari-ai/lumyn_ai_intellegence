/**
 * Preview payload builder — same merge path as runtime widgets.
 */

import {
  buildDashboardQueryPayload,
  resolveCurrentCalendarMonthRange,
} from './queryWidgetModel';
import { withSemanticGroupAreaIds } from './groupScopeResolver';
import { buildQueryConfig, getPageForCategory } from './widgetBuilderState';
import { getFixedDateRange } from './timeRangeNavigation';
import {
  applyGroupTimeSeriesSplit,
  resolveSelectedGroups,
} from './groupTimeSeries';
import { isCustomGraphGroupScope } from '../../variants/customized/utils/filterGroupIdsByAreaGroupScope';

function finalizeGroupSeriesPayload(payload, graphDraft, areaGroups) {
  if (!payload || !isCustomGraphGroupScope(graphDraft?.group_scope)) {
    return payload;
  }
  const dims = Array.isArray(payload.dimensions) ? payload.dimensions : [];
  if (!dims.includes('time') && payload.seriesBy !== 'group') {
    return payload;
  }
  const { count } = resolveSelectedGroups(
    {
      group_scope: graphDraft.group_scope,
      scoped_group_ids: graphDraft.scoped_group_ids,
    },
    areaGroups
  );
  return applyGroupTimeSeriesSplit({ ...payload, seriesBy: 'group' }, count);
}

/**
 * Build POST /custom-dashboard/query body matching dashboard runtime.
 *
 * @param {object} state — builder state
 * @param {object|null} apiParams — { startDate, endDate, floorIds, areaIds }
 * @param {object} [metadata]
 * @param {object|null} [areaGroups] — Redux area group catalog for group→area expansion
 */
export function buildPreviewPayload(state, apiParams = null, metadata = null, areaGroups = null) {
  const queryConfig = buildQueryConfig(state, metadata);
  if (!queryConfig) {
    throw new Error('Incomplete builder state for preview');
  }

  const loc = state.comparison?.location || {};
  let graphDraft = {
    floor_ids: loc.floor_ids || [],
    area_ids: loc.area_ids || [],
    group_scope: loc.group_scope || '',
    scoped_group_ids: loc.scoped_group_ids || [],
    query_config: queryConfig,
    page: getPageForCategory(state.category),
  };

  // Semantic group scope → area_ids (same as runtime)
  graphDraft = withSemanticGroupAreaIds(graphDraft, areaGroups);

  // Prefer query_config.time_range when custom range baked in; else apiParams dates.
  let effectiveApiParams = apiParams ? { ...apiParams } : null;
  if (queryConfig.time_range?.from && queryConfig.time_range?.to) {
    effectiveApiParams = {
      ...(effectiveApiParams || {}),
      startDate: queryConfig.time_range.from,
      endDate: queryConfig.time_range.to,
    };
  } else if (state.comparison?.type === 'time' && state.comparison?.time) {
    const fixed = getFixedDateRange(state.comparison.time);
    if (fixed) {
      effectiveApiParams = {
        ...(effectiveApiParams || {}),
        startDate: fixed.startDate,
        endDate: fixed.endDate,
      };
    }
  } else if (state.comparison?.type === 'period') {
    const currentMonth = resolveCurrentCalendarMonthRange();
    effectiveApiParams = {
      ...(effectiveApiParams || {}),
      startDate: currentMonth.from,
      endDate: currentMonth.to,
      timeRange: 'this-month',
    };
  }

  // Location scope on graph draft takes precedence via buildDashboardQueryPayload
  if (state.comparison?.type === 'location') {
    if ((loc.floor_ids || []).length > 0) {
      effectiveApiParams = {
        ...(effectiveApiParams || {}),
        floorIds: loc.floor_ids.map(Number),
        areaIds: null,
      };
    } else if ((graphDraft.area_ids || []).length > 0) {
      effectiveApiParams = {
        ...(effectiveApiParams || {}),
        areaIds: graphDraft.area_ids.map(Number),
        floorIds: null,
      };
    } else if ((loc.area_ids || []).length > 0) {
      effectiveApiParams = {
        ...(effectiveApiParams || {}),
        areaIds: loc.area_ids.map(Number),
        floorIds: null,
      };
    }
  }

  const payload = buildDashboardQueryPayload(queryConfig, effectiveApiParams, graphDraft);

  // Ensure baked time_range from query_config is preserved when apiParams lacked dates
  if (queryConfig.time_range && !payload.time_range) {
    payload.time_range = { ...queryConfig.time_range };
  }

  return finalizeGroupSeriesPayload(payload, graphDraft, areaGroups);
}

/**
 * Derive simple apiParams from builder time comparison for preview.
 */
export function buildPreviewApiParamsFromState(state) {
  const time = state?.comparison?.time || {};
  const today = new Date();
  const iso = (d) => d.toISOString().slice(0, 10);

  const fixed = getFixedDateRange(time);
  if (fixed) {
    return {
      startDate: fixed.startDate,
      endDate: fixed.endDate,
      timeRange: 'custom',
    };
  }

  const end = new Date(today);
  const start = new Date(today);
  switch (time.range) {
    case 'this-day':
      break;
    case 'this-week':
      start.setDate(end.getDate() - 6);
      break;
    case 'this-year':
      start.setFullYear(end.getFullYear(), 0, 1);
      break;
    case 'this-month':
    default:
      start.setDate(1);
      break;
  }

  return {
    startDate: iso(start),
    endDate: iso(end),
    timeRange: time.range || 'this-month',
  };
}
