/**
 * Visualization registry constants (Phase 1 foundation).
 * Prefer these over string literals when touching registry-aware code.
 */

export const VisualizationFamilies = Object.freeze({
  CHART: 'chart',
  FLOOR: 'floor',
});

export const VisualizationTypes = Object.freeze({
  KPI: 'kpi',
  LINE: 'line',
  BAR: 'bar',
  PIE: 'pie',
  TABLE: 'table',
  BUBBLE: 'bubble',
  HEATMAP: 'heatmap',
  FLOOR_PLAN_PLAYBACK: 'floor_plan_playback',
});

/** Chart-family ids currently rendered by DynamicChartAdapter. */
export const CHART_VISUALIZATION_IDS = Object.freeze([
  VisualizationTypes.KPI,
  VisualizationTypes.LINE,
  VisualizationTypes.BAR,
  VisualizationTypes.PIE,
  VisualizationTypes.TABLE,
  VisualizationTypes.BUBBLE,
  VisualizationTypes.HEATMAP,
]);

/** All registry ids (including placeholders). */
export const ALL_VISUALIZATION_IDS = Object.freeze([
  ...CHART_VISUALIZATION_IDS,
  VisualizationTypes.FLOOR_PLAN_PLAYBACK,
]);

export const FilterSource = Object.freeze({
  DASHBOARD: 'dashboard',
  CUSTOM: 'custom',
});

export const REGISTRY_DEFINITION_VERSION = 1;
