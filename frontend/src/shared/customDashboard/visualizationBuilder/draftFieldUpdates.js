/**
 * Map FieldRenderer changes onto VisualizationDraft (Phase 3).
 */

import { BuilderFieldIds } from '../visualization/builder/fields/fieldIds';
import {
  ensureCalculationsForSelectedMetrics,
  resolveDefaultAggregation,
  getDatasetForCategory,
} from '../visualization/builder/metadata';
import { syncDraftFromBubble } from '../visualization/bubble/bubbleModel';
import { getRankingSupport } from '../visualization/rankingCapabilities';
import {
  normalizeRankingLimit,
  sanitizeRankingDraft,
} from '../visualization/validators/rankingRules';

function withCalcs(draft, metadata) {
  return ensureCalculationsForSelectedMetrics(
    {
      category: draft.category,
      selectedMetrics: draft.selectedMetrics || [],
      calculations: draft.calculations || {},
      // Location type decides whether occupancy AVG is allowed.
      comparison: draft.comparison,
    },
    metadata
  );
}

/** Keep ranking.metric_key aligned with selected metrics when ranking is enabled. */
function patchRanking(draft, patch) {
  return {
    ...draft,
    ranking: {
      ...(draft.ranking || {}),
      ...patch,
    },
  };
}

function patchComparison(draft, patch) {
  return {
    ...draft,
    comparison: {
      ...(draft.comparison || {}),
      ...patch,
      time: {
        ...(draft.comparison?.time || {}),
        ...(patch.time || {}),
      },
      location: {
        ...(draft.comparison?.location || {}),
        ...(patch.location || {}),
      },
    },
  };
}

/**
 * @param {object} draft
 * @param {string} fieldId
 * @param {*} value
 * @param {object|null} [metadata]
 */
export function applyFieldChange(draft, fieldId, value, metadata = null) {
  let next;
  switch (fieldId) {
    case BuilderFieldIds.NAME:
      next = { ...draft, name: value };
      break;
    case BuilderFieldIds.CATEGORY: {
      const cleared = {
        ...draft,
        category: value,
        selectedMetrics: [],
        calculations: {},
      };
      next = { ...cleared, ...withCalcs(cleared, metadata) };
      break;
    }
    case BuilderFieldIds.METRICS: {
      const metricsNext = { ...draft, selectedMetrics: Array.isArray(value) ? value : [] };
      const calcs = withCalcs(metricsNext, metadata);
      next = {
        ...metricsNext,
        selectedMetrics: calcs.selectedMetrics,
        calculations: calcs.calculations,
      };
      break;
    }
    case BuilderFieldIds.METRIC: {
      const key = value || null;
      const metricNext = { ...draft, selectedMetrics: key ? [key] : [] };
      const calcs = withCalcs(metricNext, metadata);
      next = {
        ...metricNext,
        selectedMetrics: calcs.selectedMetrics,
        calculations: calcs.calculations,
      };
      break;
    }
    case BuilderFieldIds.AGGREGATIONS:
    case BuilderFieldIds.AGGREGATION:
      next = {
        ...draft,
        calculations: { ...(draft.calculations || {}), ...(value || {}) },
      };
      break;
    case BuilderFieldIds.COMPARE_ALONG:
    case BuilderFieldIds.X_AXIS:
      next = patchComparison(draft, {
        type:
          value === 'location'
            ? 'location'
            : value === 'period'
              ? 'period'
              : 'time',
        ...(value === 'period'
          ? { time: { range: 'this-month', customDateRange: { startDate: '', endDate: '' } } }
          : {}),
      });
      break;
    case BuilderFieldIds.TIME_RANGE:
    case BuilderFieldIds.DURATION:
      next = patchComparison(draft, {
        time: {
          ...(typeof value === 'string' ? { range: value } : value || {}),
        },
      });
      break;
    case BuilderFieldIds.GRANULARITY:
      next = patchComparison(draft, { time: { granularity: value } });
      break;
    case BuilderFieldIds.SLICE_BY:
    case BuilderFieldIds.DIMENSION: {
      const type = value || 'floor';
      const group_scope =
        type === 'special_group' ? 'special_only' : type === 'user_group' ? 'user_only' : '';
      // Preserve Trend Over Time when user only changes location type (≤4 / >4 series).
      // Forcing 'location' here was wiping compareAlong=time and saving area-on-X charts.
      next = patchComparison(draft, {
        type: draft.comparison?.type || 'location',
        location: {
          type,
          group_scope,
          scoped_group_ids: [],
          selectedIds: [],
        },
      });
      // Occupancy AVG is only valid for areas / area groups — clamp calculations when leaving them.
      next = { ...next, ...withCalcs(next, metadata) };
      break;
    }
    case BuilderFieldIds.FLOOR_SCOPE:
      next = patchComparison(draft, {
        type: draft.comparison?.type || 'location',
        location: {
          type: 'floor',
          ...(value || {}),
          selectedIds: value?.floor_ids || value?.selectedIds || [],
        },
      });
      break;
    case BuilderFieldIds.AREA_SCOPE:
      next = patchComparison(draft, {
        type: draft.comparison?.type || 'location',
        location: {
          type: 'area',
          ...(value || {}),
          selectedIds: value?.area_ids || value?.selectedIds || [],
        },
      });
      break;
    case BuilderFieldIds.GROUP_SCOPE:
      next = patchComparison(draft, {
        type: draft.comparison?.type || 'location',
        location: {
          ...(value || {}),
          selectedIds: value?.scoped_group_ids || value?.selectedIds || [],
        },
      });
      break;
    case BuilderFieldIds.Y_AXIS:
      next = {
        ...draft,
        selectedMetrics: Array.isArray(value) ? value : value ? [value] : [],
      };
      break;
    case BuilderFieldIds.BUBBLE_X:
    case BuilderFieldIds.BUBBLE_Y:
    case BuilderFieldIds.BUBBLE_SIZE:
    case BuilderFieldIds.BUBBLE_CATEGORY:
      next = syncDraftFromBubble(
        {
          ...draft,
          bubble: { ...(draft.bubble || {}), [fieldId]: value || null },
        },
        metadata
      );
      break;
    case BuilderFieldIds.PLAYBACK_FLOOR: {
      const floorId = value == null || value === '' ? null : Number(value);
      next = {
        ...draft,
        floorId,
        playback: {
          ...(draft.playback || {}),
          floorId,
          floor_ids: floorId != null ? [floorId] : [],
        },
        comparison: {
          ...(draft.comparison || {}),
          location: {
            ...(draft.comparison?.location || {}),
            type: 'floor',
            floor_ids: floorId != null ? [floorId] : [],
            selectedIds: floorId != null ? [floorId] : [],
            scopeMode: 'custom',
          },
        },
      };
      break;
    }
    case BuilderFieldIds.PLAYBACK_TYPE: {
      const playbackType = value === 'occupancy' ? 'occupancy' : 'energy';
      const metric = playbackType === 'occupancy' ? 'occupancy_status' : 'energy_savings';
      next = {
        ...draft,
        metric,
        playback: {
          ...(draft.playback || {}),
          playbackType,
          metric,
        },
      };
      break;
    }
    case BuilderFieldIds.PLAYBACK_METRIC: {
      const playbackType =
        draft.playback?.playbackType === 'occupancy' ? 'occupancy' : 'energy';
      const metric = playbackType === 'occupancy' ? 'occupancy_status' : 'energy_savings';
      next = {
        ...draft,
        metric,
        playback: { ...(draft.playback || {}), metric },
      };
      break;
    }
    case BuilderFieldIds.PLAYBACK_INTERVAL:
      next = {
        ...draft,
        interval: value || '15min',
        playback: { ...(draft.playback || {}), interval: value || '15min' },
      };
      break;
    case BuilderFieldIds.PLAYBACK_SPEED: {
      const patch = value && typeof value === 'object' ? value : { speed: value };
      next = {
        ...draft,
        speed: patch.speed ?? draft.speed ?? 1,
        playback: {
          ...(draft.playback || {}),
          speed: patch.speed ?? draft.playback?.speed ?? 1,
        },
      };
      break;
    }
    case BuilderFieldIds.TIME_SOURCE: {
      const filterSources = {
        ...(draft.filterSources || { time: 'custom', area: 'custom' }),
        time: value === 'dashboard' ? 'dashboard' : 'custom',
      };
      next = {
        ...draft,
        filterSources,
        timeSource: filterSources.time,
      };
      break;
    }
    case BuilderFieldIds.AREA_SOURCE: {
      const filterSources = {
        ...(draft.filterSources || { time: 'custom', area: 'custom' }),
        area: value === 'dashboard' ? 'dashboard' : 'custom',
      };
      const areaNext = {
        ...draft,
        filterSources,
        areaSource: filterSources.area,
      };
      if (filterSources.area === 'dashboard') {
        const viz = String(draft.visualization || '').toLowerCase();
        const locationFirst = viz === 'kpi' || viz === 'pie' || viz === 'bubble';
        if (!locationFirst) {
          next = patchComparison(areaNext, { type: 'time' });
          break;
        }
      }
      next = areaNext;
      break;
    }
    case BuilderFieldIds.RANKING_ENABLED: {
      if (!value) {
        if (!draft.ranking) return draft;
        const { ranking: _omit, ...rest } = draft;
        return rest;
      }
      const keys = draft.selectedMetrics || [];
      const support = getRankingSupport(draft.visualization);
      const extremes = support.rankingModes.includes('highest_and_lowest');
      next = {
        ...draft,
        ranking: {
          enabled: true,
          direction: 'desc',
          limit: extremes ? null : draft.ranking?.limit ?? null,
          metric_key: draft.ranking?.metric_key || keys[0] || null,
        },
      };
      break;
    }
    case BuilderFieldIds.RANKING_DIRECTION: {
      const support = getRankingSupport(draft.visualization);
      if (support.rankingModes.includes('top_n_only') && value === 'asc') {
        // Pie Top-N only — reject Bottom-N without leaving inconsistent state
        return draft;
      }
      if (support.rankingModes.includes('highest_and_lowest')) {
        // KPI extremes — direction is fixed to desc (both ends taken client-side)
        next = patchRanking(draft, { enabled: true, direction: 'desc', limit: null });
        break;
      }
      next = patchRanking(draft, {
        enabled: true,
        direction: value === 'asc' ? 'asc' : 'desc',
      });
      break;
    }
    case BuilderFieldIds.RANKING_LIMIT: {
      const support = getRankingSupport(draft.visualization);
      if (support.rankingModes.includes('highest_and_lowest')) {
        next = patchRanking(draft, { enabled: true, limit: null });
        break;
      }
      if (value === '' || value == null) {
        next = patchRanking(draft, { enabled: true, limit: null });
        break;
      }
      const { ok, limit } = normalizeRankingLimit(value);
      if (!ok) {
        // Reject 0 / negative / non-integer — keep prior draft
        return draft;
      }
      next = patchRanking(draft, { enabled: true, limit });
      break;
    }
    case BuilderFieldIds.RANKING_METRIC:
      next = patchRanking(draft, {
        enabled: true,
        metric_key: value || null,
      });
      break;
    default:
      next = { ...draft, [fieldId]: value };
  }

  return sanitizeRankingDraft(next);
}

/**
 * When visualization changes, preserve name/category/metrics when possible.
 */
export function applyVisualizationSelection(prevDraft, visualizationId, metadata = null) {
  const id = String(visualizationId || '').toLowerCase();
  const locationFirst = id === 'kpi' || id === 'pie' || id === 'bubble';
  let next = {
    ...prevDraft,
    visualization: id,
    comparison: {
      ...(prevDraft.comparison || {}),
      type: locationFirst ? 'location' : prevDraft.comparison?.type || 'time',
      time: prevDraft.comparison?.time || {
        range: 'this-month',
        granularity: 'day',
        customDateRange: { startDate: '', endDate: '' },
      },
      location: prevDraft.comparison?.location || {
        type: 'floor',
        selectedIds: [],
        scopeMode: 'inherit',
        floor_ids: [],
        area_ids: [],
        group_scope: '',
        scoped_group_ids: [],
      },
    },
  };

  if (id === 'kpi' || id === 'pie') {
    const metrics = next.selectedMetrics || [];
    if (metrics.length > 1) {
      next.selectedMetrics = metrics.slice(0, 1);
      const dataset = getDatasetForCategory(next.category);
      const key = next.selectedMetrics[0];
      const agg =
        next.calculations?.[key]?.aggregation ||
        (metadata ? resolveDefaultAggregation(metadata, dataset, key) : 'SUM');
      next.calculations = key ? { [key]: { aggregation: agg } } : {};
    }
  }

  if (id === 'bubble') {
    const metrics = next.selectedMetrics || [];
    next.bubble = {
      bubbleX: next.bubble?.bubbleX || metrics[0] || null,
      bubbleY: next.bubble?.bubbleY || metrics[1] || null,
      bubbleSize: next.bubble?.bubbleSize || null,
      bubbleCategory: next.bubble?.bubbleCategory || 'floor',
    };
    next = syncDraftFromBubble(next, metadata);
    return sanitizeRankingDraft(next);
  }

  if (id === 'floor_plan_playback') {
    const defaultType = next.category === 'space' ? 'occupancy' : 'energy';
    next.playback = {
      floorId: next.playback?.floorId ?? next.floorId ?? null,
      playbackType: next.playback?.playbackType || defaultType,
      metric:
        next.playback?.metric ||
        (defaultType === 'occupancy' ? 'occupancy_status' : 'energy_savings'),
      interval: next.playback?.interval || next.interval || '15min',
      speed: next.playback?.speed ?? 1,
    };
    next.filterSources = {
      time: next.filterSources?.time || 'custom',
      area: 'custom',
    };
    next.timeSource = next.filterSources.time;
    next.interval = next.playback.interval;
    next.metric = next.playback.metric;
    next.floorId = next.playback.floorId;
    return sanitizeRankingDraft(next);
  }

  const calcs = withCalcs(next, metadata);
  return sanitizeRankingDraft({ ...next, calculations: calcs.calculations });
}
