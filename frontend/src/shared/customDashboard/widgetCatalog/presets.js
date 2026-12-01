/**
 * Widget catalog surface — building blocks + platform gaps only.
 * Named product widgets are created by users in Custom Graph Builder (not seeded).
 */

import { VisualizationTypes } from '../visualization/constants';
import { getRankingSupport } from '../visualization/rankingCapabilities';

/** @typedef {'existing' | 'new' | 'not_supported'} CatalogStatus */
/** @typedef {'energy' | 'space'} CatalogCategory */
/** @typedef {'host' | 'none'} CatalogExportMode */

/**
 * @typedef {object} CatalogPreset
 * @property {string} id
 * @property {string} name
 * @property {CatalogStatus} status
 * @property {CatalogCategory} category
 * @property {string} visualization
 * @property {Array<{ key: string, aggregation: string }>} [metrics]
 * @property {{ type: 'time'|'location', timeRange?: string, locationType?: string, groupScope?: string }} [comparison]
 * @property {{ time?: string, area?: string }} [filterSources]
 * @property {{ enabled: boolean, direction?: string, limit?: number|null, metric_key?: string }|null} [ranking]
 * @property {{ playbackType: string, metric: string, floorId?: number|null, interval?: string }|null} [playback]
 * @property {{ bubbleX: string, bubbleY: string, bubbleSize?: string|null, bubbleCategory?: string }|null} [bubble]
 * @property {CatalogExportMode} export
 * @property {string} [description]
 * @property {string} [productRequirement]
 */

const TIME_THIS_MONTH = { type: 'time', timeRange: 'this-month' };
const LOC_AREA = { type: 'location', locationType: 'area' };
const LOC_FLOOR = { type: 'location', locationType: 'floor' };
const FS_CUSTOM = { time: 'custom', area: 'custom' };
const FS_DASHBOARD_TIME = { time: 'dashboard', area: 'custom' };

/**
 * No seeded named product presets — users create Custom Graphs in Builder.
 * @type {readonly CatalogPreset[]}
 */
export const WIDGET_CATALOG_PRESETS = Object.freeze([]);

/**
 * Existing visualization building blocks (generic Builder types).
 * @type {readonly CatalogPreset[]}
 */
export const EXISTING_VISUALIZATION_BUILDING_BLOCKS = Object.freeze([
  {
    id: 'viz-kpi',
    name: 'KPI (Builder type)',
    status: 'existing',
    category: 'energy',
    visualization: VisualizationTypes.KPI,
    metrics: [{ key: 'consumption', aggregation: 'SUM' }],
    comparison: LOC_FLOOR,
    filterSources: FS_CUSTOM,
    ranking: null,
    playback: null,
    bubble: null,
    export: 'host',
    description: 'Generic KPI visualization already in registry',
  },
  {
    id: 'viz-line',
    name: 'Line (Builder type)',
    status: 'existing',
    category: 'energy',
    visualization: VisualizationTypes.LINE,
    metrics: [{ key: 'consumption', aggregation: 'SUM' }],
    comparison: TIME_THIS_MONTH,
    filterSources: FS_CUSTOM,
    ranking: null,
    playback: null,
    bubble: null,
    export: 'host',
    description: 'Generic line visualization already in registry',
  },
  {
    id: 'viz-bar',
    name: 'Bar (Builder type)',
    status: 'existing',
    category: 'energy',
    visualization: VisualizationTypes.BAR,
    metrics: [{ key: 'consumption', aggregation: 'SUM' }],
    comparison: LOC_FLOOR,
    filterSources: FS_CUSTOM,
    ranking: null,
    playback: null,
    bubble: null,
    export: 'host',
    description: 'Generic bar visualization already in registry',
  },
  {
    id: 'viz-pie',
    name: 'Pie (Builder type)',
    status: 'existing',
    category: 'energy',
    visualization: VisualizationTypes.PIE,
    metrics: [{ key: 'consumption', aggregation: 'SUM' }],
    comparison: LOC_FLOOR,
    filterSources: FS_CUSTOM,
    ranking: null,
    playback: null,
    bubble: null,
    export: 'host',
    description: 'Generic pie visualization already in registry',
  },
  {
    id: 'viz-table',
    name: 'Table (Builder type)',
    status: 'existing',
    category: 'energy',
    visualization: VisualizationTypes.TABLE,
    metrics: [{ key: 'consumption', aggregation: 'SUM' }],
    comparison: LOC_AREA,
    filterSources: FS_CUSTOM,
    ranking: null,
    playback: null,
    bubble: null,
    export: 'host',
    description: 'Generic table visualization already in registry',
  },
  {
    id: 'viz-bubble',
    name: 'Bubble (Builder type)',
    status: 'existing',
    category: 'energy',
    visualization: VisualizationTypes.BUBBLE,
    metrics: [
      { key: 'consumption', aggregation: 'SUM' },
      { key: 'savings', aggregation: 'SUM' },
    ],
    comparison: LOC_FLOOR,
    filterSources: FS_CUSTOM,
    ranking: null,
    playback: null,
    bubble: {
      bubbleX: 'consumption',
      bubbleY: 'savings',
      bubbleSize: null,
      bubbleCategory: 'floor',
    },
    export: 'host',
    description: 'Generic bubble visualization already in registry',
  },
  {
    id: 'viz-floor-plan-playback',
    name: 'Floor Plan Playback (Builder type)',
    status: 'existing',
    category: 'energy',
    visualization: VisualizationTypes.FLOOR_PLAN_PLAYBACK,
    metrics: [],
    comparison: LOC_FLOOR,
    filterSources: FS_DASHBOARD_TIME,
    ranking: null,
    playback: {
      playbackType: 'energy',
      metric: 'energy_savings',
      floorId: 1,
      interval: '15min',
    },
    bubble: null,
    export: 'host',
    description: 'Generic floor playback visualization already in registry',
  },
]);

/**
 * Platform gaps — not creatable as true product charts in Builder today.
 * @type {readonly Array<{ id: string, name: string, status: 'not_supported', reason: string, productRequirement?: string }>}
 */
export const NOT_SUPPORTED_WIDGETS = Object.freeze([
  {
    id: 'heatmap-day-time',
    name: 'Energy Floor Heat Map (2b / 3b)',
    status: 'not_supported',
    reason:
      'Superseded: create Floor Plan Playback (Energy) once — covers 2b + 3b over day/time. Not a Cartesian day×time pivot.',
    productRequirement: '2b,3b',
  },
  {
    id: 'pax-dataset',
    name: 'Meeting Room Pax Dataset (5e / 5h)',
    status: 'not_supported',
    reason: 'No pax dataset in semantic layer',
    productRequirement: '5e,5h',
  },
  {
    id: 'lpd',
    name: 'Lighting Power Density (LPD)',
    status: 'not_supported',
    reason: 'No LPD metric in semantic seed / Builder category metrics',
  },
  {
    id: 'group-as-dimension',
    name: 'True GROUP BY Special/User Group Name',
    status: 'not_supported',
    reason: 'Groups expand to area filters only; no group dimension in query engine',
  },
]);

/**
 * @param {CatalogPreset} preset
 */
export function catalogPresetSupportsRanking(preset) {
  const support = getRankingSupport(preset.visualization);
  if (!support.supportsRanking) return false;
  return preset.comparison?.type === 'location';
}

/**
 * @param {CatalogPreset} preset
 */
export function catalogPresetRankingModes(preset) {
  if (!catalogPresetSupportsRanking(preset)) return [];
  return getRankingSupport(preset.visualization).rankingModes || [];
}
