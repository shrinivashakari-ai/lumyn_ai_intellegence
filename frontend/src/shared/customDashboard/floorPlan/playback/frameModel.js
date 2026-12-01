/**
 * Normalized playback frame model (Phase 7).
 * Runtime never consumes raw API responses directly.
 *
 * Timestamp → Areas → Values → Colors
 *
 * Energy coloring matches Floorplan → Energy:
 * savings % → getEnergyColor() (darker green = more savings).
 * Areas without a frame value use the Floorplan Energy "Low" baseline
 * (getEnergyColor(0)) so the full floor remains visible — same green family,
 * not a second palette.
 */

import { getEnergyColor, getOccupancyFill } from '../color/colorEngine';
import { DEFAULT_FLOOR_THEME } from '../constants';
import { PlaybackTypes } from './constants';

/**
 * Floorplan Energy legend "Low" / 0% savings — used when a polygon has no
 * playback value so sparse frames do not leave most of the floor empty.
 */
export function getEnergyBaselineFill(theme = DEFAULT_FLOOR_THEME) {
  const resolvedTheme = theme || DEFAULT_FLOOR_THEME;
  return getEnergyColor(0, resolvedTheme.energy);
}

/**
 * @typedef {object} NormalizedAreaValue
 * @property {number|string} areaId
 * @property {number|string|null} value
 * @property {object} [raw]
 */

/**
 * @typedef {object} NormalizedFrame
 * @property {string} timestamp — ISO string
 * @property {number} index
 * @property {NormalizedAreaValue[]} areas
 * @property {Map<string|number, NormalizedAreaValue>} byAreaId
 */

/**
 * Normalize one API frame into a runtime frame.
 * @param {object} rawFrame
 * @param {number} index
 * @returns {NormalizedFrame|null}
 */
export function normalizeFrame(rawFrame, index = 0) {
  if (!rawFrame || typeof rawFrame !== 'object') return null;
  const timestamp = rawFrame.timestamp || rawFrame.time || rawFrame.ts;
  if (!timestamp) return null;

  const areasRaw = Array.isArray(rawFrame.areas) ? rawFrame.areas : [];
  const areas = areasRaw
    .map((a) => {
      if (!a || typeof a !== 'object') return null;
      const areaId = a.area_id ?? a.areaId ?? a.id;
      if (areaId == null) return null;
      return {
        areaId,
        value: a.value !== undefined ? a.value : a.occupancy_status ?? null,
        raw: a,
      };
    })
    .filter(Boolean);

  const byAreaId = new Map();
  areas.forEach((entry) => {
    byAreaId.set(entry.areaId, entry);
    byAreaId.set(String(entry.areaId), entry);
    byAreaId.set(Number(entry.areaId), entry);
  });

  return {
    timestamp: String(timestamp),
    index,
    areas,
    byAreaId,
  };
}

/**
 * Normalize a frames API payload.
 * @param {object|array} payload
 * @returns {{ frames: NormalizedFrame[], meta: object }}
 */
export function normalizeFramesPayload(payload) {
  const list = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.frames)
      ? payload.frames
      : [];
  const frames = list
    .map((f, i) => normalizeFrame(f, i))
    .filter(Boolean)
    .map((f, i) => ({ ...f, index: i }));

  return {
    frames,
    meta: {
      count: frames.length,
      interval: payload?.meta?.interval || payload?.interval || null,
      empty: frames.length === 0,
      ...(payload?.meta && typeof payload.meta === 'object' ? payload.meta : {}),
    },
  };
}

function lookupFrameEntry(frame, area) {
  if (!frame) return null;
  const id = area?.area_id ?? area?.id;
  if (id == null) return null;
  return (
    frame.byAreaId.get(id) ||
    frame.byAreaId.get(String(id)) ||
    frame.byAreaId.get(Number(id)) ||
    null
  );
}

/**
 * Resolve fill color for an area from a normalized frame.
 * Energy: savings % → getEnergyColor; missing value → Energy "Low" baseline.
 * @param {NormalizedFrame|null} frame
 * @param {object} area — geometry area
 * @param {string} playbackType
 * @param {object} [theme]
 */
export function resolveFrameAreaFill(
  frame,
  area,
  playbackType,
  theme = DEFAULT_FLOOR_THEME
) {
  const resolvedTheme = theme || DEFAULT_FLOOR_THEME;
  if (!frame) {
    return playbackType === PlaybackTypes.ENERGY
      ? getEnergyBaselineFill(resolvedTheme)
      : 'transparent';
  }
  const id = area?.area_id ?? area?.id;
  if (id == null) return 'transparent';

  const entry = lookupFrameEntry(frame, area);
  const hasValue = entry && entry.value != null && entry.value !== '';

  if (playbackType === PlaybackTypes.OCCUPANCY) {
    if (!hasValue) return 'transparent';
    return getOccupancyFill(entry.value, resolvedTheme.occupancy);
  }

  // Energy — Floorplan Energy semantics
  if (!hasValue) {
    return getEnergyBaselineFill(resolvedTheme);
  }
  const numeric = Number(entry.value);
  if (Number.isNaN(numeric)) {
    return getEnergyBaselineFill(resolvedTheme);
  }
  return getEnergyColor(numeric, resolvedTheme.energy);
}

/**
 * Count how many geometry polygons would be filled vs baseline/transparent
 * for the current frame (debug / verification helper).
 * @param {object[]} geometryAreas
 * @param {NormalizedFrame|null} frame
 * @param {string} playbackType
 * @param {object} [theme]
 */
export function summarizeFrameFillCoverage(
  geometryAreas,
  frame,
  playbackType,
  theme = DEFAULT_FLOOR_THEME
) {
  const list = Array.isArray(geometryAreas) ? geometryAreas : [];
  const baseline = getEnergyBaselineFill(theme);
  let filled = 0;
  let baselineOrTransparent = 0;
  let missingValue = 0;

  list.forEach((area) => {
    const entry = lookupFrameEntry(frame, area);
    const hasValue = entry && entry.value != null && entry.value !== '';
    if (!hasValue) missingValue += 1;
    const fill = resolveFrameAreaFill(frame, area, playbackType, theme);
    if (fill === 'transparent' || fill === baseline) {
      baselineOrTransparent += 1;
    } else {
      filled += 1;
    }
  });

  return {
    totalPolygons: list.length,
    frameValueCount: frame?.areas?.length || 0,
    filledFromValue: filled,
    missingValue,
    /** Energy: missing use baseline (Low); occupancy: transparent */
    emptyStyleCount: baselineOrTransparent,
  };
}

/**
 * Build a stable getFill(area) from the current frame.
 * @param {NormalizedFrame|null} frame
 * @param {string} playbackType
 * @param {object} [theme]
 */
export function createFrameFillResolver(
  frame,
  playbackType,
  theme = DEFAULT_FLOOR_THEME
) {
  const resolvedTheme = theme || DEFAULT_FLOOR_THEME;
  return (area) => resolveFrameAreaFill(frame, area, playbackType, resolvedTheme);
}
