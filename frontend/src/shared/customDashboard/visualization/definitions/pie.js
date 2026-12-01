/**
 * Pie — location slice schema (Phase 3–4).
 */
import { VisualizationFamilies, VisualizationTypes } from '../constants';
import { createVisualizationDefinition } from '../createDefinition';
import { ENERGY_SPACE_DATASETS } from './_shared';
import { BuilderFieldIds } from '../builder/fields/fieldIds';
import {
  chartFilterSourceFields,
  chartPersistence,
  chartRankingFields,
  createChartValidator,
} from './chartDefinitionHelpers';
import { isCustomArea, isCustomTime } from '../filterSources';

const locType = (d) => d?.comparison?.location?.type || 'floor';

export const pieDefinition = createVisualizationDefinition({
  id: VisualizationTypes.PIE,
  family: VisualizationFamilies.CHART,
  label: 'Pie chart',
  description: 'Share of a whole across locations',
  icon: 'pie',
  supportedDatasets: [...ENERGY_SPACE_DATASETS],
  capabilities: {
    multiMetric: false,
    supportsTimeFilterSource: true,
    supportsAreaFilterSource: true,
    supportsRanking: true,
    rankingModes: ['top_n_only'],
    requiresFloor: false,
    playback: false,
    placeholder: false,
  },
  compatibility: {
    datasets: [...ENERGY_SPACE_DATASETS],
    dimensions: ['floor', 'area'],
    filterSources: { time: true, area: true },
    preview: true,
    runtime: true,
    persistence: true,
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
          required: true,
          visibleWhen: (d) => isCustomArea(d) && locType(d) === 'floor',
        },
        {
          fieldId: BuilderFieldIds.AREA_SCOPE,
          required: true,
          visibleWhen: (d) => isCustomArea(d) && locType(d) === 'area',
        },
        {
          fieldId: BuilderFieldIds.GROUP_SCOPE,
          required: false,
          visibleWhen: (d) =>
            isCustomArea(d) &&
            (locType(d) === 'special_group' || locType(d) === 'user_group'),
        },
        ...chartRankingFields(),
      ],
      defaults: {
        visualization: VisualizationTypes.PIE,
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
        BuilderFieldIds.RANKING_DIRECTION,
        BuilderFieldIds.RANKING_LIMIT,
        BuilderFieldIds.RANKING_METRIC,
      ],
    },
    createDefaults: () => ({
      visualization: VisualizationTypes.PIE,
      comparison: { type: 'location' },
      filterSources: { time: 'custom', area: 'custom' },
    }),
  },
  validator: createChartValidator(VisualizationTypes.PIE),
  preview: { ready: true, rendererKey: 'DynamicChartAdapter', loaderKey: 'semanticQuery' },
  runtime: { ready: true, rendererKey: 'DynamicChartAdapter', loaderKey: 'semanticQuery' },
  persistence: chartPersistence(VisualizationTypes.PIE),
  backend: 'semantic_query',
});
