/**
 * Floor color engine (Phase 5).
 * value → normalized (0–1 or categorical) → color.
 * Behavior mirrors HeatMap getFill / getEnergyColor without modifying HeatMap.
 */

import { interpolateHexColor, hexToRgb } from '../../../../variants/customized/utils/colorScale';
import {
  clampLightLevel,
  getLightLevelFillColor,
  resolveLightModeFill,
  LIGHT_OFF_GREY_HEX,
  LIGHT_FILL_OPACITY,
} from '../../../../variants/customized/screens/heatmap/heatmapLightStyles';
import { DEFAULT_FLOOR_THEME, FloorDisplayModes } from '../constants';

export {
  interpolateHexColor,
  hexToRgb,
  clampLightLevel,
  getLightLevelFillColor,
  resolveLightModeFill,
  LIGHT_OFF_GREY_HEX,
  LIGHT_FILL_OPACITY,
};

/**
 * Normalize a numeric value into 0–1.
 * @param {number|null|undefined} value
 * @param {{ min?: number, max?: number }} [range]
 * @returns {number|null}
 */
export function normalizeValue(value, range = { min: 0, max: 100 }) {
  if (value === null || value === undefined || value === '' || Number.isNaN(Number(value))) {
    return null;
  }
  const min = range.min ?? 0;
  const max = range.max ?? 100;
  const span = max - min;
  if (span <= 0) return 0;
  const n = (Number(value) - min) / span;
  return Math.min(1, Math.max(0, n));
}

/**
 * Energy savings % → rgba. Matches HeatMap getEnergyColor.
 * @param {number|undefined} savingsPercent 0–100
 * @param {string} energyBaseColor hex
 */
export function getEnergyColor(savingsPercent, energyBaseColor = DEFAULT_FLOOR_THEME.energy) {
  if (savingsPercent === undefined || Number.isNaN(savingsPercent)) {
    return 'transparent';
  }

  const pct = Math.min(1, Math.max(0, savingsPercent / 100));
  const hex = String(energyBaseColor || DEFAULT_FLOOR_THEME.energy).replace('#', '');
  const [rBase, gBase, bBase] = [
    parseInt(hex.substr(0, 2), 16),
    parseInt(hex.substr(2, 2), 16),
    parseInt(hex.substr(4, 2), 16),
  ];
  const minBaseWeight = 0.15;
  const baseWeight = minBaseWeight + (1 - minBaseWeight) * pct;
  const whiteWeight = 1 - baseWeight;
  const r = Math.round(whiteWeight * 255 + baseWeight * rBase);
  const g = Math.round(whiteWeight * 255 + baseWeight * gBase);
  const b = Math.round(whiteWeight * 255 + baseWeight * bBase);
  return `rgba(${r}, ${g}, ${b}, 0.7)`;
}

/**
 * Occupancy status → fill. Matches HeatMap Occupancy branch.
 */
export function getOccupancyFill(occupancyStatus, occupancyColor = DEFAULT_FLOOR_THEME.occupancy) {
  const occ = String(occupancyStatus || '')
    .toLowerCase()
    .trim();
  if (occ === 'occupied') {
    const hex = String(occupancyColor || DEFAULT_FLOOR_THEME.occupancy).replace('#', '');
    const r = parseInt(hex.substr(0, 2), 16);
    const g = parseInt(hex.substr(2, 2), 16);
    const b = parseInt(hex.substr(4, 2), 16);
    return `rgba(${r}, ${g}, ${b}, 0.5)`;
  }
  if (occ === 'unoccupied') {
    return 'rgba(95,95,95,0.5)';
  }
  return 'transparent';
}

/**
 * Derive energy savings % from area fields (same formula as HeatMap).
 */
export function resolveEnergySavingsPercent(area) {
  const current = Number(area?.instantaneous_power);
  const max = Number(area?.instantaneous_max_power);
  const hasInstant = !Number.isNaN(current) && !Number.isNaN(max) && max > 0;
  if (hasInstant) {
    return ((max - current) / max) * 100;
  }
  if (
    area?.load_percentage !== null &&
    area?.load_percentage !== undefined &&
    area?.load_percentage !== 'Unknown'
  ) {
    return Number(area.load_percentage);
  }
  return undefined;
}

/**
 * Canonical area fill for a display mode — HeatMap getFill equivalent.
 * @param {object} area
 * @param {string} displayMode Light | Occupancy | Energy
 * @param {object} [theme]
 */
export function resolveAreaFill(area, displayMode, theme = DEFAULT_FLOOR_THEME) {
  const modeInput = String(displayMode || '');
  const mode =
    modeInput === ''
      ? FloorDisplayModes.LIGHT
      : Object.values(FloorDisplayModes).find((m) => m.toLowerCase() === modeInput.toLowerCase()) || displayMode;
  if (mode === FloorDisplayModes.OCCUPANCY) {
    return getOccupancyFill(area?.occupancy_status, theme.occupancy);
  }
  if (mode === FloorDisplayModes.LIGHT) {
    return resolveLightModeFill(area, theme.light || DEFAULT_FLOOR_THEME.light);
  }
  if (mode === FloorDisplayModes.ENERGY) {
    return getEnergyColor(resolveEnergySavingsPercent(area), theme.energy);
  }
  return 'transparent';
}

/**
 * Generic pipeline: raw value → normalized → color (for future playback frames).
 * @param {number|string|null} value
 * @param {{ mode?: string, theme?: object, range?: {min:number,max:number}, startHex?: string, endHex?: string }} options
 */
export function valueToColor(value, options = {}) {
  const theme = options.theme || DEFAULT_FLOOR_THEME;
  const mode = options.mode || FloorDisplayModes.ENERGY;

  if (mode === FloorDisplayModes.OCCUPANCY) {
    return getOccupancyFill(value, theme.occupancy);
  }

  if (mode === FloorDisplayModes.LIGHT) {
    const level = clampLightLevel(value);
    if (level === null) return 'transparent';
    return getLightLevelFillColor(level, theme.light || DEFAULT_FLOOR_THEME.light);
  }

  const normalized = normalizeValue(value, options.range || { min: 0, max: 100 });
  if (normalized === null) return 'transparent';

  if (options.startHex && options.endHex) {
    return interpolateHexColor(options.startHex, options.endHex, normalized * 100);
  }

  return getEnergyColor(normalized * 100, theme.energy);
}

/**
 * Build a fill resolver bound to mode + theme (for OverlayEngine).
 */
export function createFillResolver(displayMode, theme = DEFAULT_FLOOR_THEME) {
  return (area) => resolveAreaFill(area, displayMode, theme);
}
