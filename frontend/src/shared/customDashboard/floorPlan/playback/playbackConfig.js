/**
 * playback_config model — persist / hydrate / normalize (Phase 7).
 * Floor Playback never uses query_config.
 */

import { FilterSource } from '../../visualization/constants';
import { resolveFilterSources } from '../../visualization/filterSources';
import {
  DEFAULT_PLAYBACK_CONFIG,
  LEGACY_ENERGY_CONSUMED_METRIC,
  PLAYBACK_METRICS_BY_TYPE,
  PlaybackIntervals,
  PlaybackTypes,
} from './constants';
import { getFixedDateRange, inferBuilderTimeFromDateRange } from '../../timeRangeNavigation';

/**
 * Resolve the canonical metric for a playback type.
 * Energy always uses energy_savings (Floorplan → Energy).
 * Legacy energy_consumed is normalized to energy_savings.
 */
function pickMetricForType(playbackType, metric) {
  if (playbackType === PlaybackTypes.OCCUPANCY) {
    return 'occupancy_status';
  }
  // Energy: unified Floorplan Energy model — ignore legacy consumed choice.
  if (metric === LEGACY_ENERGY_CONSUMED_METRIC || metric === 'energy_savings') {
    return 'energy_savings';
  }
  const options = PLAYBACK_METRICS_BY_TYPE[playbackType] || [];
  const allowed = options.map((o) => o.value);
  if (metric && allowed.includes(metric)) return metric;
  return 'energy_savings';
}

function normalizeInterval(interval) {
  const v = String(interval || '').toLowerCase();
  if (v === '15min' || v === '15' || v === '15 minutes') return PlaybackIntervals.FIFTEEN_MIN;
  if (v === 'hour' || v === 'hourly') return PlaybackIntervals.HOUR;
  if (v === 'day' || v === 'daily') return PlaybackIntervals.DAY;
  return PlaybackIntervals.FIFTEEN_MIN;
}

function normalizePlaybackType(type, category) {
  const v = String(type || '').toLowerCase();
  if (v === PlaybackTypes.OCCUPANCY || v === 'occupancy') return PlaybackTypes.OCCUPANCY;
  if (v === PlaybackTypes.ENERGY || v === 'energy') return PlaybackTypes.ENERGY;
  return category === 'space' ? PlaybackTypes.OCCUPANCY : PlaybackTypes.ENERGY;
}

function buildTimeRangeFromDraft(draft) {
  const time = draft?.comparison?.time || {};
  const range = time.range || 'this-month';
  const custom = time.customDateRange || {};
  const fixed = getFixedDateRange(time);
  if (fixed) {
    return { from: fixed.startDate, to: fixed.endDate };
  }
  if (range === 'custom' && (custom.startDate || custom.endDate)) {
    return {
      from: custom.startDate || null,
      to: custom.endDate || null,
    };
  }
  return { preset: range };
}

/**
 * Normalize any partial config into a full playback_config object.
 * @param {object|null} raw
 * @param {{ category?: string }} [options]
 */
export function normalizePlaybackConfig(raw, options = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const playbackType = normalizePlaybackType(
    src.playback_type || src.playbackType,
    options.category
  );
  const metric = pickMetricForType(playbackType, src.metric);
  const timeSource =
    src.time_source === FilterSource.DASHBOARD || src.timeSource === FilterSource.DASHBOARD
      ? FilterSource.DASHBOARD
      : FilterSource.CUSTOM;

  let timeRange = src.time_range || src.timeRange || null;
  if (!timeRange && timeSource === FilterSource.CUSTOM) {
    timeRange = { preset: 'this-month' };
  }

  const speed = Number(src.speed);
  return {
    floor_id:
      src.floor_id != null
        ? Number(src.floor_id)
        : src.floorId != null
          ? Number(src.floorId)
          : null,
    playback_type: playbackType,
    metric,
    time_source: timeSource,
    time_range: timeSource === FilterSource.CUSTOM ? timeRange : null,
    interval: normalizeInterval(src.interval),
    speed: Number.isFinite(speed) && speed > 0 ? speed : DEFAULT_PLAYBACK_CONFIG.speed,
    // Loop / auto-play are fixed runtime behavior (not builder config).
    loop: false,
    auto_play: false,
  };
}

/**
 * Build playback_config from a VisualizationDraft.
 * @param {object} draft
 */
export function buildPlaybackConfigFromDraft(draft) {
  const playback = draft?.playback || {};
  const filterSources = resolveFilterSources(draft);
  const floorId =
    playback.floorId ??
    playback[BuilderFieldIdsSafe.PLAYBACK_FLOOR] ??
    draft?.floorId ??
    (Array.isArray(playback.floor_ids) ? playback.floor_ids[0] : null) ??
    null;

  const playbackType = normalizePlaybackType(
    playback.playbackType || playback.playback_type || draft?.playbackType,
    draft?.category
  );
  const metric = pickMetricForType(
    playbackType,
    playback.metric || playback.playbackMetric || draft?.metric
  );

  const raw = {
    floor_id: floorId,
    playback_type: playbackType,
    metric,
    time_source: filterSources.time,
    time_range:
      filterSources.time === FilterSource.CUSTOM ? buildTimeRangeFromDraft(draft) : null,
    interval: playback.interval || playback.playbackInterval || draft?.interval,
    speed: playback.speed ?? playback.playbackSpeed ?? draft?.speed,
    loop: false,
    auto_play: false,
  };
  return normalizePlaybackConfig(raw, { category: draft?.category });
}

/** Avoid circular import of BuilderFieldIds at module top in older bundles. */
const BuilderFieldIdsSafe = {
  PLAYBACK_FLOOR: 'playbackFloor',
};

/**
 * Hydrate draft fields from a saved widget / playback_config.
 * @param {object} widget
 */
export function hydratePlaybackDraft(widget) {
  const cfg = normalizePlaybackConfig(
    widget?.playback_config || widget?.legacy_config?.playback_config || {},
    { category: widget?.page === 'space' ? 'space' : 'energy' }
  );

  const timeRange = cfg.time_range || { preset: 'this-month' };
  const isFixed = Boolean(timeRange.from || timeRange.to);

  return {
    visualization: 'floor_plan_playback',
    category: widget?.page === 'space' ? 'space' : widget?.category || 'energy',
    name: widget?.name || widget?.title || '',
    floorId: cfg.floor_id,
    metric: cfg.metric,
    interval: cfg.interval,
    speed: cfg.speed,
    filterSources: {
      time: cfg.time_source,
      area: FilterSource.CUSTOM,
    },
    timeSource: cfg.time_source,
    playback: {
      floorId: cfg.floor_id,
      playbackType: cfg.playback_type,
      metric: cfg.metric,
      interval: cfg.interval,
      speed: cfg.speed,
    },
    comparison: {
      type: 'location',
      time: {
        range: isFixed ? 'custom' : timeRange.preset || 'this-month',
        granularity: cfg.interval === 'day' ? 'day' : cfg.interval === 'hour' ? 'hour' : 'day',
        customDateRange: {
          startDate: timeRange.from || '',
          endDate: timeRange.to || '',
        },
        ...(timeRange.from && timeRange.to
          ? inferBuilderTimeFromDateRange(timeRange.from, timeRange.to)
          : {}),
      },
      location: {
        type: 'floor',
        selectedIds: cfg.floor_id != null ? [cfg.floor_id] : [],
        scopeMode: 'custom',
        floor_ids: cfg.floor_id != null ? [cfg.floor_id] : [],
        area_ids: [],
        group_scope: '',
        scoped_group_ids: [],
      },
    },
  };
}

/**
 * Persist payload for Floor Plan Playback widgets.
 * @param {object} draft
 */
export function persistPlaybackWidget(draft) {
  const cfg = buildPlaybackConfigFromDraft(draft);
  return {
    type: 'floor_plan_playback',
    widget_type: 'floor_plan_playback',
    visualization: 'floor_plan_playback',
    graph_type: 'floor_plan_playback',
    name: String(draft?.name || '').trim(),
    title: String(draft?.name || '').trim(),
    page: draft?.category === 'space' ? 'space' : 'energy',
    playback_config: cfg,
    query_config: null,
    chart_config: null,
    legacy_config: {
      playback_config: cfg,
      graph_type: 'floor_plan_playback',
    },
  };
}

export function isFloorPlaybackWidget(widget) {
  if (!widget || typeof widget !== 'object') return false;
  if (widget.playback_config || widget.legacy_config?.playback_config) return true;
  if (widget.type === 'floor_plan_playback' || widget.widget_type === 'floor_plan_playback') {
    return true;
  }
  const viz = String(widget.visualization || widget.graph_type || '').toLowerCase();
  return viz === 'floor_plan_playback';
}

export function readPlaybackConfig(widget) {
  return normalizePlaybackConfig(
    widget?.playback_config || widget?.legacy_config?.playback_config || null,
    { category: widget?.page === 'space' ? 'space' : 'energy' }
  );
}
