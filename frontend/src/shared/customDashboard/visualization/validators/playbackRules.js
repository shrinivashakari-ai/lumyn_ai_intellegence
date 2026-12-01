/**
 * Registry validation for Floor Plan Playback (Phase 7).
 * Registry owns validation — no builder-specific rules.
 */

import { isCustomTime, resolveFilterSources } from '../filterSources';
import {
  PLAYBACK_LARGE_RANGE_DAYS,
  PlaybackIntervals,
  PlaybackTypes,
} from '../../floorPlan/playback/constants';
import { buildPlaybackConfigFromDraft } from '../../floorPlan/playback/playbackConfig';
import { resolvePresetToDateRange } from '../../queryWidgetModel';
import { getFixedDateRange } from '../../timeRangeNavigation';

function resolveFloorId(draft) {
  const playback = draft?.playback || {};
  if (playback.floorId != null) return Number(playback.floorId);
  if (draft?.floorId != null) return Number(draft.floorId);
  const ids = playback.floor_ids || draft?.comparison?.location?.floor_ids || [];
  if (Array.isArray(ids) && ids.length) return Number(ids[0]);
  return null;
}

function resolvePlaybackType(draft) {
  const raw =
    draft?.playback?.playbackType ||
    draft?.playback?.playback_type ||
    draft?.playbackType ||
    null;
  if (raw === PlaybackTypes.OCCUPANCY || raw === 'occupancy') return PlaybackTypes.OCCUPANCY;
  if (raw === PlaybackTypes.ENERGY || raw === 'energy') return PlaybackTypes.ENERGY;
  return null;
}

function resolveInterval(draft) {
  const interval =
    draft?.playback?.interval ||
    draft?.playback?.playbackInterval ||
    draft?.interval ||
    null;
  const v = String(interval || '').toLowerCase();
  if (
    v === PlaybackIntervals.FIFTEEN_MIN ||
    v === PlaybackIntervals.HOUR ||
    v === PlaybackIntervals.DAY
  ) {
    return v;
  }
  return null;
}

function estimateRangeDays(draft) {
  const sources = resolveFilterSources(draft);
  if (sources.time !== 'custom') return null;
  const time = draft?.comparison?.time || {};
  const fixed = getFixedDateRange(time);
  if (fixed) {
    const start = new Date(fixed.startDate);
    const end = new Date(fixed.endDate);
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
      return (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24);
    }
  }
  try {
    const resolved = resolvePresetToDateRange(time.range || 'this-month');
    const start = new Date(resolved.from);
    const end = new Date(resolved.to);
    return (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24);
  } catch {
    return null;
  }
}

/**
 * @param {object} draft
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function collectPlaybackValidation(draft) {
  const errors = [];
  const warnings = [];

  const floorId = resolveFloorId(draft);
  if (floorId == null || Number.isNaN(floorId)) {
    errors.push('Floor is required');
  }

  const playbackType = resolvePlaybackType(draft);
  if (!playbackType) {
    errors.push('Playback Type is required');
  }

  const sources = resolveFilterSources(draft);
  if (!sources.time) {
    errors.push('Time is required');
  } else if (isCustomTime(draft)) {
    const time = draft?.comparison?.time || {};
    if (!time.range) {
      errors.push('Time is required');
    } else if (
      time.range === 'custom' &&
      !(time.customDateRange?.startDate && time.customDateRange?.endDate)
    ) {
      errors.push('Custom date range is required');
    }
  }

  const interval = resolveInterval(draft);
  if (!interval) {
    errors.push('Playback Interval is required');
  }

  const days = estimateRangeDays(draft);
  if (days != null && days > PLAYBACK_LARGE_RANGE_DAYS) {
    warnings.push('Very large time range — playback may be slow');
  }

  // Soft signals for empty / no historical data are emitted after frames load.
  // Registry keeps the warning strings available for runtime to append.
  if (draft?._playbackEmpty) {
    warnings.push('Empty playback — no frames in range');
  }
  if (draft?._playbackNoData) {
    warnings.push('No historical data');
  }

  return { errors, warnings };
}

/**
 * Ensure draft playback slice is consistent before validate/persist.
 */
export function syncDraftFromPlayback(draft) {
  const cfg = buildPlaybackConfigFromDraft(draft || {});
  return {
    ...(draft || {}),
    floorId: cfg.floor_id,
    metric: cfg.metric,
    interval: cfg.interval,
    speed: cfg.speed,
    filterSources: {
      ...(draft?.filterSources || {}),
      time: cfg.time_source,
    },
    timeSource: cfg.time_source,
    playback: {
      ...(draft?.playback || {}),
      floorId: cfg.floor_id,
      playbackType: cfg.playback_type,
      metric: cfg.metric,
      interval: cfg.interval,
      speed: cfg.speed,
    },
  };
}
