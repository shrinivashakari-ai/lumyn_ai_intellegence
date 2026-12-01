/**
 * KPI — location-first schema (Phase 3–4).
 * Supports Highest & Lowest extremes for Energy and Space metrics.
 */
import { VisualizationFamilies, VisualizationTypes } from '../constants';
import { createVisualizationDefinition } from '../createDefinition';
import { ENERGY_SPACE_DATASETS } from './_shared';
import { BuilderFieldIds } from '../builder/fields/fieldIds';
import {
  chartFilterSourceFields,
  chartPersistence,
  createChartValidator,
} from './chartDefinitionHelpers';
import { isCustomArea, isCustomTime } from '../filterSources';
import {
  getRankingSupport,
  isRankingDetailVisible,
  isRankingSectionVisible,
} from '../rankingCapabilities';

const locType = (d) => d?.comparison?.location?.type || 'floor';

const isKpiExtremes = (draft) =>
  getRankingSupport(draft?.visualization || VisualizationTypes.KPI).rankingModes.includes(
    'highest_and_lowest'
  );

export const kpiDefinition = createVisualizationDefinition({
  id: VisualizationTypes.KPI,
  family: VisualizationFamilies.CHART,
  label: 'KPI',
  description: 'Single number, or Highest & Lowest locations',
  icon: 'kpi',
  supportedDatasets: [...ENERGY_SPACE_DATASETS],
  capabilities: {
    multiMetric: false,
    supportsTimeFilterSource: true,
    supportsAreaFilterSource: true,
    supportsRanking: true,
    rankingModes: ['highest_and_lowest'],
    requiresFloor: false,
    playback: false,
    placeholder: false,
  },
  compatibility: {
    datasets: [...ENERGY_SPACE_DATASETS],
    dimensions: [],
    filterSources: { time: true, area: true },
    preview: true,
    runtime: true,
    persistence: true,
    metricsNote: 'One metric; optional Highest & Lowest by location',
  },
  builder: {
    schema: {
      fields: [
        ...chartFilterSourceFields({ time: true, area: true }),
        { fieldId: BuilderFieldIds.METRIC, required: true },
        { fieldId: BuilderFieldIds.AGGREGATION, required: true },
        {
          fieldId: BuilderFieldIds.SLICE_BY,
          required: true,
          visibleWhen: (d) => isCustomArea(d),
        },
        {
          fieldId: BuilderFieldIds.DURATION,
          required: false,
          visibleWhen: (d) => isCustomTime(d),
        },
        {
          fieldId: BuilderFieldIds.FLOOR_SCOPE,
          required: false,
          visibleWhen: (d) => isCustomArea(d) && locType(d) === 'floor',
        },
        {
          fieldId: BuilderFieldIds.AREA_SCOPE,
          required: false,
          visibleWhen: (d) => isCustomArea(d) && locType(d) === 'area',
        },
        {
          fieldId: BuilderFieldIds.GROUP_SCOPE,
          required: false,
          visibleWhen: (d) =>
            isCustomArea(d) &&
            (locType(d) === 'special_group' || locType(d) === 'user_group'),
        },
        {
          fieldId: BuilderFieldIds.RANKING_ENABLED,
          required: false,
          label: 'Show Highest & Lowest',
          description:
            'Compare locations and show the highest and lowest values for the selected metric (Energy or Space).',
          visibleWhen: (draft) => isRankingSectionVisible(draft),
        },
        {
          fieldId: BuilderFieldIds.RANKING_METRIC,
          required: false,
          visibleWhen: (draft) =>
            isRankingDetailVisible(draft) && isKpiExtremes(draft),
        },
        // Direction / Limit hidden for KPI extremes mode (fixed: both ends, no limit).
        {
          fieldId: BuilderFieldIds.RANKING_DIRECTION,
          required: false,
          visibleWhen: (draft) =>
            isRankingDetailVisible(draft) && !isKpiExtremes(draft),
        },
        {
          fieldId: BuilderFieldIds.RANKING_LIMIT,
          required: false,
          visibleWhen: (draft) =>
            isRankingDetailVisible(draft) && !isKpiExtremes(draft),
        },
      ],
      defaults: {
        visualization: VisualizationTypes.KPI,
        comparison: { type: 'location' },
        filterSources: { time: 'custom', area: 'custom' },
      },
      order: [
        BuilderFieldIds.TIME_SOURCE,
        BuilderFieldIds.AREA_SOURCE,
        BuilderFieldIds.METRIC,
        BuilderFieldIds.AGGREGATION,
        BuilderFieldIds.SLICE_BY,
        BuilderFieldIds.DURATION,
        BuilderFieldIds.FLOOR_SCOPE,
        BuilderFieldIds.AREA_SCOPE,
        BuilderFieldIds.GROUP_SCOPE,
        BuilderFieldIds.RANKING_ENABLED,
        BuilderFieldIds.RANKING_METRIC,
        BuilderFieldIds.RANKING_DIRECTION,
        BuilderFieldIds.RANKING_LIMIT,
      ],
    },
    createDefaults: () => ({
      visualization: VisualizationTypes.KPI,
      comparison: { type: 'location' },
      filterSources: { time: 'custom', area: 'custom' },
    }),
  },
  validator: createChartValidator(VisualizationTypes.KPI),
  preview: { ready: true, rendererKey: 'DynamicChartAdapter', loaderKey: 'semanticQuery' },
  runtime: { ready: true, rendererKey: 'DynamicChartAdapter', loaderKey: 'semanticQuery' },
  persistence: chartPersistence(VisualizationTypes.KPI),
  backend: 'semantic_query',
});
