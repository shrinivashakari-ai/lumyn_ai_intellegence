/**
 * Frames loader — Floor Runtime → Playback Loader → Frames API → Normalized Frames.
 * Reusable for future floor visualizations. Caches during a playback session.
 */

import { executeFloorPlaybackFrames } from '../../customDashboardApi';
import { resolvePresetToDateRange } from '../../queryWidgetModel';
import { FilterSource } from '../../visualization/constants';
import { PLAYBACK_LARGE_RANGE_DAYS } from './constants';
import { normalizeFramesPayload } from './frameModel';
import { normalizePlaybackConfig, readPlaybackConfig } from './playbackConfig';

const sessionCache = new Map();

function cacheKey(parts) {
  return [
    parts.floorId,
    parts.playbackType,
    parts.metric,
    parts.interval,
    parts.start,
    parts.end,
  ].join('|');
}

/**
 * Resolve absolute start/end for a playback_config + optional dashboard params.
 * @param {object} playbackConfig
 * @param {object|null} dashboardApiParams
 */
export function resolvePlaybackTimeWindow(playbackConfig, dashboardApiParams = null) {
  const cfg = normalizePlaybackConfig(playbackConfig);
  if (cfg.time_source === FilterSource.DASHBOARD) {
    if (dashboardApiParams?.startDate && dashboardApiParams?.endDate) {
      return {
        start: dashboardApiParams.startDate,
        end: dashboardApiParams.endDate,
        source: 'dashboard',
      };
    }
    const fallback = resolvePresetToDateRange('this-month');
    return { start: fallback.from, end: fallback.to, source: 'dashboard_fallback' };
  }

  const tr = cfg.time_range || {};
  if (tr.from && tr.to) {
    return { start: tr.from, end: tr.to, source: 'custom_fixed' };
  }
  const preset = tr.preset || 'this-month';
  const resolved = resolvePresetToDateRange(preset);
  return { start: resolved.from, end: resolved.to, source: 'custom_preset' };
}

/**
 * Collect soft warnings for a time window / frames result (registry also uses these).
 */
export function collectPlaybackDataWarnings(window, framesMeta = null) {
  const warnings = [];
  if (!window?.start || !window?.end) {
    warnings.push('No historical data window resolved');
    return warnings;
  }
  const start = new Date(window.start);
  const end = new Date(window.end);
  if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
    const days = (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24);
    if (days > PLAYBACK_LARGE_RANGE_DAYS) {
      warnings.push('Very large time range — playback may be slow');
    }
  }
  if (framesMeta?.empty || framesMeta?.count === 0) {
    warnings.push('Empty playback — no frames in range');
    warnings.push('No historical data');
  }
  return warnings;
}

/**
 * Load geometry payload for a floor (areas + PDF). Uses live energy_status for coords.
 * @param {import('axios').AxiosInstance} client
 * @param {number} floorId
 */
export async function loadFloorGeometryPayload(client, floorId, options = {}) {
  if (!client || typeof client.get !== 'function') {
    throw new Error('Chart client unavailable');
  }
  const response = await client.get(`/floor/energy_status`, {
    params: { floor_id: floorId },
    signal: options.signal,
  });
  const data = response.data || {};
  if (data.status === 'error') {
    throw new Error(data.message || 'Failed to load floor geometry');
  }
  return data;
}

/**
 * Fetch and normalize playback frames (with session cache).
 * @param {import('axios').AxiosInstance} client
 * @param {object} playbackConfig
 * @param {{ dashboardApiParams?: object, signal?: AbortSignal, force?: boolean }} [options]
 */
export async function loadPlaybackFrames(client, playbackConfig, options = {}) {
  const cfg = normalizePlaybackConfig(playbackConfig);
  if (!cfg.floor_id) {
    throw new Error('Floor is required to load playback frames');
  }

  const window = resolvePlaybackTimeWindow(cfg, options.dashboardApiParams || null);
  const key = cacheKey({
    floorId: cfg.floor_id,
    playbackType: cfg.playback_type,
    metric: cfg.metric,
    interval: cfg.interval,
    start: window.start,
    end: window.end,
  });

  if (!options.force && sessionCache.has(key)) {
    return sessionCache.get(key);
  }

  const raw = await executeFloorPlaybackFrames(
    client,
    {
      floor_id: cfg.floor_id,
      playback_type: cfg.playback_type,
      metric: cfg.metric,
      interval: cfg.interval,
      start: window.start,
      end: window.end,
    },
    { signal: options.signal }
  );

  const normalized = normalizeFramesPayload(raw);
  const result = {
    ...normalized,
    window,
    config: cfg,
    warnings: collectPlaybackDataWarnings(window, normalized.meta),
    cacheKey: key,
  };
  sessionCache.set(key, result);
  return result;
}

export function clearPlaybackFramesCache(key = null) {
  if (key == null) {
    sessionCache.clear();
    return;
  }
  sessionCache.delete(key);
}

/**
 * Convenience: load frames for a saved widget.
 */
export async function loadFramesForWidget(client, widget, options = {}) {
  return loadPlaybackFrames(client, readPlaybackConfig(widget), options);
}
