/**
 * Floor Plan Playback constants (Phase 7).
 */

export const PlaybackTypes = Object.freeze({
  ENERGY: 'energy',
  OCCUPANCY: 'occupancy',
});

export const PlaybackIntervals = Object.freeze({
  FIFTEEN_MIN: '15min',
  HOUR: 'hour',
  DAY: 'day',
});

export const PLAYBACK_INTERVAL_OPTIONS = Object.freeze([
  { value: PlaybackIntervals.FIFTEEN_MIN, label: '15 Minutes' },
  { value: PlaybackIntervals.HOUR, label: 'Hour' },
  { value: PlaybackIntervals.DAY, label: 'Day' },
]);

export const PLAYBACK_SPEED_OPTIONS = Object.freeze([
  { value: 2, label: '2×' },
  { value: 4, label: '4×' },
  { value: 6, label: '6×' },
  { value: 8, label: '8×' },
  { value: 10, label: '10×' },
  { value: 12, label: '12×' },
  { value: 16, label: '16×' },
]);

/** Canonical metrics per playback type (internal — not shown in builder). */
export const PLAYBACK_METRICS_BY_TYPE = Object.freeze({
  [PlaybackTypes.ENERGY]: [
    { value: 'energy_savings', label: 'Energy Savings %' },
  ],
  [PlaybackTypes.OCCUPANCY]: [
    { value: 'occupancy_status', label: 'Occupancy Status' },
  ],
});

/** Legacy energy metric — silently normalized to energy_savings on read. */
export const LEGACY_ENERGY_CONSUMED_METRIC = 'energy_consumed';

export const DEFAULT_PLAYBACK_CONFIG = Object.freeze({
  floor_id: null,
  playback_type: PlaybackTypes.ENERGY,
  metric: 'energy_savings',
  time_source: 'custom',
  time_range: { preset: 'this-month' },
  interval: PlaybackIntervals.FIFTEEN_MIN,
  speed: 2,
  /** Loop / auto-play are not builder-configurable; runtime always starts paused. */
  loop: false,
  auto_play: false,
});

/** Warn when custom range exceeds this many days. */
export const PLAYBACK_LARGE_RANGE_DAYS = 31;

/** Base frame advance interval at 1× (ms). */
export const PLAYBACK_BASE_TICK_MS = 1000;
