/**
 * Floor Visualization Platform — display modes & metric keys (Phase 5).
 * No playback. Mirrors HeatMap Light / Occupancy / Energy semantics.
 */

export const FloorDisplayModes = Object.freeze({
  LIGHT: 'Light',
  OCCUPANCY: 'Occupancy',
  ENERGY: 'Energy',
});

export const FloorMetricKeys = Object.freeze({
  LIGHT_LEVEL: 'light_level',
  OCCUPANCY_STATUS: 'occupancy_status',
  ENERGY_SAVINGS: 'energy_savings',
});

export const DEFAULT_FLOOR_THEME = Object.freeze({
  light: '#f2ff00',
  occupancy: '#ea3ebf',
  energy: '#4caf50',
});
